import { sign } from "../_middleware.js";

export async function onRequestPost({ request, env }) {
  let pw = "";
  try { pw = (await request.json()).password || ""; } catch (e) {}
  if (!env.ADMIN_PASSWORD || pw !== env.ADMIN_PASSWORD) {
    return new Response(JSON.stringify({ ok: false }), { status: 401, headers: { "content-type": "application/json" } });
  }
  const exp = Date.now() + 7 * 24 * 3600 * 1000;
  const token = exp + "." + (await sign(exp, env.ADMIN_SECRET));
  return new Response(JSON.stringify({ ok: true }), {
    headers: {
      "content-type": "application/json",
      "set-cookie": `kl_admin=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`,
    },
  });
}
