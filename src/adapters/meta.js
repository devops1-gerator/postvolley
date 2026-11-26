// Shared Graph API plumbing for Facebook and Instagram.
const config = require("../config");
const { PlatformError } = require("./errors");
const { request } = require("./http");

const base = () => `${config.graphBase}/${config.graphVersion}`;

/** Graph error -> PlatformError, using Meta's documented codes. */
function graphError(res) {
  const e = res.data?.error;
  if (!e) return new PlatformError(`Graph API HTTP ${res.status}`, { code: res.status, permanent: res.status >= 400 && res.status < 500 });
  const code = e.code, sub = e.error_subcode, msg = e.message || "Graph API error";
  const out = (extra) => new PlatformError(msg, { code, ...extra });
  if (code === 190) return out({ authFailed: true }); // token invalid, expired, or revoked: needs a new login
  if ([4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80014) || sub === 2207042) return out({ retryAfter: 3600 }); // rate limits / daily post limit
  if (code === 10 || (code >= 200 && code <= 299)) return out({ permanent: true }); // missing permission / not allowed
  if ([100, 324, 368, 9004].includes(code)) return out({ permanent: true }); // bad parameter, bad image file, blocked as abusive, bad media
  if ([1, 2, 341, 9007].includes(code)) return out({}); // temporary Meta problem, media not ready yet
  return out({ permanent: res.status >= 400 && res.status < 500 });
}

/** Call the Graph API with the token in the Authorization header (keeps it out of URLs and logs). */
async function graph(path, { method = "GET", token, params, form, multipart, timeoutMs } = {}) {
  const url = new URL(`${base()}/${String(path).replace(/^\//, "")}`);
  const headers = token ? { authorization: `Bearer ${token}` } : {};
  let body, formBody;
  if (method === "GET") for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
  else if (multipart) body = multipart; // FormData
  else formBody = form || params;
  const res = await request(url.toString(), { method, headers, form: formBody, body, timeoutMs });
  if (!res.ok || res.data?.error) throw graphError(res);
  return res.data;
}

const haveApp = () => !!(config.metaAppId && config.metaAppSecret);

/** Turn a short-lived user token into a long-lived one (needs META_APP_ID / META_APP_SECRET). Otherwise returns it unchanged. */
async function toLongLived(userToken) {
  if (!haveApp()) return { token: userToken, exchanged: false };
  const d = await graph("oauth/access_token", { params: { grant_type: "fb_exchange_token", client_id: config.metaAppId, client_secret: config.metaAppSecret, fb_exchange_token: userToken } });
  return { token: d.access_token || userToken, exchanged: true };
}

const PAGE_FIELDS = "id,name,access_token,instagram_business_account{id,username}";
const shapePage = (p, fallbackToken) => ({
  id: p.id, name: p.name, token: p.access_token || fallbackToken,
  igUserId: p.instagram_business_account?.id || null, igUsername: p.instagram_business_account?.username || null, tasks: p.tasks || [],
});

/**
 * Pages this login can manage, with their page tokens and linked Instagram accounts.
 * Some tokens (system users, business logins) get an empty "my pages" list but can still open a Page they were given,
 * so when a pageId is known and the list is empty we look that Page up directly.
 */
async function listPages(userToken, { pageId } = {}) {
  const d = await graph("me/accounts", { token: userToken, params: { fields: `${PAGE_FIELDS},tasks`, limit: "100" } });
  const pages = (d.data || []).map((p) => shapePage(p));
  if (!pages.length && pageId) {
    try { pages.push(shapePage(await graph(String(pageId), { token: userToken, params: { fields: PAGE_FIELDS } }), userToken)); } catch { /* reported by noPagesMessage */ }
  }
  return pages;
}

/** A plain-words reason for an empty Page list: whose token this is and which permissions it has. Never throws. */
async function noPagesMessage(token, pageId) {
  const askPageId = pageId ? "" : " If you know the Page ID, type it under Page ID and press Find pages again.";
  let me;
  try { me = await graph("me", { token, params: { fields: "id,name" } }); }
  catch (e) { return `Meta did not accept this token (${e.message}).`; }
  const perms = await graph("me/permissions", { token }).then((r) => (r.data || []).filter((x) => x.status === "granted").map((x) => x.permission), () => []);
  const who = `This token belongs to "${me.name}" (${me.id}).`;
  if (perms.length && !perms.includes("pages_show_list")) return `${who} It is missing the pages_show_list permission (it has: ${perms.join(", ")}). Generate the token again with pages_show_list ticked.`;
  const has = perms.length ? `It has: ${perms.join(", ")}.` : "Meta did not list its permissions.";
  return `${who} ${has} No Page is assigned to it${pageId ? `, or Page ${pageId} is not` : ""}. In Business settings give this user the Page with Full control, then try again.${askPageId}`;
}

/** Expiry and permissions of a token (needs the app id/secret). { known:false } without them. */
async function debugToken(token) {
  if (!haveApp()) return { known: false };
  const d = (await graph("debug_token", { params: { input_token: token, access_token: `${config.metaAppId}|${config.metaAppSecret}` } })).data || {};
  return { known: true, valid: !!d.is_valid, expiresAt: d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null, scopes: d.scopes || [] }; // expires_at 0 = never expires
}

const DAY = 86400000;
/** ok | expiring (within 7 days) | needs_reauth */
function tokenStatus({ valid = true, expiresAt = null }, now = Date.now()) {
  if (!valid) return "needs_reauth";
  if (expiresAt && new Date(expiresAt).getTime() < now) return "needs_reauth";
  if (expiresAt && new Date(expiresAt).getTime() - now < 7 * DAY) return "expiring";
  return "ok";
}

module.exports = { graph, graphError, toLongLived, listPages, noPagesMessage, debugToken, tokenStatus, haveApp };
