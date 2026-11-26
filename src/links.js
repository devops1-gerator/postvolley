// Tracked links. Every sent post gets a short link /r/<code>. When LINK_BASE_URL (or else PUBLIC_BASE_URL) is a public https address the
// post uses that link, so clicks are counted; otherwise the post uses the plain listing link (with UTM tags).
const crypto = require("node:crypto");
const config = require("./config");
const { db, iso } = require("./db");

const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|telegram|slack|whatsapp|discord|curl|wget|headless|python-requests|monitor|uptime/i;

/** Adds utm_* tags (keeps any query the link already has). */
function withUtm(url, { channel, postType, source }) {
  try {
    const u = new URL(url);
    u.searchParams.set("utm_source", source || "telegram");
    u.searchParams.set("utm_medium", "social");
    u.searchParams.set("utm_campaign", "postvolley");
    if (channel) u.searchParams.set("utm_content", String(channel).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
    if (postType) u.searchParams.set("utm_term", String(postType));
    return u.toString();
  } catch { return url; }
}

const trackingEnabled = () => /^https:\/\//.test(config.linkBaseUrl);
const linkUrl = (code, base = config.linkBaseUrl) => `${base}/r/${code}`;

/** One link per job. Safe to call again. */
function ensureLink(job, targetUrl) {
  const have = db.prepare("SELECT code FROM short_links WHERE job_id=?").get(job.id);
  if (have) return have.code;
  for (let i = 0; i < 5; i++) {
    const code = crypto.randomBytes(5).toString("base64url").replace(/[-_]/g, "x").slice(0, 7).toLowerCase();
    const r = db.prepare("INSERT OR IGNORE INTO short_links (code, job_id, listing_id, channel_id, target_url, created_at) VALUES (?,?,?,?,?,?)")
      .run(code, job.id, job.listing_id, job.channel_id, targetUrl, iso());
    if (Number(r.changes)) return code;
  }
  throw new Error("could not create a short link");
}

/** Count a click and return where to send the visitor (null = unknown code). Bots are stored but flagged. */
function recordClick(code, { ip = "", ua = "" } = {}, now = new Date()) {
  const link = db.prepare("SELECT target_url FROM short_links WHERE code=?").get(code);
  if (!link) return null;
  const visitor = crypto.createHash("sha256").update(`${ip}|${ua}|${now.toISOString().slice(0, 10)}`).digest("hex").slice(0, 16);
  db.prepare("INSERT INTO link_clicks (code, at, visitor, is_bot, ua) VALUES (?,?,?,?,?)").run(code, now.toISOString(), visitor, BOT_UA.test(ua) || !ua ? 1 : 0, ua.slice(0, 120));
  return link.target_url;
}

module.exports = { withUtm, trackingEnabled, linkUrl, ensureLink, recordClick, BOT_UA };
