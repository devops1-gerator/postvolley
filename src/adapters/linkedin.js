// LinkedIn posting (Posts API + Images API). Posts as a member (scope w_member_social) or as a company page
// (scope w_organization_social, needs the Community Management API approved and an admin role on the page).
const config = require("../config");
const { PlatformError } = require("./errors");
const { request } = require("./http");

const headers = (token, extra = {}) => ({ authorization: `Bearer ${token}`, "linkedin-version": config.linkedinVersion, "x-restli-protocol-version": "2.0.0", ...extra });

function liError(res, what) {
  const msg = res.data?.message || res.data?.error_description || `LinkedIn ${what} failed (HTTP ${res.status})`;
  const code = res.status;
  if (code === 401) return new PlatformError(`LinkedIn rejected the token: ${msg}. Reconnect the account.`, { code, authFailed: true });
  if (code === 403) return new PlatformError(`LinkedIn denied permission: ${msg}. Posting as a company page needs w_organization_social, an admin role on the page and the Community Management API approved.`, { code, permanent: true });
  if (code === 429) return new PlatformError(`LinkedIn rate limit reached: ${msg}`, { code, retryAfter: parseInt(res.headers?.get?.("retry-after"), 10) || 3600 });
  if (code === 400 || code === 422 || code === 404) return new PlatformError(msg, { code, permanent: true });
  return new PlatformError(msg, { code }); // 409 / 5xx: temporary
}

// ---- "little" text format: these characters are reserved and must be escaped with a backslash. Hashtags become {hashtag|\#|Tag}.
const RESERVED = /[|{}@[\]()<>#\\*_~]/g;
const escapeLittle = (t) => t.replace(RESERVED, (c) => "\\" + c);
function toLittle(text) {
  let out = "", last = 0;
  for (const m of text.matchAll(/(^|\s)#([\p{L}\p{N}_]+)/gu)) {
    out += escapeLittle(text.slice(last, m.index)) + m[1] + `{hashtag|\\#|${m[2]}}`;
    last = m.index + m[0].length;
  }
  return out + escapeLittle(text.slice(last));
}

async function introspect(token) {
  if (!config.linkedinClientId || !config.linkedinClientSecret) return { known: false };
  const r = await request(`${config.linkedinAuth}/oauth/v2/introspectToken`, { method: "POST", form: { client_id: config.linkedinClientId, client_secret: config.linkedinClientSecret, token } });
  if (!r.ok) return { known: false };
  return { known: true, active: !!r.data?.active, expiresAt: r.data?.expires_at ? new Date(r.data.expires_at * 1000).toISOString() : null, scopes: String(r.data?.scope || "").split(/[ ,]+/).filter(Boolean) };
}

async function whoAmI(token) {
  const r = await request(`${config.linkedinApi}/v2/userinfo`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw liError(r, "profile lookup");
  return r.data; // { sub, name, ... }
}

async function connect({ accessToken, authorType = "person", organizationId, personId }) {
  if (!accessToken) throw new PlatformError("Paste the LinkedIn access token.", { permanent: true });
  let urn, name;
  if (authorType === "organization") {
    if (!/^\d+$/.test(String(organizationId || ""))) throw new PlatformError("Enter the company page's numeric id (the number in its admin URL).", { permanent: true });
    urn = `urn:li:organization:${organizationId}`; name = `Company page ${organizationId}`;
  } else {
    let sub = personId;
    if (!sub) { const me = await whoAmI(accessToken); sub = me.sub; name = me.name; }
    if (!sub) throw new PlatformError("Could not read your LinkedIn member id. Enter it manually.", { permanent: true });
    urn = `urn:li:person:${sub}`; name = name || `Member ${sub}`;
  }
  return { chatId: urn, token: accessToken, accountName: name, chatMeta: { authorType, urn }, config: { authorType } };
}

async function check(channel, token) {
  const i = await introspect(token).catch(() => ({ known: false }));
  if (channel.chat_id.startsWith("urn:li:person:")) await whoAmI(token); // throws (401 -> needs reconnect) if the token is dead
  const valid = i.known ? i.active : true;
  const expiresAt = i.expiresAt || null;
  const days = expiresAt ? (new Date(expiresAt) - Date.now()) / 86400000 : null;
  const status = !valid || (days !== null && days < 0) ? "needs_reauth" : days !== null && days < 7 ? "expiring" : "ok";
  return { ok: status !== "needs_reauth", status, accountName: channel.bot_username, expiresAt, detail: i.known ? (expiresAt ? `Token expires ${expiresAt.slice(0, 10)}` : "Token active") : "Connected (set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET to also see token expiry). LinkedIn tokens last about 60 days." };
}

async function publish({ channel, token, post, media }) {
  const owner = channel.chat_id;
  let imageUrn = null;
  if (media) {
    const init = await request(`${config.linkedinApi}/rest/images?action=initializeUpload`, { method: "POST", headers: headers(token), json: { initializeUploadRequest: { owner } } });
    if (!init.ok) throw liError(init, "image upload start");
    const { uploadUrl, image } = init.data?.value || {};
    if (!uploadUrl || !image) throw new PlatformError("LinkedIn did not return an upload address.", {});
    const put = await request(uploadUrl, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": media.mime }, body: media.bytes, timeoutMs: 60000 });
    if (!put.ok) throw liError(put, "image upload");
    imageUrn = image;
  }
  const body = {
    author: owner, commentary: toLittle(post.text), visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(imageUrn ? { content: { media: { id: imageUrn, altText: String(post.title || "Post image").slice(0, 120) } } } : {}),
    lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
  };
  const r = await request(`${config.linkedinApi}/rest/posts`, { method: "POST", headers: headers(token), json: body });
  if (r.status !== 201) throw liError(r, "post");
  const id = r.headers.get("x-restli-id");
  return { externalId: String(id), url: `https://www.linkedin.com/feed/update/${id}/` };
}

module.exports = { id: "linkedin", label: "LinkedIn", media: { variant: "wide" }, connect, check, publish, toLittle, escapeLittle };
