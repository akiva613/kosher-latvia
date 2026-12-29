export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env.TELEGRAM_CHAT_ID || "").trim();
  const geminiKey = String(env.GEMINI_API_KEY || "").trim();
  const ghToken = String(env.GH_TOKEN || env.GITHUB_TOKEN || "").trim();

  if (url.searchParams.get("ping") === "1") {
    let status = 0;
    let tgResp = null;
    let tgErr = null;
    try {
      const r = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: "בדיקה מקלאודפלייר!" }),
      });
      status = r.status;
      tgResp = await r.json();
    } catch (e) {
      tgErr = e?.message || String(e);
    }
    return jsonRes({
      ping: true,
      token_starts_with_bot: botToken.toLowerCase().startsWith("bot"),
      telegram_http_status: status,
      telegram_response: tgResp,
      telegram_error: tgErr,
    });
  }

  return jsonRes({
    ok: true,
    bot_active: true,
    TELEGRAM_BOT_TOKEN: Boolean(botToken),
    TELEGRAM_CHAT_ID: Boolean(chatId),
    GEMINI_API_KEY: Boolean(geminiKey),
    GITHUB_TOKEN: Boolean(ghToken),
  });
}

export async function onRequestPost({ request, env }) {
  const botTok = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const auditTok = String(request.headers.get("x-audit-token") || "").trim();
  if (auditTok && botTok && auditTok === botTok) {
    try {
      const body = await request.json();
      if (env.KL_STATS && body && body.proposals) {
        await env.KL_STATS.put("audit:pending", JSON.stringify(body.proposals), { expirationTtl: 604800 });
        return jsonRes({ ok: true, saved: Object.keys(body.proposals).length });
      }
      return jsonRes({ ok: false, error: "missing KL_STATS or proposals" }, 400);
    } catch (e) {
      return jsonRes({ ok: false, error: e?.message || "bad json" }, 400);
    }
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }
  if (update?.callback_query) {
    await handleCallback(update.callback_query, env);
    return new Response("OK", { status: 200 });
  }
  await handleUpdate(update, env);
  return new Response("OK", { status: 200 });
}

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function b64ToUtf8(b64) {
  const bin = atob(b64.replace(/\n/g, ""));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8").decode(bytes);
}

function utf8ToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function tgSend(token, chatId, text) {
  if (!token || !chatId) return;
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

async function tgEdit(token, chatId, messageId, text) {
  if (!token || !chatId || !messageId) return;
  await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      reply_markup: { inline_keyboard: [] },
    }),
  });
}

async function tgAnswerCb(token, cbId, text) {
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: cbId, text }),
  });
}

async function ghGet(path, ghToken) {
  const r = await fetch(`https://api.github.com/repos/akiva613/kosher-latvia/contents/${path}`, {
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "kosher-latvia-bot",
    },
  });
  if (!r.ok) throw new Error(`GitHub GET ${path}: ${r.status}`);
  return r.json();
}

