// X (Twitter) posting through the paid pay-per-use API (v2). Signs in with OAuth 1.0a for one fixed account: four values from the
// X Developer Console that never expire (API key + secret, access token + secret). The app needs "Read and write" permission.
//
// COST: X bills per request. A post costs $0.015, and $0.20 when it contains a link (most posts do), so keep the daily cap low.
// The connection check reads the account once every 6 hours (about $0.02 a month).
const config = require("../config");
const { PlatformError } = require("./errors");
const { request } = require("./http");
const oauth1 = require("./oauth1");

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // X's limit for a picture

const FIELDS = [["apiKey", "API key"], ["apiSecret", "API key secret"], ["accessToken", "Access token"], ["accessSecret", "Access token secret"]];

/** The four values travel as one encrypted string, because a channel stores a single token. */
const packCred = (c) => JSON.stringify({ apiKey: c.apiKey, apiSecret: c.apiSecret, accessToken: c.accessToken, accessSecret: c.accessSecret });
function unpackCred(token) {
  let c; try { c = JSON.parse(token); } catch { /* fall through */ }
  if (!c || FIELDS.some(([k]) => !c[k])) throw new PlatformError("The saved X login is incomplete. Connect the channel again.", { authFailed: true });
  return c;
}

function xError(res, what) {
  const d = res.data || {};
  const detail = d.detail || d.errors?.[0]?.message || d.error || d.title || res.text?.slice(0, 160) || "";
  const msg = detail ? `X ${what}: ${detail}` : `X ${what} failed (HTTP ${res.status})`;
  const code = res.status;
  if (code === 401) return new PlatformError(`X rejected the keys (${detail || "unauthorized"}). Check the four values, or generate the Access token again, then reconnect.`, { code, authFailed: true });
  if (code === 402) return new PlatformError("X says the account has no credits left. Buy credits in the X Developer Console (Billing); posts wait and go out once credits are back.", { code, retryAfter: 3600 });
  if (code === 403) {
    if (/duplicate/i.test(detail)) return new PlatformError(`X refused a duplicate post: ${detail}`, { code, permanent: true });
    // "client-not-enrolled": the keys are fine but the developer account has no active plan. With pay-per-use that means no credits bought yet.
    if (/attached to a project|not.?enrolled|enroll/i.test(detail)) return new PlatformError(`${msg}. The keys are accepted, but X has no active plan on this developer account. Open console.x.com, add credits (pay-per-use), make sure the app is inside a Project, then try again.`, { code, permanent: true });
    return new PlatformError(`${msg}. The app needs "Read and write" permission: in the Developer Console set it, then generate the Access token again and reconnect.`, { code, permanent: true });
  }
  if (code === 429) {
    const reset = parseInt(res.headers?.get?.("x-rate-limit-reset"), 10); // epoch seconds
    const wait = reset ? Math.max(60, reset - Math.floor(Date.now() / 1000)) : 900;
    return new PlatformError(`X rate limit reached: ${detail || "too many requests"}`, { code, retryAfter: Math.min(wait, 3600 * 3) });
  }
  if (code === 400 || code === 404 || code === 413 || code === 415 || code === 422) return new PlatformError(msg, { code, permanent: true });
  return new PlatformError(msg, { code }); // 5xx: temporary
}

const signed = (cred, method, url, extra = {}) => ({ authorization: oauth1.authorization(method, url, cred), ...extra });

async function whoAmI(cred) {
  const url = `${config.xApi}/2/users/me`;
  const r = await request(url, { headers: signed(cred, "GET", url) });
  if (!r.ok) throw xError(r, "account lookup");
  const u = r.data?.data;
  if (!u?.id) throw new PlatformError("X did not say which account these keys belong to.", {});
  return u; // { id, name, username }
}

async function connect(body) {
  const missing = FIELDS.filter(([k]) => !String(body?.[k] || "").trim()).map(([, label]) => label);
  if (missing.length) throw new PlatformError(`Fill in: ${missing.join(", ")}.`, { permanent: true });
  const cred = Object.fromEntries(FIELDS.map(([k]) => [k, String(body[k]).trim()]));
  const me = await whoAmI(cred);
  return { chatId: String(me.id), token: packCred(cred), accountName: `@${me.username}`, chatMeta: { username: me.username, name: me.name }, config: {} };
}

async function check(channel, token) {
  const me = await whoAmI(unpackCred(token)); // a dead login throws an authFailed error: the channel is marked "needs login"
  return { ok: true, status: "ok", accountName: `@${me.username}`, expiresAt: null, detail: `Signed in as @${me.username}. These keys do not expire. Each post is billed by X ($0.20 with a link).` };
}

async function uploadImage(cred, media) {
  if (media.bytes.length > MAX_IMAGE_BYTES) throw new PlatformError(`The picture is ${(media.bytes.length / 1e6).toFixed(1)} MB; X accepts up to 5 MB.`, { permanent: true });
  const form = () => { const f = new FormData(); f.append("media", new Blob([media.bytes], { type: media.mime }), "listing.jpg"); f.append("media_category", "tweet_image"); return f; };
  const v2 = `${config.xApi}/2/media/upload`;
  let r = await request(v2, { method: "POST", headers: signed(cred, "POST", v2), body: form(), timeoutMs: 90000 });
  if ([404, 405, 410].includes(r.status)) { // the v2 upload address is not available on this account: use the older one
    const v1 = `${config.xUploadApi}/1.1/media/upload.json`;
    r = await request(v1, { method: "POST", headers: signed(cred, "POST", v1), body: form(), timeoutMs: 90000 });
  }
  if (!r.ok) throw xError(r, "picture upload");
  const id = r.data?.data?.id || r.data?.media_id_string || (r.data?.media_id != null ? String(r.data.media_id) : null);
  if (!id) throw new PlatformError("X did not return a picture id.", {});
  return String(id);
}

async function publish({ channel, token, post, media }) {
  const cred = unpackCred(token);
  const mediaId = media ? await uploadImage(cred, media) : null;
  const url = `${config.xApi}/2/tweets`;
  const r = await request(url, { method: "POST", headers: signed(cred, "POST", url), json: { text: post.text, ...(mediaId ? { media: { media_ids: [mediaId] } } : {}) } });
  if (!r.ok) throw xError(r, "post");
  const id = r.data?.data?.id;
  if (!id) throw new PlatformError("X accepted the post but did not return its id.", {});
  let meta = {}; try { meta = channel.chat_meta ? JSON.parse(channel.chat_meta) : {}; } catch { /* none */ }
  return { externalId: String(id), url: `https://x.com/${meta.username || "i"}/status/${id}` };
}

module.exports = { id: "x", label: "X (Twitter)", media: { variant: "original" }, connect, check, publish, unpackCred, packCred };
