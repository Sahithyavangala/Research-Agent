# Composio Toolkit Research Agent

Researches a list of apps for "could this be an AI agent toolkit today?" — auth
model, self-serve vs gated access, public API surface, existing MCP servers,
and a buildability verdict, each with a cited source — then runs a second,
independent pass that re-checks its own citations before anything ships.

Built for Composio's AI Product Ops take-home: 100 apps across 10 categories,
researched by an agent instead of by hand, with a real verification loop.

## What it actually does

```
data/apps.json                 the 100-app list (id, name, hint, category)
        │
        ▼
src/composioCatalog.js         asks Composio's own SDK first: is this app
        │                      already a Composio toolkit? if so, its auth
        │                      schemes/category are ground truth, for free.
        ▼
src/researchAgent.js           Pass 1 — an agentic Claude call per app with
        │                      web_search + web_fetch turned on. It actually
        │                      opens the app's real developer docs, seeded
        │                      with the Composio signal, and returns a
        │                      structured record + the URL it read.
        ▼
data/pass1-results.json
        │
        ▼
src/verifyAgent.js             Pass 2 — a FRESH Claude call per app, with no
        │                      memory of pass 1's conclusion, re-fetches the
        │                      cited evidence_url and independently checks
        │                      whether the page actually supports the claim.
        │                      Confirms, corrects, or flags "page doesn't
        │                      say that."
        ▼
data/pass2-results.json        the corrected dataset
data/verification-report.json  per-app agree/disagree, used to compute the
                                pass-1 → pass-2 accuracy numbers on the site
        │
        ▼
(human)                        a person hand-checks a ~20-app sample against
                                live docs — see "Human verification" below —
                                because an agent verifying itself has a
                                ceiling, and the assignment is explicit that
                                proof of accuracy matters more than the table.
        ▼
site/index.html                the single-page case study: findings,
                                patterns, the agent, and the verification
                                results, all in one place.
```

## Why Composio's own SDK is in the loop, not just Anthropic's

The obvious approach is "ask an LLM with web search about 100 apps." That
works, but it throws away the one thing Composio already has that a generic
research agent doesn't: a maintained, structured catalog of exactly this kind
of app metadata (`toolkit.authConfigDetails`, categories, whether an
integration already exists). `src/composioCatalog.js` calls Composio's own toolkit catalog endpoint (the
same one the official `@composio/core` SDK talks to — the SDK itself doesn't
yet document a stable "get toolkit metadata by slug" method, so this hits the
REST layer directly with the same `x-api-key` auth) before falling back to
open web research. Two effects:

- For apps Composio already integrates, auth scheme comes straight from the
  catalog instead of being inferred from a docs page — higher confidence,
  free.
- "Composio already has this as a working toolkit" is itself the strongest
  possible buildability signal, independent of anything the web-research
  pass finds.

If `COMPOSIO_API_KEY` isn't set, this step no-ops cleanly and the pipeline
still runs on web research alone — it just loses that corroborating signal.

## Running it

```bash
npm install
cp .env.example .env   # fill in ANTHROPIC_API_KEY (required), COMPOSIO_API_KEY (optional)
npm run research       # Pass 1 — writes data/pass1-results.json
npm run verify         # Pass 2 — writes data/pass2-results.json + verification-report.json
# or both:
npm run all
```

Each pass runs with a concurrency of 4 (edit `concurrency` in `scripts/run.js`
if your rate limits allow more). A full 100-app pass takes roughly 15-25
minutes end to end on both passes combined, mostly bound by how many pages
each app's research takes to settle.

## Where a human was actually needed

Being direct about this, since the assignment asks for it:

- **The verification pass is still an LLM checking another LLM.** It catches
  hallucinated URLs and claims the page flatly contradicts, but it shares the
  same blind spots as pass 1 for genuinely ambiguous docs (e.g. a pricing
  page that implies gating without stating it outright). It cannot be the
  only check.
- **Human verification step (manual, not scripted):** pick ~15-20 apps —
  weighted toward the ones the agent flagged `confidence: "low"` or
  `verification: "contradicted"/"partially_confirmed"`, plus a few
  `confidence: "high"` ones as a control group — and open the cited
  `evidence_url` yourself. Confirm or correct auth method, self-serve
  status, and MCP-existence claims by hand. Record hits/misses.
- **Judgment calls a script can't make:** whether a "self-serve" free tier is
  generous enough to actually build a toolkit against (e.g. a 14-day trial vs
  a permanently free developer tier) is a threshold call, not a fact lookup.
  The pipeline reports the raw plan/gate; the human pass is what turns that
  into a fair "ready-today" vs "buildable-with-caveats" line.
- **A handful of apps genuinely defeated automated research** — no
  discoverable public API docs at all (expected for smaller/niche tools in
  this list). The agent is instructed to say so rather than invent detail;
  the site lists these explicitly rather than papering over them.

The `site/index.html` case study reports the pass-1 → pass-2 → human-checked
accuracy numbers plainly, including where the agent was wrong.

## Files

- `data/apps.json` — the 100-app research set, structured.
- `data/pass1-results.json` — raw agent research output.
- `data/pass2-results.json` — after the self-verification pass corrects it.
- `data/verification-report.json` — per-app confirm/correct/contradict log.
- `data/human-audit.json` — the manual spot-check results (see file for the
  sample chosen and what was found).
- `site/index.html` — the deliverable: one self-contained page with the
  findings table, the patterns, the agent architecture, and the verification
  story.

## Deploying the case study

`site/index.html` is a single self-contained static file (data embedded inline,
no build step, no API calls at runtime) — deploy it as-is.

**Vercel:** import this repo as-is. `vercel.json` rewrites every path to
`site/index.html`, so the default static build works with zero config.

To regenerate it after a fresh research run: `npm run build-site` (reads
`data/pass2-results.json`, `data/verification-report.json`,
`data/human-audit.json`, `data/known-misses.json`, computes every stat shown
on the page from those files, and rewrites `site/index.html` from
`site/template.html`).

## Notes on the Anthropic tool names

`web_search_20250305` and `web_fetch_20250910` are the server tool types used
here. If Anthropic ships a newer tool version by the time you run this,
bump the `type` string in `src/researchAgent.js` / `src/verifyAgent.js` to
match current docs — the rest of the pipeline is unaffected.
