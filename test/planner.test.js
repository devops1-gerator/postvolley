require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { planChannel, daySlots, orderJobs } = require("../src/planner");
const { zonedToUtc, localDay } = require("../src/time");

const TZ = "UTC";
const at = (s) => new Date(s).getTime();
const chan = (o = {}) => ({ cap: 30, gapMin: 10, windows: ["09:00-21:00"], ...o });
const jobs = (n, o = {}) => Array.from({ length: n }, (_, i) => ({ id: i + 1, sellerId: o.seller ?? `s${i}`, createdAt: `2026-10-26T0${i % 9}:00:00Z`, listingUpdatedAt: `2026-10-26T0${i % 9}:30:00Z`, notBefore: 0, ...o }));
const perDay = (plans) => { const m = {}; for (const t of plans.values()) if (t) { const d = localDay(new Date(t), TZ); m[d] = (m[d] || 0) + 1; } return m; };

test("40 published, cap 30 -> 30 today and the other 10 tomorrow", () => {
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan(), jobs: jobs(40) });
  assert.deepEqual(perDay(plans), { "2026-10-26": 30, "2026-10-27": 10 });
});

test("slots are an even grid inside the posting hours (09:00-21:00, cap 30 = every 24 min)", () => {
  const s = daySlots({ day: "2026-10-26", tz: TZ, windows: ["09:00-21:00"], cap: 30, gapMin: 10 });
  assert.equal(s.length, 30);
  assert.equal(new Date(s[0]).toISOString(), "2026-10-26T09:00:00.000Z");
  assert.equal(new Date(s[1]).toISOString(), "2026-10-26T09:24:00.000Z");
  assert.equal(new Date(s[29]).toISOString(), "2026-10-26T20:36:00.000Z"); // 09:00 + 29 x 24 min
});

test("planning in the middle of the day only uses the rest of today", () => {
  const now = at("2026-10-26T15:00:00Z");
  const { plans } = planChannel({ now, tz: TZ, channel: chan(), jobs: jobs(40) });
  const d = perDay(plans);
  assert.ok(d["2026-10-26"] < 30 && d["2026-10-26"] >= 14, JSON.stringify(d));
  assert.equal([...plans.values()].filter((t) => t < now - 90000).length, 0);
  assert.equal(d["2026-10-26"] + d["2026-10-27"] + (d["2026-10-28"] || 0), 40);
});

test("posts already sent today use up today's cap", () => {
  const sent = Array.from({ length: 12 }, (_, i) => at("2026-10-26T09:00:00Z") + i * 24 * 60000);
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan(), sentTimes: sent, jobs: jobs(40) });
  const d = perDay(plans);
  assert.equal(d["2026-10-26"], 18);
  assert.equal(d["2026-10-27"], 22);
});

test("a time fixed by hand is never moved, uses the cap, and keeps the gap around it", () => {
  const pin = at("2026-10-26T12:05:00Z");
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan(), pinned: [{ id: 999, at: pin }], jobs: jobs(40) });
  const d = perDay(plans);
  assert.equal(d["2026-10-26"], 29); // 30 cap - 1 pinned
  for (const t of plans.values()) assert.ok(Math.abs(t - pin) >= 9 * 60000, "too close to the pinned post");
});

test("a retry delay (notBefore) is respected", () => {
  const nb = at("2026-10-26T14:00:00Z");
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan(), jobs: [{ id: 1, sellerId: "a", createdAt: "a", listingUpdatedAt: "a", notBefore: nb }] });
  assert.ok(plans.get(1) >= nb);
});

test("sellers take turns, and a seller's newest listing goes first", () => {
  const list = [
    { id: 1, sellerId: "big", createdAt: "2026-10-26T01:00:00Z", listingUpdatedAt: "2026-10-20T00:00:00Z" },
    { id: 2, sellerId: "big", createdAt: "2026-10-26T01:00:01Z", listingUpdatedAt: "2026-10-25T00:00:00Z" },
    { id: 3, sellerId: "big", createdAt: "2026-10-26T01:00:02Z", listingUpdatedAt: "2026-10-22T00:00:00Z" },
    { id: 4, sellerId: "small", createdAt: "2026-10-26T01:05:00Z", listingUpdatedAt: "2026-10-26T00:00:00Z" },
  ];
  assert.deepEqual(orderJobs(list).map((j) => j.id), [2, 4, 3, 1]);
});

test("when the gap is bigger than cap spacing, the gap wins (cap 100, gap 10 -> 72 slots a day)", () => {
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan({ cap: 100, gapMin: 10 }), jobs: jobs(80) });
  assert.deepEqual(perDay(plans), { "2026-10-26": 72, "2026-10-27": 8 });
});

test("cap 0 plans nothing, and jobs beyond the 30 day horizon get no slot", () => {
  assert.ok([...planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan({ cap: 0 }), jobs: jobs(3) }).plans.values()].every((v) => v === null));
  const { plans } = planChannel({ now: at("2026-10-26T08:00:00Z"), tz: TZ, channel: chan({ cap: 1, windows: ["09:00-10:00"] }), jobs: jobs(35) });
  assert.equal([...plans.values()].filter((v) => v === null).length, 5);
});

test("two windows and a window that wraps midnight both work", () => {
  const two = daySlots({ day: "2026-10-26", tz: TZ, windows: ["09:00-10:00", "18:00-19:00"], cap: 4, gapMin: 5 });
  assert.deepEqual(two.map((t) => new Date(t).toISOString().slice(11, 16)), ["09:00", "09:30", "18:00", "18:30"]);
  const wrap = daySlots({ day: "2026-10-26", tz: TZ, windows: ["22:00-02:00"], cap: 4, gapMin: 5 });
  assert.equal(wrap.length > 0, true);
});

test("local times convert correctly across the New York DST change", () => {
  assert.equal(zonedToUtc("2026-10-31", 9 * 60, "America/New_York").toISOString(), "2026-10-31T13:00:00.000Z"); // EDT
  assert.equal(zonedToUtc("2026-11-01", 9 * 60, "America/New_York").toISOString(), "2026-11-01T14:00:00.000Z"); // EST after the change
  assert.equal(zonedToUtc("2026-10-26", 9 * 60, "Asia/Kolkata").toISOString(), "2026-10-26T03:30:00.000Z");
});

test("rotation stays fair after a post goes out: the seller who just posted goes to the back", () => {
  const list = [
    { id: 1, sellerId: "big", createdAt: "2026-10-26T01:00:00Z", listingUpdatedAt: "2026-10-20T00:00:00Z" },
    { id: 2, sellerId: "big", createdAt: "2026-10-26T01:00:01Z", listingUpdatedAt: "2026-10-25T00:00:00Z" },
    { id: 4, sellerId: "small", createdAt: "2026-10-26T01:05:00Z", listingUpdatedAt: "2026-10-26T00:00:00Z" },
  ];
  assert.deepEqual(orderJobs(list, { big: 1 }).map((j) => j.id), [4, 2, 1]);
});
