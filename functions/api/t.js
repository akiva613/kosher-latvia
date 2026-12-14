// Anonymous usage counters: page views, searches, opened products. No cookies, no ids.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST,OPTIONS" };

export async function onRequestOptions() { return new Response(null, { status: 204, headers: CORS }); }

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch (e) { return new Response("bad", { status: 400, headers: CORS }); }
  const evs = Array.isArray(body.e) ? body.e.slice(0, 50) : [];
  if (!evs.length || !env.KL_STATS) return new Response("ok", { headers: CORS });

  const day = new Date().toISOString().slice(0, 10);
  const key = "day:" + day;
  let cur = {};
  try { cur = JSON.parse((await env.KL_STATS.get(key)) || "{}"); } catch (e) { cur = {}; }
  cur.pages = cur.pages || {}; cur.langs = cur.langs || {}; cur.refs = cur.refs || {};
  cur.q = cur.q || {}; cur.q0 = cur.q0 || {}; cur.prod = cur.prod || {}; cur.total = cur.total || 0;

  for (const e of evs) {
    if (!e || typeof e !== "object") continue;
    cur.total++;
    if (e.t === "pv") {
      const p = String(e.p || "/").slice(0, 60);
      cur.pages[p] = (cur.pages[p] || 0) + 1;
      const l = String(e.l || "").slice(0, 4);
      if (l) cur.langs[l] = (cur.langs[l] || 0) + 1;
      const r = String(e.r || "").slice(0, 60) || "(direct)";
      cur.refs[r] = (cur.refs[r] || 0) + 1;
    } else if (e.t === "q") {
      const q = String(e.q || "").toLowerCase().trim().slice(0, 60);
      if (!q) continue;
      cur.q[q] = (cur.q[q] || 0) + 1;
      if (Number(e.n) === 0) cur.q0[q] = (cur.q0[q] || 0) + 1;
    } else if (e.t === "o") {
      const id = String(e.id || "").slice(0, 30);
      if (id) cur.prod[id] = (cur.prod[id] || 0) + 1;
    }
  }
  await env.KL_STATS.put(key, JSON.stringify(cur));
  return new Response("ok", { headers: CORS });
}
