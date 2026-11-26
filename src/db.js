const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const config = require("./config");

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
const db = new DatabaseSync(config.dbPath);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

db.exec(`
CREATE TABLE IF NOT EXISTS channels (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  platform      TEXT NOT NULL DEFAULT 'telegram',
  name          TEXT NOT NULL,
  chat_id       TEXT NOT NULL,
  token_enc     TEXT NOT NULL,
  bot_username  TEXT,
  chat_meta     TEXT,                                   -- {username,title,type} from getChat
  post_types    TEXT NOT NULL DEFAULT '[1,2,3,4,5]',   -- which listing types this channel carries
  daily_cap     INTEGER NOT NULL DEFAULT 30,
  min_gap_min   INTEGER NOT NULL DEFAULT 10,
  windows       TEXT NOT NULL DEFAULT '["09:00-21:00"]', -- local-time posting windows ("[]" = always)
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_error    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS listings (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  post_type         INTEGER NOT NULL,
  public_id         TEXT NOT NULL,
  seller_id         TEXT,
  status            INTEGER NOT NULL,            -- post status: 1 published, 2 pending, 3 archived, 4 expired, 5 rework
  payload           TEXT NOT NULL,               -- normalized listing JSON from the source
  source_updated_at TEXT NOT NULL,
  first_seen_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (post_type, public_id)
);

CREATE TABLE IF NOT EXISTS post_jobs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  listing_id      INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  channel_id      INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  -- queued | held (needs human review) | sending | sent | failed | skipped | cancelled
  status          TEXT NOT NULL DEFAULT 'queued',
  reason          TEXT,                          -- why held/skipped/cancelled
  scheduled_at    TEXT NOT NULL,
  force           INTEGER NOT NULL DEFAULT 0,    -- admin "post now": ignore window/cap/gap
  attempts        INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  message_id      TEXT,
  post_url        TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  sent_at         TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_jobs_due ON post_jobs (status, channel_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_jobs_sent ON post_jobs (channel_id, sent_at);

-- People who may sign in. Identity is a local password (users.password_hash) or, optionally, Google / GitHub / OIDC matched by email;
-- what they may DO is decided here. A person is invited by email and sets a password through a one-time link (or just signs in with SSO).
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT,
  role          TEXT NOT NULL DEFAULT 'team_member',   -- super_admin | admin | team_member | user
  status        TEXT NOT NULL DEFAULT 'invited',       -- invited | active | disabled
  invited_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash    TEXT PRIMARY KEY,                          -- sha256 of the cookie value; the cookie itself is never stored
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS audit_log (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor        TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_email TEXT,
  detail       TEXT
);

CREATE TABLE IF NOT EXISTS templates (
  post_type  INTEGER PRIMARY KEY,
  body       TEXT NOT NULL
);

-- Every send try and every decision about a post (sent, failed, retry, held, skipped, cancelled), newest history for reports.
-- channel_name / listing_title are copied in so history still reads properly after a channel or listing is removed.
CREATE TABLE IF NOT EXISTS post_attempts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  at            TEXT NOT NULL,
  job_id        INTEGER,
  channel_id    INTEGER,
  listing_id    INTEGER,
  channel_name  TEXT,
  listing_title TEXT,
  post_type     INTEGER,
  outcome       TEXT NOT NULL,            -- sent | failed | retry | rate_limited | held | skipped | cancelled
  attempt_no    INTEGER NOT NULL DEFAULT 0,
  error_code    INTEGER,                  -- Telegram error code when there was one
  message       TEXT,                     -- error text, or the reason for held / skipped / cancelled
  latency_ms    INTEGER,
  message_id    TEXT,
  post_url      TEXT
);
CREATE INDEX IF NOT EXISTS idx_attempts_at ON post_attempts (at);
CREATE INDEX IF NOT EXISTS idx_attempts_channel ON post_attempts (channel_id, at);
CREATE INDEX IF NOT EXISTS idx_attempts_listing ON post_attempts (listing_id);

-- One short link per (post, channel). Clicks on it are counted, then the visitor is sent to the listing.
CREATE TABLE IF NOT EXISTS short_links (
  code        TEXT PRIMARY KEY,
  job_id      INTEGER UNIQUE,
  listing_id  INTEGER,
  channel_id  INTEGER,
  target_url  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS link_clicks (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  code     TEXT NOT NULL,
  at       TEXT NOT NULL,
  visitor  TEXT,                          -- short hash of ip + browser + day, never the raw ip
  is_bot   INTEGER NOT NULL DEFAULT 0,
  ua       TEXT
);
CREATE INDEX IF NOT EXISTS idx_clicks_code ON link_clicks (code, at);

-- RSS / Atom feeds. New items become type 6 (Article) listings and are posted to channel_ids.
CREATE TABLE IF NOT EXISTS sources (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL,
  feed_url        TEXT NOT NULL,
  site_url        TEXT,
  channel_ids     TEXT NOT NULL DEFAULT '[]',
  keywords        TEXT NOT NULL DEFAULT '[]',   -- optional: only items whose title/summary contain one of these
  interval_min    INTEGER NOT NULL DEFAULT 30,
  enabled         INTEGER NOT NULL DEFAULT 1,
  last_checked_at TEXT,
  last_error      TEXT,
  last_new_count  INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Additive migrations (CREATE TABLE IF NOT EXISTS won't add columns to an existing database).
const jobCols = db.prepare("PRAGMA table_info(post_jobs)").all().map((c) => c.name);
if (!jobCols.includes("planned_at")) db.exec("ALTER TABLE post_jobs ADD COLUMN planned_at TEXT"); // slot chosen by the auto scheduler
if (!jobCols.includes("pinned")) db.exec("ALTER TABLE post_jobs ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"); // 1 = admin chose the time, planner must not move it
db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_planned ON post_jobs (channel_id, status, planned_at)");

// Channels now cover several platforms. chat_id holds the target (Telegram chat, Facebook Page id, Instagram user id, LinkedIn author urn),
// token_enc the access token, bot_username the account's display name, and config extra non-secret settings.
const chCols = db.prepare("PRAGMA table_info(channels)").all().map((c) => c.name);
if (!chCols.includes("config")) db.exec("ALTER TABLE channels ADD COLUMN config TEXT");
if (!chCols.includes("token_expires_at")) db.exec("ALTER TABLE channels ADD COLUMN token_expires_at TEXT");
if (!chCols.includes("token_status")) db.exec("ALTER TABLE channels ADD COLUMN token_status TEXT NOT NULL DEFAULT 'ok'"); // ok | expiring | needs_reauth
if (!chCols.includes("token_checked_at")) db.exec("ALTER TABLE channels ADD COLUMN token_checked_at TEXT");
// Who owns a channel / source. NULL = the instance owner's own. Not filtered on yet: it is here so customer accounts can be added later without a migration.
if (!chCols.includes("owner_id")) db.exec("ALTER TABLE channels ADD COLUMN owner_id INTEGER");
// Built-in sign-in: people have a password stored as a scrypt hash, and set it through a one-time link (invite / reset).
const userCols = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
if (!userCols.includes("password_hash")) db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT");
db.exec(`CREATE TABLE IF NOT EXISTS user_tokens (
  token_hash TEXT PRIMARY KEY,                           -- sha256 of the link token; the token itself is never stored
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL,                              -- invite | reset
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
const srcCols = db.prepare("PRAGMA table_info(sources)").all().map((c) => c.name);
if (!srcCols.includes("owner_id")) db.exec("ALTER TABLE sources ADD COLUMN owner_id INTEGER");

// Templates are per platform now. Copy the old Telegram-only ones across once.
db.exec(`CREATE TABLE IF NOT EXISTS post_templates (
  platform  TEXT NOT NULL,
  post_type INTEGER NOT NULL,
  body      TEXT NOT NULL,
  PRIMARY KEY (platform, post_type)
)`);
db.exec("INSERT OR IGNORE INTO post_templates (platform, post_type, body) SELECT 'telegram', post_type, body FROM templates");

const iso = () => new Date().toISOString();

function kvGet(key, fallback = null) {
  const r = db.prepare("SELECT value FROM kv WHERE key = ?").get(key);
  return r ? JSON.parse(r.value) : fallback;
}
function kvSet(key, value) {
  db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
    key,
    JSON.stringify(value)
  );
}

// node:sqlite has no .transaction() helper.
function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

module.exports = { db, iso, kvGet, kvSet, tx };
