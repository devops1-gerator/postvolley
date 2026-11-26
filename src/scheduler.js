// Two loops drive everything:
//
//  1. INGEST (every ~2 min, or immediately via POST /hooks/ingest-now):
//     pull items changed in the listings API (FEED_URL, if set) since the cursor -> upsert -> for listings that are
//     published (status 1) create ONE job per eligible channel (idempotent, so edits and
//     re-publishes never double-post); for listings no longer published, cancel pending jobs.
//
//  2. PLAN (planner.js, re-run on every change and every tick, only writes when something moved):
//     every queued job gets a planned_at slot. Slots follow the channel's posting hours, daily cap and
//     minimum gap; what doesn't fit today rolls to tomorrow. Sellers take turns (round robin), newest
//     listing first. Times the admin picked by hand are "pinned" and never moved.
//
//  3. DISPATCH (every ~30 s): per channel, send the job whose planned_at has arrived. Window, cap and
//     gap are still checked here as a safety net.
const { db, iso, tx, kvGet, kvSet } = require("./db");
const config = require("./config");
const feed = require("./feed");
const { ARTICLE_ID } = require("./templates");
const tg = require("./telegram");
const { decrypt } = require("./crypto");
const { getSettings } = require("./settings");
const { renderFor } = require("./render");
const adapters = require("./adapters");
const mediaLib = require("./media");
const { inWindows, startOfLocalDayIso, localDay, zonedToUtc, addDaysStr } = require("./time");
const { logAttempt, logDecision } = require("./log");
const links = require("./links");
const alerts = require("./alerts");
const tokens = require("./tokens");
const { planChannel, daySlots, GAP_TOL_MS } = require("./planner");
const log = (...a) => console.log(new Date().toISOString(), "[scheduler]", ...a);

const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const channelRow = (id) => db.prepare("SELECT * FROM channels WHERE id = ?").get(id);
const listingPayload = (row) => ({ ...parseJson(row.payload, {}), status: row.status });

// ---------------------------------------------------------------- enqueue

/** channelIds: post to exactly these channels (RSS sources choose their own); without it the channel's "Carries" types decide. */
function enqueueForListing(listingId, { settings = getSettings(), channelIds = null } = {}) {
  const l = db.prepare("SELECT * FROM listings WHERE id = ?").get(listingId);
  if (!l || l.status !== 1) return 0;
  if (l.post_type === ARTICLE_ID && !channelIds) return 0; // feed articles only go where their source says
  const listing = listingPayload(l);
  let created = 0;
  for (const ch of db.prepare("SELECT * FROM channels WHERE enabled = 1").all()) {
    if (channelIds ? !channelIds.includes(ch.id) : !parseJson(ch.post_types, []).includes(l.post_type)) continue;
    const r = renderFor(ch.platform, listing, { settings });
    let status = "queued", reason = null;
    if (r.blockers.length) { status = "skipped"; reason = r.blockers.join(","); }
    else if (r.claims.length && settings.claimsAction === "hold") { status = "held"; reason = `claims:${r.claims.join("|")}`; }
    const res = db
      .prepare("INSERT OR IGNORE INTO post_jobs (listing_id, channel_id, status, reason, scheduled_at, idempotency_key) VALUES (?,?,?,?,?,?)")
      .run(l.id, ch.id, status, reason, iso(), `${l.id}:${ch.id}`);
    created += Number(res.changes);
    if (Number(res.changes) && status !== "queued") logAttempt({ id: Number(res.lastInsertRowid), channel_id: ch.id, listing_id: l.id }, status, { message: reason });
  }
  return created;
}

function cancelPendingForListing(listingId, reason) {
  const ids = db.prepare("SELECT id FROM post_jobs WHERE listing_id=? AND status IN ('queued','held')").all(listingId).map((r) => r.id);
  db.prepare("UPDATE post_jobs SET status='cancelled', reason=? WHERE listing_id=? AND status IN ('queued','held')").run(reason, listingId);
  ids.forEach((id) => logDecision(id, "cancelled", reason));
}

