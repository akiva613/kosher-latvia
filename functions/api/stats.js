import { validCookie } from "../_middleware.js";

function top(obj, n) {
  return Object.entries(obj || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ key: k, count: v }));
}

export async function onRequestGet({ request, env }) {
  if (!(await validCookie(request, env.ADMIN_SECRET))) {
    return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const url = new URL(request.url);
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get("days") || 90)));
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

  const pages = {}, refs = {}, langs = {}, q = {}, q0 = {}, prod = {}, recent = {}, daily = [];
  let views = 0, searches = 0, opens = 0;

  const list = await env.KL_STATS.list({ prefix: "day:", limit: 1000 });
  for (const k of list.keys) {
    const date = k.name.slice(4);
    if (date < since) continue;
    let d = {};
    try { d = JSON.parse((await env.KL_STATS.get(k.name)) || "{}"); } catch (e) { continue; }
    const v = Object.values(d.pages || {}).reduce((a, b) => a + b, 0);
    const s = Object.values(d.q || {}).reduce((a, b) => a + b, 0);
    const o = Object.values(d.prod || {}).reduce((a, b) => a + b, 0);
    views += v; searches += s; opens += o;
    daily.push({ date, views: v, searches: s, opens: o });
    for (const [key, n] of Object.entries(d.pages || {})) pages[key] = (pages[key] || 0) + n;
    for (const [key, n] of Object.entries(d.refs || {})) refs[key] = (refs[key] || 0) + n;
    for (const [key, n] of Object.entries(d.langs || {})) langs[key] = (langs[key] || 0) + n;
    for (const [key, n] of Object.entries(d.q || {})) q[key] = (q[key] || 0) + n;
    for (const [key, n] of Object.entries(d.q0 || {})) q0[key] = (q0[key] || 0) + n;
    for (const [key, n] of Object.entries(d.prod || {})) prod[key] = (prod[key] || 0) + n;
    if (date >= new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)) {
      for (const [key, n] of Object.entries(d.prod || {})) recent[key] = (recent[key] || 0) + n;
    }
  }
  daily.sort((a, b) => a.date.localeCompare(b.date));

  const maxRecent = Math.max(1, ...Object.values(recent));
  const popularity = {};
  for (const [id, n] of Object.entries(recent)) popularity[id] = Math.round((n / maxRecent) * 100);

  return new Response(JSON.stringify({
    ok: true, days, range: { from: since, to: new Date().toISOString().slice(0, 10) },
    totals: { views, searches, opens },
    daily,
    pages: top(pages, 20), referrers: top(refs, 20), languages: top(langs, 6),
    topSearches: top(q, 30), zeroResultSearches: top(q0, 30),
    topProducts: top(prod, 30), popularity,
  }), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
