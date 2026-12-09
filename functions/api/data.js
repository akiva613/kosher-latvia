// Serves the site data as JavaScript: static file (GitHub) is primary, KV is override only if newer than static file or reset requested.
export async function onRequestGet({ request, env }) {
  return serve("site:data", "/data.js", env, request);
}

export async function serve(key, fallbackPath, env, request) {
  const headers = { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" };
  const url = new URL(request.url);

  if (url.searchParams.has("reset_kv") && env.KL_STATS) {
    try {
      await env.KL_STATS.delete(key);
      await env.KL_STATS.delete(key + ":time");
    } catch (e) {}
  }

  // 1. Fetch static asset (GitHub / Cloudflare Pages build)
  let staticContent = "";
  let staticMtime = 0;
  try {
    const assetUrl = new URL(fallbackPath, url.origin);
    const res = await env.ASSETS.fetch(new Request(assetUrl.toString(), { headers: { accept: "*/*" } }));
    if (res.ok) {
      staticContent = await res.text();
      const lastMod = res.headers.get("last-modified");
      if (lastMod) staticMtime = new Date(lastMod).getTime();
    }
  } catch (e) {}

  // If no KV stats, always return static asset
  if (!env.KL_STATS) {
    return new Response(staticContent || "/* no data */", { headers });
  }

  // Check KV stored content and timestamp
  let stored = null;
  let storedTimeStr = null;
  try {
    stored = await env.KL_STATS.get(key);
    storedTimeStr = await env.KL_STATS.get(key + ":time");
  } catch (e) {}

  if (!stored) {
    return new Response(staticContent || "/* no data */", { headers });
  }

  // If we have static content and no explicit newer KV timestamp, or static build time >= KV time, prefer static content!
  if (staticContent) {
    const storedMtime = storedTimeStr ? new Date(storedTimeStr).getTime() : 0;
    // If static file has no last-modified header or if static version is newer/equal, use static file.
    // Also if storedMtime is 0 (old KV save without timestamp), we default to preferring static file to solve the stuck old KV data issue!
    if (storedMtime === 0 || (staticMtime > 0 && staticMtime >= storedMtime)) {
      return new Response(staticContent, { headers });
    }
  } else {
    // If static file failed to load for some reason, fallback to stored KV
    return new Response(stored, { headers });
  }

  // If KV was explicitly saved more recently than static build time
  return new Response(stored, { headers });
}

