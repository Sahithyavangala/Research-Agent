/**
 * Pass 2: verification loop.
 *
 * Pass 1 trusts the research agent's own reading of the page it fetched.
 * This pass is adversarial: a *fresh* Claude call, with no memory of pass 1's
 * conclusion, re-fetches the cited evidence_url (via web_fetch) and is asked
 * to independently extract auth_methods / self_serve / api_surface from that
 * page and say whether it agrees with pass 1's claim or contradicts it.
 *
 * This catches the two failure modes that matter most here:
 *   1. Hallucinated evidence_url (page doesn't say what was claimed)
 *   2. Stale/wrong claim (page has since changed, or was misread)
 *
 * Output: data/pass2-results.json (corrected records) and
 * data/verification-report.json (per-app agree/disagree + diff notes),
 * which is what the "accuracy moved from X% to Y%" section on the site is
 * built from.
 */
import Anthropic from "@anthropic-ai/sdk";
import { readFile, writeFile } from "node:fs/promises";

const MODEL = process.env.RESEARCH_MODEL || "claude-sonnet-5";

async function verifyOne(record) {
  if (!record.evidence_url) {
    return { id: record.id, name: record.name, verdict: "unverifiable", reason: "no evidence_url from pass 1" };
  }

  const client = new Anthropic();
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    tools: [{ type: "web_fetch_20250910", name: "web_fetch" }],
    messages: [
      {
        role: "user",
        content: `Fetch this URL: ${record.evidence_url}

A prior research pass claimed the following about "${record.name}":
- auth_methods: ${JSON.stringify(record.auth_methods)}
- self_serve: ${record.self_serve} (${record.self_serve_detail})
- api_surface: ${record.api_surface}

Read the actual page content. Reply with ONLY a JSON object:
{
  "verdict": "confirmed" | "partially_confirmed" | "contradicted" | "page_unreachable",
  "notes": string,               // what the page actually supports or contradicts, <40 words
  "corrected_auth_methods": string[] | null,   // only if the claim was wrong
  "corrected_self_serve": string | null,        // only if the claim was wrong
  "corrected_self_serve_detail": string | null
}`,
      },
    ],
  });

  const text = response.content.find((b) => b.type === "text")?.text ?? "{}";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  try {
    return { id: record.id, name: record.name, ...JSON.parse(jsonMatch ? jsonMatch[0] : text) };
  } catch {
    return { id: record.id, name: record.name, verdict: "unparseable", notes: text.slice(0, 200) };
  }
}

export async function runVerification({ pass1Path, pass2Path, reportPath, concurrency = 4 }) {
  const pass1 = JSON.parse(await readFile(pass1Path, "utf8"));
  const report = [];
  for (let i = 0; i < pass1.length; i += concurrency) {
    const batch = pass1.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map((r) => verifyOne(r).catch((err) => ({ id: r.id, name: r.name, verdict: "error", notes: err.message })))
    );
    report.push(...batchResults);
    console.log(`verified ${Math.min(i + concurrency, pass1.length)}/${pass1.length}`);
  }

  const byId = Object.fromEntries(report.map((r) => [r.id, r]));
  const pass2 = pass1.map((r) => {
    const v = byId[r.id];
    if (!v || v.verdict === "confirmed" || v.verdict === "unverifiable" || v.verdict === "error" || v.verdict === "unparseable") {
      return { ...r, verification: v?.verdict ?? "not-run" };
    }
    return {
      ...r,
      auth_methods: v.corrected_auth_methods ?? r.auth_methods,
      self_serve: v.corrected_self_serve ?? r.self_serve,
      self_serve_detail: v.corrected_self_serve_detail ?? r.self_serve_detail,
      verification: v.verdict,
      verification_notes: v.notes,
    };
  });

  await writeFile(pass2Path, JSON.stringify(pass2, null, 2));
  await writeFile(reportPath, JSON.stringify(report, null, 2));

  const total = report.length;
  const confirmed = report.filter((r) => r.verdict === "confirmed").length;
  const corrected = report.filter((r) => r.verdict === "partially_confirmed" || r.verdict === "contradicted").length;
  console.log(`verification: ${confirmed}/${total} confirmed as-is, ${corrected}/${total} corrected`);
  return { pass2, report };
}
