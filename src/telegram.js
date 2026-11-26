// Minimal Telegram Bot API client (global fetch, no dependency).
const { PlatformError } = require("./adapters/errors");
class TelegramError extends PlatformError {
  constructor(code, description, retryAfter) {
    // 401/403/404 won't fix themselves on retry (bad token, kicked bot, wrong chat) except 400s about the *photo*,
    // which sendPost handles by falling back to text. 401 means the token itself is dead.
    super(description, { code, retryAfter: retryAfter || 0, permanent: [401, 403, 404].includes(code), authFailed: code === 401 });
    this.name = "TelegramError";
  }
}

async function call(token, method, body) {
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new TelegramError(0, `network: ${e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new TelegramError(data.error_code || res.status, data.description || "unknown error", data.parameters?.retry_after);
  return data.result;
}

const getMe = (token) => call(token, "getMe");
const getChat = (token, chatId) => call(token, "getChat", { chat_id: chatId });

function keyboard(buttons) {
  return buttons?.length ? { inline_keyboard: [buttons.map((b) => ({ text: b.text, url: b.url }))] } : undefined;
}

const PHOTO_PROBLEM = /photo|image|wrong type|failed to get http url|wrong file identifier|dimensions|PHOTO_/i;

/** Sends a rendered post. Tries a photo first; if Telegram can't use the image, falls back to text + link preview. */
async function sendPost(token, chatId, rendered, listingUrl) {
  const reply_markup = keyboard(rendered.buttons);
  if (rendered.imageUrl) {
    try {
      return await call(token, "sendPhoto", {
        chat_id: chatId, photo: rendered.imageUrl, caption: rendered.html, parse_mode: "HTML", reply_markup,
      });
    } catch (e) {
      if (!(e.code === 400 && PHOTO_PROBLEM.test(e.message))) throw e;
      // fall through to text
    }
  }
  return call(token, "sendMessage", {
    chat_id: chatId,
    text: rendered.html,
    parse_mode: "HTML",
    reply_markup,
    link_preview_options: listingUrl ? { url: rendered.imageUrl || listingUrl, prefer_large_media: true, show_above_text: true } : { is_disabled: true },
  });
}

function messageUrl(chat, chatId, messageId) {
  if (chat?.username) return `https://t.me/${chat.username}/${messageId}`;
  const id = String(chatId);
  if (id.startsWith("-100")) return `https://t.me/c/${id.slice(4)}/${messageId}`;
  if (id.startsWith("@")) return `https://t.me/${id.slice(1)}/${messageId}`;
  return null;
}

module.exports = { TelegramError, call, getMe, getChat, sendPost, messageUrl };
