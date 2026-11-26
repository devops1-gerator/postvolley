process.env.RSS_ALLOW_PRIVATE = "1"; // the fake feed server is on 127.0.0.1
const { testCookie } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { db } = require("../src/db");
const { encrypt } = require("../src/crypto");
const { saveSettings } = require("../src/settings");
const scheduler = require("../src/scheduler");
const rss = require("../src/rss");
const app = require("../src/server");

let feedServer, feedBase, api, apiBase;
let items = [];
const rssXml = () => `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Med News</title><link>${feedBase}/</link>
${items.map((i) => `<item><title><![CDATA[${i.title}]]></title><link>${feedBase}/a/${i.n}</link><guid>g${i.n}</guid><pubDate>${new Date(Date.UTC(2026, 10, i.n)).toUTCString()}</pubDate><description>&lt;p&gt;Body &amp;amp; ${i.n}&lt;/p&gt;</description>${i.img ? `<media:content url="${i.img}" medium="image"/>` : `<content:encoded><![CDATA[<p><img src="${feedBase}/pic${i.n}.jpg"></p>]]></content:encoded>`}</item>`).join("")}</channel></rss>`;
const item = (n, o = {}) => ({ n, title: `Story ${n}`, ...o });

test.before(async () => {
  feedServer = http.createServer((req, res) => {
    if (req.url === "/feed") return res.writeHead(200, { "content-type": "application/rss+xml" }).end(rssXml());
    if (req.url === "/site") return res.writeHead(200, { "content-type": "text/html" }).end(`<html><head><link rel="alternate" type="application/rss+xml" href="/feed"></head></html>`);
    if (req.url === "/nofeed") return res.writeHead(200, { "content-type": "text/html" }).end("<html></html>");
    if (req.url === "/redir") return res.writeHead(302, { location: "/feed" }).end();
    res.writeHead(404).end();
  });
  await new Promise((r) => feedServer.listen(0, "127.0.0.1", r));
  feedBase = `http://127.0.0.1:${feedServer.address().port}`;
  api = app.listen(0); apiBase = `http://127.0.0.1:${api.address().port}`;
});
test.after(() => { feedServer.close(); api.close(); });

