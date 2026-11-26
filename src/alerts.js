// Admin alerts through Telegram: a post failed, a bot lost access (token / permissions), the queue is stuck,
// plus one summary a day. Every kind has a cooldown so a broken channel can't spam the admin.
const { db, iso, kvGet, kvSet } = require("./db");
const tg = require("./telegram");
const { decrypt } = require("./crypto");
const { getSettings } = require("./settings");
const { localDay, parts } = require("./time");
const reports = require("./reports");
const log = (...a) => console.log(new Date().toISOString(), "[alerts]", ...a);

const DEFAULTS = { enabled: false, botChannelId: null, chatId: "", onFailed: true, onAccess: true, onStuck: true, dailySummary: true, summaryHour: 21 };
const COOLDOWN = { failed: 10 * 60e3, access: 6 * 3600e3, stuck: 60 * 60e3 };
const STUCK_AFTER_MS = 15 * 60e3;

const getAlerts = () => ({ ...DEFAULTS, ...(kvGet("alerts", {}) || {}) });
function saveAlerts(patch) {
  const next = { ...getAlerts() };
  for (const k of Object.keys(DEFAULTS)) if (patch[k] !== undefined) next[k] = patch[k];
  next.summaryHour = Math.min(23, Math.max(0, parseInt(next.summaryHour, 10) || 0));
  next.chatId = String(next.chatId || "").trim();
  kvSet("alerts", next);
  return next;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function botToken(cfg = getAlerts()) {
  // Alerts go out through a Telegram bot, so only Telegram channels can supply one (never a Facebook or LinkedIn token).
  const ch = cfg.botChannelId
    ? db.prepare("SELECT * FROM channels WHERE id=? AND platform='telegram'").get(cfg.botChannelId)
    : db.prepare("SELECT * FROM channels WHERE enabled=1 AND platform='telegram' ORDER BY id LIMIT 1").get();
  return ch ? decrypt(ch.token_enc) : null;
}

/** Send straight to the admin. Returns { ok, error }. Never throws. */
async function sendAdmin(text, cfg = getAlerts()) {
  try {
    const token = botToken(cfg);
    if (!token) return { ok: false, error: "No Telegram bot available. Add a Telegram channel first." };
    if (!cfg.chatId) return { ok: false, error: "No admin chat id set." };
    await tg.call(token, "sendMessage", { chat_id: cfg.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } });
    return { ok: true };
  } catch (e) { log("could not send alert:", e.message); return { ok: false, error: e.message }; }
}

/**
 * Send an alert unless it is switched off or the same one went out recently.
 * Suppressed repeats are counted and mentioned in the next alert ("+3 more since the last alert").
 */
async function notify(kind, key, text, now = new Date()) {
  const cfg = getAlerts();
  const flag = { failed: "onFailed", access: "onAccess", stuck: "onStuck" }[kind];
  if (!cfg.enabled || !cfg.chatId || !flag || !cfg[flag]) return false;
  const last = kvGet(`alert_last:${key}`, 0);
  if (now.getTime() - last < (COOLDOWN[kind] || 0)) { kvSet(`alert_skipped:${key}`, (kvGet(`alert_skipped:${key}`, 0) || 0) + 1); return false; }
  const skipped = kvGet(`alert_skipped:${key}`, 0) || 0;
  // Reserve the slot BEFORE sending, so a second failure arriving while this send is in flight is held back too.
  kvSet(`alert_last:${key}`, now.getTime()); kvSet(`alert_skipped:${key}`, 0);
  const r = await sendAdmin(skipped ? `${text}\n\n(+${skipped} more since the last alert)` : text, cfg);
  if (!r.ok) { kvSet(`alert_last:${key}`, last); kvSet(`alert_skipped:${key}`, skipped); } // send failed: allow a retry next time
  return r.ok;
}

/** Called by the scheduler when a post ends up failed. Fire and forget. */
function onPostFailed({ ch, title, error, code, authFailed = false, now = new Date() }) {
  const lost = authFailed || [401, 403, 404].includes(code);
  const fix = ch.platform === "telegram"
    ? "The bot token may be revoked, or the bot is no longer an admin of the channel."
    : "The access token expired or was revoked, or the permission was removed. Reconnect the account in Channels.";
  const p = lost
    ? notify("access", `access:${ch.id}`, `🔑 <b>${esc(ch.name)}: access lost</b>\n${esc(ch.platform)} said: ${esc(error)}${code ? ` (${code})` : ""}\n${fix} Nothing will post here until it is fixed.`, now)
    : notify("failed", `failed:${ch.id}`, `❌ <b>Post failed on ${esc(ch.name)}</b>\n${esc(title)}\nError: ${esc(error)}`, now);
  p.catch((e) => log("notify error:", e.message));
}

