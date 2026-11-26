require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { encrypt } = require("../src/crypto");
const { upsertListing } = require("../src/feed");
const tg = require("../src/telegram");
const scheduler = require("../src/scheduler");
const { saveSettings } = require("../src/settings");

const sent = [];
let failWith = null;
tg.sendPost = async (token, chatId, rendered) => {
  if (failWith) throw failWith;
  sent.push({ chatId, html: rendered.html });
  return { message_id: sent.length };
};

let n = 0;
const listing = (o = {}) => upsertListing({
  postType: 1, postTypeSlug: "product", publicId: "p" + ++n, sellerId: "s1", status: 1, updatedAt: new Date().toISOString(),
  title: "Device " + n, url: "https://acme.com/device/p" + n, imageUrl: "https://img/" + n, summary: "ok", ...o,
});
const channel = (o = {}) => Number(db.prepare("INSERT INTO channels (name, chat_id, token_enc, daily_cap, min_gap_min, windows) VALUES (?,?,?,?,?,?)")
  .run(o.name || "c", "@c", encrypt("tok"), o.cap ?? 30, o.gap ?? 0, JSON.stringify(o.windows ?? [])).lastInsertRowid);
const reset = () => { db.exec("DELETE FROM post_jobs; DELETE FROM listings; DELETE FROM channels;"); sent.length = 0; failWith = null; saveSettings({ paused: false, timezone: "UTC" }); };
// Tests run on a fixed, past clock. Jobs are stamped with the real time when they are created, so move that
// "not before" time far back or the planner (correctly) refuses to schedule them earlier than it.
const enq = (id) => { const n = scheduler.enqueueForListing(id); db.exec("UPDATE post_jobs SET scheduled_at='2000-01-01T00:00:00.000Z' WHERE scheduled_at > '2001'"); return n; };
const jobs = () => db.prepare("SELECT * FROM post_jobs ORDER BY id").all();

test("enqueue is idempotent: edits and re-publishes never create a second job", () => {
  reset(); const ch = channel();
  const l = listing();
  assert.equal(enq(l.id), 1);
  assert.equal(enq(l.id), 0);
  upsertListing({ postType: 1, publicId: "p" + n, status: 1, updatedAt: new Date().toISOString(), title: "Edited", url: "u" });
  assert.equal(enq(l.id), 0);
  assert.equal(jobs().length, 1);
});

test("only channels that carry the post type get a job; unpublished listings get none", () => {
  reset(); const a = channel({ name: "a" }); const b = channel({ name: "b" });
  db.prepare("UPDATE channels SET post_types='[2]' WHERE id=?").run(b);
  enq(listing().id);
  assert.deepEqual(jobs().map((j) => j.channel_id), [a]);
  assert.equal(enq(listing({ status: 2 }).id), 0);
});

test("claims -> held, no image -> skipped, held jobs are not sent", async () => {
  reset(); channel();
  enq(listing({ title: "100% guaranteed cure" }).id);
  enq(listing({ imageUrl: null }).id);
  assert.deepEqual(jobs().map((j) => j.status), ["held", "skipped"]);
  await scheduler.runDispatch();
  assert.equal(sent.length, 0);
});

// All dispatch tests pin the clock and use UTC so slot times are predictable.
const T0 = new Date("2026-10-26T00:00:05Z"); // just after the 00:00 slot of an always-open channel
const at = (s) => new Date(s);

test("jobs go out at their planned slots, one per slot, never earlier", async () => {
  reset(); channel({ gap: 10 });
  for (let i = 0; i < 3; i++) enq(listing().id);
  await scheduler.runDispatch(at("2026-10-26T08:00:10Z")); // slot grid is every 48 min: 08:00 is a slot
  assert.equal(sent.length, 1);
  await scheduler.runDispatch(at("2026-10-26T08:20:00Z")); // between slots, nothing is due
  assert.equal(sent.length, 1);
  await scheduler.runDispatch(at("2026-10-26T08:48:10Z"));
  assert.equal(sent.length, 2);
});

test("the planner fills the day by cap and pushes the rest to tomorrow", async () => {
  reset(); channel({ cap: 2 });
  for (let i = 0; i < 4; i++) enq(listing().id);
  scheduler.replanAll(T0);
  const days = db.prepare("SELECT substr(planned_at,1,10) d, COUNT(*) c FROM post_jobs GROUP BY d ORDER BY d").all().map((r) => [r.d, r.c]);
  assert.deepEqual(days, [["2026-10-26", 2], ["2026-10-27", 2]]);
  await scheduler.runDispatch(at("2026-10-26T00:00:10Z"));
  await scheduler.runDispatch(at("2026-10-26T12:00:10Z"));
  await scheduler.runDispatch(at("2026-10-26T12:01:10Z")); // today's cap is used up
  assert.equal(sent.length, 2);
  await scheduler.runDispatch(at("2026-10-27T00:00:10Z"));
  assert.equal(sent.length, 3);
});

