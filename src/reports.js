// Read-only numbers for the Reports screen, the daily summary alert and the CSV exports.
const { db } = require("./db");
const { getSettings } = require("./settings");
const { zonedToUtc, addDaysStr, localDay } = require("./time");
const { normalizeReason } = require("./log");

const OUTCOMES = ["sent", "failed", "held", "skipped", "cancelled"]; // "retry" and "rate_limited" are counted as retries

function range(days, now = new Date(), tz = getSettings().timezone) {
  const n = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);
  const today = localDay(now, tz);
  const list = Array.from({ length: n }, (_, i) => addDaysStr(today, i - (n - 1)));
  return { tz, days: list, fromIso: zonedToUtc(list[0], 0, tz).toISOString(), toIso: zonedToUtc(addDaysStr(today, 1), 0, tz).toISOString() };
}

/**
 * @returns {{days, totals, byChannel, failureReasons, clicks, topPosts, successRate}}
 */
function report({ days = 7, channelId = null, now = new Date() } = {}) {
  const r = range(days, now);
  const chSql = channelId ? "AND channel_id = ?" : "";
  const args = channelId ? [Number(channelId)] : [];

  const rows = db.prepare(`SELECT at, channel_id, channel_name, outcome, message FROM post_attempts WHERE at >= ? AND at < ? ${chSql}`).all(r.fromIso, r.toIso, ...args);
  const perDay = Object.fromEntries(r.days.map((d) => [d, { date: d, sent: 0, failed: 0, held: 0, skipped: 0, cancelled: 0, retries: 0, clicks: 0, uniqueClicks: 0 }]));
  const byChannel = new Map();
  const reasons = new Map();
  const totals = { sent: 0, failed: 0, held: 0, skipped: 0, cancelled: 0, retries: 0 };

  for (const row of rows) {
    const d = localDay(new Date(row.at), r.tz);
    const bucket = perDay[d]; if (!bucket) continue;
    const key = row.outcome === "retry" || row.outcome === "rate_limited" ? "retries" : row.outcome;
    if (!(key in bucket)) continue;
    bucket[key]++; totals[key]++;
    const c = byChannel.get(row.channel_id ?? 0) || { channelId: row.channel_id, name: row.channel_name || "(removed channel)", sent: 0, failed: 0, held: 0, skipped: 0, cancelled: 0, retries: 0, clicks: 0, uniqueClicks: 0 };
    c[key]++; byChannel.set(row.channel_id ?? 0, c);
    if ((row.outcome === "failed" || row.outcome === "retry") && row.message) {
      const k = normalizeReason(row.message);
      const x = reasons.get(k) || { reason: k, count: 0, failed: 0 };
      x.count++; if (row.outcome === "failed") x.failed++; reasons.set(k, x);
    }
  }

  // clicks (people only, bots are stored but not counted)
  const clickRows = db.prepare(
    `SELECT c.at, c.visitor, c.code, l.channel_id, l.job_id FROM link_clicks c JOIN short_links l ON l.code = c.code
     WHERE c.is_bot = 0 AND c.at >= ? AND c.at < ? ${channelId ? "AND l.channel_id = ?" : ""}`
  ).all(r.fromIso, r.toIso, ...args);
  const seenDay = new Set(), seenCh = new Set(), seenAll = new Set();
  let clicks = 0;
  for (const c of clickRows) {
    const d = localDay(new Date(c.at), r.tz); if (!perDay[d]) continue;
    clicks++; perDay[d].clicks++;
    const ch = byChannel.get(c.channel_id ?? 0); if (ch) ch.clicks++;
    if (!seenDay.has(d + c.code + c.visitor)) { seenDay.add(d + c.code + c.visitor); perDay[d].uniqueClicks++; }
    if (ch && !seenCh.has(c.channel_id + c.code + c.visitor)) { seenCh.add(c.channel_id + c.code + c.visitor); ch.uniqueClicks++; }
    seenAll.add(c.code + c.visitor);
  }

  const topPosts = db.prepare(
    `SELECT l.code, l.job_id, l.listing_id, l.channel_id, c.name AS channel_name, p.listing_title, p.post_type, p.at AS sent_at, p.post_url,
            SUM(k.is_bot = 0) AS clicks, COUNT(DISTINCT CASE WHEN k.is_bot = 0 THEN k.visitor END) AS unique_clicks
     FROM link_clicks k JOIN short_links l ON l.code = k.code
     LEFT JOIN channels c ON c.id = l.channel_id
     LEFT JOIN post_attempts p ON p.job_id = l.job_id AND p.outcome = 'sent'
     WHERE k.at >= ? AND k.at < ? ${channelId ? "AND l.channel_id = ?" : ""}
     GROUP BY l.code HAVING clicks > 0 ORDER BY clicks DESC LIMIT 10`
  ).all(r.fromIso, r.toIso, ...args).map((x) => ({
    code: x.code, jobId: x.job_id, listingId: x.listing_id, channelId: x.channel_id, channelName: x.channel_name, title: x.listing_title || `Listing #${x.listing_id ?? "?"} (details no longer available)`,
    postType: x.post_type, sentAt: x.sent_at, postUrl: x.post_url, clicks: x.clicks, uniqueClicks: x.unique_clicks,
  }));

  const finals = totals.sent + totals.failed;
  return {
    timezone: r.tz, from: r.days[0], to: r.days[r.days.length - 1],
    days: r.days.map((d) => perDay[d]),
    totals: { ...totals, clicks, uniqueClicks: seenAll.size },
    successRate: finals ? totals.sent / finals : null,
    byChannel: [...byChannel.values()],
    failureReasons: [...reasons.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    topPosts,
  };
}

/** Post log rows, newest first, with filters and a cursor (`before` = last id of the previous page). */
function listAttempts({ channelId, outcome, q, days = 30, listingId, before, limit = 100, now = new Date() } = {}) {
  const r = range(days, now);
  const where = ["a.at >= ?", "a.at < ?"], args = [r.fromIso, r.toIso];
  if (channelId) { where.push("a.channel_id = ?"); args.push(Number(channelId)); }
  if (listingId) { where.push("a.listing_id = ?"); args.push(Number(listingId)); }
  if (outcome) { const o = String(outcome).split(","); where.push(`a.outcome IN (${o.map(() => "?").join(",")})`); args.push(...o); }
  if (q) { where.push("(a.listing_title LIKE ? OR a.message LIKE ?)"); args.push(`%${q}%`, `%${q}%`); }
  if (before) { where.push("a.id < ?"); args.push(Number(before)); }
  const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const rows = db.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM link_clicks k JOIN short_links s ON s.code = k.code WHERE s.job_id = a.job_id AND k.is_bot = 0) AS clicks,
            (SELECT code FROM short_links s WHERE s.job_id = a.job_id) AS code
     FROM post_attempts a WHERE ${where.join(" AND ")} ORDER BY a.id DESC LIMIT ?`
  ).all(...args, lim + 1);
  const more = rows.length > lim;
  const page = more ? rows.slice(0, lim) : rows;
  return { items: page.map(publicAttempt), nextBefore: more ? page[page.length - 1].id : null };
}

const publicAttempt = (a) => ({
  id: a.id, at: a.at, jobId: a.job_id, channelId: a.channel_id, channelName: a.channel_name, listingId: a.listing_id, title: a.listing_title,
  postType: a.post_type, outcome: a.outcome, attemptNo: a.attempt_no, errorCode: a.error_code, message: a.message, latencyMs: a.latency_ms,
  messageId: a.message_id, postUrl: a.post_url, clicks: a.clicks ?? 0, code: a.code ?? null,
});

/** Where is this listing, channel by channel? */
function listingPosts(listingId) {
  const jobs = db.prepare(
    `SELECT j.id, j.status, j.reason, j.planned_at, j.sent_at, j.post_url, j.attempts, j.last_error, j.pinned, c.id AS channel_id, c.name AS channel_name,
            (SELECT code FROM short_links s WHERE s.job_id = j.id) AS code,
            (SELECT COUNT(*) FROM link_clicks k JOIN short_links s ON s.code = k.code WHERE s.job_id = j.id AND k.is_bot = 0) AS clicks
     FROM post_jobs j JOIN channels c ON c.id = j.channel_id WHERE j.listing_id = ? ORDER BY j.id DESC`
  ).all(listingId);
  const l = db.prepare("SELECT payload, status FROM listings WHERE id=?").get(listingId);
  let p = {}; try { p = l ? JSON.parse(l.payload) : {}; } catch { /* empty */ }
  return {
    listing: l ? { id: listingId, title: p.title, url: p.url, imageUrl: p.imageUrl, postType: p.postType, status: l.status } : null,
    posts: jobs.map((j) => ({ jobId: j.id, channelId: j.channel_id, channelName: j.channel_name, status: j.status, reason: j.reason, plannedAt: j.planned_at, sentAt: j.sent_at, postUrl: j.post_url, attempts: j.attempts, lastError: j.last_error, pinned: !!j.pinned, code: j.code, clicks: j.clicks })),
    history: db.prepare("SELECT * FROM post_attempts WHERE listing_id=? ORDER BY id DESC LIMIT 50").all(listingId).map(publicAttempt),
  };
}

// ---- CSV. Cells starting with = + - @ are prefixed so a spreadsheet never runs them as formulas.
const cell = (v) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";

function exportCsv({ kind = "daily", days = 30, channelId = null, now = new Date() } = {}) {
  if (kind === "log") {
    const { items } = listAttempts({ days, channelId, limit: 500, now });
    return toCsv(["time_utc", "channel", "listing", "outcome", "attempt", "error_code", "message", "latency_ms", "post_url", "clicks"],
      items.map((a) => [a.at, a.channelName, a.title, a.outcome, a.attemptNo, a.errorCode, a.message, a.latencyMs, a.postUrl, a.clicks]));
  }
  const rep = report({ days, channelId, now });
  return toCsv(["date", "sent", "failed", "held", "skipped", "cancelled", "retries", "clicks", "unique_clicks"],
    rep.days.map((d) => [d.date, d.sent, d.failed, d.held, d.skipped, d.cancelled, d.retries, d.clicks, d.uniqueClicks]));
}

module.exports = { report, listAttempts, listingPosts, exportCsv, toCsv, range, OUTCOMES };
