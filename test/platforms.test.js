const { testCookie } = require("./helpers");
process.env.PUBLIC_BASE_URL = "https://poster.test"; // tracked links on, and a "public" address for Instagram (the fake never fetches it)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const { startFake } = require("./fakes");
const { db } = require("../src/db");
const { encrypt, decrypt } = require("../src/crypto");
const { upsertListing } = require("../src/feed");
const scheduler = require("../src/scheduler");
const tg = require("../src/telegram");
const alerts = require("../src/alerts");
const tokens = require("../src/tokens");
const media = require("../src/media");
const { renderFor } = require("../src/render");
const { toLittle } = require("../src/adapters/linkedin");
const oauth1 = require("../src/adapters/oauth1");
const xAdapter = require("../src/adapters/x");
const { tweetLength, fitTweet } = require("../src/render");
const instagram = require("../src/adapters/instagram");
const { saveSettings } = require("../src/settings");
const app = require("../src/server");

let fake, server, appBase;
test.before(async () => {
  fake = await startFake();
  process.env.GRAPH_BASE_URL = fake.base; process.env.LINKEDIN_API_BASE = fake.base; process.env.LINKEDIN_AUTH_BASE = fake.base; process.env.WHAPI_API_BASE = fake.base; process.env.VK_API_BASE = fake.base; process.env.X_API_BASE = fake.base; process.env.X_UPLOAD_BASE = fake.base;
  server = app.listen(0); appBase = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await fake.close(); });