/** Admin-initiated post of a listing to chosen channels. With a time the slot is pinned there; without one the planner picks it. */
function enqueueManual(listingId, channelIds, scheduledAt) {
  const when = scheduledAt ? new Date(scheduledAt).toISOString() : iso();
  const pin = scheduledAt ? 1 : 0;
  const ids = [];
  tx(() => {
    for (const cid of channelIds) {
      const r = db
        .prepare("INSERT INTO post_jobs (listing_id, channel_id, status, reason, scheduled_at, planned_at, pinned, idempotency_key) VALUES (?,?,?,?,?,?,?,?)")
        .run(listingId, cid, "queued", "approved", when, pin ? when : null, pin, `${listingId}:${cid}:manual:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`);
      ids.push(Number(r.lastInsertRowid));
    }
  });
  replanAll();
  return ids;
}

// ---------------------------------------------------------------- planning

/** Recompute planned_at for one channel's queued jobs. Returns how many jobs moved. */
function replanChannel(chId, now = new Date(), settings = getSettings()) {
  const ch = channelRow(chId);
  if (!ch) return 0;
  if (!ch.enabled) {
    return Number(db.prepare("UPDATE post_jobs SET planned_at=NULL WHERE channel_id=? AND status='queued' AND pinned=0 AND planned_at IS NOT NULL").run(chId).changes);
  }
  const since = new Date(new Date(startOfLocalDayIso(now, settings.timezone)).getTime() - 24 * 3600000).toISOString();
  const sentTimes = db.prepare("SELECT sent_at FROM post_jobs WHERE channel_id=? AND status='sent' AND sent_at >= ?").all(chId, since).map((r) => new Date(r.sent_at).getTime());
  const todayStart = startOfLocalDayIso(now, settings.timezone);
  const sentBySeller = Object.fromEntries(
    db.prepare("SELECT l.seller_id s, COUNT(*) c FROM post_jobs j JOIN listings l ON l.id=j.listing_id WHERE j.channel_id=? AND j.status='sent' AND j.sent_at >= ? GROUP BY l.seller_id").all(chId, todayStart).map((r) => [r.s, r.c])
  );
  const pinned = db.prepare("SELECT id, planned_at FROM post_jobs WHERE channel_id=? AND status='queued' AND pinned=1 AND planned_at IS NOT NULL").all(chId).map((r) => ({ id: r.id, at: new Date(r.planned_at).getTime() }));
  const jobs = db
    .prepare(
      `SELECT j.id, j.scheduled_at, j.created_at, j.planned_at, l.seller_id, l.source_updated_at
       FROM post_jobs j JOIN listings l ON l.id = j.listing_id
       WHERE j.channel_id=? AND j.status='queued' AND j.pinned=0 AND j.force=0`
    )
    .all(chId);

  const { plans } = planChannel({
    now: now.getTime(), tz: settings.timezone,
    channel: { cap: ch.daily_cap, gapMin: ch.min_gap_min, windows: parseJson(ch.windows, []) },
    sentTimes, sentBySeller, pinned,
    jobs: jobs.map((j) => ({ id: j.id, sellerId: j.seller_id, createdAt: j.created_at, listingUpdatedAt: j.source_updated_at, notBefore: new Date(j.scheduled_at).getTime() })),
  });

  let moved = 0;
  const upd = db.prepare("UPDATE post_jobs SET planned_at=? WHERE id=?");
  tx(() => {
    for (const j of jobs) {
      const t = plans.get(j.id);
      const next = t == null ? null : new Date(t).toISOString();
      if (next !== j.planned_at) { upd.run(next, j.id); moved++; }
    }
  });
  return moved;
}

/** First slot on local day "YYYY-MM-DD" that is still ahead, inside the posting hours, with cap left and gap respected. */
function firstFreeSlot(ch, dayStr, excludeJobId, now = new Date(), settings = getSettings()) {
  const slots = daySlots({ day: dayStr, tz: settings.timezone, windows: parseJson(ch.windows, []), cap: ch.daily_cap, gapMin: ch.min_gap_min });
  for (const at of slots) {
    if (at < now.getTime() + 60000) continue;
    if (checkPinnedTime(ch, at, excludeJobId, now, settings) === null) return new Date(at);
  }
  return null;
}

