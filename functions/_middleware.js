// Password gate for the admin pages. Requires env.ADMIN_PASSWORD and env.ADMIN_SECRET.
// Cloudflare Pages serves clean URLs (/admin), so match both forms.
const PROTECTED = /^\/(admin|admin-local|admin-stats)(\.html)?$/;

function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sign(exp, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(exp)));
  return b64url(sig);
}

export async function validCookie(request, secret) {
  const c = request.headers.get("Cookie") || "";
  const m = c.match(/kl_admin=([^;]+)/);
  if (!m || !secret) return false;
  const [exp, sig] = decodeURIComponent(m[1]).split(".");
  if (!exp || !sig) return false;
  if (Number(exp) < Date.now()) return false;
  const want = await sign(exp, secret);
  return want === sig;
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  if (!PROTECTED.test(url.pathname)) return next();
  if (await validCookie(request, env.ADMIN_SECRET)) return next();
  return new Response(loginPage(), { status: 401, headers: { "content-type": "text/html; charset=utf-8" } });
}

function loginPage() {
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>כניסה לניהול</title>
<style>body{font:16px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f7f9}
form{background:#fff;padding:24px;border-radius:14px;border:1px solid #e3e6ea;width:min(92vw,340px)}
input{width:100%;padding:10px;border:1px solid #d7dbe0;border-radius:9px;font:inherit;margin:8px 0}
button{width:100%;padding:10px;border:0;border-radius:9px;background:#0f766e;color:#fff;font:inherit;cursor:pointer}
p{color:#b91c1c;font-size:14px;min-height:18px;margin:6px 0 0}</style></head>
<body><form id="f"><img src="/img/brand/quote.jpg" alt="ליקוטי שיחות" style="display:block;width:100%;max-width:420px;margin:0 auto 14px;border:1px solid #E7E6DE"><h2 style="margin:0 0 12px;font-size:17px;text-align:center;color:#263C35">כניסה למערכת הניהול</h2>
<input id="pw" type="password" placeholder="סיסמה" autocomplete="current-password">
<button type="submit">כניסה</button><p id="e"></p></form>
<script>
document.getElementById('f').onsubmit=async function(ev){ev.preventDefault();
 const r=await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:document.getElementById('pw').value})});
 if(r.ok){location.reload();}else{document.getElementById('e').textContent='סיסמה שגויה';}
};
</script></body></html>`;
}