async function ghPut(path, b64Content, message, ghToken, sha = null) {
  const body = { message, content: b64Content, branch: "main" };
  if (sha) body.sha = sha;
  const r = await fetch(`https://api.github.com/repos/akiva613/kosher-latvia/contents/${path}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "kosher-latvia-bot",
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`GitHub PUT ${path}: ${r.status}`);
  return r.json();
}

function escapeRx(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function tryDirectFallback(text, data) {
  const active = (data.products || []).filter((p) => !p.archivedAt);
  const low = text.toLowerCase();

  let matchedProds = [];
  const idMatch = text.match(/\bp\d{1,5}\b/i);
  if (idMatch) {
    const found = active.find((p) => p.id.toLowerCase() === idMatch[0].toLowerCase());
    if (found) matchedProds = [found];
  }

  if (matchedProds.length === 0) {
    matchedProds = active.filter((p) => {
      const b = (p.brand || "").trim();
      const he = (p.he?.name || "").trim();
      const en = (p.en?.name || "").trim();
      const bOk = b.length >= 3 && new RegExp(`(?:^|[^a-z0-9])${escapeRx(b.toLowerCase())}(?:$|[^a-z0-9])`, "i").test(low);
      const heOk = he.length >= 4 && text.includes(he);
      const enOk = en.length >= 4 && new RegExp(`(?:^|[^a-z0-9])${escapeRx(en.toLowerCase())}(?:$|[^a-z0-9])`, "i").test(low);
      return bOk || heOk || enOk;
    });
  }

  if (matchedProds.length !== 1) return null;
  const prod = matchedProds[0];

  const storeNames = (data.stores || []).map((s) => s.name).filter(Boolean);
  for (const extra of ["SuperAlko", "Latvijas Balzams", "Premium Dzērieni", "Eirovīns", "Liviko", "Drinks & Drinks"]) {
    if (!storeNames.includes(extra)) storeNames.push(extra);
  }
  const matchedStores = storeNames.filter((st) =>
    new RegExp(`(?:^|[\\s\\u0590-\\u05FF\\-.,])${escapeRx(st.toLowerCase())}(?:$|[\\s\\-.,!])`, "i").test(low)
  );

  if (matchedStores.length > 0 && /נמכר|להוסיף|הוסף|תוסיף|גם ב|ב-|חנות/.test(text)) {
    const cur = [...(prod.stores || [])];
    const curLow = new Set(cur.map((s) => s.toLowerCase()));
    const added = [];
    for (const st of matchedStores) {
      if (!curLow.has(st.toLowerCase())) {
        cur.push(st);
        curLow.add(st.toLowerCase());
        added.push(st);
      }
    }
    return {
      operations: [{ action: "update", target_id: prod.id, patch: { stores: cur } }],
      reply_he: added.length
        ? `הוספתי את ${added.join(", ")} למוצר ${prod.he?.name || prod.brand} [${prod.id}].`
        : `המוצר ${prod.he?.name || prod.brand} [${prod.id}] כבר מסומן בחנויות אלו.`,
    };
  }

  if (/לא זמין|אזל/.test(text)) {
    return {
      operations: [{ action: "update", target_id: prod.id, patch: { outOfStock: true } }],
      reply_he: `המוצר ${prod.he?.name || prod.brand} [${prod.id}] סומן כלא זמין.`,
    };
  }

  if (/ארכיון/.test(text)) {
    return {
      operations: [{ action: "archive", target_id: prod.id }],
      reply_he: `המוצר ${prod.he?.name || prod.brand} [${prod.id}] הועבר לארכיון.`,
    };
  }

  return null;
}

async function handleAuditApproval(text, chatId, env) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const ghToken = String(env.GH_TOKEN || env.GITHUB_TOKEN || "").trim();

  if (/^(בטל|אל תאשר|מחק דוח)$/.test(text)) {
    if (env.KL_STATS) await env.KL_STATS.delete("audit:pending");
    await tgSend(botToken, chatId, "👍 הדוח בוטל, לא בוצעו שינויים באתר.");
    return true;
  }

  const m = text.match(/^(?:אשר|לאשר)\s+(.+)$/);
  if (!m) return false;

  if (!env.KL_STATS) {
    await tgSend(botToken, chatId, "שגיאה: חסר חיבור KL_STATS לשמירת הצעות דוח.");
    return true;
  }

  const rawPending = await env.KL_STATS.get("audit:pending");
  if (!rawPending) {
    await tgSend(botToken, chatId, "אין כרגע הצעות דוח שמחכות לאישור.");
    return true;
  }

  const proposals = JSON.parse(rawPending);
  const arg = m[1].trim();
  const keys = /הכל|הכול/.test(arg)
    ? Object.keys(proposals)
    : (arg.match(/\d+/g) || []).filter((k) => proposals[k]);

  if (keys.length === 0) {
    await tgSend(botToken, chatId, "לא נמצאו מספרים תואמים מהדוח. כתוב למשל: אשר 1 3");
    return true;
  }

  await tgSend(botToken, chatId, `⏳ מיישם ${keys.length} תיקונים שאישרת...`);
  const fileInfo = await ghGet("data.js", ghToken);
  const rawJs = b64ToUtf8(fileInfo.content);
  const eqIdx = rawJs.indexOf("=");
  const data = JSON.parse(rawJs.slice(eqIdx + 1).trim().replace(/;$/, ""));
  const byId = new Map((data.products || []).map((p) => [p.id, p]));

  const applied = [];
  for (const k of keys) {
    const prop = proposals[k];
    if (!prop || !prop.pid || !prop.patch) continue;
    const prod = byId.get(prop.pid);
    if (!prod) continue;
    for (const [fld, val] of Object.entries(prop.patch)) {
      if (fld === "he" || fld === "en" || fld === "ru") {
        prod[fld] = { ...(prod[fld] || {}), ...val };
      } else {
        prod[fld] = val;
      }
    }
    applied.push(`#${k} (${prop.pid})`);
    delete proposals[k];
  }

  if (applied.length > 0) {
    data.updated = new Date().toISOString().slice(0, 10);
    const outStr = "window.KOSHER_DATA = " + JSON.stringify(data) + ";";
    await ghPut("data.js", utf8ToB64(outStr), `Audit approved: ${applied.join(", ")}`, ghToken, fileInfo.sha);
    await env.KL_STATS.put("site:data", outStr, { expirationTtl: 180 });
    await env.KL_STATS.put("audit:pending", JSON.stringify(proposals), { expirationTtl: 604800 });
    await tgSend(botToken, chatId, `✅ בוצעו התיקונים שאישרת: ${applied.join(", ")}`);
  } else {
    await tgSend(botToken, chatId, "לא נמצאו תיקונים ישומיים במספרים שצוינו.");
  }
  return true;
}

