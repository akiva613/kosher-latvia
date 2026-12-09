import { validCookie } from "../_middleware.js";

// Saves the data straight into the site's storage. No GitHub, no token.
export async function onRequestPost({ request, env }) {
  if (!(await validCookie(request, env.ADMIN_SECRET))) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  if (!env.KL_STATS) return json({ ok: false, error: "no storage bound" }, 500);
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: "bad json" }, 400); }
  const data = String(body.data || "");
  if (!data.startsWith("window.KOSHER_DATA")) return json({ ok: false, error: "unexpected data" }, 400);
  try {
    const timestamp = new Date().toISOString();
    await env.KL_STATS.put("site:data", data);
    await env.KL_STATS.put("site:data:time", timestamp);
    if (body.past) {
      await env.KL_STATS.put("site:past", String(body.past));
      await env.KL_STATS.put("site:past:time", timestamp);
    }
    const meta = await env.KL_STATS.get("site:meta");
    return json({ ok: true, savedAt: timestamp, previous: meta || null });
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e) }, 500);
  }
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