function replanAll(now = new Date()) {
  const settings = getSettings();
  let moved = 0;
  for (const ch of db.prepare("SELECT id FROM channels").all()) moved += replanChannel(ch.id, now, settings);
  return moved;
}

/**
 * Can the admin put a post at `whenMs` on this channel? Returns an error string, or null if fine.
 * Auto-planned posts don't block it (the planner just pushes the last one to the next day);
 * only posts already sent or pinned by hand use up the day.
 */
function checkPinnedTime(ch, whenMs, excludeJobId, now = new Date(), settings = getSettings()) {
  const tz = settings.timezone;
  if (whenMs < now.getTime() - 60000) return "Pick a time in the future.";
  const windows = parseJson(ch.windows, []);
  if (!inWindows(new Date(whenMs), tz, windows)) return `That time is outside the posting hours (${windows.join(", ")}).`;
  const day = localDay(new Date(whenMs), tz);
  const dayStart = new Date(startOfLocalDayIso(new Date(whenMs), tz)).getTime();
  const dayEnd = dayStart + 24 * 3600000;
  const fixed = [
    ...db.prepare("SELECT sent_at t FROM post_jobs WHERE channel_id=? AND status='sent' AND sent_at >= ? AND sent_at < ?").all(ch.id, new Date(dayStart).toISOString(), new Date(dayEnd).toISOString()).map((r) => new Date(r.t).getTime()),
    ...db.prepare("SELECT planned_at t FROM post_jobs WHERE channel_id=? AND status='queued' AND pinned=1 AND id != ? AND planned_at >= ? AND planned_at < ?").all(ch.id, excludeJobId || 0, new Date(dayStart).toISOString(), new Date(dayEnd).toISOString()).map((r) => new Date(r.t).getTime()),
  ];
  if (fixed.length >= ch.daily_cap) return `${day} is full (${fixed.length}/${ch.daily_cap} already posted or fixed by hand).`;
  if (fixed.some((t) => Math.abs(t - whenMs) < ch.min_gap_min * 60000 - GAP_TOL_MS)) return `Too close to another post (minimum gap is ${ch.min_gap_min} min).`;
  return null;
}

// ---------------------------------------------------------------- ingest

let ingesting = false;
async function runIngest() {
  if (ingesting) return { skipped: true };
  ingesting = true;
  try {
    const settings = getSettings();
    let enq = 0, cancelled = 0;
    const total = await feed.sync((res) => {
      if (res.status === 1) enq += enqueueForListing(res.id, { settings });
      else if (res.statusChanged && !res.isNew) { cancelPendingForListing(res.id, `listing_status_${res.status}`); cancelled++; }
    });
    kvSet("sync_fail_since", null);
    if (total) { replanAll(); log(`ingest: ${total} listings changed, ${enq} jobs queued, ${cancelled} listings unpublished`); }
    return { total, enqueued: enq, cancelled };
  } catch (e) {
    kvSet("last_sync", { at: iso(), ok: false, error: e.message });
    if (!kvGet("sync_fail_since")) kvSet("sync_fail_since", iso());
    log("ingest failed:", e.message);
    return { error: e.message };
  } finally {
    ingesting = false;
  }
}

// ---------------------------------------------------------------- dispatch

function channelState(ch, now = new Date(), settings = getSettings()) {
  if (!ch.enabled) return { state: "disabled", sentToday: 0, cap: ch.daily_cap };
  const dayStart = startOfLocalDayIso(now, settings.timezone);
  const sentToday = db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE channel_id=? AND status='sent' AND sent_at>=?").get(ch.id, dayStart).c;
  const last = db.prepare("SELECT MAX(sent_at) t FROM post_jobs WHERE channel_id=? AND status='sent'").get(ch.id).t;
  const gapMs = ch.min_gap_min * 60000;
  const gapLeftSec = last ? Math.max(0, Math.ceil((new Date(last).getTime() + gapMs - now.getTime()) / 1000)) : 0;
  const open = inWindows(now, settings.timezone, parseJson(ch.windows, []));
  let state = "ready";
  if (!open) state = "outside_window";
  else if (sentToday >= ch.daily_cap) state = "cap_reached";
  else if (gapLeftSec > 0) state = "cooling";
  return { state, sentToday, cap: ch.daily_cap, gapLeftSec, inWindow: open, dayStart };
}

