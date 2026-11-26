// Failed-sign-in throttle: counts failed sign-ins per address.
function makeFailLimiter({ windowMs = 15 * 60 * 1000, maxFails = 10, now = Date.now } = {}) {
  const fails = new Map(); // ip -> { count, first }
  const rec = (ip) => { const r = fails.get(ip); if (r && now() - r.first >= windowMs) { fails.delete(ip); return undefined; } return r; };
  return {
    // seconds to wait, or 0 when allowed
    wait(ip) { const r = rec(ip); return r && r.count >= maxFails ? Math.max(1, Math.ceil((r.first + windowMs - now()) / 1000)) : 0; },
    fail(ip) {
      let r = rec(ip);
      if (!r) { r = { count: 0, first: now() }; fails.set(ip, r); }
      r.count++;
      if (fails.size > 5000) for (const [k] of fails) rec(k);
    },
    reset(ip) { fails.delete(ip); },
  };
}

module.exports = { makeFailLimiter };
