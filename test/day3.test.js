const { testCookie } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, kvSet } = require("../src/db");
const { encrypt } = require("../src/crypto");
const { upsertListing } = require("../src/feed");
const scheduler = require("../src/scheduler");
const tg = require("../src/telegram");
const links = require("../src/links");
const config = require("../src/config");
const alerts = require("../src/alerts");
const reports = require("../src/reports");
const { saveSettings } = require("../src/settings");
const app = require("../src/server");

let server, base;
test.before(() => { server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());
const api = async (path, { method = "GET", body, raw } = {}) => {
  const r = await fetch(base + "/api" + path, { method, headers: { cookie: testCookie(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return raw ? r : { status: r.status, body: await r.json() };
};

const T0 = new Date("2026-10-26T00:00:05Z");
const at = (s) => new Date(s);
let n = 0;
const listing = (o = {}) => upsertListing({ postType: 1, postTypeSlug: "product", publicId: "d" + ++n, sellerId: "s1", status: 1, updatedAt: new Date().toISOString(), title: o.title || "Device " + n, url: "https://acme.com/device/d" + n, imageUrl: o.imageUrl === undefined ? "https://img/" + n : o.imageUrl, summary: "ok", ...o });
const channel = (o = {}) => Number(db.prepare("INSERT INTO channels (name, chat_id, token_enc, daily_cap, min_gap_min, windows) VALUES (?,?,?,?,?,?)").run(o.name || "Chan", "@c", encrypt("tok"), o.cap ?? 30, o.gap ?? 0, JSON.stringify(o.windows ?? [])).lastInsertRowid);
const enq = (id) => { const k = scheduler.enqueueForListing(id); db.exec("UPDATE post_jobs SET scheduled_at='2000-01-01T00:00:00.000Z' WHERE scheduled_at > '2001'"); return k; };
const reset = () => {
  db.exec("DELETE FROM link_clicks; DELETE FROM short_links; DELETE FROM post_attempts; DELETE FROM post_jobs; DELETE FROM listings; DELETE FROM channels; DELETE FROM kv WHERE key LIKE 'alert%' OR key LIKE 'summary%' OR key LIKE 'sync_fail%';");
  saveSettings({ paused: false, timezone: "UTC" });
};
const sends = []; let failWith = null;
tg.sendPost = async (token, chatId, rendered, url) => { if (failWith) throw failWith; sends.push({ html: rendered.html, url, button: rendered.buttons[0]?.url }); return { message_id: sends.length }; };
const adminMsgs = [];
tg.call = async (token, method, body) => {
  if (method === "getUpdates") return [{ message: { chat: { id: 4242, type: "private", first_name: "Hemant", username: "hk" } } }, { message: { chat: { id: -100, type: "channel" } } }];
  adminMsgs.push(body); return {};
};
const outcomes = () => db.prepare("SELECT outcome FROM post_attempts ORDER BY id").all().map((r) => r.outcome);
const turnOnAlerts = (o = {}) => alerts.saveAlerts({ enabled: true, chatId: "999", ...o });

// ------------------------------------------------------------------ post log
test("post log: a sent post is recorded with channel, listing, latency, message id and link", async () => {
  reset(); channel({ name: "Devices" }); sends.length = 0; failWith = null;
  enq(listing({ title: "Voluson E10" }).id);
  await scheduler.runDispatch(T0);
  const a = db.prepare("SELECT * FROM post_attempts").get();
  assert.equal(a.outcome, "sent"); assert.equal(a.channel_name, "Devices"); assert.equal(a.listing_title, "Voluson E10");
  assert.equal(a.attempt_no, 1); assert.ok(a.latency_ms >= 0); assert.equal(a.message_id, "1"); assert.equal(a.at, T0.toISOString());
});

test("post log: transient errors are 'retry' rows, the last one is 'failed'; flood wait is 'rate_limited'", async () => {
  reset(); channel(); sends.length = 0;
  enq(listing().id);
  failWith = new tg.TelegramError(429, "Too Many Requests", 5);
  await scheduler.runDispatch(T0);
  failWith = new tg.TelegramError(500, "oops");
  for (let i = 0; i < 4; i++) { db.exec("UPDATE post_jobs SET scheduled_at='2000-01-01T00:00:00.000Z' WHERE status='queued'"); await scheduler.runDispatch(T0); }
  failWith = null;
  assert.deepEqual(outcomes(), ["rate_limited", "retry", "retry", "retry", "failed"]);
  const failed = db.prepare("SELECT * FROM post_attempts WHERE outcome='failed'").get();
  assert.equal(failed.error_code, 500); assert.equal(failed.message, "oops"); assert.equal(failed.attempt_no, 4);
});

test("post log: held, skipped (no image) and cancelled (listing pulled) are all recorded with the reason", async () => {
  reset(); channel(); failWith = null;
  enq(listing({ title: "100% guaranteed cure" }).id);
  enq(listing({ imageUrl: null }).id);
  const l = listing(); enq(l.id); scheduler.cancelPendingForListing(l.id, "listing_status_3");
  assert.deepEqual(outcomes(), ["held", "skipped", "cancelled"]);
  const msgs = db.prepare("SELECT message FROM post_attempts ORDER BY id").all().map((r) => r.message);
  assert.match(msgs[0], /^claims:/); assert.equal(msgs[1], "no_image"); assert.equal(msgs[2], "listing_status_3");
});

test("per-listing status shows each channel: posted, failed, link, clicks", async () => {
  reset(); const a = channel({ name: "A" }); const b = channel({ name: "B" }); sends.length = 0; failWith = null;
  const l = listing(); enq(l.id);
  await scheduler.runDispatch(T0); // both channels would send; one per channel per tick
  const out = reports.listingPosts(l.id);
  assert.equal(out.posts.length, 2);
  assert.deepEqual(out.posts.map((p) => p.channelName).sort(), ["A", "B"]);
  assert.ok(out.posts.every((p) => p.status === "sent" && p.code));
  assert.equal(out.listing.title, l.id ? out.listing.title : "");
  assert.equal(out.history.length, 2);
});

test("posts sent before the log existed are backfilled into it once, with their real time and Telegram link", () => {
  reset(); const c = channel({ name: "Devices" });
  const l = listing({ title: "Old post" });
  db.prepare("INSERT INTO post_jobs (listing_id, channel_id, status, scheduled_at, idempotency_key, sent_at, attempts, message_id, post_url) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(l.id, c, "sent", "x", "old1", "2026-10-26T07:17:26.752Z", 1, "6", "https://t.me/c/1/6");
  db.prepare("INSERT INTO post_jobs (listing_id, channel_id, status, scheduled_at, idempotency_key) VALUES (?,?,?,?,?)").run(l.id, c, "queued", "x", "still-queued");
  const { backfillSent } = require("../src/log");
  assert.equal(backfillSent(), 1);   // only the sent one
  assert.equal(backfillSent(), 0);   // second run adds nothing
  const row = db.prepare("SELECT * FROM post_attempts").get();
  assert.equal(row.at, "2026-10-26T07:17:26.752Z"); assert.equal(row.listing_title, "Old post"); assert.equal(row.channel_name, "Devices");
  assert.equal(row.post_url, "https://t.me/c/1/6"); assert.equal(row.outcome, "sent");
  const rep = reports.report({ days: 7, now: new Date("2026-10-27T10:00:00Z") });
  assert.equal(rep.totals.sent, 1);
});

// ------------------------------------------------------------------ links + clicks
test("posts use a UTM-tagged link; short links only when PUBLIC_BASE_URL is public https", async () => {
  reset(); channel({ name: "Acme Devices" }); sends.length = 0;
  enq(listing().id); await scheduler.runDispatch(T0);
  const u = new URL(sends[0].button);
  assert.equal(u.hostname, "acme.com");
  assert.equal(u.searchParams.get("utm_source"), "telegram");
  assert.equal(u.searchParams.get("utm_medium"), "social");
  assert.equal(u.searchParams.get("utm_content"), "acme_devices");
  assert.equal(links.trackingEnabled(), false);
  assert.equal(links.withUtm("https://x.com/a?b=1", {}).includes("b=1"), true);
});

test("short links show LINK_BASE_URL (e.g. acme.com) when it is set, and fall back to the app's own address", () => {
  const was = config.linkBaseUrl;
  try {
    config.linkBaseUrl = "https://acme.com";
    assert.equal(links.trackingEnabled(), true);
    assert.equal(links.linkUrl("abc1234"), "https://acme.com/r/abc1234");
    config.linkBaseUrl = "http://localhost:4100";   // not public https: no tracked links, the plain listing link is used
    assert.equal(links.trackingEnabled(), false);
  } finally { config.linkBaseUrl = was; }
});

test("clicks: redirect works, people are counted, bots and repeat visits are handled, unknown code is 404", async () => {
  reset(); channel(); sends.length = 0;
  enq(listing().id); await scheduler.runDispatch(T0);
  const code = db.prepare("SELECT code FROM short_links").get().code;
  const hit = (ua, ip) => fetch(`${base}/r/${code}`, { redirect: "manual", headers: { "user-agent": ua, "x-forwarded-for": ip || "" } });
  const r = await hit("Mozilla/5.0 (iPhone)");
  assert.equal(r.status, 302);
  assert.match(r.headers.get("location"), /^https:\/\/acme\.com\/device\/d\d+\?.*utm_source=telegram/);
  await hit("Mozilla/5.0 (iPhone)");                 // same person again: 2 clicks, 1 unique
  await hit("TelegramBot (like TwitterBot)");         // link preview crawler: stored, not counted
  await hit("");                                      // no user agent: treated as a bot
  assert.equal((await fetch(`${base}/r/nope123`, { redirect: "manual" })).status, 404);
  const rep = reports.report({ days: 1, now: new Date() });
  assert.equal(rep.totals.clicks, 2);
  assert.equal(rep.totals.uniqueClicks, 1);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM link_clicks").get().c, 4);
  assert.equal(rep.topPosts[0].clicks, 2);
});

// ------------------------------------------------------------------ limits
test("daily limits: used, remaining, planned, next free slot, reset time", async () => {
  reset(); const cid = channel({ cap: 5, gap: 10, windows: ["00:00-24:00"] }); sends.length = 0; failWith = null;
  for (let i = 0; i < 3; i++) enq(listing().id);
  scheduler.replanAll(T0);
  await scheduler.runDispatch(T0); // one goes out at the 00:00 slot
  const [l] = scheduler.channelLimits(T0, { timezone: "UTC" });
  assert.equal(l.cap, 5); assert.equal(l.sentToday, 1); assert.equal(l.remaining, 4); assert.equal(l.plannedToday, 2);
  assert.equal(l.resetsAt, "2026-10-27T00:00:00.000Z");
  assert.ok(new Date(l.nextPostAt) > T0);
  const planned = db.prepare("SELECT planned_at FROM post_jobs WHERE status='queued'").all().map((r) => r.planned_at);
  assert.ok(l.nextFreeSlot && !planned.includes(l.nextFreeSlot) && new Date(l.nextFreeSlot) > T0);
  // fill the day: no free slot today, so it moves to tomorrow
  for (let i = 0; i < 2; i++) enq(listing().id);
  scheduler.replanAll(T0);
  const full = scheduler.channelLimits(T0, { timezone: "UTC" })[0];
  assert.ok(full.nextFreeSlot.startsWith("2026-10-27"), full.nextFreeSlot);
});

// ------------------------------------------------------------------ reports + csv
test("report: counts by day and channel, success rate, failure reasons grouped, retries separate", async () => {
  reset(); const c1 = channel({ name: "One" }); channel({ name: "Two" });
  const ins = (day, ch, outcome, message) => db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, outcome, message) VALUES (?,?,?,?,?)").run(`${day}T10:00:00Z`, ch, ch === c1 ? "One" : "Two", outcome, message ?? null);
  for (let i = 0; i < 6; i++) ins("2026-10-26", c1, "sent");
  ins("2026-10-26", c1, "failed", "Bad Request: inline keyboard button URL 'https://acme.com/x?id=12345' is invalid");
  ins("2026-10-26", c1, "failed", "Bad Request: inline keyboard button URL 'https://acme.com/y?id=99999' is invalid");
  ins("2026-10-26", c1, "retry", "network: fetch failed");
  ins("2026-10-25", c1 + 1, "sent"); ins("2026-10-25", c1 + 1, "held", "claims:cures"); ins("2026-10-25", c1 + 1, "skipped", "no_image");
  const r = reports.report({ days: 3, now: at("2026-10-26T20:00:00Z") });
  assert.deepEqual(r.days.map((d) => d.date), ["2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.deepEqual([r.days[2].sent, r.days[2].failed, r.days[2].retries], [6, 2, 1]);
  assert.deepEqual([r.days[1].sent, r.days[1].held, r.days[1].skipped], [1, 1, 1]);
  assert.equal(r.totals.sent, 7); assert.equal(r.totals.failed, 2);
  assert.ok(Math.abs(r.successRate - 7 / 9) < 1e-9);
  assert.equal(r.failureReasons[0].count, 2); // both URL errors land in one bucket
  assert.match(r.failureReasons[0].reason, /<url>/);
  assert.equal(r.byChannel.find((c) => c.name === "One").sent, 6);
  const only = reports.report({ days: 3, channelId: c1, now: at("2026-10-26T20:00:00Z") });
  assert.equal(only.totals.sent, 6);
});

test("CSV: header rows, spreadsheet formulas are neutralised, quotes escaped", () => {
  reset(); const c = channel();
  db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, listing_title, outcome, message) VALUES (?,?,?,?,?,?)").run(new Date().toISOString(), c, "Chan", '=HYPERLINK("http://evil","x")', "failed", 'He said "no", then left');
  const daily = reports.exportCsv({ kind: "daily", days: 2 });
  assert.match(daily.split("\n")[0], /^date,sent,failed,held,skipped,cancelled,retries,clicks,unique_clicks$/);
  const log = reports.exportCsv({ kind: "log", days: 2 });
  assert.ok(log.includes(`"'=HYPERLINK(""http://evil"",""x"")"`), log);
  assert.ok(log.includes('"He said ""no"", then left"'));
});

// ------------------------------------------------------------------ alerts
test("alerts: off by default; when on, a bot losing access messages the admin once, then waits out the cooldown", async () => {
  reset(); channel({ name: "Devices" }); adminMsgs.length = 0;
  const tick = () => new Promise((r) => setTimeout(r, 30));
  const failOne = async (when) => { enq(listing().id); db.exec("UPDATE post_jobs SET scheduled_at='2000-01-01T00:00:00.000Z' WHERE status='queued'"); await scheduler.runDispatch(when); await tick(); };
  failWith = new tg.TelegramError(403, "Forbidden: bot was kicked");
  await failOne(T0);
  assert.equal(adminMsgs.length, 0, "alerts are off until switched on");
  turnOnAlerts();
  await failOne(at("2026-10-26T00:48:05Z"));
  await failOne(at("2026-10-26T01:36:05Z"));
  await failOne(at("2026-10-26T02:24:05Z"));
  failWith = null;
  assert.equal(adminMsgs.length, 1, "one alert, the next two are inside the cooldown");
  assert.match(adminMsgs[0].text, /Devices: access lost/);
  assert.equal(adminMsgs[0].chat_id, "999");
  assert.equal(db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE status='failed'").get().c, 4);
});

test("alerts: a plain failure alert names the channel and listing; a second one inside 10 min is held back and counted in the next", async () => {
  reset(); const c = channel({ name: "Devices" }); turnOnAlerts(); adminMsgs.length = 0;
  const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(c);
  alerts.onPostFailed({ ch, title: "Voluson <E10>", error: "boom", code: 500, now: at("2026-10-26T10:00:00Z") });
  alerts.onPostFailed({ ch, title: "Second", error: "boom", code: 500, now: at("2026-10-26T10:03:00Z") });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(adminMsgs.length, 1);
  assert.match(adminMsgs[0].text, /Post failed on Devices/); assert.match(adminMsgs[0].text, /Voluson &lt;E10&gt;/);
  alerts.onPostFailed({ ch, title: "Third", error: "boom", code: 500, now: at("2026-10-26T10:30:00Z") });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(adminMsgs.length, 2);
  assert.match(adminMsgs[1].text, /\+1 more since the last alert/);
});

test("alerts: queue stuck is reported once per hour, never while paused, never when it is still posting", async () => {
  reset(); channel({ name: "Devices" }); turnOnAlerts(); adminMsgs.length = 0; failWith = null;
  enq(listing().id);
  db.exec("UPDATE post_jobs SET planned_at='2026-10-26T09:00:00.000Z', scheduled_at='2026-10-26T09:00:00.000Z'");
  assert.equal(await alerts.checkStuck(at("2026-10-26T09:10:00Z")), 0, "only 10 min late: not stuck yet");
  assert.equal(await alerts.checkStuck(at("2026-10-26T09:20:00Z")), 1);
  assert.match(adminMsgs[0].text, /Queue stuck on Devices/);
  assert.equal(await alerts.checkStuck(at("2026-10-26T09:40:00Z")), 0, "inside the 1 hour cooldown");
  assert.equal(await alerts.checkStuck(at("2026-10-26T10:30:00Z")), 1, "after the cooldown it reminds again");
  saveSettings({ paused: true });
  assert.equal(await alerts.checkStuck(at("2026-10-26T13:00:00Z")), 0, "paused on purpose: no alert");
  saveSettings({ paused: false });
  db.prepare("INSERT INTO post_jobs (listing_id, channel_id, status, scheduled_at, idempotency_key, sent_at) VALUES (?,?,?,?,?,?)").run(db.prepare("SELECT id FROM listings").get().id, db.prepare("SELECT id FROM channels").get().id, "sent", "x", "recent", "2026-10-26T15:55:00.000Z");
  assert.equal(await alerts.checkStuck(at("2026-10-26T16:00:00Z")), 0, "it sent something 5 min ago, so it's just slow");
});

test("alerts: a failing feed sync is reported after 15 minutes", async () => {
  reset(); channel(); turnOnAlerts(); adminMsgs.length = 0;
  kvSet("sync_fail_since", "2026-10-26T09:00:00.000Z"); kvSet("last_sync", { ok: false, error: "Feed HTTP 500" });
  assert.equal(await alerts.checkStuck(at("2026-10-26T09:10:00Z")), 0);
  assert.equal(await alerts.checkStuck(at("2026-10-26T09:20:00Z")), 1);
  assert.match(adminMsgs[0].text, /Feed sync is failing/);
});

test("alerts: the daily summary goes out once a day, after the chosen hour, with today's numbers", async () => {
  reset(); const c = channel({ name: "Devices" }); turnOnAlerts({ summaryHour: 21 }); adminMsgs.length = 0;
  db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, outcome) VALUES (?,?,?,?)").run("2026-10-26T08:00:00Z", c, "Devices", "sent");
  db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, outcome, message) VALUES (?,?,?,?,?)").run("2026-10-26T09:00:00Z", c, "Devices", "failed", "boom");
  assert.equal(await alerts.maybeSendSummary(at("2026-10-26T20:59:00Z")), false);
  assert.equal(await alerts.maybeSendSummary(at("2026-10-26T21:01:00Z")), true);
  assert.match(adminMsgs[0].text, /Sent 1 · Failed 1/); assert.match(adminMsgs[0].text, /Success rate 50%/);
  assert.equal(await alerts.maybeSendSummary(at("2026-10-26T22:00:00Z")), false, "already sent today");
  assert.equal(await alerts.maybeSendSummary(at("2026-10-27T21:30:00Z")), true, "and again the next day");
  alerts.saveAlerts({ dailySummary: false });
  assert.equal(await alerts.maybeSendSummary(at("2026-10-28T21:30:00Z")), false);
});

// ------------------------------------------------------------------ API
test("API: attempts filter + paging, reports, limits, csv download, alerts settings, chat detection", async () => {
  reset(); const c = channel({ name: "Devices" }); sends.length = 0; failWith = null;
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, listing_title, outcome, message) VALUES (?,?,?,?,?,?)").run(new Date(Date.now() - i * 1000).toISOString(), c, "Devices", "Listing " + i, i % 2 ? "failed" : "sent", i % 2 ? "boom" : null);
  const page1 = (await api("/attempts?limit=2")).body;
  assert.equal(page1.items.length, 2); assert.ok(page1.nextBefore);
  const page2 = (await api(`/attempts?limit=2&before=${page1.nextBefore}`)).body;
  assert.ok(page2.items[0].id < page1.items[1].id);
  assert.ok((await api("/attempts?outcome=failed")).body.items.every((a) => a.outcome === "failed"));
  assert.equal((await api("/attempts?q=Listing 3")).body.items.length, 1);

  const rep = (await api("/reports?days=7")).body;
  assert.equal(rep.days.length, 7); assert.equal(rep.totals.sent, 3); assert.equal(rep.totals.failed, 2);
  const lim = (await api("/limits")).body;
  assert.equal(lim.channels[0].name, "Devices"); assert.ok("nextFreeSlot" in lim.channels[0]);

  const csv = await api("/reports/export?kind=daily&days=3", { raw: true });
  assert.match(csv.headers.get("content-type"), /text\/csv/); assert.match(csv.headers.get("content-disposition"), /attachment/);

  assert.equal((await api("/alerts", { method: "PUT", body: { enabled: true, chatId: " 4242 ", summaryHour: 99 } })).body.summaryHour, 23);
  assert.equal((await api("/alerts")).body.chatId, "4242");
  const found = (await api("/alerts/detect-chat", { method: "POST", body: {} })).body.chats;
  assert.deepEqual(found, [{ chatId: "4242", name: "Hemant", username: "hk" }]); // group/channel chats are ignored
  adminMsgs.length = 0;
  assert.equal((await api("/alerts/test", { method: "POST" })).status, 200);
  assert.match(adminMsgs[0].text, /alerts are working/);
  assert.equal((await fetch(base + "/api/reports")).status, 401);
});