function pickJob(ch, now, st) {
  const nowIso = now.toISOString();
  const forced = db.prepare("SELECT id FROM post_jobs WHERE status='queued' AND channel_id=? AND force=1 ORDER BY id LIMIT 1").get(ch.id);
  if (forced) return forced.id;
  if (st.state !== "ready") return null;
  // The planner already decided the order (seller round robin, newest first); send the earliest job that is due.
  const row = db
    .prepare("SELECT id FROM post_jobs WHERE status='queued' AND channel_id=? AND planned_at IS NOT NULL AND planned_at <= ? AND scheduled_at <= ? ORDER BY planned_at ASC, id ASC LIMIT 1")
    .get(ch.id, nowIso, nowIso);
  return row ? row.id : null;
}

async function sendJob(jobId, settings, now = new Date()) {
  // Claim atomically so two ticks (or a manual "post now") can never send the same job twice.
  const claim = db.prepare("UPDATE post_jobs SET status='sending', attempts=attempts WHERE id=? AND status='queued'").run(jobId);
  if (!Number(claim.changes)) return null;

  const job = db.prepare("SELECT * FROM post_jobs WHERE id=?").get(jobId);
  const l = db.prepare("SELECT * FROM listings WHERE id=?").get(job.listing_id);
  const ch = channelRow(job.channel_id);
  const finish = (status, extra = {}) => {
    db.prepare("UPDATE post_jobs SET status=?, reason=COALESCE(?, reason), last_error=?, message_id=?, post_url=?, sent_at=?, scheduled_at=COALESCE(?, scheduled_at), attempts=? WHERE id=?").run(
      status, extra.reason ?? null, extra.error ?? null, extra.messageId ?? null, extra.postUrl ?? null,
      extra.sentAt ?? null, extra.scheduledAt ?? null, extra.attempts ?? job.attempts, job.id
    );
    // post log: a job going back to "queued" with an error is a retry (or Telegram's flood wait); anything else is the final outcome
    const outcome = status === "queued" ? (extra.rateLimited ? "rate_limited" : extra.error ? "retry" : null) : status;
    if (outcome) logAttempt(job, outcome, { at: now.toISOString(), attemptNo: extra.attempts ?? job.attempts, errorCode: extra.errorCode, message: extra.error || extra.reason, latencyMs: extra.latencyMs, messageId: extra.messageId, postUrl: extra.postUrl });
    return { id: job.id, status, ...extra };
  };

  if (!l || !ch) return finish("cancelled", { reason: "missing_listing_or_channel" });
  if (l.status !== 1 && !job.force) return finish("cancelled", { reason: `listing_status_${l.status}` });

  const payload = listingPayload(l);
  const adapter = adapters.get(ch.platform);
  const check = renderFor(ch.platform, payload, { settings });
  if (check.blockers.length) return finish("skipped", { reason: check.blockers.join(",") });
  if (check.claims.length && job.reason !== "approved" && settings.claimsAction === "hold")
    return finish("held", { reason: `claims:${check.claims.join("|")}` });

  // Link used in the post: UTM-tagged listing link, or our short link (click counting) when LINK_BASE_URL / PUBLIC_BASE_URL is a public https address.
  const target = links.withUtm(payload.url, { channel: ch.name, postType: payload.postType, source: ch.platform });
  const code = links.ensureLink(job, target);
  const outUrl = links.trackingEnabled() ? links.linkUrl(code) : target;
  const rendered = renderFor(ch.platform, { ...payload, url: outUrl }, { settings });
  const post = { ...rendered, url: outUrl, title: payload.title };

  const t0 = Date.now();
  try {
    // Facebook / LinkedIn upload the picture, Instagram fetches it from our public link: make the JPEG each one needs first.
    const media = adapter.media && payload.imageUrl ? await mediaLib.prepare(payload.imageUrl, adapter.media.variant) : null;
    const res = await adapter.publish({ channel: ch, token: decrypt(ch.token_enc), post, media });
    db.prepare("UPDATE channels SET last_error=NULL, token_status=CASE WHEN token_status='needs_reauth' THEN 'ok' ELSE token_status END WHERE id=?").run(ch.id); // it just worked, so the token is fine
    return finish("sent", { sentAt: now.toISOString(), messageId: res.externalId, postUrl: res.url, latencyMs: Date.now() - t0, attempts: job.attempts + 1 });
  } catch (e) {
    const latencyMs = Date.now() - t0;
    if (e.retryAfter) {
      // Platform flood control / daily limit: wait as told, doesn't count as a failed attempt.
      return finish("queued", { error: e.message, errorCode: e.code, latencyMs, rateLimited: true, scheduledAt: new Date(now.getTime() + (e.retryAfter + 1) * 1000).toISOString() });
    }
    db.prepare("UPDATE channels SET last_error=?, token_status=CASE WHEN ? THEN 'needs_reauth' ELSE token_status END WHERE id=?").run(`${e.code || ""} ${e.message}`.trim(), e.authFailed ? 1 : 0, ch.id);
    const attempts = job.attempts + 1;
    if (e.permanent || attempts >= settings.maxAttempts) {
      alerts.onPostFailed({ ch, title: payload.title, error: e.message, code: e.code, authFailed: !!e.authFailed, now });
      return finish("failed", { error: e.message, errorCode: e.code, latencyMs, attempts });
    }
    return finish("queued", { error: e.message, errorCode: e.code, latencyMs, attempts, scheduledAt: new Date(now.getTime() + 2 ** attempts * 60000).toISOString() });
  }
}

