// Connection health. Checks every channel's token (expiry, revoked, permissions), keeps the status the Channels screen shows,
// and warns the admin before a token dies. Also caches Instagram's publishing counter for the daily-limits panel.
const { db, iso } = require("./db");
const { decrypt } = require("./crypto");
const adapters = require("./adapters");
const alerts = require("./alerts");
const log = (...a) => console.log(new Date().toISOString(), "[tokens]", ...a);

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Check one channel now. Returns { ok, status, detail, accountName, expiresAt }. Never throws. */
async function checkChannel(chId, now = new Date()) {
  const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(chId);
  if (!ch) return { ok: false, status: "needs_reauth", detail: "Channel not found" };
  const before = ch.token_status;
  let r;
  try {
    r = await adapters.get(ch.platform).check(ch, decrypt(ch.token_enc));
  } catch (e) {
    // Only a dead token changes the status. A network blip must not flip a healthy channel to "needs login".
    if (e.authFailed) r = { ok: false, status: "needs_reauth", detail: e.message, expiresAt: null, accountName: ch.bot_username };
    else return { ok: false, status: before, detail: `Could not check right now: ${e.message}`, accountName: ch.bot_username, expiresAt: ch.token_expires_at, transient: true };
  }
  db.prepare("UPDATE channels SET token_status=?, token_expires_at=?, token_checked_at=?, bot_username=COALESCE(?, bot_username), last_error=CASE WHEN ? THEN NULL ELSE ? END WHERE id=?")
    .run(r.status, r.expiresAt || null, now.toISOString(), r.accountName || null, r.ok ? 1 : 0, r.ok ? null : r.detail, ch.id);

  const label = adapters.PLATFORMS[ch.platform]?.label || ch.platform;
  if (r.status === "needs_reauth" && before !== "needs_reauth")
    alerts.notify("access", `token:${ch.id}`, `🔑 <b>${esc(ch.name)} needs to be reconnected</b>\n${esc(label)} no longer accepts the saved login.\n${esc(r.detail)}\nOpen Channels and connect it again. Nothing will post here until then.`, now).catch(() => {});
  else if (r.status === "expiring")
    alerts.notify("access", `expiring:${ch.id}:${now.toISOString().slice(0, 10)}`, `⏰ <b>${esc(ch.name)}: login expires soon</b>\n${esc(r.detail)}\nReconnect it in Channels before then so posting does not stop.`, now).catch(() => {});
  return r;
}

async function checkAll(now = new Date()) {
  const out = [];
  for (const ch of db.prepare("SELECT id FROM channels WHERE enabled=1").all()) out.push({ id: ch.id, ...(await checkChannel(ch.id, now)) });
  return out;
}

// ---- Instagram publishing counter, cached 5 minutes
const quotaCache = new Map();
async function quotaFor(ch, now = Date.now()) {
  const a = adapters.get(ch.platform);
  if (!a.quota || !ch.enabled) return null;
  const hit = quotaCache.get(ch.id);
  if (hit && now - hit.at < 5 * 60e3) return hit.value;
  let value = null;
  try { value = await a.quota(ch, decrypt(ch.token_enc)); } catch { /* panel simply shows no quota */ }
  quotaCache.set(ch.id, { at: now, value });
  return value;
}

module.exports = { checkChannel, checkAll, quotaFor };
