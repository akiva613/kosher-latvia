export async function onRequestGet(context) {
  const env = context.env || {};
  const url = new URL(context.request.url);

  if (url.searchParams.get("ping") === "1") {
    const rawToken = String(env.TELEGRAM_BOT_TOKEN || "");
    const token = rawToken.trim();
    const chatId = String(env.TELEGRAM_CHAT_ID || "").trim();
    const startsWithBot = token.toLowerCase().startsWith("bot");

    let telegramResult = null;
    let telegramError = null;
    let httpStatus = 200;

    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: "בדיקה מקלאודפלייר!" }),
      });
      httpStatus = res.status;
      const textRes = await res.text();
      try {
        telegramResult = JSON.parse(textRes);
      } catch {
        telegramResult = textRes;
      }
    } catch (err) {
      telegramError = err.message;
    }

    const payload = {
      ping: true,
      token_starts_with_bot: startsWithBot,
      telegram_http_status: httpStatus,
      telegram_response: telegramResult,
      telegram_error: telegramError
    };

    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }

  const status = {
    ok: true,
    bot_active: true,
    TELEGRAM_BOT_TOKEN: !!env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: !!env.TELEGRAM_CHAT_ID,
    GEMINI_API_KEY: !!env.GEMINI_API_KEY,
    GITHUB_TOKEN: !!env.GITHUB_TOKEN
  };
  return new Response(JSON.stringify(status, null, 2), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

export async function onRequestPost(context) {
  let update;
  try {
    update = await context.request.json();
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  try {
    await handleUpdate(update, context.env);
  } catch (err) {
    console.error("Unhandled error in handleUpdate:", err);
  }

  return new Response("OK", { status: 200 });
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
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text }),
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

async function handleUpdate(update, env) {
  const botToken = String(env?.TELEGRAM_BOT_TOKEN || "").trim();
  const allowedChatId = String(env?.TELEGRAM_CHAT_ID || "").trim();

  const msg = update?.message || update?.edited_message;
  if (!msg) return;

  const senderId = String(msg.from?.id || "");
  const chatId = String(msg.chat?.id || senderId);

  if (senderId !== allowedChatId) {
    await tgSend(botToken, chatId, "לא מורשה. המזהה שלך הוא: " + senderId);
    return;
  }

  const photos = msg.photo || [];
  const doc = msg.document;
  const isImageDoc = doc && String(doc.mime_type || "").toLowerCase().startsWith("image/");
  const hasImage = photos.length > 0 || isImageDoc;

  if (!text && !hasImage) return;

  if (text.startsWith("/start")) {
    await tgSend(botToken, chatId, "שלום! אני מחובר בזמן אמת לאתר הכשרות. שלח לי הוראה על מוצר (הוספה, עדכון, לא זמין או ארכיון) ואעדכן תוך שניות.");
    return;
  }

  let activeFileId = "";
  if (photos.length > 0) {
    activeFileId = photos[photos.length - 1].file_id;
  } else if (isImageDoc) {
    activeFileId = doc.file_id;
  }

  const isAdditionCommand = text.includes("הוסף") || text.includes("חדש") || text.includes("מוצר") || text.includes("עדכן") || text.includes("ארכיון");
  if (hasImage && (!text || !isAdditionCommand)) {
    if (env.KL_STATS && activeFileId) {
      await env.KL_STATS.put("tg:last_photo", activeFileId, { expirationTtl: 300 });
      await tgSend(botToken, chatId, "📸 התמונה נשמרה להודעה הבאה.");
      return;
    }
  }

  if (!hasImage && env.KL_STATS) {
    try {
      const storedLastPhoto = await env.KL_STATS.get("tg:last_photo");
      if (storedLastPhoto) {
        activeFileId = storedLastPhoto;
        await env.KL_STATS.delete("tg:last_photo");
      }
    } catch (e) {}
  }

  const text = (msg.text || msg.caption || "").trim();
  const photos = msg.photo || [];
  if (!text && photos.length === 0) return;

  if (text.startsWith("/start")) {
    await tgSend(botToken, chatId, "שלום! אני מחובר בזמן אמת לאתר הכשרות. שלח לי הוראה על מוצר (הוספה, עדכון, לא זמין או ארכיון) ואעדכן תוך שניות.");
    return;
  }

  // מיד כשמתקבלת הודעה מ-TELEGRAM_CHAT_ID, עוד לפני הפנייה לגיטהאב או לג'מיני, שלח מיד עם await הודעה לטלגרם
  await tgSend(botToken, chatId, "⏳ קיבלתי, מעבד את הבקשה...");

  try {
    const fileInfo = await ghGet("data.js", env.GITHUB_TOKEN);
    const rawJs = b64ToUtf8(fileInfo.content);
    const jsonStr = rawJs.split("=", 1)[0] ? rawJs.slice(rawJs.indexOf("=") + 1).trim().replace(/;$/, "") : "";
    const data = JSON.parse(jsonStr);
    const products = data.products || [];

    let photoBuf = null;
    let photoBuf = null;
    let fid = activeFileId;
    if (!fid && photos.length > 0) {
      fid = photos[photos.length - 1].file_id;
    }
    if (fid) {
      const fRes = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fid}`).then((r) => r.json());
      if (fRes.result?.file_path) {
        photoBuf = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fRes.result.file_path}`).then((r) => r.arrayBuffer());
      }
    }
    if (photos.length > 0) {
      const fid = photos[photos.length - 1].file_id;
      const fRes = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fid}`).then((r) => r.json());
      if (fRes.result?.file_path) {
        photoBuf = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fRes.result.file_path}`).then((r) => r.arrayBuffer());
      }
    }

    const existingList = products
      .filter((p) => !p.archivedAt)
      .map((p) => `${p.id} | ${p.brand || "-"} | ${p.he?.name || ""} | ${p.en?.name || ""}`)
      .join("\n");

    const cats = (data.categories || []).map((c) => c.id).join(", ");
    const syms = (data.symDefs || []).map((s) => s.key).join(", ");
    const stores = (data.stores || []).map((s) => s.name).join(", ");

    const prompt = `אתה עוזר עדכון מוצרים לאתר כשרות בלטביה.
הודעת המנהל בטלגרם: ${text}

רשימת המוצרים הקיימים כרגע באתר (חובה להשתמש במזהה המדויק כשמעדכנים/מעבירים לארכיון/מוחקים מוצר קיים!):
${existingList}

קטגוריות: ${cats}
סמלים: ${syms}
חנויות: ${stores}

החזר JSON תקין בלבד (בלי טקסט מסביב!) במבנה:
{
  "operations": [
    {
      "action": "add" | "update" | "archive" | "delete",
      "target_id": "p420 (חובה ב-update/archive/delete)",
      "patch": {
        "outOfStock": true/false
      },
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
2. אם המנהל ביקש להעביר ל"לא זמין" או "זמין" או לעדכן שדה במוצר קיים – השתמש ב-action="update", ב-target_id המדויק, ובשדה patch עם השינויים.
3. אם המנהל תיקן את עצמו באותה הודעה ("השאר את X והורד רק את Y") – בצע רק את הפעולה הסופית הנכונה.
4. בהוספת מוצר חדש (action="add"), מלא את כל שדות product ב-3 שפות, ואם יש תנאי מדינה/חותמת שים condApply=true.
5. הבוט אינו יודע לערוך תמונות או להסיר רקע: אם המשתמש ביקש להשתמש בתמונה שצירף, שמור אותה כפי שהיא וציין זאת בתשובה בעברית.`;

    const parts = [{ text: prompt }];
    if (photoBuf) {
      parts.push({ inline_data: { mime_type: "image/jpeg", data: bufToB64(photoBuf) } });
    }

    let parsed = null;
    for (const model of ["gemini-3.5-flash-lite", "gemini-3.8-flash"]) {
      const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.1, maxOutputTokens: 2000 } }),
    let parsed = null;
    let lastGeminiError = "";
    for (const model of ["gemini-3.5-flash-lite", "gemini-3.8-flash"]) {
      const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 2000,
            responseMimeType: "application/json"
          }
        }),
      });
      if (!gRes.ok) {
        const errText = await gRes.text();
        lastGeminiError = `HTTP ${gRes.status}: ${errText.slice(0, 300)}`;
        continue;
      }
      const gJson = await gRes.json();
      let rawTxt = gJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
      rawTxt = rawTxt.replace(/^```(?:json)?\s*|\s*```$/gm, "").trim();
      try {
        parsed = JSON.parse(rawTxt);
        break;
      } catch (parseErr) {
        lastGeminiError = `JSON Parse Error: ${parseErr.message} | Raw: ${rawTxt.slice(0, 200)}`;
      }
    }

    if (!parsed || !Array.isArray(parsed.operations) || parsed.operations.length === 0) {
      const errMsg = lastGeminiError ? `שגיאה מג'מיני: ${lastGeminiError.slice(0, 300)}` : "לא הצלחתי להבין את הפעולה מההודעה. נסה לנסח שוב בצורה קצרה וברורה.";
      await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, errMsg);
      return;
    }
      });
      if (!gRes.ok) continue;
      const gJson = await gRes.json();
      let rawTxt = gJson.candidates?.[0]?.content?.parts?.[0]?.text || "";
      rawTxt = rawTxt.replace(/^```(?:json)?\s*|\s*```$/gm, "").trim();
      try {
        parsed = JSON.parse(rawTxt);
        break;
      } catch {}
    }

    if (!parsed || !Array.isArray(parsed.operations) || parsed.operations.length === 0) {
      const errMsg = lastGeminiError ? `שגיאה מג'מיני: ${lastGeminiError.slice(0, 300)}` : "לא הצלחתי להבין את הפעולה מההודעה. נסה לנסח שוב בצורה קצרה וברורה.";
      await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, errMsg);
      return;
    }
    if (!parsed || !Array.isArray(parsed.operations) || parsed.operations.length === 0) {
      await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, "לא הצלחתי להבין את הפעולה מההודעה. נסה לנסח שוב בצורה קצרה וברורה.");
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
      if (op.action === "archive" && op.target_id) {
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
      } else if (op.action === "update" && op.target_id && op.patch) {
        const prod = products.find((p) => p.id === op.target_id);
        if (prod) {
          Object.assign(prod, op.patch);
          changed = true;
        }
      } else if (op.action === "add" && op.product) {
        maxNum += 1;
        const pid = `p${maxNum}`;
        const newProd = { id: pid, img: "", img2: "", imgIllustrative: false, review: [], ...op.product };
        if (photoBuf) {
          await ghPut(`img/p/${pid}.jpg`, bufToB64(photoBuf), `Telegram: photo for ${pid}`, env.GITHUB_TOKEN);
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
      await ghPut("data.js", utf8ToB64(outStr), "Telegram: instant update", env.GITHUB_TOKEN, fileInfo.sha);
      await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, `✅ ${parsed.reply_he || "האתר עודכן בהצלחה!"}`);
    } else {
      await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, "לא נמצא מוצר תואם לשינוי באתר.");
    }
  } catch (e) {
    await tgSend(env.TELEGRAM_BOT_TOKEN, chatId, `אירעה שגיאה בעדכון: ${e.message}`);
  }
    }