const call = async (path, { method = "GET", body } = {}) => {
  const res = await fetch(apiBase + "/api" + path, { method, headers: { cookie: testCookie(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const reset = () => {
  db.exec("DELETE FROM post_jobs; DELETE FROM listings; DELETE FROM channels; DELETE FROM sources;");
  saveSettings({ paused: false, timezone: "UTC" });
  const mk = (n) => Number(db.prepare("INSERT INTO channels (name, chat_id, token_enc, post_types) VALUES (?,?,?,?)").run(n, "@c", encrypt("t"), "[1,2,3,4,5]").lastInsertRowid);
  return { a: mk("A"), b: mk("B") };
};
const jobCount = (channelId) => db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE channel_id=?").get(channelId).c;

test("parses RSS: CDATA, entities, media:content and an <img> inside content:encoded", () => {
  items = [item(1, { img: "https://x.test/p1.jpg" }), item(2)];
  feedBase = "http://h";
  const p = rss.parseFeed(rssXml(), "http://h/feed");
  assert.equal(p.title, "Med News");
  assert.equal(p.items.length, 2);
  assert.equal(p.items[0].imageUrl, "https://x.test/p1.jpg");
  assert.equal(p.items[1].imageUrl, "http://h/pic2.jpg");
  assert.equal(p.items[0].summary, "Body & 1");
  assert.equal(p.items[0].url, "http://h/a/1");
});

test("parses Atom", () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>At</title><link href="https://s.test/"/><entry><title>One</title><id>tag:1</id><link rel="alternate" href="/one"/><updated>2026-11-01T10:00:00Z</updated><summary>Sum</summary></entry></feed>`;
  const p = rss.parseFeed(xml, "https://s.test/atom");
  assert.deepEqual([p.title, p.items[0].url, p.items[0].guid, p.items[0].publishedAt], ["At", "https://s.test/one", "tag:1", "2026-11-01T10:00:00.000Z"]);
});

test("rejects non-feeds and private addresses", async () => {
  assert.throws(() => rss.parseFeed("<html><body>hi</body></html>", "http://h"), /not an RSS/);
  delete process.env.RSS_ALLOW_PRIVATE;
  try {
    await assert.rejects(() => rss.discover("http://127.0.0.1:1/x"), /private network/);
    await assert.rejects(() => rss.discover("ftp://example.com/x"), /http/);
  } finally { process.env.RSS_ALLOW_PRIVATE = "1"; }
});

test("adding a source: first check stores existing items as seen, posts none by default", async () => {
  const { a } = reset();
  feedBase = feedBase.startsWith("http://127") ? feedBase : `http://127.0.0.1:${feedServer.address().port}`;
  feedBase = `http://127.0.0.1:${feedServer.address().port}`;
  items = [item(1), item(2), item(3)];
  const r = await call("/sources", { method: "POST", body: { url: feedBase + "/site", channelIds: [a] } }); // website address -> feed discovered
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.source.feedUrl, feedBase + "/feed");
  assert.equal(r.body.source.name, "Med News");
  assert.equal(r.body.source.itemsSeen, 3);
  assert.equal(jobCount(a), 0);
  const dup = await call("/sources", { method: "POST", body: { url: feedBase + "/feed", channelIds: [a] } });
  assert.equal(dup.status, 409);
});

test("later checks queue only new items, to the source's channels only, and never twice", async () => {
  const { a, b } = reset();
  items = [item(1), item(2)];
  const add = await call("/sources", { method: "POST", body: { url: feedBase + "/feed", channelIds: [a], startWith: 1 } });
  assert.equal(add.body.result.queued, 1); // newest one only
  assert.equal(jobCount(a), 1);
  items = [item(1), item(2), item(3), item(4)];
  const c1 = await call(`/sources/${add.body.source.id}/check`, { method: "POST" });
  assert.equal(c1.body.result.queued, 2);
  const c2 = await call(`/sources/${add.body.source.id}/check`, { method: "POST" });
  assert.equal(c2.body.result.queued, 0);
  assert.equal(jobCount(a), 3);
  assert.equal(jobCount(b), 0); // channel B was not chosen, even though it "carries" 1-5
  // article listings are never picked up by the normal channel-type rule
  const l = db.prepare("SELECT id FROM listings WHERE post_type=6 LIMIT 1").get();
  assert.equal(scheduler.enqueueForListing(l.id), 0);
});

test("keyword filter, disabling, bad feed error, delete cancels waiting posts", async () => {
  const { a } = reset();
  items = [item(1)];
  const add = await call("/sources", { method: "POST", body: { url: feedBase + "/feed", channelIds: [a], keywords: "ventilator" } });
  const id = add.body.source.id;
  items = [item(1), item(2, { title: "New ventilator approved" }), item(3, { title: "Cooking tips" })];
  const c = await call(`/sources/${id}/check`, { method: "POST" });
  assert.equal(c.body.result.queued, 1);
  assert.equal(jobCount(a), 1);

  assert.equal((await call(`/sources/${id}`, { method: "PATCH", body: { enabled: false, intervalMin: 60 } })).body.enabled, false);
  assert.equal(await rss.runDue(new Date(Date.now() + 99 * 3600000)), 0); // disabled -> never due

  db.prepare("UPDATE sources SET feed_url=? WHERE id=?").run(feedBase + "/nofeed", id);
  const bad = await call(`/sources/${id}/check`, { method: "POST" });
  assert.equal(bad.status, 400);
  assert.match((await call("/sources")).body[0].lastError, /not an RSS/);

  const del = await call(`/sources/${id}`, { method: "DELETE" });
  assert.equal(del.body.ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM post_jobs WHERE status='queued'").get().c, 0);
  assert.equal((await call("/sources")).body.length, 0);
});

test("validation: needs a channel, sane interval", async () => {
  reset();
  assert.equal((await call("/sources", { method: "POST", body: { url: feedBase + "/feed", channelIds: [] } })).status, 400);
  const { a } = reset();
  assert.equal((await call("/sources", { method: "POST", body: { url: feedBase + "/feed", channelIds: [a], intervalMin: 1 } })).status, 400);
  assert.equal((await call("/sources/preview", { method: "POST", body: { url: feedBase + "/redir" } })).body.total, 0 + (items.length || 0));
});

test("article posts render with the Article template on every platform", () => {
  const { renderFor } = require("../src/render");
  const l = { postType: 6, title: "Hello", url: "https://s.test/a", summary: "Short summary", imageUrl: null, businessName: "Med News" };
  for (const p of ["telegram", "facebook", "linkedin"]) {
    const r = renderFor(p, l);
    assert.equal(r.blockers.length, 0, p);
    assert.match(r.text, /Hello/); assert.match(r.text, /https:\/\/s\.test\/a/);
  }
  assert.ok(renderFor("instagram", l).blockers.includes("no_image")); // Instagram still needs a picture
});