/** First slot that is still ahead and not already taken by a planned post (looks 7 days out). */
function nextFreeSlot(ch, now = new Date(), settings = getSettings()) {
  const tz = settings.timezone, today = localDay(now, tz);
  const windows = parseJson(ch.windows, []);
  for (let i = 0; i < 8; i++) {
    const day = addDaysStr(today, i);
    const from = zonedToUtc(day, 0, tz).toISOString(), to = zonedToUtc(addDaysStr(day, 1), 0, tz).toISOString();
    const sent = db.prepare("SELECT sent_at t FROM post_jobs WHERE channel_id=? AND status='sent' AND sent_at >= ? AND sent_at < ?").all(ch.id, from, to).map((r) => new Date(r.t).getTime());
    const planned = db.prepare("SELECT planned_at t FROM post_jobs WHERE channel_id=? AND status='queued' AND planned_at >= ? AND planned_at < ?").all(ch.id, from, to).map((r) => new Date(r.t).getTime());
    if (sent.length + planned.length >= ch.daily_cap) continue;
    for (const at of daySlots({ day, tz, windows, cap: ch.daily_cap, gapMin: ch.min_gap_min })) {
      if (at < now.getTime() + 60000) continue;
      if (planned.some((t) => Math.abs(t - at) < 30000)) continue;
      if (sent.some((t) => Math.abs(t - at) < ch.min_gap_min * 60000 - GAP_TOL_MS)) continue;
      return new Date(at);
    }
  }
  return null;
}

