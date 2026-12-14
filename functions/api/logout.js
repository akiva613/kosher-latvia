export async function onRequestPost() {
  return new Response(JSON.stringify({ ok: true }), {
    headers: { "content-type": "application/json", "set-cookie": "kl_admin=; Path=/; Max-Age=0" },
  });
}
