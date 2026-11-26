// Small fetch wrapper: timeouts, JSON/form/multipart bodies, and network errors turned into retryable PlatformErrors.
const { PlatformError } = require("./errors");

async function request(url, { method = "GET", headers = {}, json, form, body, timeoutMs = 30000 } = {}) {
  const h = { ...headers };
  let payload = body;
  if (json !== undefined) { payload = JSON.stringify(json); h["content-type"] ||= "application/json"; }
  else if (form) { payload = new URLSearchParams(form).toString(); h["content-type"] ||= "application/x-www-form-urlencoded"; }
  let res;
  try {
    res = await fetch(url, { method, headers: h, body: payload, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
  } catch (e) {
    throw new PlatformError(`network: ${e.cause?.code || e.message}`, { code: 0 }); // transient: will be retried
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  return { status: res.status, ok: res.ok, headers: res.headers, data, text };
}

module.exports = { request };
