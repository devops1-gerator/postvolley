// The post log: one row per send try and per decision about a post. Reports and the Post log screen read from here.
const { db, iso } = require("./db");

/** Record one event. `job` is a post_jobs row (or anything with id / channel_id / listing_id). Never throws. */
function logAttempt(job, outcome, o = {}) {
  try {
    const ch = db.prepare("SELECT name FROM channels WHERE id=?").get(job.channel_id);
    const l = db.prepare("SELECT post_type, payload FROM listings WHERE id=?").get(job.listing_id);
    let title = null;
    try { title = l ? JSON.parse(l.payload).title : null; } catch { /* keep null */ }
    db.prepare(
      `INSERT INTO post_attempts (at, job_id, channel_id, listing_id, channel_name, listing_title, post_type, outcome, attempt_no, error_code, message, latency_ms, message_id, post_url)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(o.at || iso(), job.id ?? null, job.channel_id ?? null, job.listing_id ?? null, ch?.name ?? null, title, l?.post_type ?? null,
      outcome, o.attemptNo ?? 0, o.errorCode ?? null, o.message ?? null, o.latencyMs ?? null, o.messageId ?? null, o.postUrl ?? null);
  } catch (e) { console.error("post log write failed:", e.message); }
}

/** Same, for a job id that may have just changed state (manual skip, stale, unpublished). */
function logDecision(jobId, outcome, message, at) {
  const job = db.prepare("SELECT id, channel_id, listing_id, attempts FROM post_jobs WHERE id=?").get(jobId);
  if (job) logAttempt(job, outcome, { message, at, attemptNo: job.attempts });
}

// "inline keyboard button URL 'https://x/y?z=1' is invalid" -> same bucket however the url/ids differ
const normalizeReason = (m) => String(m || "unknown").replace(/https?:\/\/[^\s'"]+/g, "<url>").replace(/\d{4,}/g, "N").replace(/\s+/g, " ").trim().slice(0, 140);

/**
 * Posts that were sent before the post log existed have no log rows, so they would be missing from Reports.
 * Copy each one in from its job record. Safe to run any number of times (a post that already has a "sent" row is skipped).
 * Only sent posts are copied: they are the only ones with a trustworthy time. Returns how many rows were added.
 */
function backfillSent() {
  const r = db.prepare(
    `INSERT INTO post_attempts (at, job_id, channel_id, listing_id, channel_name, listing_title, post_type, outcome, attempt_no, message, message_id, post_url)
     SELECT j.sent_at, j.id, j.channel_id, j.listing_id, c.name, json_extract(l.payload, '$.title'), l.post_type, 'sent', j.attempts,
            'Sent before the post log existed', j.message_id, j.post_url
     FROM post_jobs j JOIN channels c ON c.id = j.channel_id JOIN listings l ON l.id = j.listing_id
     WHERE j.status = 'sent' AND j.sent_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM post_attempts a WHERE a.job_id = j.id AND a.outcome = 'sent')`
  ).run();
  return Number(r.changes);
}

module.exports = { logAttempt, logDecision, normalizeReason, backfillSent };