async function handleCallback(cb, env) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const allowedChatId = String(env.TELEGRAM_CHAT_ID || "").trim();
  const ghToken = String(env.GH_TOKEN || env.GITHUB_TOKEN || "").trim();
  if (!botToken || !cb) return;

  const senderId = String(cb.from?.id || "").trim();
  const chatId = String(cb.message?.chat?.id || "").trim();
  const msgId = cb.message?.message_id;
  const origText = cb.message?.text || "";

  if (!allowedChatId || senderId !== allowedChatId) {
    await tgAnswerCb(botToken, cb.id, "לא מורשה");
    return;
  }

  const parts = String(cb.data || "").split("|");
  const cmd = parts[0];

  if (cmd === "keep") {
    await tgAnswerCb(botToken, cb.id, "נשמר ללא שינוי");
    await tgEdit(botToken, chatId, msgId, `${origText}\n\n✅ החלטתך: נשאר באתר ללא שינוי.`);
    return;
  }

  if (cmd === "rm_store" && parts[1] && parts[2]) {
    const pid = parts[1];
    const storeName = parts[2];
    await tgAnswerCb(botToken, cb.id, "מעדכן הסרה באתר...");
    try {
      const fileInfo = await ghGet("data.js", ghToken);
      const rawJs = b64ToUtf8(fileInfo.content);
      const eqIdx = rawJs.indexOf("=");
      const data = JSON.parse(rawJs.slice(eqIdx + 1).trim().replace(/;$/, ""));
      const prod = (data.products || []).find((p) => p.id === pid);
      if (!prod) {
        await tgEdit(botToken, chatId, msgId, `${origText}\n\n❌ מוצר ${pid} לא נמצא.`);
        return;
      }
      prod.stores = (prod.stores || []).filter((s) => s.toLowerCase() !== storeName.toLowerCase());
      data.updated = new Date().toISOString().slice(0, 10);
      const outStr = "window.KOSHER_DATA = " + JSON.stringify(data) + ";";
      await ghPut("data.js", utf8ToB64(outStr), `Telegram button: remove ${storeName} from ${pid}`, ghToken, fileInfo.sha);
      if (env.KL_STATS) {
        try {
          await env.KL_STATS.put("site:data", outStr, { expirationTtl: 180 });
        } catch {}
      }
      await tgEdit(botToken, chatId, msgId, `${origText}\n\n🗑️ בוצע: ${storeName} הוסר ממוצר ${pid}.`);
    } catch (e) {
      await tgSend(botToken, chatId, `❌ שגיאה בביצוע הפעולה: ${e?.message || String(e)}`);
    }
    return;
  }
  await tgAnswerCb(botToken, cb.id, "פעולה לא מוכרת");
}

