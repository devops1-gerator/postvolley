require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { renderTelegram, sanitizeTelegramHtml } = require("../src/templates");
const T = require("../src/templates");
const { getSettings } = require("../src/settings");

const base = { postType: 1, title: "GE <Voluson> & Co", url: "https://acme.com/device/x?a=1&b=2", imageUrl: "https://img/x.jpg", businessName: "Acme", price: "18500", category: "Ultrasound", oem: "GE", condition: "Refurbished", country: "India", city: "Mumbai", summary: "Nice machine." };

test("escapes HTML in values and keeps the template tags", () => {
  const r = renderTelegram(base);
  assert.match(r.html, /<b>GE &lt;Voluson&gt; &amp; Co<\/b>/);
  assert.match(r.html, /USD 18,500/);
  assert.match(r.html, /Mumbai, India/);
  assert.equal(r.buttons[0].url, base.url);
  assert.deepEqual(r.blockers, []);
});

test("drops lines whose variable is empty instead of leaving dangling labels", () => {
  const r = renderTelegram({ ...base, condition: "", oem: "" });
  assert.doesNotMatch(r.html, /Condition:/);
  assert.doesNotMatch(r.html, /🏭/);
});

test("missing price shows 'Contact for price' except for jobs, which drop the line", () => {
  assert.match(renderTelegram({ ...base, price: null }).html, /Contact for price/);
  assert.doesNotMatch(renderTelegram({ ...base, postType: 5, price: null }).html, /Budget/);
});

test("no image blocks posting (jobs exempt)", () => {
  assert.deepEqual(renderTelegram({ ...base, imageUrl: null }).blockers, ["no_image"]);
  assert.deepEqual(renderTelegram({ ...base, postType: 5, imageUrl: null }).blockers, []);
});

test("restricted wording is flagged", () => {
  const r = renderTelegram({ ...base, title: "Miracle laser", summary: "Cures everything, 100% guaranteed" });
  assert.ok(r.claims.length >= 3);
  assert.ok(r.warnings.some((w) => /Restricted wording/.test(w)));
});

test("long description is shortened to fit the 1024 caption limit; title is kept", () => {
  const template = "<b>{title}</b>\n" + "static line of template text\n".repeat(20) + "\n{summary}";
  const r = renderTelegram({ ...base, summary: "word ".repeat(400) }, { template });
  assert.ok(r.length <= 1024, `length ${r.length}`);
  assert.equal(r.truncated, true);
  assert.match(r.html, /GE &lt;Voluson&gt;/);
});

test("text-only posts get the larger 4096 limit", () => {
  assert.equal(renderTelegram({ ...base, imageUrl: null, postType: 5 }).limit, 4096);
});

test("sanitizer strips unsupported tags and non-http links", () => {
  assert.equal(sanitizeTelegramHtml('<script>x</script><b>ok</b><a href="javascript:alert(1)">no</a><a href="https://a.b/c?d=1">yes</a>'), "x<b>ok</b>no<a href=\"https://a.b/c?d=1\">yes</a>");
});

test("service/software ranges render as min – max; equal ends collapse to one price", () => {
  assert.match(renderTelegram({ ...base, postType: 3, price: "100", priceMax: "2500.5" }).html, /USD 100 – 2,500\.5/);
  assert.match(renderTelegram({ ...base, postType: 3, price: "100", priceMax: "100" }).html, /USD 100\n/);
});

test("a description cut at exactly 600 characters by the feed is trimmed back to a whole word", () => {
  const words = "CentreCOM terminal server featuring 16 RS-232 serial ports with RJ-45 connectors, 10/100Mbps Ethernet uplink, and modular design for high-density connectivity in radiology environments ".repeat(6);
  const feed = words.trim().slice(0, 600);
  const v = T.buildVars({ summary: feed, title: "t", hashtags: [] }, getSettings(), 600, true);
  assert.match(v.summary, /…$/);
  assert.ok(v.summary.length < 600);
  const lastWord = v.summary.replace(/…$/, "").split(" ").pop();
  assert.ok(feed.split(" ").includes(lastWord), `"${lastWord}" is a whole word from the text`);
  assert.equal(T.buildVars({ summary: "", title: "t", hashtags: [] }, getSettings(), 0, true).summary, ""); // nothing to cut: stays empty
  assert.equal(T.buildVars({ summary: "short text", title: "t", hashtags: [] }, getSettings(), 600, true).summary, "short text");
});
