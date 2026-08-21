#!/usr/bin/env node
import "dotenv/config";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runResearch } from "../src/researchAgent.js";
import { runVerification } from "../src/verifyAgent.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const paths = {
  apps: path.join(ROOT, "data", "apps.json"),
  pass1: path.join(ROOT, "data", "pass1-results.json"),
  pass2: path.join(ROOT, "data", "pass2-results.json"),
  report: path.join(ROOT, "data", "verification-report.json"),
};

const cmd = process.argv[2] ?? "all";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

async function main() {
  if (cmd === "research" || cmd === "all") {
    console.log("=== Pass 1: research (Claude + web_search + web_fetch, seeded by Composio catalog) ===");
    await runResearch({ appsPath: paths.apps, outPath: paths.pass1 });
  }
  if (cmd === "verify" || cmd === "all") {
    console.log("=== Pass 2: verification loop (independent re-check of each evidence_url) ===");
    await runVerification({ pass1Path: paths.pass1, pass2Path: paths.pass2, reportPath: paths.report });
  }
  console.log("Done. See data/pass2-results.json and data/verification-report.json.");
  console.log("Now hand-pick ~15-20 rows and check them against the live docs yourself — see README 'Human verification' section.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
