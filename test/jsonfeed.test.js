// JSON Feed (jsonfeed.org) is a source type next to RSS and Atom.
require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseJsonFeed, parseAny } = require("../src/rss");

const feed = {
  version: "https://jsonfeed.org/version/1.1", title: "My <b>Blog</b>", home_page_url: "https://blog.test/",
  items: [
    { id: "1", url: "https://blog.test/a", title: "First post", content_html: '<p>Hello <i>world</i></p><img src="/pics/a.jpg">', date_published: "2026-11-01T10:00:00Z", tags: ["news", "x"] },
    { id: "2", external_url: "https://other.test/b", title: "Linked", content_text: "Plain text body", summary: "Short", image: "https://cdn.test/b.png" },
    { id: "3", title: "No link, dropped" },
    { url: "https://blog.test/c", summary: "Title falls back to summary" },
  ],
};

test("JSON Feed items become feed items with link, picture, summary, date and category", () => {
  const f = parseJsonFeed(JSON.stringify(feed), "https://blog.test/feed.json");
  assert.equal(f.title, "My Blog"); assert.equal(f.site, "https://blog.test/");
  assert.equal(f.items.length, 3);
  const [a, b, c] = f.items;
  assert.deepEqual([a.guid, a.title, a.url, a.imageUrl, a.publishedAt, a.category], ["1", "First post", "https://blog.test/a", "https://blog.test/pics/a.jpg", "2026-11-01T10:00:00.000Z", "news"]);
  assert.equal(a.summary, "Hello world");
  assert.deepEqual([b.url, b.imageUrl, b.summary], ["https://other.test/b", "https://cdn.test/b.png", "Short"]);
  assert.equal(c.title, "Title falls back to summary");
});

test("parseAny picks the format from the content; bad JSON and non-feed JSON give plain errors", () => {
  assert.equal(parseAny(JSON.stringify(feed), "https://blog.test/", "application/feed+json").items.length, 3);
  assert.equal(parseAny('<rss><channel><item><title>T</title><link>https://a.test/1</link></item></channel></rss>', "https://a.test/", "application/xml").items.length, 1);
  assert.throws(() => parseAny("{oops", "https://a.test/"), /not a valid JSON Feed/);
  assert.throws(() => parseAny('{"items":[]}', "https://a.test/"), /not a JSON Feed/);
  assert.throws(() => parseAny("<html>hi</html>", "https://a.test/"), /not an RSS, Atom or JSON feed/);
});
