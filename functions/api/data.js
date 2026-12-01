// Serves the site data as JavaScript: stored copy first, static file as fallback.
export async function onRequestGet({ request, env }) {
  return serve("site:data", "/data.js", env, request);
}

export async function serve(key, fallbackPath, env, request) {
  const headers = { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-store" };
  if (env.KL_STATS) {
    try {
      const stored = await env.KL_STATS.get(key);
      if (stored) return new Response(stored, { headers });
    } catch (e) {}
  }
  try {
    const url = new URL(fallbackPath, new URL(request.url).origin);
    const res = await env.ASSETS.fetch(new Request(url.toString(), { headers: { accept: "*/*" } }));
    if (res.ok) return new Response(await res.text(), { headers });
  } catch (e) {}
  return new Response("/* no data */", { headers });
}