/** Queue stuck: posts were due 15+ min ago and nothing went out. Also: the listings feed has been failing for 15+ min. */
async function checkStuck(now = new Date()) {
  if (getSettings().paused) return 0;
  let sent = 0;
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();
  for (const ch of db.prepare("SELECT * FROM channels WHERE enabled=1").all()) {
    const due = db.prepare("SELECT COUNT(*) c, MIN(planned_at) oldest FROM post_jobs WHERE channel_id=? AND status='queued' AND force=0 AND planned_at <= ? AND scheduled_at <= ?").get(ch.id, cutoff, cutoff);
    if (!due.c) continue;
    const lastSent = db.prepare("SELECT MAX(sent_at) t FROM post_jobs WHERE channel_id=? AND status='sent'").get(ch.id).t;
    if (lastSent && lastSent >= cutoff) continue; // it is still posting, just slowly
    const ok = await notify("stuck", `stuck:${ch.id}`, `⏳ <b>Queue stuck on ${esc(ch.name)}</b>\n${due.c} post(s) were due since ${esc(due.oldest)} but nothing has gone out for 15+ minutes.${ch.last_error ? `\nLast error: ${esc(ch.last_error)}` : ""}`, now);
    if (ok) sent++;
  }
  const failSince = kvGet("sync_fail_since");
  if (failSince && now.getTime() - new Date(failSince).getTime() >= STUCK_AFTER_MS) {
    const s = kvGet("last_sync", {});
    if (await notify("stuck", "stuck:sync", `🔌 <b>Feed sync is failing</b>\nNo new listings since ${esc(failSince)}.\n${esc(s?.error || "")}`, now)) sent++;
  }
  return sent;
}

/** One summary a day, after `summaryHour` local time. */
async function maybeSendSummary(now = new Date()) {
  const cfg = getAlerts();
  if (!cfg.enabled || !cfg.chatId || !cfg.dailySummary) return false;
  const tz = getSettings().timezone;
  const day = localDay(now, tz);
  if (kvGet("summary_sent_day") === day || Math.floor(parts(now, tz).minutes / 60) < cfg.summaryHour) return false;
  const rep = reports.report({ days: 1, now });
  const t = rep.totals;
  const channels = rep.byChannel.map((c) => `• ${esc(c.name)}: ${c.sent} sent${c.failed ? `, ${c.failed} failed` : ""}${c.held ? `, ${c.held} held` : ""}`).join("\n");
  const queued = db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE status='queued'").get().c;
  const held = db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE status='held'").get().c;
  const text = `📊 <b>PostVolley, ${day}</b>\nSent ${t.sent} · Failed ${t.failed} · Held ${t.held} · Skipped ${t.skipped}\n${rep.successRate == null ? "" : `Success rate ${Math.round(rep.successRate * 100)}%\n`}Clicks today: ${t.clicks}\n${channels ? channels + "\n" : ""}\nStill queued: ${queued}${held ? ` · Waiting for your approval: ${held}` : ""}`;
  const r = await sendAdmin(text, cfg);
  if (r.ok) kvSet("summary_sent_day", day);
  return r.ok;
}

/** Look for private chats that messaged the bot, so the admin can pick theirs instead of hunting for a numeric id. */
async function detectChats(botChannelId) {
  const cfg = { ...getAlerts(), botChannelId: botChannelId ?? getAlerts().botChannelId };
  const token = botToken(cfg);
  if (!token) throw new Error("No Telegram bot available. Add a Telegram channel first.");
  const updates = await tg.call(token, "getUpdates", { limit: 50, allowed_updates: ["message"] });
  const seen = new Map();
  for (const u of updates) {
    const c = u.message?.chat;
    if (c && c.type === "private") seen.set(c.id, { chatId: String(c.id), name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.username || String(c.id), username: c.username || null });
  }
  return [...seen.values()];
}

module.exports = { getAlerts, saveAlerts, sendAdmin, notify, onPostFailed, checkStuck, maybeSendSummary, detectChats, DEFAULTS, COOLDOWN };
