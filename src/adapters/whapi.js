// Whapi.Cloud: the UNOFFICIAL way to post to a WhatsApp Channel. WhatsApp has no official posting API for Channels
// (the Business API only reaches individual people and small groups), so Whapi drives a real WhatsApp number linked to it
// like WhatsApp Web (Settings > Linked devices > QR code). This breaks WhatsApp's terms and the number can be banned.
// Everything provider-specific lives here, so another provider (or an official API, if Meta ever opens one) replaces this file only.
//
// Shape taken from Whapi's reference (gate.whapi.cloud): Bearer token; GET /health -> { status:{text}, user:{phone,name} };
// GET /newsletters -> { newsletters:[{ id:"1203...@newsletter", name, role, subscribers_count, invite_code }] };
// POST /messages/text { to, body }; POST /messages/image { to, media (URL or base64), caption } -> { sent, message:{ id } }.
const config = require("../config");
const { PlatformError } = require("./errors");
const { request } = require("./http");

const headers = (token) => ({ authorization: `Bearer ${token}`, accept: "application/json" });

function whapiError(res, what) {
  const e = res.data?.error;
  const msg = (typeof e === "string" ? e : e?.message) || res.data?.message || `Whapi ${what} failed (HTTP ${res.status})`;
  const code = res.status;
  if (code === 401) return new PlatformError(`Whapi rejected the token or the number is not linked: ${msg}. Open the channel in the Whapi dashboard and check it (scan the QR code again if needed).`, { code, authFailed: true });
  if (code === 402) return new PlatformError(`Whapi plan limit reached: ${msg}. Upgrade the Whapi plan.`, { code, permanent: true });
  if (code === 429) return new PlatformError(`WhatsApp is limiting this number (spam protection): ${msg}. Posting backs off for a while. Lower the daily cap and keep posts spread out.`, { code, retryAfter: parseInt(res.headers?.get?.("retry-after"), 10) || 3600 });
  if ([400, 403, 404, 413, 415, 422].includes(code)) return new PlatformError(msg, { code, permanent: true });
  return new PlatformError(msg, { code }); // 5xx: temporary
}

async function call(token, path, { method = "GET", json, what, timeoutMs } = {}) {
  const r = await request(`${config.whapiApi}${path}`, { method, headers: headers(token), json, timeoutMs });
  if (!r.ok || r.data?.sent === false) throw whapiError(r, what);
  return r.data || {};
}

/** { status: "AUTH" | "QR" | "LAUNCH" | ..., phone, name } of the linked number. AUTH means linked and ready. */
async function health(token) {
  const d = await call(token, "/health", { what: "status check" });
  return { status: d.status?.text || "UNKNOWN", phone: d.user?.phone || null, name: d.user?.name || d.user?.pushname || null };
}

const shape = (n) => ({ id: n.id, name: n.name || "(no name)", role: n.role || "subscriber", subscribers: n.subscribers_count ?? null, inviteCode: n.invite_code || null });

/** Channels the linked number owns, administers or follows. */
async function listChannels(token) {
  const d = await call(token, "/newsletters?count=500", { what: "channel list" });
  return (d.newsletters || []).map(shape);
}
async function getChannel(token, id) {
  return shape(await call(token, `/newsletters/${encodeURIComponent(id)}`, { what: "channel lookup" }));
}

const sentId = (d) => String(d.message?.id || d.sent_message?.id || ""); // the docs and the examples disagree on the field name
async function sendText(token, to, body) {
  return sentId(await call(token, "/messages/text", { method: "POST", json: { to, body }, what: "post" }));
}
async function sendImage(token, to, { bytes, mime = "image/jpeg" }, caption) {
  const media = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  return sentId(await call(token, "/messages/image", { method: "POST", json: { to, media, caption }, what: "image post", timeoutMs: 90000 }));
}

module.exports = { health, listChannels, getChannel, sendText, sendImage, whapiError };
