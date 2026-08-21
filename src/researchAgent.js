/**
 * Pass 1: research agent.
 *
 * For each app, this runs an agentic Claude loop with the server-side
 * `web_search` and `web_fetch` tools switched on, so Claude actually browses
 * the app's real developer docs instead of answering from memory. It is
 * seeded with a Composio catalog lookup (see composioCatalog.js) when
 * available, then asked to fill in the fields our study needs and to cite
 * the exact URL it read.
 *
 * Output: data/pass1-results.json — one record per app, plus a `sources`
 * array of every URL the model actually opened (so pass 2 / humans can
 * re-check the same pages).
 */
import Anthropic from "@anthropic-ai/sdk";
import { readFile, writeFile } from "node:fs/promises";
import { lookupToolkit } from "./composioCatalog.js";

const MODEL = process.env.RESEARCH_MODEL || "claude-sonnet-5";

const SCHEMA_INSTRUCTIONS = `
Return your findings as a single JSON object (no prose, no markdown fences) with exactly these keys:

{
  "name": string,
  "category": string,
  "one_liner": string,               // what the product does, one sentence
  "auth_methods": string[],          // from ["OAuth2","API Key","Basic Auth","Token","Other","N/A - no public API"], primary first
  "self_serve": string,              // one of: "self-serve-free" | "self-serve-trial" | "paid-plan-required" | "approval-required" | "partner-gated" | "not-applicable"
  "self_serve_detail": string,       // 1 sentence, cite the specific plan/gate
  "api_surface": string,             // REST/GraphQL, breadth, doc quality
  "has_mcp": "true" | "false" | "unclear",
  "mcp_detail": string,              // who publishes the MCP server, or why unclear
  "buildability_verdict": string,    // "ready-today" | "buildable-with-caveats" | "blocked"
  "main_blocker": string,            // <15 words, or "none"
  "evidence_url": string,            // the single best URL you actually opened
  "confidence": "high" | "medium" | "low"
}

Rules:
- Use web_search and web_fetch to check the ACTUAL current developer docs. Do not answer from memory alone.
- If the app genuinely has no public API or you cannot find docs after a real search, say so honestly in api_surface / self_serve rather than inventing detail. That is a valid finding.
- evidence_url must be a URL you actually fetched or that appeared in real search results, not a guess.
`.trim();

async function researchOne(app) {
  const client = new Anthropic();
  const composioSignal = await lookupToolkit(app.name);

  const seedNote = composioSignal.found
    ? `Composio's own catalog already lists this app as toolkit "${composioSignal.slug}" with auth schemes: ${composioSignal.authSchemes.join(", ") || "unknown"}. Treat this as a strong signal but still verify self-serve status and API breadth against the real docs.`
    : `Composio's catalog has no confirmed match for this app (${composioSignal.reason}). Research from scratch.`;

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    tools: [
      { type: "web_search_20250305", name: "web_search" },
      { type: "web_fetch_20250910", name: "web_fetch" },
    ],
    messages: [
      {
        role: "user",
        content: `Research this app for an "AI agent toolkit buildability" study: "${app.name}" (hint: ${app.hint}, category: ${app.category}).

${seedNote}

${SCHEMA_INSTRUCTIONS}`,
      },
    ],
  });

  const text = response.content.find((b) => b.type === "text")?.text ?? "{}";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  let parsed;
  try {
    parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);
  } catch {
    parsed = { name: app.name, error: "unparseable model output", raw: text };
  }

  const sources = response.content
    .filter((b) => b.type === "web_search_tool_result" || b.type === "web_fetch_tool_result")
    .flatMap((b) => (Array.isArray(b.content) ? b.content.map((c) => c.url).filter(Boolean) : []));

  return { ...parsed, id: app.id, composio_catalog_match: composioSignal.found, sources };
}

export async function runResearch({ appsPath, outPath, concurrency = 4 }) {
  const apps = JSON.parse(await readFile(appsPath, "utf8"));
  const results = [];
  for (let i = 0; i < apps.length; i += concurrency) {
    const batch = apps.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map((app) =>
        researchOne(app).catch((err) => ({ id: app.id, name: app.name, error: err.message }))
      )
    );
    results.push(...batchResults);
    console.log(`researched ${Math.min(i + concurrency, apps.length)}/${apps.length}`);
  }
  await writeFile(outPath, JSON.stringify(results, null, 2));
  console.log(`wrote ${outPath}`);
  return results;
}
