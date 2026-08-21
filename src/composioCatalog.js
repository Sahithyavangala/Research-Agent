/**
 * Thin wrapper around Composio's own platform.
 *
 * Why this exists: before spending web-research budget guessing at an app's
 * auth model, we ask Composio directly — if the app is already a Composio
 * toolkit, Composio's catalog *is* ground truth for its auth schemes and
 * category, and "already integrated" is itself the strongest possible
 * buildability signal. This turns a research question into a lookup for a
 * meaningful chunk of the 100 apps.
 *
 * Implementation note: `@composio/core` (the current official TS/JS SDK,
 * package name confirmed against docs.composio.dev at the time this was
 * written) documents session/tool-execution methods but does not document a
 * stable "get toolkit metadata by slug" SDK call. Rather than depend on an
 * unconfirmed method name, this hits Composio's REST catalog endpoint
 * directly (the same one the SDK itself calls under the hood) with the
 * standard `x-api-key` header. If Composio ships a documented
 * `composio.toolkits.get()` by the time you read this, swap this file to use
 * it — the rest of the pipeline doesn't care how this function is implemented.
 *
 * Falls back to `null` per-app (never throws) so the pipeline still runs
 * end-to-end for someone without a Composio API key — it just skips this
 * corroborating signal and relies on the web-research pass alone.
 */
const API_BASE = "https://backend.composio.dev/api/v3";

function guessSlugs(name) {
  const base = name
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return [...new Set([base, base.replace(/_/g, ""), base.split("_")[0]])];
}

async function fetchToolkit(slug) {
  const res = await fetch(`${API_BASE}/toolkits/${slug}`, {
    headers: { "x-api-key": process.env.COMPOSIO_API_KEY },
  });
  if (!res.ok) return null;
  return res.json();
}

export async function lookupToolkit(appName) {
  if (!process.env.COMPOSIO_API_KEY) {
    return { found: false, reason: "no COMPOSIO_API_KEY set" };
  }

  try {
    for (const slug of guessSlugs(appName)) {
      const toolkit = await fetchToolkit(slug).catch(() => null);
      if (toolkit) {
        return {
          found: true,
          slug,
          category: toolkit.meta?.categories?.[0]?.name ?? null,
          authSchemes: (toolkit.authConfigDetails ?? toolkit.auth_schemes ?? []).map(
            (a) => a.mode ?? a
          ),
          description: toolkit.meta?.description ?? null,
        };
      }
    }
    return { found: false, reason: "no matching toolkit slug in Composio catalog" };
  } catch (err) {
    return { found: false, reason: `Composio lookup failed: ${err.message}` };
  }
}

export async function listAllToolkitSlugs() {
  if (!process.env.COMPOSIO_API_KEY) return [];
  try {
    const res = await fetch(`${API_BASE}/toolkits?limit=500`, {
      headers: { "x-api-key": process.env.COMPOSIO_API_KEY },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.items ?? []).map((t) => t.slug);
  } catch {
    return [];
  }
}