test("outside the posting window nothing is sent; the job waits for the next window", async () => {
  reset(); channel({ windows: ["09:00-10:00"] });
  enq(listing().id);
  await scheduler.runDispatch(at("2026-10-26T12:00:00Z"));
  assert.equal(sent.length, 0);
  assert.equal(jobs()[0].planned_at, "2026-10-27T09:00:00.000Z");
  await scheduler.runDispatch(at("2026-10-27T09:00:10Z"));
  assert.equal(sent.length, 1);
});

test("round-robin: a seller with many listings can't starve the others", async () => {
  reset(); channel();
  for (let i = 0; i < 3; i++) enq(listing({ sellerId: "big" }).id);
  enq(listing({ sellerId: "small" }).id);
  await scheduler.runDispatch(T0);
  await scheduler.runDispatch(at("2026-10-26T00:48:10Z"));
  const sellers = db.prepare("SELECT l.seller_id s FROM post_jobs j JOIN listings l ON l.id=j.listing_id WHERE j.status='sent'").all().map((r) => r.s);
  assert.deepEqual(new Set(sellers), new Set(["big", "small"]));
});

test("a time fixed by hand stays put when the plan is recalculated", () => {
  reset(); channel({ cap: 30, windows: ["09:00-21:00"] });
  const l = listing();
  const [id] = scheduler.enqueueManual(l.id, [db.prepare("SELECT id FROM channels").get().id], "2026-10-26T12:05:00Z");
  for (let i = 0; i < 5; i++) enq(listing().id);
  scheduler.replanAll(at("2026-10-26T08:00:00Z"));
  const j = db.prepare("SELECT * FROM post_jobs WHERE id=?").get(id);
  assert.equal(j.planned_at, "2026-10-26T12:05:00.000Z");
  assert.equal(j.pinned, 1);
});

test("checkPinnedTime rejects the past, outside hours, a full day and a too-close time", () => {
  reset(); const cid = channel({ cap: 2, gap: 30, windows: ["09:00-21:00"] });
  const ch = () => db.prepare("SELECT * FROM channels WHERE id=?").get(cid);
  const now = at("2026-10-26T08:00:00Z");
  assert.match(scheduler.checkPinnedTime(ch(), at("2026-10-26T07:00:00Z").getTime(), 0, now), /future/);
  assert.match(scheduler.checkPinnedTime(ch(), at("2026-10-26T22:00:00Z").getTime(), 0, now), /outside the posting hours/);
  assert.equal(scheduler.checkPinnedTime(ch(), at("2026-10-26T10:00:00Z").getTime(), 0, now), null);
  const l = listing();
  scheduler.enqueueManual(l.id, [cid], "2026-10-26T10:00:00Z");
  assert.match(scheduler.checkPinnedTime(ch(), at("2026-10-26T10:10:00Z").getTime(), 0, now), /Too close/);
  scheduler.enqueueManual(listing().id, [cid], "2026-10-26T12:00:00Z");
  assert.match(scheduler.checkPinnedTime(ch(), at("2026-10-26T15:00:00Z").getTime(), 0, now), /is full/);
});

test("unpublishing cancels pending jobs", () => {
  reset(); channel();
  const l = listing(); enq(l.id);
  scheduler.cancelPendingForListing(l.id, "listing_status_3");
  assert.equal(jobs()[0].status, "cancelled");
});

test("a listing archived after queueing is cancelled at send time, not posted", async () => {
  reset(); channel();
  const l = listing(); enq(l.id);
  db.prepare("UPDATE listings SET status=3 WHERE id=?").run(l.id);
  await scheduler.runDispatch(T0);
  assert.equal(sent.length, 0);
  assert.equal(jobs()[0].status, "cancelled");
});

test("telegram flood control reschedules without burning an attempt; permanent errors fail at once", async () => {
  reset(); channel();
  enq(listing().id);
  failWith = new tg.TelegramError(429, "Too Many Requests", 30);
  await scheduler.runDispatch(T0);
  let j = jobs()[0];
  assert.equal(j.status, "queued"); assert.equal(j.attempts, 0);
  assert.ok(new Date(j.scheduled_at) > T0);

  reset(); channel(); enq(listing().id);
  failWith = new tg.TelegramError(403, "bot was kicked");
  await scheduler.runDispatch(T0);
  assert.equal(jobs()[0].status, "failed");
  assert.match(db.prepare("SELECT last_error FROM channels").get().last_error, /kicked/);
});

test("transient errors back off and give up after maxAttempts", async () => {
  reset(); channel({ gap: 0 });
  enq(listing().id);
  failWith = new tg.TelegramError(500, "oops");
  for (let i = 0; i < 4; i++) {
    db.prepare("UPDATE post_jobs SET scheduled_at='2000-01-01T00:00:00Z' WHERE status='queued'").run();
    await scheduler.runDispatch(T0);
  }
  assert.equal(jobs()[0].status, "failed");
  assert.equal(jobs()[0].attempts, 4);
});

test("pause stops everything", async () => {
  reset(); channel(); enq(listing().id);
  saveSettings({ paused: true });
  await scheduler.runDispatch();
  assert.equal(sent.length, 0);
});