/** Daily limits panel: per channel, what is used, what is left and when things happen next. */
function channelLimits(now = new Date(), settings = getSettings()) {
  const tz = settings.timezone, today = localDay(now, tz);
  const from = zonedToUtc(today, 0, tz).toISOString(), to = zonedToUtc(addDaysStr(today, 1), 0, tz).toISOString();
  return db.prepare("SELECT * FROM channels ORDER BY id").all().map((ch) => {
    const st = channelState(ch, now, settings);
    const plannedToday = db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE channel_id=? AND status='queued' AND planned_at >= ? AND planned_at < ?").get(ch.id, from, to).c;
    const queued = db.prepare("SELECT COUNT(*) c, MIN(CASE WHEN planned_at >= ? THEN planned_at END) next FROM post_jobs WHERE channel_id=? AND status='queued'").get(new Date(now.getTime() - 90000).toISOString(), ch.id);
    return {
      channelId: ch.id, name: ch.name, enabled: !!ch.enabled, state: st.state, cap: ch.daily_cap, sentToday: st.sentToday || 0,
      remaining: Math.max(0, ch.daily_cap - (st.sentToday || 0)), plannedToday, queued: queued.c, nextPostAt: queued.next || null,
      nextFreeSlot: ch.enabled ? (nextFreeSlot(ch, now, settings)?.toISOString() ?? null) : null,
      resetsAt: zonedToUtc(addDaysStr(today, 1), 0, tz).toISOString(), windows: parseJson(ch.windows, []), minGapMin: ch.min_gap_min,
      platform: ch.platform, hint: "Telegram allows about 20 messages a minute per channel and has no daily post limit. The cap here is your own choice to keep the channel from feeling spammy.",
    };
  });
}

let dispatching = false;
async function runDispatch(now = new Date()) {
  if (dispatching) return [];
  dispatching = true;
  try {
    const settings = getSettings();
    if (settings.paused) return [];
    // housekeeping: jobs that sat queued too long are no longer worth posting
    const cutoff = new Date(now.getTime() - settings.maxQueueAgeHours * 3600000).toISOString();
    const stale = db.prepare("SELECT id FROM post_jobs WHERE status IN ('queued','held') AND force=0 AND created_at < ?").all(cutoff).map((r) => r.id);
    if (stale.length) {
      db.prepare("UPDATE post_jobs SET status='skipped', reason='stale' WHERE status IN ('queued','held') AND force=0 AND created_at < ?").run(cutoff);
      stale.forEach((id) => logDecision(id, "skipped", "stale (waited too long)", now.toISOString()));
    }

    replanAll(now); // cheap, and only writes when a slot actually changed
    const results = [];
    for (const ch of db.prepare("SELECT * FROM channels WHERE enabled=1").all()) {
      const st = channelState(ch, now, settings);
      const id = pickJob(ch, now, st);
      if (id) {
        const r = await sendJob(id, settings, now);
        if (r) results.push(r);
      }
    }
    return results;
  } finally {
    dispatching = false;
  }
}

function recoverStuck() {
  const n = db.prepare("UPDATE post_jobs SET status='queued' WHERE status='sending'").run().changes;
  if (Number(n)) log(`recovered ${n} jobs left in 'sending' by a previous crash`);
}

function start() {
  recoverStuck();
  const safe = (fn, name) => () => fn().catch((e) => log(`${name} error:`, e.message));
  setTimeout(safe(runIngest, "ingest"), 2000);
  setInterval(safe(runIngest, "ingest"), config.ingestEveryMs).unref();
  setInterval(safe(() => require("./rss").runDue(), "rss"), 60 * 1000).unref(); // each source has its own interval; this just asks who is due
  setInterval(safe(() => runDispatch(), "dispatch"), config.dispatchEveryMs).unref();
  setTimeout(safe(() => tokens.checkAll(), "token check"), 60 * 1000);
  setInterval(safe(() => tokens.checkAll(), "token check"), 6 * 3600 * 1000).unref();
  setInterval(safe(async () => { await alerts.checkStuck(); await alerts.maybeSendSummary(); }, "alerts"), 60 * 1000).unref();
  log(`started: ingest every ${config.ingestEveryMs / 1000}s, dispatch every ${config.dispatchEveryMs / 1000}s`);
}

module.exports = { start, runIngest, runDispatch, enqueueForListing, enqueueManual, cancelPendingForListing, channelState, recoverStuck, sendJob, replanChannel, replanAll, checkPinnedTime, firstFreeSlot, nextFreeSlot, channelLimits };
