// OAuth 1.0a request signing (HMAC-SHA1), the user-context login X accepts for one fixed account. The four credentials never expire,
// so there is no refresh step to break. Spec: RFC 5849. Only the pieces X needs: JSON or multipart bodies are NOT part of the signature.
const crypto = require("node:crypto");

// RFC 3986 percent-encoding (encodeURIComponent leaves ! * ' ( ) unescaped, OAuth requires them escaped)
const enc = (s) => encodeURIComponent(String(s)).replace(/[!*'()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * @param {string} method  HTTP method
 * @param {string} url     full URL; query parameters are signed
 * @param {{apiKey, apiSecret, accessToken, accessSecret}} cred
 * @param {{nonce?: string, timestamp?: number|string, extra?: object}} [o]  nonce/timestamp are fixed only by tests; extra = form-encoded body parameters
 * @returns {string} the Authorization header value
 */
function authorization(method, url, cred, { nonce, timestamp, extra = {} } = {}) {
  const u = new URL(url);
  const oauth = {
    oauth_consumer_key: cred.apiKey, oauth_nonce: nonce || crypto.randomBytes(16).toString("hex"), oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(timestamp ?? Math.floor(Date.now() / 1000)), oauth_token: cred.accessToken, oauth_version: "1.0",
  };
  const params = [];
  for (const [k, v] of u.searchParams) params.push([k, v]);
  for (const [k, v] of Object.entries(extra)) params.push([k, v]);
  for (const [k, v] of Object.entries(oauth)) params.push([k, v]);
  const norm = params.map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const base = [method.toUpperCase(), enc(`${u.origin}${u.pathname}`), enc(norm)].join("&");
  const signature = crypto.createHmac("sha1", `${enc(cred.apiSecret)}&${enc(cred.accessSecret)}`).update(base).digest("base64");
  const all = { ...oauth, oauth_signature: signature };
  return "OAuth " + Object.keys(all).sort().map((k) => `${enc(k)}="${enc(all[k])}"`).join(", ");
}

module.exports = { authorization, enc };