const api = async (p, { method = "GET", body } = {}) => {
  const r = await fetch(appBase + "/api" + p, { method, headers: { cookie: testCookie(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
let n = 0;
const listing = (o = {}) => upsertListing({
  postType: 1, postTypeSlug: "product", publicId: "p" + ++n, sellerId: "s1", status: 1, updatedAt: new Date().toISOString(),
  title: "Philips (IntelliVue) MX800 monitor", url: "https://acme.com/device/p" + n + "/philips", summary: "Patient monitor, serviced.", category: "Monitoring", oem: "Philips",
  condition: "Refurbished", country: "India", city: "Pune", price: "4200", businessName: "Acme", imageUrl: o.imageUrl === undefined ? `${fake.base}/img/ok.webp` : o.imageUrl, ...o,
});
const reset = () => {
  db.exec("DELETE FROM link_clicks; DELETE FROM short_links; DELETE FROM post_attempts; DELETE FROM post_jobs; DELETE FROM listings; DELETE FROM channels; DELETE FROM kv;");
  saveSettings({ paused: false, timezone: "UTC", requireImage: true, hashtagsBase: ["Acme"] }); fake.reset();
};
const X_KEYS = { apiKey: "api-key", apiSecret: "api-secret", accessToken: "x-access-ok", accessSecret: "access-secret" };
const connect = async (platform, extra = {}) => {
  const body = platform === "facebook" ? { pageId: "111", userToken: "user-ok" }
    : platform === "instagram" ? { pageId: "111", userToken: "user-ok" }
    : platform === "linkedin" ? { accessToken: "li-ok", authorType: "person" }
    : platform === "whatsapp_channel" ? { accessToken: "wa-ok" }
    : platform === "vk" ? { accessToken: "vk-ok", groupId: "123456" }
    : platform === "x" ? { ...X_KEYS } : {};
  const r = await api("/channels", { method: "POST", body: { platform, name: "Acme " + platform, ...body, ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const setToken = (id, tok) => db.prepare("UPDATE channels SET token_enc=? WHERE id=?").run(encrypt(tok), id);
/** queue the listing on every channel and send it right away (a forced job ignores windows and caps) */
const sendNow = async (l) => {
  scheduler.enqueueForListing(l.id);
  db.exec("UPDATE post_jobs SET force=1, scheduled_at='2000-01-01T00:00:00.000Z' WHERE status='queued'");
  await scheduler.runDispatch(new Date());
  await new Promise((r) => setImmediate(r));
};
const job = () => db.prepare("SELECT * FROM post_jobs ORDER BY id DESC").get();
const ch = (id) => db.prepare("SELECT * FROM channels WHERE id=?").get(id);

// ====================================================================== rendering
test("render: each platform has its own limit, Instagram needs a picture, links in Instagram are flagged", () => {
  const l = { postType: 1, title: "T", url: "https://g.com/x", imageUrl: "https://i/x.webp", summary: "s", businessName: "B", price: "10" };
  assert.equal(renderFor("instagram", l).limit, 2200);
  assert.equal(renderFor("linkedin", l).limit, 3000);
  assert.equal(renderFor("facebook", l).limit, 5000);
  assert.ok(renderFor("instagram", l).warnings.some((w) => /not clickable/.test(w)));
  assert.deepEqual(renderFor("instagram", { ...l, imageUrl: null }).blockers, ["no_image"]);
  assert.deepEqual(renderFor("linkedin", { ...l, imageUrl: null, postType: 5 }).blockers, []); // jobs may go out as text
  assert.match(renderFor("facebook", l).text, /Full details: https:\/\/g\.com\/x/);
  assert.doesNotMatch(renderFor("facebook", l).text, /<b>|&amp;/); // plain text, no HTML
});

test("render: a caption that is too long gets its description shortened; one that can't fit is warned about", () => {
  const l = { postType: 1, title: "T", url: "https://g.com/x", imageUrl: "i", summary: "word ".repeat(300), businessName: "B" };
  const t = "{title}\n" + "static line of text that stays\n".repeat(60) + "{summary}";   // ~1,900 chars before the summary
  const r = renderFor("instagram", l, { template: t });
  assert.ok(r.length <= 2200, `length ${r.length}`); assert.equal(r.truncated, true);
  const hopeless = renderFor("instagram", l, { template: "{title}\n" + "x".repeat(2300) });
  assert.ok(hopeless.warnings.some((w) => /over Instagram's 2200/.test(w)));
  const tags = renderFor("instagram", l, { template: Array.from({ length: 31 }, (_, i) => "#t" + i).join(" ") });
  assert.ok(tags.warnings.some((w) => /31 hashtags/.test(w)));
  assert.ok(renderFor("linkedin", l, { template: "x".repeat(300) }).warnings.some((w) => /see more/.test(w)));
});

test("LinkedIn text format: reserved characters are escaped and hashtags use the hashtag template", () => {
  assert.equal(toLittle("Price (USD) 5*3 a_b"), "Price \\(USD\\) 5\\*3 a\\_b");
  assert.equal(toLittle("Great #Acme and #Medical_Equipment!"), "Great {hashtag|\\#|Acme} and {hashtag|\\#|Medical_Equipment}!");
  assert.equal(toLittle("tag#notahashtag"), "tag\\#notahashtag"); // a # glued to a word is not a hashtag
});

// ====================================================================== image pipeline
test("images: WebP becomes JPEG; Instagram gets a legal shape; nothing is cropped", async () => {
  reset();
  const ok = await media.prepare(`${fake.base}/img/ok.webp`, "instagram");
  const meta = await sharp(ok.bytes).metadata();
  assert.equal(meta.format, "jpeg"); assert.equal(meta.width, 1000); assert.equal(meta.height, 800); // 1.25: already legal, left alone
  assert.match(ok.publicUrl, /^https:\/\/poster\.test\/media\/[a-f0-9]{40}\/instagram\.jpg$/);

  const wide = await sharp((await media.prepare(`${fake.base}/img/wide.webp`, "instagram")).bytes).metadata(); // 4:1 is too wide
  assert.ok(wide.width / wide.height <= 1.91 && wide.width / wide.height > 1.8, `ratio ${wide.width / wide.height}`);
  const tall = await sharp((await media.prepare(`${fake.base}/img/tall.png`, "instagram")).bytes).metadata(); // 1:3 is too tall
  assert.ok(Math.abs(tall.width / tall.height - 0.8) < 0.01, `ratio ${tall.width / tall.height}`);
  const sq = await sharp((await media.prepare(`${fake.base}/img/wide.webp`, "square")).bytes).metadata();
  assert.deepEqual([sq.width, sq.height], [1080, 1080]);
  const wd = await sharp((await media.prepare(`${fake.base}/img/ok.webp`, "wide")).bytes).metadata();
  assert.deepEqual([wd.width, wd.height], [1200, 630]);
  const big = await sharp((await media.prepare(`${fake.base}/img/huge.jpg`, "original")).bytes).metadata();
  assert.ok(Math.max(big.width, big.height) <= 2048);
  // padding, not cropping: the corners of a padded image are white
  const px = await sharp(wide.format ? (await media.prepare(`${fake.base}/img/wide.webp`, "instagram")).bytes : null).raw().toBuffer({ resolveWithObject: true });
  assert.ok(px.data[0] > 240 && px.data[1] > 240 && px.data[2] > 240, "top-left pixel should be white padding");
});

test("images: bad inputs give clear errors, and only real network trouble is retried", async () => {
  reset();
  await assert.rejects(media.prepare(`${fake.base}/img/tiny.webp`, "instagram"), (e) => e.permanent && /at least 320px/.test(e.message));
  await assert.rejects(media.prepare(`${fake.base}/img/junk.bin`, "original"), (e) => e.permanent && /not an image/.test(e.message));
  await assert.rejects(media.prepare(`${fake.base}/img/missing.png`, "original"), (e) => e.permanent && /HTTP 404/.test(e.message));
  await assert.rejects(media.prepare(`${fake.base}/img/boom.png`, "original"), (e) => !e.permanent && /HTTP 500/.test(e.message));
  await assert.rejects(media.prepare(null, "original"), /no image/);
  await assert.rejects(media.prepare(`${fake.base}/img/gigantic.jpg`, "original"), (e) => e.permanent && /too large to process \(over 40 megapixels\)/.test(e.message)); // 42 MP
  const big = await media.prepare(`${fake.base}/img/big-ok.jpg`, "instagram"); // 24 MP is fine
  assert.equal((await sharp(big.bytes).metadata()).width, 1080);
  delete process.env.MEDIA_ALLOW_PRIVATE;
  try {
    await assert.rejects(media.prepare(`${fake.base}/img/ok.webp?never-seen=1`, "original"), /https/);
    await assert.rejects(media.prepare("https://127.0.0.1/x.png", "original"), /private address/);
  } finally { process.env.MEDIA_ALLOW_PRIVATE = "1"; }
});

test("images: downloaded once and cached; the public route serves only converted files", async () => {
  reset();
  const url = `${fake.base}/img/ok.webp?cache=1`;
  const a = await media.prepare(url, "square"); await media.prepare(url, "wide"); await media.prepare(url, "square");
  assert.equal(fake.st.hits["ok.webp"], 1, "one download for three variants");
  const r = await fetch(`${appBase}/media/${a.key}/square.jpg`);
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/jpeg"); assert.match(r.headers.get("cache-control"), /max-age/);
  for (const bad of [`${a.key}/source.bin`, `${a.key}/../../etc/passwd`, `abc/square.jpg`, `${a.key}/nope.jpg`]) assert.equal((await fetch(`${appBase}/media/${bad}`)).status, 404, bad);
});

// ====================================================================== Facebook
test("Facebook: a login token finds the Page, saves its page token encrypted, and reads the connection status", async () => {
  reset();
  const pages = (await api("/integrations/meta/pages", { method: "POST", body: { userToken: "user-ok" } })).body;
  assert.equal(pages.exchanged, true); // app id + secret are set, so the token was made long-lived
  assert.deepEqual(pages.pages.map((p) => [p.id, p.igUsername]), [["111", "acme_ig"], ["333", null]]);
  assert.ok(!JSON.stringify(pages).includes("page-"), "page tokens never go to the browser");
  const c = await connect("facebook");
  assert.equal(c.platform, "facebook"); assert.equal(c.chatId, "111"); assert.equal(c.botUsername, "Acme Page");
  assert.equal(c.dailyCap, 6); assert.equal(c.minGapMin, 90); // calmer defaults than Telegram
  assert.equal(c.tokenStatus, "ok"); assert.equal(c.tokenExpiresAt, null); // page tokens from a long-lived login never expire
  assert.match(decrypt(ch(c.id).token_enc), /^page-long-user-ok$/); assert.notEqual(ch(c.id).token_enc, "page-long-user-ok");
  const wrong = await api("/channels", { method: "POST", body: { platform: "facebook", name: "x", pageId: "999", userToken: "user-ok" } });
  assert.equal(wrong.status, 400); assert.match(wrong.body.error, /can't manage the Page 999.*Acme Page \(111\)/);
  const dead = await api("/channels", { method: "POST", body: { platform: "facebook", name: "x", pageId: "111", pageToken: "page-expired" } });
  assert.equal(dead.status, 400); assert.match(dead.body.error, /Session has expired/);
});

test("Facebook: when the 'my pages' list is empty the reason is explained, and a typed Page ID still connects", async () => {
  reset(); fake.st.emptyAccounts = true;
  const none = (await api("/integrations/meta/pages", { method: "POST", body: { userToken: "sys-token" } })).body;
  assert.deepEqual(none.pages, []);
  assert.match(none.hint, /belongs to "Acme Page" \(111\).*No Page is assigned.*Page ID/);
  fake.st.perms = ["public_profile"];
  assert.match((await api("/integrations/meta/pages", { method: "POST", body: { userToken: "sys-token" } })).body.hint, /missing the pages_show_list/);
  fake.st.perms = null;
  const direct = (await api("/integrations/meta/pages", { method: "POST", body: { userToken: "sys-token", pageId: "111" } })).body;
  assert.deepEqual(direct.pages.map((p) => [p.id, p.igUsername]), [["111", "acme_ig"]]);
  assert.ok(!direct.hint && !JSON.stringify(direct).includes("page-direct"), "no hint, and page tokens never go to the browser");
  assert.equal((await api("/integrations/meta/pages", { method: "POST", body: { userToken: "sys-token", pageId: "abc" } })).status, 400);
  const c = await api("/channels", { method: "POST", body: { platform: "facebook", name: "Direct", pageId: "111", userToken: "sys-token" } });
  assert.equal(c.status, 201); assert.equal(c.body.chatId, "111");
  const failed = await api("/channels", { method: "POST", body: { platform: "facebook", name: "x", userToken: "sys-token" } });
  assert.equal(failed.status, 400); assert.match(failed.body.error, /No Page is assigned/);
});

test("preview shows a sample short link (like the real post) when tracking is on, while the listing link stays the real one", async () => {
  reset(); const l = listing();
  const r = (await api("/preview", { method: "POST", body: { listingId: l.id, platform: "facebook" } })).body;
  assert.match(r.text, /https:\/\/poster\.test\/r\/a1b2c3d/);
  assert.ok(!r.text.includes(l.url || "https://acme.com/"), "the full listing address is not in the text");
  assert.match(r.listing.url, /^https:\/\/acme\.com\//); // the "view listing" link still goes to the real page
});

test("Facebook: the photo is uploaded as a JPEG with the caption; the post is logged with its link and a tracked short link", async () => {
  reset(); const c = await connect("facebook"); const l = listing();
  await sendNow(l);
  assert.equal(job().status, "sent");
  assert.equal(fake.st.lastPhoto.multipart, true); assert.equal(fake.st.lastPhoto.isJpeg, true); // WebP source, JPEG on the wire
  assert.match(fake.st.lastPhoto.caption, /Philips \(IntelliVue\) MX800 monitor/);
  assert.match(fake.st.lastPhoto.caption, /https:\/\/poster\.test\/r\/[a-z0-9]{7}/); // tracked link, not the raw one
  assert.equal(job().post_url, "https://www.facebook.com/111_9001"); assert.equal(job().message_id, "111_9001");
  const link = db.prepare("SELECT target_url FROM short_links").get();
  assert.equal(new URL(link.target_url).searchParams.get("utm_source"), "facebook");
  const a = db.prepare("SELECT * FROM post_attempts").get(); assert.equal(a.outcome, "sent"); assert.equal(a.channel_name, "Acme facebook");
});

test("Facebook: a listing with no picture goes out as a text post with the link when images are optional", async () => {
  reset(); await connect("facebook"); saveSettings({ requireImage: false });
  await sendNow(listing({ imageUrl: null }));
  assert.equal(job().status, "sent"); assert.equal(fake.st.lastPhoto, null);
  assert.match(fake.st.lastFeed.message, /Philips/); assert.match(fake.st.lastFeed.link, /poster\.test\/r\//);
});

test("Facebook: expired token (190) fails the post, marks the channel 'needs login', and tells the admin once", async () => {
  reset(); const c = await connect("facebook"); setToken(c.id, "page-expired");
  const sent = []; const orig = tg.call; tg.call = async (t, m, b) => { sent.push(b.text); return {}; };
  const bot = Number(db.prepare("INSERT INTO channels (platform, name, chat_id, token_enc, enabled) VALUES ('telegram','Bot','@x',?,0)").run(encrypt("bot")).lastInsertRowid); // only supplies the alert bot
  alerts.saveAlerts({ enabled: true, chatId: "999", botChannelId: bot });
  try {
    await sendNow(listing()); await new Promise((r) => setTimeout(r, 40));
  } finally { tg.call = orig; }
  const j = db.prepare("SELECT * FROM post_jobs WHERE channel_id=?").get(c.id);
  assert.equal(j.status, "failed"); assert.match(j.last_error, /Session has expired/);
  assert.equal(ch(c.id).token_status, "needs_reauth");
  const a = db.prepare("SELECT * FROM post_attempts WHERE outcome='failed'").get(); assert.equal(a.error_code, 190);
  assert.equal(sent.length, 1); assert.match(sent[0], /access lost/); assert.match(sent[0], /Reconnect the account in Channels/);
});

test("Facebook: rate limit waits instead of failing; a bad parameter fails for good", async () => {
  reset(); await connect("facebook");
  fake.st.fbErr = { code: 32, message: "(#32) Page request limit reached" };
  await sendNow(listing());
  assert.equal(job().status, "queued"); assert.equal(job().attempts, 0);
  assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  reset(); await connect("facebook"); fake.st.fbErr = { code: 100, message: "Invalid parameter" };
  await sendNow(listing()); assert.equal(job().status, "failed");
});

// ====================================================================== Instagram
test("Instagram: connects through the Page's linked account, and reads the publishing counter", async () => {
  reset(); const c = await connect("instagram");
  assert.equal(c.platform, "instagram"); assert.equal(c.chatId, "222"); assert.equal(c.botUsername, "@acme_ig");
  const lim = (await api("/limits")).body.channels.find((x) => x.channelId === c.id);
  assert.deepEqual([lim.quota.used, lim.quota.total], [0, 100]);
  const noIg = await api("/channels", { method: "POST", body: { platform: "instagram", name: "x", pageId: "333", userToken: "user-ok" } });
  assert.equal(noIg.status, 400); assert.match(noIg.body.error, /has no Instagram account linked/);
});

test("Instagram: container is created from the public JPEG link, polled until ready, then published", async () => {
  reset(); await connect("instagram"); const l = listing({ imageUrl: `${fake.base}/img/wide.webp` });
  await sendNow(l);
  assert.equal(job().status, "sent", job().last_error);
  const url = fake.st.lastContainer.image_url;
  assert.match(url, /^https:\/\/poster\.test\/media\/([a-f0-9]{40})\/instagram\.jpg$/);
  const file = path.join(process.env.MEDIA_DIR, url.match(/media\/([a-f0-9]{40})/)[1], "instagram.jpg");
  const m = await sharp(fs.readFileSync(file)).metadata();
  assert.equal(m.format, "jpeg"); assert.ok(m.width / m.height <= 1.91); assert.ok(fs.statSync(file).size < 8 * 1024 * 1024);
  assert.ok(fake.st.igPolls >= 3, "waited while IN_PROGRESS"); assert.equal(fake.st.published.creation_id, "c1");
  assert.match(fake.st.lastContainer.caption, /Philips/);
  assert.equal(job().post_url, "https://www.instagram.com/p/ABC123/");
});

test("Instagram: quota reached waits for tomorrow, an image Instagram rejects fails for good, too-small images fail with the reason", async () => {
  reset(); await connect("instagram");
  fake.st.igUsed = 100;
  await sendNow(listing());
  assert.equal(job().status, "queued"); assert.match(job().last_error, /publishing limit is reached \(100 of 100/);
  assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  assert.equal(fake.st.lastContainer, null, "no container is created when the quota is already used up");

  reset(); await connect("instagram"); fake.st.igContainerStatus = "ERROR";
  await sendNow(listing()); assert.equal(job().status, "failed"); assert.match(job().last_error, /could not use the image \(ERROR/);

  reset(); await connect("instagram");
  await sendNow(listing({ imageUrl: `${fake.base}/img/tiny.webp` }));
  assert.equal(job().status, "failed"); assert.match(job().last_error, /Image: 200px wide, Instagram needs at least 320px/);
});

test("Instagram: no picture means not posted (skipped); no public address means a clear setup error", async () => {
  reset(); await connect("instagram");
  await sendNow(listing({ imageUrl: null }));
  assert.equal(job().status, "skipped"); assert.equal(job().reason, "no_image");
  await assert.rejects(instagram.publish({ channel: { chat_id: "222" }, token: "page-x", post: { text: "x" }, media: { publicUrl: null } }), (e) => e.permanent && /PUBLIC_BASE_URL/.test(e.message));
});

// ====================================================================== LinkedIn
test("LinkedIn: connects as a member, uploads the picture, then posts with it", async () => {
  reset(); const c = await connect("linkedin");
  assert.equal(c.chatId, "urn:li:person:abc123"); assert.equal(c.botUsername, "Hemant K"); assert.equal(c.dailyCap, 3);
  await sendNow(listing({ title: "Philips (IntelliVue) a_b*c" }));
  assert.equal(job().status, "sent", job().last_error);
  assert.equal(fake.st.lastInit.initializeUploadRequest.owner, "urn:li:person:abc123");
  const up = fake.st.lastUpload; assert.equal(up.isJpeg, true); assert.equal(up.ctype, "image/jpeg"); assert.match(up.auth, /^Bearer li-ok/);
  const post = fake.st.lastPost;
  assert.equal(post.author, "urn:li:person:abc123"); assert.equal(post.visibility, "PUBLIC"); assert.equal(post.lifecycleState, "PUBLISHED");
  assert.equal(post.distribution.feedDistribution, "MAIN_FEED"); assert.equal(post.content.media.id, "urn:li:image:IMG1");
  assert.match(post.commentary, /Philips \\\(IntelliVue\\\) a\\_b\\\*c/); // reserved characters escaped
  assert.match(post.commentary, /\{hashtag\|\\#\|Acme\}/);              // hashtags use the template
  const h = fake.st.calls.find((x) => x.path === "/rest/posts").headers;
  assert.match(h["linkedin-version"], /^\d{6}$/); assert.equal(h["x-restli-protocol-version"], "2.0.0");
  assert.equal(job().post_url, "https://www.linkedin.com/feed/update/urn:li:share:777/");
  const wide = path.join(process.env.MEDIA_DIR, fs.readdirSync(process.env.MEDIA_DIR).find((d) => fs.existsSync(path.join(process.env.MEDIA_DIR, d, "wide.jpg"))), "wide.jpg");
  assert.deepEqual([(await sharp(wide).metadata()).width, (await sharp(wide).metadata()).height], [1200, 630]);
});

test("LinkedIn: company page needs the numeric id; missing permission fails for good with the reason; expired token needs login; rate limit waits", async () => {
  reset();
  const noId = await api("/channels", { method: "POST", body: { platform: "linkedin", name: "x", accessToken: "li-ok", authorType: "organization" } });
  assert.equal(noId.status, 400); assert.match(noId.body.error, /numeric id/);
  const c = await connect("linkedin", { authorType: "organization", organizationId: "5515715" });
  assert.equal(c.chatId, "urn:li:organization:5515715");
  fake.st.liErr = { status: 403, message: "ACCESS_DENIED" };
  await sendNow(listing());
  assert.equal(job().status, "failed"); assert.match(job().last_error, /w_organization_social.*Community Management API/);

  reset(); await connect("linkedin"); fake.st.liPostErr = { status: 429, message: "TOO_MANY_REQUESTS" };
  await sendNow(listing());
  assert.equal(job().status, "queued"); assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  assert.ok(new Date(job().scheduled_at) > new Date(Date.now() + 100 * 1000), "waits at least the Retry-After");

  reset(); const c2 = await connect("linkedin"); setToken(c2.id, "li-expired");
  fake.st.liPostErr = { status: 401, message: "EMPTY_ACCESS_TOKEN" };
  await sendNow(listing()); assert.equal(job().status, "failed"); assert.equal(ch(c2.id).token_status, "needs_reauth");
});

// ====================================================================== WhatsApp Channel (unofficial, Whapi.Cloud)
test("WhatsApp Channel: finds the Channels the number administers, connects, and explains why it cannot", async () => {
  reset();
  const found = (await api("/integrations/whapi/channels", { method: "POST", body: { accessToken: "wa-ok" } })).body;
  assert.deepEqual(found.channels.map((c) => c.id), ["120363111111111111@newsletter"]); // the one it only follows is not offered
  const qr = (await api("/integrations/whapi/channels", { method: "POST", body: { accessToken: "wa-qr" } })).body;
  assert.deepEqual(qr.channels, []); assert.match(qr.hint, /scan the QR code/);
  assert.equal((await api("/integrations/whapi/channels", { method: "POST", body: { accessToken: "wa-expired" } })).status, 401);

  const c = await connect("whatsapp_channel");
  assert.equal(c.platform, "whatsapp_channel"); assert.equal(c.chatId, "120363111111111111@newsletter"); assert.equal(c.botUsername, "Acme Updates");
  assert.equal(c.dailyCap, 5); assert.equal(c.minGapMin, 120); assert.equal(c.tokenStatus, "ok");
  assert.equal(decrypt(ch(c.id).token_enc), "wa-ok"); assert.notEqual(ch(c.id).token_enc, "wa-ok");
  const bad = (accessToken, channelId) => api("/channels", { method: "POST", body: { platform: "whatsapp_channel", name: "x", accessToken, channelId } });
  let r = await bad("wa-follower"); assert.equal(r.status, 400); assert.match(r.body.error, /does not own or administer any/);
  r = await bad("wa-follower", "120363111111111111@newsletter"); assert.equal(r.status, 400); assert.match(r.body.error, /only follows/);
  r = await bad("wa-qr"); assert.equal(r.status, 400); assert.match(r.body.error, /not linked yet/);
  r = await bad("wa-expired"); assert.equal(r.status, 400); assert.match(r.body.error, /rejected the token/);
});

test("WhatsApp Channel: a picture post sends the JPEG with a bold-title caption and tracked link; text-only works without a picture", async () => {
  reset(); const c = await connect("whatsapp_channel");
  await sendNow(listing());
  assert.equal(job().status, "sent", job().last_error);
  const img = fake.st.waImage;
  assert.equal(img.to, "120363111111111111@newsletter");
  assert.match(img.media, /^data:image\/jpeg;base64,/);
  assert.equal(Buffer.from(img.media.split(",")[1], "base64").subarray(0, 3).toString("hex"), "ffd8ff"); // a real JPEG on the wire
  assert.match(img.caption, /^\*Philips \(IntelliVue\) MX800 monitor\*/);   // WhatsApp bold
  assert.match(img.caption, /https:\/\/poster\.test\/r\/[a-z0-9]{7}/);       // tracked link
  assert.ok(img.caption.length <= 1024, "fits the conservative limit");
  assert.equal(job().message_id, "wamid.I1"); assert.equal(job().post_url, "https://whatsapp.com/channel/0029VaAbC");

  reset(); await connect("whatsapp_channel"); saveSettings({ requireImage: false });
  await sendNow(listing({ imageUrl: null }));
  assert.equal(job().status, "sent", job().last_error); assert.equal(fake.st.waText.to, "120363111111111111@newsletter"); assert.match(fake.st.waText.body, /^\*Philips/);
  assert.equal(fake.st.waImage, null);
  void c;
});

test("WhatsApp Channel: spam protection waits, a lost link needs a rescan, plan limits fail for good", async () => {
  reset(); await connect("whatsapp_channel"); fake.st.waErr = { status: 429, message: "Too many requests" };
  await sendNow(listing());
  assert.equal(job().status, "queued"); assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  assert.ok(new Date(job().scheduled_at) > new Date(Date.now() + 60 * 1000), "waits at least the Retry-After");

  reset(); const c = await connect("whatsapp_channel"); fake.st.waErr = { status: 402, message: "Trial version limit exceeded" };
  await sendNow(listing()); assert.equal(job().status, "failed"); assert.match(job().last_error, /plan limit/);

  reset(); const c2 = await connect("whatsapp_channel"); setToken(c2.id, "wa-expired");
  await sendNow(listing()); assert.equal(job().status, "failed"); assert.equal(ch(c2.id).token_status, "needs_reauth");

  reset(); const c3 = await connect("whatsapp_channel"); setToken(c3.id, "wa-qr");   // number got unlinked from WhatsApp
  const r = await tokens.checkChannel(c3.id); assert.equal(r.status, "needs_reauth"); assert.match(r.detail, /scan the QR code/);
  setToken(c3.id, "wa-ok"); assert.equal((await tokens.checkChannel(c3.id)).status, "ok");
  void c;
});

// ====================================================================== VK
test("VK: connects with a community id in any common spelling, and explains every way it can fail", async () => {
  reset();
  const c = await connect("vk");
  assert.equal(c.platform, "vk"); assert.equal(c.chatId, "123456"); assert.equal(c.botUsername, "Acme");
  assert.equal(c.dailyCap, 6); assert.equal(c.minGapMin, 90); assert.equal(c.tokenStatus, "ok");
  assert.equal(decrypt(ch(c.id).token_enc), "vk-ok"); assert.notEqual(ch(c.id).token_enc, "vk-ok");
  for (const [spelling, id] of [["-123456", "123456"], ["club123456", "123456"], ["public123456", "123456"], [" 123456 ", "123456"]]) {
    reset(); assert.equal((await connect("vk", { groupId: spelling })).chatId, id, spelling);
  }
  reset(); fake.st.vkOldShape = true; assert.equal((await connect("vk")).chatId, "123456"); // older API response shape still works
  const bad = (accessToken, groupId) => api("/channels", { method: "POST", body: { platform: "vk", name: "x", accessToken, groupId } });
  let r = await bad("vk-ok", ""); assert.equal(r.status, 400); assert.match(r.body.error, /numeric id/);
  r = await bad("vk-ok", "my-community"); assert.equal(r.status, 400); assert.match(r.body.error, /numeric id/);
  r = await bad("", "123456"); assert.equal(r.status, 400); assert.match(r.body.error, /Paste the VK/);
  r = await bad("vk-ok", "999"); assert.equal(r.status, 400); assert.match(r.body.error, /no community with the id 999/);
  r = await bad("vk-expired", "123456"); assert.equal(r.status, 400); assert.match(r.body.error, /rejected the token/);
  r = await bad("vk-cannotpost", "123456"); assert.equal(r.status, 400); assert.match(r.body.error, /cannot post/);
  r = await bad("vk-notadmin", "123456"); assert.equal(r.status, 400); assert.match(r.body.error, /not an administrator/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM channels WHERE platform='vk'").get().n, 1, "failed attempts left no channel behind");
});

test("VK: a picture post goes upload -> save -> wall.post as the community, with plain text and the tracked link", async () => {
  reset(); await connect("vk"); fake.st.calls = []; // connecting looks the community up twice (connect, then the first health check)
  await sendNow(listing());
  assert.equal(job().status, "sent", job().last_error);
  assert.deepEqual(fake.st.calls.filter((c) => c.path.startsWith("/method/") || c.path === "/vkupload").map((c) => c.path.replace("/method/", "")), ["photos.getWallUploadServer", "/vkupload", "photos.saveWallPhoto", "wall.post"]);
  assert.ok(fake.st.vkUpload.isJpeg && fake.st.vkUpload.field, "a JPEG in the 'photo' field");
  assert.equal(fake.st.vkSave.group_id, "123456"); assert.equal(fake.st.vkSave.hash, "h4sh");
  const p = fake.st.vkPost;
  assert.equal(p.owner_id, "-123456"); assert.equal(p.from_group, "1"); assert.equal(p.attachments, "photo-123456_457");
  assert.match(p.message, /^Philips \(IntelliVue\) MX800 monitor/); assert.match(p.message, /https:\/\/poster\.test\/r\/[a-z0-9]{7}/);
  assert.doesNotMatch(p.message, /<b>|\*Philips/);
  assert.equal(job().message_id, "1234"); assert.equal(job().post_url, "https://vk.com/wall-123456_1234");
  // the token travels in the request body, never in the address (addresses end up in logs)
  assert.ok(fake.st.calls.filter((c) => c.path.startsWith("/method/")).every((c) => !c.query.access_token && c.form.access_token === "vk-ok" && c.form.v));
});

test("VK: a post without a picture is a plain wall post", async () => {
  reset(); await connect("vk"); saveSettings({ requireImage: false });
  await sendNow(listing({ imageUrl: null }));
  assert.equal(job().status, "sent", job().last_error);
  assert.equal(fake.st.vkPost.attachments, undefined); assert.equal(fake.st.vkUpload, null);
  assert.equal(fake.st.calls.filter((c) => c.path.includes("getWallUploadServer")).length, 0);
});

test("VK: flood control and rate limits wait, missing rights and a bad picture fail for good, a dead token needs a new key", async () => {
  const run = async (setup) => { reset(); const c = await connect("vk"); setup(c); await sendNow(listing()); return { c, j: job() }; };
  let r = await run(() => { fake.st.vkErr = { method: "wall.post", code: 9, msg: "Flood control" }; });
  assert.equal(r.j.status, "queued"); assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  assert.ok(new Date(r.j.scheduled_at) > new Date(Date.now() + 50 * 60 * 1000), "waits about an hour");
  r = await run(() => { fake.st.vkErr = { method: "wall.post", code: 6, msg: "Too many requests per second" }; });
  assert.equal(r.j.status, "queued"); assert.equal(r.j.attempts, 0, "a rate limit does not use up an attempt");
  r = await run(() => { fake.st.vkErr = { method: "wall.post", code: 14, msg: "Captcha needed" }; });
  assert.equal(r.j.status, "queued"); assert.match(r.j.last_error, /captcha/i);
  r = await run(() => { fake.st.vkErr = { method: "wall.post", code: 10, msg: "Internal server error" }; });
  assert.equal(r.j.status, "queued"); assert.equal(r.j.attempts, 1, "a server error is retried with back-off");
  r = await run(() => { fake.st.vkErr = { method: "photos.getWallUploadServer", code: 15, msg: "Access denied: no access to call this method" }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /rights/);
  r = await run(() => { fake.st.vkErr = { method: "wall.post", code: 214, msg: "Access to adding post denied" }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /daily post limit/);
  r = await run(() => { fake.st.vkUploadReply = { server: 1, photo: "[]", hash: "" }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /did not accept the picture/);
  r = await run((c) => setToken(c.id, "vk-expired"));
  assert.equal(r.j.status, "failed"); assert.equal(ch(r.c.id).token_status, "needs_reauth");
});

test("VK: the health check notices a dead key and a community that stopped allowing posts", async () => {
  reset(); const c = await connect("vk");
  assert.equal((await tokens.checkChannel(c.id)).status, "ok");
  setToken(c.id, "vk-cannotpost"); const r1 = await tokens.checkChannel(c.id); assert.equal(r1.status, "needs_reauth"); assert.match(r1.detail, /can no longer post/);
  setToken(c.id, "vk-expired"); assert.equal((await tokens.checkChannel(c.id)).status, "needs_reauth");
  setToken(c.id, "vk-ok"); assert.equal((await tokens.checkChannel(c.id)).status, "ok");
});

// ====================================================================== X (Twitter)
test("X: the OAuth 1.0a signature matches the worked example in X's own documentation", () => {
  const cred = { apiKey: "xvz1evFS4wEEPTGEFPHBog", apiSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", accessToken: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", accessSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE" };
  const h = oauth1.authorization("POST", "https://api.twitter.com/1.1/statuses/update.json?include_entities=true", cred, { nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", timestamp: 1318622958, extra: { status: "Hello Ladies + Gentlemen, a signed OAuth request!" } });
  assert.match(h, /oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"/);
  assert.match(h, /^OAuth oauth_consumer_key="xvz1evFS4wEEPTGEFPHBog", oauth_nonce=/);
  assert.equal(oauth1.enc("Ladies + Gentlemen!"), "Ladies%20%2B%20Gentlemen%21"); // RFC 3986: ! must be escaped too
});

test("X: connects with the four keys, stores them encrypted as one value, and says which one is missing or wrong", async () => {
  reset();
  const c = await connect("x");
  assert.equal(c.platform, "x"); assert.equal(c.chatId, "4242"); assert.equal(c.botUsername, "@acme_com");
  assert.equal(c.dailyCap, 6); assert.equal(c.minGapMin, 120); assert.equal(c.tokenStatus, "ok");
  const stored = ch(c.id).token_enc; assert.ok(!stored.includes("access-secret") && !stored.includes("x-access-ok"), "not stored in the clear");
  assert.deepEqual(Object.keys(JSON.parse(decrypt(stored))).sort(), ["accessSecret", "accessToken", "apiKey", "apiSecret"]);
  assert.ok(!JSON.stringify(c).includes("access-secret") && !JSON.stringify(c).includes("api-secret"), "the API never hands the keys back");
  const bad = (o) => api("/channels", { method: "POST", body: { platform: "x", name: "x", ...X_KEYS, ...o } });
  let r = await bad({ accessSecret: "" }); assert.equal(r.status, 400); assert.match(r.body.error, /Fill in: Access token secret/);
  r = await bad({ apiKey: "", apiSecret: " " }); assert.equal(r.status, 400); assert.match(r.body.error, /API key, API key secret/);
  r = await bad({ accessSecret: "wrong-secret" }); assert.equal(r.status, 400); assert.match(r.body.error, /rejected the keys/);  // a wrong secret fails the signature
  r = await bad({ accessToken: "x-expired" }); assert.equal(r.status, 400); assert.match(r.body.error, /rejected the keys/);
  fake.st.xErr = { path: "/2/users/me", status: 403, detail: "When authenticating requests to the X API v2 endpoints, you must use keys and tokens from a developer App that is attached to a Project." };
  r = await bad({}); assert.equal(r.status, 400); assert.match(r.body.error, /no active plan/); assert.doesNotMatch(r.body.error, /Read and write/); fake.st.xErr = null;
  assert.equal(db.prepare("SELECT COUNT(*) n FROM channels WHERE platform='x'").get().n, 1);
  assert.ok(fake.st.xCalls.length > 0 && fake.st.xCalls.every((x) => x.auth.oauth_signature_method === "HMAC-SHA1"));
});

test("X: a picture post uploads the JPEG, then sends the post with the picture id; the link and text arrive intact", async () => {
  reset(); await connect("x");
  const l = listing(); await sendNow(l);
  assert.equal(job().status, "sent", job().last_error);
  assert.deepEqual(fake.st.xCalls.map((x) => x.path).filter((p) => p !== "/2/users/me"), ["/2/media/upload", "/2/tweets"]);
  assert.ok(fake.st.xUpload.isJpeg && fake.st.xUpload.field && fake.st.xUpload.category, "multipart JPEG with media_category tweet_image");
  assert.match(fake.st.xUpload.ctype, /^multipart\/form-data; boundary=/);
  const t = fake.st.xTweet;
  assert.deepEqual(t.media, { media_ids: ["mid-v2"] });
  assert.match(t.text, /^Philips \(IntelliVue\) MX800 monitor/); assert.match(t.text, /https:\/\/poster\.test\/r\/[a-z0-9]{7}/);
  assert.ok(tweetLength(t.text) <= 280, `${tweetLength(t.text)} weighted characters`);
  assert.equal(job().message_id, "1900000000000000001"); assert.equal(job().post_url, "https://x.com/acme_com/status/1900000000000000001");
});

test("X: a post without a picture makes no upload call, and an unavailable v2 upload falls back to the older one", async () => {
  reset(); await connect("x"); saveSettings({ requireImage: false });
  await sendNow(listing({ imageUrl: null }));
  assert.equal(job().status, "sent", job().last_error);
  assert.equal(fake.st.xTweet.media, undefined); assert.equal(fake.st.xUpload, null);

  reset(); await connect("x"); fake.st.xNoV2Upload = true;
  await sendNow(listing());
  assert.equal(job().status, "sent", job().last_error);
  assert.equal(fake.st.xUpload.v, 1); assert.deepEqual(fake.st.xTweet.media, { media_ids: ["mid-v1"] });
});

test("X: out of credits and rate limits wait; duplicates, missing write permission and bad requests fail for good; dead keys need reconnecting", async () => {
  const run = async (setup) => { reset(); const c = await connect("x"); setup(c); await sendNow(listing()); return { c, j: job() }; };
  let r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 402, detail: "Your enrolled account does not have any credits to fulfill this request." }; });
  assert.equal(r.j.status, "queued"); assert.match(r.j.last_error, /no credits left/); assert.equal(r.j.attempts, 0, "waiting for credits does not use up attempts");
  assert.ok(new Date(r.j.scheduled_at) > new Date(Date.now() + 50 * 60 * 1000));
  const reset_at = Math.floor(Date.now() / 1000) + 600;
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 429, detail: "Too Many Requests", headers: { "x-rate-limit-reset": String(reset_at) } }; });
  assert.equal(r.j.status, "queued"); assert.equal(db.prepare("SELECT outcome FROM post_attempts").get().outcome, "rate_limited");
  const wait = (new Date(r.j.scheduled_at) - Date.now()) / 1000; assert.ok(wait > 500 && wait < 700, `waits until the reset time (${wait}s)`);
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 403, detail: "You are not allowed to create a Tweet with duplicate content." }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /duplicate/);
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 403, detail: "Forbidden" }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /Read and write/);
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 403, detail: "When authenticating requests to the X API v2 endpoints, you must use keys and tokens from a developer App that is attached to a Project." }; });
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /no active plan/); assert.match(r.j.last_error, /add credits/); assert.doesNotMatch(r.j.last_error, /Read and write/, "not blamed on app permissions");
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 400, detail: "Invalid request" }; });
  assert.equal(r.j.status, "failed");
  r = await run(() => { fake.st.xErr = { path: "/2/tweets", status: 503, detail: "Service Unavailable" }; });
  assert.equal(r.j.status, "queued"); assert.equal(r.j.attempts, 1);
  r = await run(() => { fake.st.xErr = { path: "/2/media/upload", status: 413, detail: "File too large" }; });
  assert.equal(r.j.status, "failed"); assert.equal(fake.st.xTweet, null, "no post is sent if the picture failed");
  r = await run((c) => setToken(c.id, JSON.stringify({ ...X_KEYS, accessToken: "x-expired" })));
  assert.equal(r.j.status, "failed"); assert.equal(ch(r.c.id).token_status, "needs_reauth");
  r = await run((c) => setToken(c.id, "not json")); // a damaged saved login is reported, not a crash
  assert.equal(r.j.status, "failed"); assert.match(r.j.last_error, /incomplete/); assert.equal(ch(r.c.id).token_status, "needs_reauth");
});

test("X: the health check reads the account, notices dead keys, and a picture over 5 MB is refused before any call", async () => {
  reset(); const c = await connect("x");
  const ok = await tokens.checkChannel(c.id); assert.equal(ok.status, "ok"); assert.match(ok.detail, /@acme_com/); assert.match(ok.detail, /\$0\.20/);
  setToken(c.id, JSON.stringify({ ...X_KEYS, accessSecret: "revoked" })); assert.equal((await tokens.checkChannel(c.id)).status, "needs_reauth");
  fake.st.xCalls = [];
  await assert.rejects(() => xAdapter.publish({ channel: { chat_id: "4242", chat_meta: "{}" }, token: JSON.stringify(X_KEYS), post: { text: "hi" }, media: { bytes: Buffer.alloc(6 * 1024 * 1024), mime: "image/jpeg" } }), (e) => e.permanent && /5 MB/.test(e.message));
  assert.equal(fake.st.xCalls.length, 0);
});

test("X: posts are fitted to 280 weighted characters (a link counts 23), never cutting the link", () => {
  saveSettings({ hashtagsBase: ["Acme", "ALongerExtraTagName"] }); // enough hashtags that one has to go
  assert.equal(tweetLength("hello"), 5);
  assert.equal(tweetLength("see https://acme.com/r/abc1234 now"), 4 + 23 + 4);
  assert.equal(tweetLength("see https://example.com/a/really/long/path/that/goes/on/and/on?and=on now"), 4 + 23 + 4); // any link is 23
  assert.equal(tweetLength("日本語"), 6); assert.equal(tweetLength("🩺"), 2); assert.equal(tweetLength("é"), 1);
  const l = { postType: 1, title: "A".repeat(400), url: "https://poster.test/r/abc1234", imageUrl: "https://i/x.webp", summary: "s", businessName: "B", price: "10", category: "Monitoring", oem: "Philips", country: "India", city: "Pune" };
  const p = renderFor("x", l);
  assert.ok(p.length <= 280 && tweetLength(p.text) === p.length, `${p.length}`);
  assert.match(p.text, /https:\/\/poster\.test\/r\/abc1234/); assert.match(p.text, /…/); assert.ok(p.truncated);
  assert.ok(p.warnings.some((w) => /Shortened to fit X/.test(w)) && p.warnings.some((w) => /bills every post/.test(w)));
  assert.equal(p.limit, 280);
  // hashtags go before the title is touched
  const m = { ...l, title: "Philips MX800 monitor " + "x".repeat(150) };
  const q = renderFor("x", m); assert.ok(q.length <= 280); assert.match(q.text, /^Philips MX800 monitor x{150}\n/); assert.doesNotMatch(q.text, /…/); assert.doesNotMatch(q.text, /#India/); // the last hashtag goes, the title stays whole
  const small = renderFor("x", { ...l, title: "Philips MX800" }); assert.ok(!small.truncated); assert.match(small.text, /#Acme/);
  assert.equal(fitTweet("short #a #b", 280), "short #a #b");
  // CJK text is counted double, so the limit applies to the weighted length
  const cjk = renderFor("x", { ...l, title: "医疗设备".repeat(60) }); assert.ok(cjk.length <= 280 && tweetLength(cjk.text) === cjk.length);
  assert.ok(renderFor("x", { ...l, title: "T", postType: 6 }).length <= 280);
  assert.doesNotMatch(renderFor("x", { ...l, title: "T" }).text, /Full details|<b>/);
  assert.equal(renderFor("vk", l).limit, 4000);
});

test("X and VK: they appear on the platforms list with cautious daily caps, and Compose can preview them", async () => {
  const p = (await api("/platforms")).body.platforms;
  const x = p.find((q) => q.id === "x"), vk = p.find((q) => q.id === "vk");
  assert.equal(x.defaults.dailyCap, 6); assert.equal(vk.defaults.dailyCap, 6);
  assert.equal(x.rules.textLimit, 280); assert.equal(vk.rules.textLimit, 4000);
  reset(); const l = listing();
  for (const platform of ["x", "vk"]) {
    const pv = await api("/preview", { method: "POST", body: { listingId: l.id, platform } });
    assert.equal(pv.status, 200, JSON.stringify(pv.body)); assert.equal(pv.body.platform, platform); assert.match(pv.body.text, /https:\/\/poster\.test\/r\/a1b2c3d/);
    assert.ok(pv.body.length <= pv.body.limit);
  }
});

// ====================================================================== token health
test("token health: expiring and revoked tokens are detected, the admin is warned once, a network blip changes nothing", async () => {
  reset(); const c = await connect("facebook");
  const bot = Number(db.prepare("INSERT INTO channels (platform, name, chat_id, token_enc, enabled) VALUES ('telegram','Bot','@x',?,0)").run(encrypt("bot")).lastInsertRowid);
  const sent = []; const orig = tg.call; tg.call = async (t, m, b) => { sent.push(b.text); return {}; };
  alerts.saveAlerts({ enabled: true, chatId: "999", botChannelId: bot });
  try {
    setToken(c.id, "page-expiring");
    let r = await tokens.checkChannel(c.id); await new Promise((x) => setTimeout(x, 30));
    assert.equal(r.status, "expiring"); assert.equal(ch(c.id).token_status, "expiring"); assert.ok(ch(c.id).token_expires_at);
    assert.match(sent[0], /login expires soon/);

    fake.st.graphDown = true;
    r = await tokens.checkChannel(c.id); assert.equal(r.transient, true); assert.equal(ch(c.id).token_status, "expiring"); // unchanged
    fake.st.graphDown = false;

    setToken(c.id, "page-expired");
    r = await tokens.checkChannel(c.id); await new Promise((x) => setTimeout(x, 30));
    assert.equal(r.status, "needs_reauth"); assert.equal(ch(c.id).token_status, "needs_reauth");
    assert.equal(sent.filter((t) => /needs to be reconnected/.test(t)).length, 1);
    await tokens.checkChannel(c.id); await new Promise((x) => setTimeout(x, 30));
    assert.equal(sent.filter((t) => /needs to be reconnected/.test(t)).length, 1, "not repeated");

    setToken(c.id, "page-noperm");
    r = await tokens.checkChannel(c.id); assert.equal(r.status, "needs_reauth"); assert.match(r.detail, /Missing permission: pages_manage_posts/);
  } finally { tg.call = orig; }
});

test("alerts can only be sent from a Telegram bot, never a Facebook or LinkedIn token", async () => {
  reset(); await connect("facebook");
  alerts.saveAlerts({ enabled: true, chatId: "999" });
  const r = await alerts.sendAdmin("hi");
  assert.equal(r.ok, false); assert.match(r.error, /No Telegram bot available/);
});

// ====================================================================== API
test("API: platforms, per-platform templates, preview with image details, connection check", async () => {
  reset();
  const p = (await api("/platforms")).body;
  assert.deepEqual(p.platforms.map((x) => x.id), ["telegram", "facebook", "instagram", "linkedin", "whatsapp_channel", "vk", "x"]);
  assert.equal(p.platforms.find((x) => x.id === "instagram").rules.maxHashtags, 30);
  assert.equal(p.setup.metaApp, true); assert.equal(p.setup.publicBaseIsHttps, true);

  const dflt = (await api("/templates?platform=instagram")).body[0];
  assert.match(dflt.body, /not clickable/); assert.equal(dflt.isDefault, true);
  await api("/templates/1", { method: "PUT", body: { platform: "facebook", body: "{title} custom FB" } });
  assert.equal((await api("/templates?platform=facebook")).body[0].body, "{title} custom FB");
  assert.equal((await api("/templates?platform=facebook")).body[0].isDefault, false);
  assert.equal((await api("/templates?platform=telegram")).body[0].isDefault, true, "other platforms are untouched");
  await api("/templates/1", { method: "PUT", body: { platform: "facebook", reset: true } });
  assert.equal((await api("/templates?platform=facebook")).body[0].isDefault, true);

  const l = listing({ imageUrl: `${fake.base}/img/wide.webp` });
  const prev = (await api("/preview", { method: "POST", body: { listingId: l.id, platform: "instagram" } })).body;
  assert.equal(prev.platform, "instagram"); assert.equal(prev.limit, 2200); assert.equal(prev.image.format, "webp"); assert.equal(prev.image.converted, true);
  assert.equal(prev.image.instagram.fix, "pad-to-1.91:1");
  const tele = (await api("/preview", { method: "POST", body: { listingId: l.id } })).body;
  assert.equal(tele.platform, "telegram"); assert.ok(tele.html.includes("<b>")); assert.equal(tele.image, null);

  const c = await connect("facebook");
  const t = (await api(`/channels/${c.id}/test`, { method: "POST" })).body;
  assert.equal(t.checkedOnly, true, "a Facebook 'test' must never publish a real post");
  assert.equal(fake.st.calls.filter((x) => /photos|feed/.test(x.path)).length, 0);
  const chk = (await api(`/channels/${c.id}/check`, { method: "POST" })).body;
  assert.equal(chk.status, "ok"); assert.match(chk.detail, /does not expire/); assert.equal(chk.channel.tokenStatus, "ok");
});
