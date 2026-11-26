// One error type for every platform, so the scheduler can treat them all the same way.
class PlatformError extends Error {
  /**
   * @param {string} message  shown to the admin
   * @param {object} o
   * @param {number} [o.code]        platform error code (HTTP status or API code)
   * @param {boolean} [o.permanent]  retrying will not help (bad image, no permission, wrong id...)
   * @param {number} [o.retryAfter]  seconds to wait (rate limit)
   * @param {boolean} [o.authFailed] the token is expired / revoked: the account needs to be reconnected
   */
  constructor(message, { code = 0, permanent = false, retryAfter = 0, authFailed = false } = {}) {
    super(message);
    this.name = "PlatformError";
    this.code = code; this.permanent = permanent || authFailed; this.retryAfter = retryAfter; this.authFailed = authFailed;
  }
}
module.exports = { PlatformError };