async function handleUpdate(update, env) {
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const allowedChatId = String(env.TELEGRAM_CHAT_ID || "").trim();
  const geminiKey = String(env.GEMINI_API_KEY || "").trim();
  const ghToken = String(env.GH_TOKEN || env.GITHUB_TOKEN || "").trim();

  const msg = update?.message || update?.edited_message;
  if (!msg || !botToken) return;

  const senderId = String(msg.from?.id || "").trim();
  const chatId = String(msg.chat?.id || "").trim();

  if (!allowedChatId || senderId !== allowedChatId) {
    await tgSend(botToken, chatId, `לא מורשה. המזהה שלך הוא: ${senderId}`);
    return;
  }

  const text = (msg.text || msg.caption || "").trim();
  const photos = msg.photo || [];
  const docImg = msg.document && String(msg.document.mime_type || "").startsWith("image/") ? msg.document : null;
  const currentFileId = photos.length > 0 ? photos[photos.length - 1].file_id : (docImg ? docImg.file_id : "");

  if (!text && !currentFileId) return;

  if (text.startsWith("/start")) {
    await tgSend(botToken, chatId, "שלום! אני מחובר בזמן אמת לאתר הכשרות. שלח לי הוראה על מוצר או 'אשר 1 2' על דוח תיקונים.");
    return;
  }

  if (text && !currentFileId) {
    try {
      if (await handleAuditApproval(text, chatId, env)) return;
    } catch (e) {
      await tgSend(botToken, chatId, `❌ שגיאה ביישום אישור דוח: ${e?.message || String(e)}`);
      return;
    }
  }

  if (!text && currentFileId) {
    if (env.KL_STATS) {
      await env.KL_STATS.put("tg:last_photo", currentFileId, { expirationTtl: 300 });
      await tgSend(botToken, chatId, "🖼️ קיבלתי את התמונה (שמורה ל-5 דקות). שלח עכשיו את ההודעה עם פרטי המוצר.");
    } else {
      await tgSend(botToken, chatId, "כדי להוסיף מוצר עם תמונה, שלח את התמונה עם הטקסט באותה הודעה.");
    }
    return;
  }

  await tgSend(botToken, chatId, "⏳ קיבלתי, מעבד את הבקשה...");

  try {
    let fileIdToUse = currentFileId;
    let usedSavedPhoto = false;
    if (!fileIdToUse && env.KL_STATS) {
      const savedId = await env.KL_STATS.get("tg:last_photo");
      if (savedId) {
        fileIdToUse = savedId;
        usedSavedPhoto = true;
      }
    }

    let photoBuf = null;
    if (fileIdToUse) {
      const fRes = await fetch(`https://api.telegram.org/bot${botToken}/getFile?file_id=${fileIdToUse}`).then((r) => r.json());
      if (fRes.result?.file_path) {
        photoBuf = await fetch(`https://api.telegram.org/file/bot${botToken}/${fRes.result.file_path}`).then((r) => r.arrayBuffer());
      }
      if (usedSavedPhoto && env.KL_STATS) {
        await env.KL_STATS.delete("tg:last_photo");
      }
    }

    const fileInfo = await ghGet("data.js", ghToken);
    const rawJs = b64ToUtf8(fileInfo.content);
    const eqIdx = rawJs.indexOf("=");
    const jsonStr = eqIdx >= 0 ? rawJs.slice(eqIdx + 1).trim().replace(/;$/, "") : "";
    const data = JSON.parse(jsonStr);
    const products = data.products || [];

    const existingList = products
      .filter((p) => !p.archivedAt)
      .map((p) => `${p.id} | ${p.brand || "-"} | ${p.he?.name || ""} | ${p.en?.name || ""}`)
      .join("\n");

    const cats = (data.categories || []).map((c) => c.id).join(", ");
    const syms = (data.symDefs || []).map((s) => s.key).join(", ");
    const stores = (data.stores || []).map((s) => s.name).join(", ");

    const prompt = `אתה עוזר עדכון מוצרים לאתר כשרות בלטביה.
הודעת המנהל בטלגרם: ${text}

רשימת המוצרים הקיימים כרגע באתר (חובה להשתמש במזהה המדויק כשמעדכנים/מעבירים לארכיון/מוחקים מוצר קיים):
${existingList}

קטגוריות: ${cats}
סמלים: ${syms}
חנויות: ${stores}

החזר JSON תקין במבנה:
{
  "operations": [
    {
      "action": "add",
      "target_id": "",
      "photo_mode": "add",
      "patch": {},
      "product": {
        "cat": "sweets",
        "brand": "",
        "symbols": [],
        "notMehadrin": false,
        "outOfStock": false,
        "natural": false,
        "stores": [],
        "condApply": false,
        "he": {"name": "", "details": ""},
        "en": {"name": "", "details": ""},
        "ru": {"name": "", "details": ""},
        "searchKeywords": []
      }
    }
  ],
  "reply_he": "סיכום קצר וברור בעברית מה בוצע"
}

כללים:
1. אם המנהל ביקש להעביר לארכיון / להוריד מדף הבית מוצר קיים – השתמש ב-action="archive" וב-target_id המדויק מהרשימה.
2. אם המנהל ביקש לעדכן מוצר קיים (כמו להוסיף תמונה, להחליף תמונה, לא זמין/זמין, או חנויות) – השתמש ב-action="update" וב-target_id המדויק. אם המנהל ביקש להוסיף תמונה נוספת כתוב photo_mode="add", ואם ביקש להחליף את התמונה הראשית כתוב photo_mode="replace".
3. אם המנהל תיקן את עצמו באותה הודעה – בצע רק את הפעולה הסופית הנכונה.
4. בהוספת מוצר חדש (action="add"), מלא את כל שדות product ב-3 שפות. אם יש למוצר מותג או סמל כשרות, חובה לשים natural=false. אם יש תנאי מדינה/חותמת שים condApply=true.
5. הערה חשובה: הבוט אינו יכול לערוך תמונות או להסיר רקע. אם צורפה תמונה, היא נשמרת כפי שהיא ויש לציין זאת בקצרה ב-reply_he אם המנהל ביקש עריכת תמונה.
6. לעולם אל תכניס סוגריים (...) בשדה brand!
7. אל תיצור שדה card (טקסט קצר מתחת למוצר) אלא אם המנהל ביקש במפורש טקסט קצר מתחת לכרטיס; עבור condApply=true השתמש רק ב-details כדי שיוצג רק "ⓘ כפוף לפרטים".`;

    const parts = [{ text: prompt }];
    if (photoBuf) {
      parts.push({ inline_data: { mime_type: "image/jpeg", data: bufToB64(photoBuf) } });
    }

    let parsed = null;
    const errs = [];
    const attempts = [
      { model: "gemini-3.5-flash-lite", waitMs: 0 },
      { model: "gemini-3.5-flash-lite", waitMs: 2500 },
      { model: "gemini-3.8-flash", waitMs: 1500 },
    ];
    for (const att of attempts) {
      if (att.waitMs > 0) await new Promise((r) => setTimeout(r, att.waitMs));
      const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${att.model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 2000,
            responseMimeType: "application/json",
          },
        }),
      });
      if (!gRes.ok) {
        const errBody = await gRes.text();
        errs.push(`${att.model} (${gRes.status}): ${errBody.slice(0, 140)}`);
        continue;
      }
      const gJson = await gRes.json();
      let rawTxt = gJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
      rawTxt = rawTxt.replace(/^```(?:json)?\s*|\s*```$/gm, "").trim();
      try {
        parsed = JSON.parse(rawTxt);
        break;
      } catch (e) {
        errs.push(`${att.model} JSON: ${e.message}`);
      }
    }

    if (!parsed && !photoBuf) {
      parsed = tryDirectFallback(text, data);
    }

    if (!parsed || !Array.isArray(parsed.operations) || parsed.operations.length === 0) {
      await tgSend(botToken, chatId, `❌ לא הצלחתי לפענח את הפעולה מג'מיני.\n${errs.join("\n")}`);
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    let maxNum = 700;
    for (const p of products) {
      const m = String(p.id || "").match(/^p(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }

    let changed = false;
    for (const op of parsed.operations) {
      if (op.action === "archive" &&
op.target_id) {
        const prod = products.find((p) => p.id === op.target_id);
        if (prod) {
          prod.archivedAt = today;
          prod.archivedReason = "telegram";
          changed = true;
        }
      } else if (op.action === "delete" && op.target_id) {
        const idx = products.findIndex((p) => p.id === op.target_id);
        if (idx !== -1) {
          products.splice(idx, 1);
          changed = true;
        }
      } else if (op.action === "update" && op.target_id) {
        const prod = products.find((p) => p.id === op.target_id);
        if (prod) {
          if (op.patch && typeof op.patch === "object") {
            const safePatch = { ...op.patch };
            if (photoBuf) {
              delete safePatch.img;
              delete safePatch.img2;
              delete safePatch.imgs;
            }
            Object.assign(prod, safePatch);
            if (Object.keys(safePatch).length > 0) changed = true;
          }
          if (photoBuf) {
            const stamp = Date.now().toString().slice(-5);
            if (op.photo_mode === "replace" || !prod.img) {
              const imgPath = `img/p/${prod.id}-${stamp}.jpg`;
              await ghPut(imgPath, bufToB64(photoBuf), `Telegram: photo for ${prod.id}`, ghToken);
              prod.img = imgPath;
              prod.imgSrc = "telegram";
              prod.imgIllustrative = false;
            } else {
              const imgPath = `img/p/${prod.id}-g${stamp}.jpg`;
              await ghPut(imgPath, bufToB64(photoBuf), `Telegram: extra photo for ${prod.id}`, ghToken);
              if (!prod.img2 && (!Array.isArray(prod.imgs) || prod.imgs.length === 0)) {
                prod.img2 = imgPath;
              } else {
                const list = Array.isArray(prod.imgs) ? [...prod.imgs] : [];
                if (prod.img2 && !list.includes(prod.img2)) list.push(prod.img2);
                list.push(imgPath);
                prod.imgs = list;
                prod.img2 = "";
              }
            }
            changed = true;
          }
        }
      } else if (op.action === "add" && op.product) {
        maxNum += 1;
        const pid = `p${maxNum}`;
        if (op.product.brand) op.product.brand = String(op.product.brand).replace(/\s*\([^)]*\)/g, "").trim();
        const newProd = { id: pid, img: "", img2: "", imgIllustrative: false, review: [], ...op.product };
        if (photoBuf) {
          await ghPut(`img/p/${pid}.jpg`, bufToB64(photoBuf), `Telegram: photo for ${pid}`, ghToken);
          newProd.img = `img/p/${pid}.jpg`;
          newProd.imgSrc = "telegram";
        }
        products.unshift(newProd);
        changed = true;
      }
    }

    if (changed) {
      data.updated = today;
      const outStr = "window.KOSHER_DATA = " + JSON.stringify(data) + ";";
      await ghPut("data.js", utf8ToB64(outStr), "Telegram: instant update", ghToken, fileInfo.sha);
      if (env.KL_STATS) {
        try {
          await env.KL_STATS.put("site:data", outStr, { expirationTtl: 180 });
        } catch {}
      }
      await tgSend(botToken, chatId, `✅ ${parsed.reply_he || "האתר עודכן בהצלחה!"}`);
    } else {
      await tgSend(botToken, chatId, "לא נמצא מוצר תואם לשינוי באתר.");
    }
  } catch (e) {
    await tgSend(botToken, chatId, `❌ אירעה שגיאה בעדכון: ${e?.message || String(e)}`);
  }
}
