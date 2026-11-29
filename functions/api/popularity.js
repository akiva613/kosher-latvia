// Read-only popularity data for the weekly auto-update job.
// Returns per-product opens in the last 90 days and a usage percentile.
const WINDOW_DAYS = 90;
const MIN_OPENS = 5;

export async function onRequestGet({ env }) {
  if (!env.KL_STATS) return json({ ok: false, error: "no storage" }, 500);
  const since = new Date(Date.now() - WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const opens = {};
  let scanned = 0;

  const list = await env.KL_STATS.list({ prefix: "day:", limit: 1000 });
  for (const k of list.keys) {
    const date = k.name.slice(4);
    if (date < since) continue;
    scanned++;
    let d = {};
    try { d = JSON.parse((await env.KL_STATS.get(k.name)) || "{}"); } catch (e) { continue; }
    for (const [id, n] of Object.entries(d.prod || {})) opens[id] = (opens[id] || 0) + n;
  }

  const vals = Object.values(opens).filter((n) => n > 0).sort((a, b) => a - b);
  const pct = (n) => {
    if (!vals.length) return 0;
    let lo = 0, hi = vals.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vals[mid] < n) lo = mid + 1; else hi = mid; }
    return Math.round((lo / vals.length) * 100);
  };

  const products = Object.entries(opens)
    .filter(([, n]) => n >= MIN_OPENS)
    .map(([id, n]) => ({ id, opens: n, usagePct: pct(n) }))
    .sort((a, b) => b.opens - a.opens);

  return json({
    ok: true,
    windowDays: WINDOW_DAYS,
    minOpens: MIN_OPENS,
    daysScanned: scanned,
    range: { from: since, to: new Date().toISOString().slice(0, 10) },
    products,
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
