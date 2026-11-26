const { testCookie } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db } = require("../src/db");
const { encrypt } = require("../src/crypto");
const { upsertListing } = require("../src/feed");
const scheduler = require("../src/scheduler");
const tg = require("../src/telegram");
const { saveSettings } = require("../src/settings");
const app = require("../src/server");

let server, base;
test.before(async () => { server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const call = async (path, { method = "GET", body } = {}) => {
  const res = await fetch(base + "/api" + path, { method, headers: { cookie: testCookie(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
let n = 0;
const listing = (seller = "s" + (n % 8)) => upsertListing({ postType: 1 + (n % 4), postTypeSlug: "product", publicId: "a" + ++n, sellerId: seller, status: 1, updatedAt: new Date(Date.now() - n * 1000).toISOString(), title: "Listing " + n, url: "https://acme.com/device/a" + n, imageUrl: "https://img/" + n, summary: "ok" });
const setup = (o = {}) => {
  db.exec("DELETE FROM post_jobs; DELETE FROM listings; DELETE FROM channels;");
  saveSettings({ paused: false, timezone: "UTC" });
  return Number(db.prepare("INSERT INTO channels (name, chat_id, token_enc, daily_cap, min_gap_min, windows) VALUES (?,?,?,?,?,?)").run("Test", "@c", encrypt("t"), o.cap ?? 30, o.gap ?? 10, JSON.stringify(o.windows ?? ["09:00-21:00"])).lastInsertRowid);
};
const fill = (count) => { for (let i = 0; i < count; i++) scheduler.enqueueForListing(listing().id); };
const perDay = (items) => items.reduce((m, i) => ((m[i.day] = (m[i.day] || 0) + 1), m), {});

test("auth is required", async () => {
  const r = await fetch(base + "/api/calendar");
  assert.equal(r.status, 401);
});

test("100 queued listings with a cap of 30 spread over 4 days, never above the cap, every one planned", async () => {
  setup(); fill(100);
  const { body } = await call("/calendar?days=10");
  const counts = Object.values(perDay(body.items));
  assert.equal(body.items.length, 100);
  assert.ok(counts.every((c) => c <= 30), JSON.stringify(counts));
  assert.equal(counts.length, 4);
  assert.deepEqual(body.unplanned, { held: 0, noSlot: 0 });
  // usage numbers match the items
  for (const d of body.days) for (const c of d.channels) assert.equal(c.planned + c.sent, (perDay(body.items)[d.date] || 0));
  // anything that landed after the day it was queued carries a "moved from" date
  const moved = body.items.filter((i) => i.movedFrom);
  assert.ok(moved.length >= 70, `moved ${moved.length}`);
  assert.ok(moved.every((i) => i.movedFrom < i.day));
});

test("changing the cap re-plans the calendar immediately", async () => {
  const cid = setup(); fill(40);
  const before = (await call("/calendar?days=10")).body;
  assert.ok(Math.max(...Object.values(perDay(before.items))) <= 30);
  const r = await call(`/channels/${cid}`, { method: "PATCH", body: { dailyCap: 10 } });
  assert.equal(r.status, 200);
  const after = (await call("/calendar?days=10")).body;
  assert.ok(Math.max(...Object.values(perDay(after.items))) <= 10);
  assert.equal(after.items.length, 40);
  assert.ok(Object.keys(perDay(after.items)).length >= 4);
});

test("dropping a post on a day takes that day's first free slot and fixes it there", async () => {
  setup(); fill(10);
  const cal = (await call("/calendar?days=10")).body;
  const job = cal.items[0];
  const target = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const r = await call(`/jobs/${job.id}/time`, { method: "PATCH", body: { day: target } });
  assert.equal(r.status, 200);
  assert.equal(r.body.job.pinned, true);
  assert.equal(r.body.job.plannedAt.slice(0, 10), target);
  assert.equal(r.body.job.plannedAt.slice(11, 16), "09:00"); // first slot of the window
  const again = (await call("/calendar?days=10")).body.items.find((i) => i.id === job.id);
  assert.equal(again.pinned, true);
  assert.equal(again.day, target);
  // a second post dropped on the same day takes the next slot, not the same one
  const second = cal.items.find((i) => i.id !== job.id);
  const r2 = await call(`/jobs/${second.id}/time`, { method: "PATCH", body: { day: target } });
  assert.equal(r2.status, 200);
  assert.notEqual(r2.body.job.plannedAt, r.body.job.plannedAt);
});

test("dropping on a post takes exactly that post's time; bad moves return 4xx with a reason", async () => {
  setup(); fill(5);
  const items = (await call("/calendar?days=10")).body.items;
  const [a, b] = [items[0], items[2]];
  const ok = await call(`/jobs/${a.id}/time`, { method: "PATCH", body: { plannedAt: b.at } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.job.plannedAt, new Date(b.at).toISOString());
  const past = await call(`/jobs/${b.id}/time`, { method: "PATCH", body: { plannedAt: "2020-01-01T10:00:00Z" } });
  assert.equal(past.status, 409); assert.match(past.body.error, /future/);
  const hours = await call(`/jobs/${b.id}/time`, { method: "PATCH", body: { plannedAt: new Date(Date.UTC(2030, 0, 1, 23, 0)).toISOString() } });
  assert.equal(hours.status, 409); assert.match(hours.body.error, /posting hours/);
  const junk = await call(`/jobs/${b.id}/time`, { method: "PATCH", body: { plannedAt: "nope" } });
  assert.equal(junk.status, 400);
  const noday = await call(`/jobs/${b.id}/time`, { method: "PATCH", body: { day: "2020-01-01" } });
  assert.equal(noday.status, 409); assert.match(noday.body.error, /No free slot/);
});

test("a listing archived after it was planned leaves the calendar", async () => {
  setup(); fill(5);
  const before = (await call("/calendar?days=10")).body.items;
  const gone = before[0];
  const l = db.prepare("SELECT listing_id FROM post_jobs WHERE id=?").get(gone.id);
  db.prepare("UPDATE listings SET status=3 WHERE id=?").run(l.listing_id);
  scheduler.cancelPendingForListing(l.listing_id, "listing_status_3");
  const after = (await call("/calendar?days=10")).body.items;
  assert.equal(after.length, 4);
  assert.ok(!after.some((i) => i.id === gone.id));
});

test("pause keeps the plan visible and sends nothing; resume sends at the slot", async () => {
  setup({ windows: [] }); fill(3);
  const sent = [];
  const orig = tg.sendPost; tg.sendPost = async (t, c, r) => { sent.push(r.html); return { message_id: sent.length }; };
  try {
    await call("/pause", { method: "POST", body: { paused: true } });
    const plan = (await call("/calendar?days=3")).body.items;
    assert.equal(plan.length, 3);
    await scheduler.runDispatch(new Date(Date.now() + 86400000)); // even far in the future, paused means nothing goes out
    assert.equal(sent.length, 0);
    await call("/pause", { method: "POST", body: { paused: false } });
    const due = new Date(new Date(plan[0].at).getTime() + 5000);
    await scheduler.runDispatch(due);
    assert.equal(sent.length, 1);
  } finally { tg.sendPost = orig; }
});

test("channel and type filters narrow the calendar", async () => {
  const cid = setup(); fill(20);
  const other = Number(db.prepare("INSERT INTO channels (name, chat_id, token_enc, daily_cap, min_gap_min, windows) VALUES (?,?,?,?,?,?)").run("Other", "@o", encrypt("t"), 30, 10, '["09:00-21:00"]').lastInsertRowid);
  db.exec(`UPDATE channels SET post_types='[1]' WHERE id=${other}`);
  scheduler.replanAll();
  const all = (await call("/calendar?days=5")).body.items;
  const only = (await call(`/calendar?days=5&channelId=${cid}`)).body.items;
  assert.ok(only.length <= all.length && only.every((i) => i.channelId === cid));
});
