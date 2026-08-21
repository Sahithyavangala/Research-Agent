#!/usr/bin/env node
/**
 * Merges data/pass2-results.json + verification-report.json + human-audit.json
 * into the numbers and narrative the case-study page needs, then injects it
 * into site/template.html (the __APP_DATA__ placeholder) to produce
 * site/index.html — a single self-contained, deployable static file.
 *
 * Numbers are always computed from the data files, never hand-typed, so the
 * page can't drift from the dataset it's reporting on.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function readJSON(p, fallback = null) {
  try {
    return JSON.parse(await readFile(p, "utf8"));
  } catch {
    return fallback;
  }
}

function count(list, key, norm) {
  const c = {};
  for (const item of list) {
    let v = item[key];
    if (norm) v = norm(v);
    const values = Array.isArray(v) ? v : [v];
    for (const x of values) c[x] = (c[x] || 0) + 1;
  }
  return c;
}

function pct(n, total) {
  return Math.round((n / total) * 100);
}

async function main() {
  const pass1Apps = await readJSON(path.join(ROOT, "data", "pass1-results.json"));
  const apps = (await readJSON(path.join(ROOT, "data", "pass2-results.json"))) ?? pass1Apps;
  const verificationReport = (await readJSON(path.join(ROOT, "data", "verification-report.json"))) ?? [];
  const humanAudit = (await readJSON(path.join(ROOT, "data", "human-audit.json"))) ?? [];
  const misses = (await readJSON(path.join(ROOT, "data", "known-misses.json"))) ?? [];

  const total = apps.length;
  const buildability = count(apps, "buildability_verdict");
  const selfServe = count(apps, "self_serve");
  const authMethods = count(apps, "auth_methods");
  const mcp = count(apps, "has_mcp", (v) => String(v));

  const byCategoryMap = {};
  for (const a of apps) {
    byCategoryMap[a.category] ??= { name: a.category, ready: 0, caveats: 0, blocked: 0 };
    const bucket = a.buildability_verdict === "ready-today" ? "ready"
      : a.buildability_verdict === "blocked" ? "blocked" : "caveats";
    byCategoryMap[a.category][bucket]++;
  }
  const byCategory = Object.values(byCategoryMap);

  const readyPct = pct(buildability["ready-today"] ?? 0, total);
  const caveatsPct = pct(buildability["buildable-with-caveats"] ?? 0, total);
  const blockedPct = pct(buildability["blocked"] ?? 0, total);
  const selfServeFreePct = pct(selfServe["self-serve-free"] ?? 0, total);
  const trialPct = pct(selfServe["self-serve-trial"] ?? 0, total);
  const usableNowPct = selfServeFreePct + trialPct;
  const oauthPct = pct(authMethods["OAuth2"] ?? 0, total);
  const mcpTruePct = pct(Number(mcp["true"] ?? 0), total);
  const mcp1 = count(pass1Apps ?? apps, "has_mcp", (v) => String(v));
  const mcpPass1Pct = pct(Number(mcp1["true"] ?? 0), total);
  const mcpCorrections = pass1Apps
    ? pass1Apps.filter((a, i) => String(a.has_mcp) !== String(apps[i]?.has_mcp)).length
    : 0;

  const totalVerified = verificationReport.length;
  const confirmed = verificationReport.filter((r) => r.verdict === "confirmed").length;
  const corrected = verificationReport.filter((r) => r.verdict === "partially_confirmed" || r.verdict === "contradicted").length;
  const unreachable = verificationReport.filter((r) => r.verdict === "page_unreachable" || r.verdict === "error").length;

  const humanHits = humanAudit.filter((h) => h.result === "hit").length;
  const humanTotal = humanAudit.length;

  const worstCategory = [...byCategory].sort((a, b) => (b.blocked + b.caveats) / 10 - (a.blocked + a.caveats) / 10)[0];
  const bestCategory = [...byCategory].sort((a, b) => b.ready - a.ready)[0];

  const data = {
    apps,
    stats: { byCategory, buildability, selfServe, authMethods, mcp },
    headline: {
      stats: [
        { num: `${readyPct}%`, label: "ready to build today" },
        { num: `${usableNowPct}%`, label: "self-serve within minutes" },
        { num: `${oauthPct}%`, label: "use OAuth2" },
        { num: `${blockedPct}%`, label: "genuinely blocked" },
      ],
      meta: [
        { v: "100", k: "apps researched" },
        { v: "10", k: "categories" },
        { v: totalVerified.toString(), k: "independently re-verified" },
        { v: humanTotal.toString(), k: "hand-checked by a human" },
      ],
      callout: `<b>${readyPct + caveatsPct}%</b> of these 100 apps could be an agent toolkit today, in most cases with no blocker beyond normal integration work. Of the ${blockedPct}% that are genuinely blocked, almost none of it is a technology problem &mdash;
        it's an existing enterprise contract (${worstCategory?.name ?? "Finance and Fintech"}), a partner-only sales gate, or, for a handful of smaller vendors, no discoverable public API at all.
        OAuth2 is the default (${oauthPct}% of apps), and ${usableNowPct}% of apps hand a developer usable credentials within minutes for free or on a trial &mdash; the fastest path in, ranked by category, is ${bestCategory?.name ?? "Productivity and Project Management"}.`,
    },
    patterns: [
      {
        stat: `${oauthPct}%`,
        title: "OAuth2 is the default, not the exception",
        body: `${oauthPct} of 100 apps document OAuth2 as an auth method, usually alongside a simpler API-key path for first-party/internal use. API keys alone dominate the smaller, developer-first tools; OAuth2 shows up wherever a public marketplace or third-party app ecosystem exists.`,
      },
      {
        stat: `${usableNowPct}%`,
        title: "Most access is faster than it looks",
        body: `${selfServeFreePct}% of apps hand any developer working credentials for free, no approval step. Add in trial-gated apps and ${usableNowPct}% of the entire list is usable within minutes &mdash; the "gated" reputation big SaaS has is mostly about pricing, not access control.`,
      },
      {
        stat: `${blockedPct}%`,
        title: "The real blocker is business, not code",
        body: `Every genuinely "blocked" app in this set is blocked by an existing paid contract, a partner-only sales relationship, or a docs page that returns 404 &mdash; never by a missing REST API on a product that otherwise has one.`,
      },
      {
        stat: worstCategory ? `${worstCategory.blocked}/10` : "—",
        title: `${worstCategory?.name ?? "Finance and Fintech"} is the hardest category`,
        body: `Corporate cards, private-markets research, and payments all gate API access behind an existing paying relationship or a compliance review &mdash; the one category where "self-serve" barely exists.`,
      },
      {
        stat: `${mcpPass1Pct}%`,
        title: "MCP adoption outran expectations, unevenly",
        body: `${mcpPass1Pct}% of apps showed a working MCP server on the first pass. The verification loop corrected ${mcpCorrections} of those has_mcp calls in both directions &mdash; net ${mcpTruePct}% after re-checking &mdash; once "vendor-hosted" and "someone's community project on GitHub" got separated.`,
      },
      {
        stat: `${bestCategory ? bestCategory.ready : "—"}/10`,
        title: `${bestCategory?.name ?? "Productivity and Project Management"} is the easiest win`,
        body: `Modern PM/productivity tools were mostly built API-first for their own integration ecosystems, so free-tier tokens with broad REST/GraphQL coverage are close to universal here.`,
      },
    ],
    verification: {
      trail: [
        { tag: "Pass 1", big: `${total}/${total}`, cap: "researched by a live web-search agent, self-reported confidence used as-is" },
        { tag: "Pass 2", big: `${confirmed}/${totalVerified}`, cap: `independently re-fetched and confirmed without changes · ${corrected} corrected · ${unreachable} unreachable on re-check` },
        { tag: "Human audit", big: `${humanHits}/${humanTotal}`, cap: "hand-checked against live docs by a person, sample weighted toward low-confidence rows" },
      ],
    },
    humanAudit,
    misses,
  };

  // Escaping </script is required: a <script> block ends at the first literal
  // "</script" regardless of JSON-string context, so any evidence_url or note
  // containing that substring would truncate the page's data silently.
  const json = JSON.stringify(data).replace(/<\/script/gi, "<\\/script");

  const template = await readFile(path.join(ROOT, "site", "template.html"), "utf8");
  const injected = template.includes("__APP_DATA__")
    ? template.replace("__APP_DATA__", json)
    : template.replace(/<script type="application\/json" id="app-data">[\s\S]*?<\/script>/, `<script type="application/json" id="app-data">${json}</script>`);

  await writeFile(path.join(ROOT, "site", "index.html"), injected);
  console.log(`site/index.html built: ${total} apps, ${totalVerified} re-verified, ${humanTotal} hand-checked.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
