// VK (VKontakte) community wall posting. A community access token (Manage community > API usage > Create key) never expires.
// Picture posts take three calls (get an upload address, upload, save) before wall.post.
const config = require("../config");
const { PlatformError } = require("./errors");
const { request } = require("./http");

// VK answers HTTP 200 with {error:{error_code,error_msg}}. Map the codes that matter to what the scheduler should do.
function vkError(e, what) {
  const code = Number(e.error_code), raw = e.error_msg || "unknown error", msg = `VK ${what}: ${raw}`;
  if ([5, 27, 28].includes(code)) return new PlatformError(`VK rejected the token (${raw}). Create a new community key and reconnect.`, { code, authFailed: true });
  if (code === 6) return new PlatformError(`VK: too many requests a second`, { code, retryAfter: 3 });
  if (code === 9 || code === 29) return new PlatformError(`VK limit reached: ${raw}`, { code, retryAfter: 3600 }); // flood control / method limit
  if (code === 14) return new PlatformError("VK asked for a captcha, which cannot be solved automatically. It will be tried again later; if it keeps happening, post less often.", { code, retryAfter: 1800 });
  if (code === 15 || code === 7) return new PlatformError(`${msg}. The community key needs these rights: manage community, photos, wall. Create a new key with them and reconnect.`, { code, permanent: true });
  if (code === 214) return new PlatformError(`${msg}. The community may not allow posts from this key, or its daily post limit was reached.`, { code, permanent: true });
  if (code === 17) return new PlatformError(`${msg}. VK wants the account owner to confirm an action in VK first.`, { code, permanent: true });
  if ([100, 113, 125, 18, 203, 21, 24, 150].includes(code)) return new PlatformError(msg, { code, permanent: true });
  return new PlatformError(msg, { code }); // 1, 10 and anything unknown: temporary
}

async function call(token, method, params = {}) {
  const r = await request(`${config.vkApi}/method/${method}`, { method: "POST", form: { ...params, v: config.vkVersion, access_token: token } });
  if (r.data?.error) throw vkError(r.data.error, method);
  if (!r.ok || !r.data || r.data.response === undefined) throw new PlatformError(`VK ${method} failed (HTTP ${r.status})`, { code: r.status }); // temporary
  return r.data.response;
}

/** Accepts 123, -123, club123, public123 or event123 and returns the digits. */
const parseGroupId = (v) => { const m = String(v ?? "").trim().match(/^(?:-|club|public|event)?(\d{1,15})$/i); return m ? m[1] : null; };

async function lookup(token, groupId) {
  const res = await call(token, "groups.getById", { group_ids: groupId, fields: "screen_name,can_post,is_admin" });
  const g = (Array.isArray(res) ? res : res?.groups || [])[0]; // the response shape changed between API versions
  if (!g) throw new PlatformError(`VK found no community with the id ${groupId}.`, { permanent: true });
  return g;
}

async function connect({ accessToken, groupId }) {
  if (!accessToken) throw new PlatformError("Paste the VK community access token.", { permanent: true });
  const id = parseGroupId(groupId);
  if (!id) throw new PlatformError("Enter the community's numeric id (the number in vk.com/club123456789, or in the community's Manage > Settings).", { permanent: true });
  const g = await lookup(accessToken, id);
  if (g.can_post === 0) throw new PlatformError(`This key cannot post on the "${g.name}" wall. Check the community's wall settings and the key's rights.`, { permanent: true });
  if (g.is_admin === 0) throw new PlatformError(`The login behind this key is not an administrator of "${g.name}".`, { permanent: true });
  return { chatId: String(g.id), token: accessToken, accountName: g.name, chatMeta: { name: g.name, screenName: g.screen_name || null }, config: {} };
}

async function check(channel, token) {
  const g = await lookup(token, channel.chat_id); // a dead token throws an authFailed error: the channel is marked "needs login"
  if (g.can_post === 0) return { ok: false, status: "needs_reauth", accountName: g.name, expiresAt: null, detail: `This key can no longer post on the "${g.name}" wall.` };
  return { ok: true, status: "ok", accountName: g.name, expiresAt: null, detail: "Community key active. Community keys do not expire." };
}

async function uploadPhoto(token, groupId, media) {
  const srv = await call(token, "photos.getWallUploadServer", { group_id: groupId });
  if (!srv?.upload_url) throw new PlatformError("VK did not return an upload address.", {});
  const f = new FormData(); f.append("photo", new Blob([media.bytes], { type: media.mime }), "listing.jpg");
  const up = await request(srv.upload_url, { method: "POST", body: f, timeoutMs: 90000 });
  if (!up.ok || !up.data) throw new PlatformError(`VK picture upload failed (HTTP ${up.status})`, { code: up.status });
  if (up.data.error) throw new PlatformError(`VK picture upload: ${up.data.error}`, { permanent: true });
  if (!up.data.photo || up.data.photo === "[]" || !up.data.server || !up.data.hash) throw new PlatformError("VK did not accept the picture.", { permanent: true });
  const saved = await call(token, "photos.saveWallPhoto", { group_id: groupId, server: up.data.server, photo: up.data.photo, hash: up.data.hash });
  const p = Array.isArray(saved) ? saved[0] : null;
  if (!p?.id || p.owner_id === undefined) throw new PlatformError("VK did not return the saved picture.", {});
  return `photo${p.owner_id}_${p.id}`;
}

async function publish({ channel, token, post, media }) {
  const gid = channel.chat_id;
  const attachments = media ? await uploadPhoto(token, gid, media) : null;
  const res = await call(token, "wall.post", { owner_id: `-${gid}`, from_group: 1, message: post.text, ...(attachments ? { attachments } : {}) });
  const id = res?.post_id;
  if (!id) throw new PlatformError("VK accepted the post but did not return its id.", {});
  return { externalId: String(id), url: `https://vk.com/wall-${gid}_${id}` };
}

module.exports = { id: "vk", label: "VK", media: { variant: "original" }, connect, check, publish, parseGroupId };
