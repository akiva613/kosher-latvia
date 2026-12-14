import { validCookie } from "../_middleware.js";

// Copies the live data back into the GitHub repository, so the repo keeps a dated copy.
// Needs one Cloudflare variable: GH_TOKEN or GITHUB_TOKEN (a fine-grained token with Contents: read and write).
export async function onRequestPost({ request, env }) {
  if (!(await validCookie(request, env.ADMIN_SECRET))) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!token) {
    return json({ ok: false, error: "missing GH_TOKEN", hint: "הוסף GH_TOKEN או GITHUB_TOKEN במשתני הסביבה של Cloudflare" }, 501);
  }
  const owner = env.GH_OWNER || "akiva613";
  const repo = env.GH_REPO || "kosher-latvia";
  const branch = env.GH_BRANCH || "main";
  const api = `https://api.github.com/repos/${owner}/${repo}/contents`;
  const h = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "kosher-latvia-backup" };

  const data = (env.KL_STATS && (await env.KL_STATS.get("site:data"))) || (await staticText(env, request, "/data.js"));
  const past = (env.KL_STATS && (await env.KL_STATS.get("site:past"))) || (await staticText(env, request, "/past-data.js"));
  if (!data) return json({ ok: false, error: "no data to back up" }, 500);

  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const results = [];
  for (const [path, text] of [["data.js", data], ["past-data.js", past]]) {
    if (!text) continue;
    const cur = await fetch(`${api}/${path}?ref=${branch}`, { headers: h });
    const meta = cur.ok ? await cur.json() : null;
    const body = {
      message: `Backup from admin ${stamp}`,
      content: b64(text),
      branch,
      ...(meta && meta.sha ? { sha: meta.sha } : {}),
    };
    const put = await fetch(`${api}/${path}`, { method: "PUT", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(body) });
    results.push({ path, ok: put.ok, status: put.status });
  }
  return json({ ok: results.every((r) => r.ok), savedAt: new Date().toISOString(), results });
}

async function staticText(env, request, path) {
  try {
    const url = new URL(path, new URL(request.url).origin);
    const res = await env.ASSETS.fetch(new Request(url.toString()));
    return res.ok ? await res.text() : "";
  } catch (e) { return ""; }
}

function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
