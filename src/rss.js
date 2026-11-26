// RSS / Atom / JSON Feed sources. Each source is a feed address plus the channels its new items should be posted to.
// A new feed item becomes a "listing" of type 6 (Article) and goes through the same queue, planner, limits and
// templates as listings from any other source, so caps, posting hours, round robin and the calendar all apply unchanged.
//
// First check of a feed never floods the channels: every item already in the feed is stored as "seen"
// (status 3, never posted) except the newest `start_with` items (default 0).
const crypto = require("node:crypto");
const dns = require("node:dns/promises");
const net = require("node:net");
const { db, iso, tx } = require("./db");
const { upsertListing } = require("./feed");

const ARTICLE_TYPE = 6;
const MAX_FEED_BYTES = 3 * 1024 * 1024;
const MAX_ITEMS_PER_FEED = 60;
const MAX_NEW_PER_CHECK = 10; // a feed that suddenly dumps 200 items still only queues 10 per check
const UA = "PostVolley/1.0 (+https://github.com/postvolley/postvolley)";

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

// ---- fetching: public http(s) addresses only (the admin types the URL, but the server must not be a way into the private network)
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || (x.startsWith("::ffff:") && isPrivateIp(x.slice(7)));
}
async function assertPublic(url) {
  let u; try { u = new URL(url); } catch { throw bad("That is not a valid web address."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw bad("The address must start with http:// or https://");
  if (process.env.RSS_ALLOW_PRIVATE === "1") return u; // tests only
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (!ips.length) throw bad(`Could not find the website (${host}).`);
  if (ips.some(isPrivateIp)) throw bad("That address points to a private network.");
  return u;
}

/** GET with a size cap and manual redirects, so every hop is checked against the private-address rule. */
async function fetchText(url, { accept = "application/rss+xml, application/atom+xml, application/feed+json, application/json, application/xml, text/xml, text/html;q=0.8, */*;q=0.5", hops = 4 } = {}) {
  let current = url;
  for (let i = 0; i <= hops; i++) {
    await assertPublic(current);
    let res;
    try { res = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "user-agent": UA, accept } }); }
    catch (e) { throw bad(`Could not reach the website (${e.cause?.code || e.message}).`, 502); }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { current = new URL(res.headers.get("location"), current).toString(); continue; }
    if (!res.ok) throw bad(`The website answered HTTP ${res.status}.`, 502);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_FEED_BYTES) throw bad("The feed is too big.");
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_FEED_BYTES) throw bad("The feed is too big.");
    return { text: buf.toString("utf8"), url: current, type: res.headers.get("content-type") || "" };
  }
  throw bad("Too many redirects.", 502);
}

// ---- tiny tolerant XML reading (no dependency): enough for RSS 2.0, RSS 1.0 and Atom
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
const decode = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return m; } }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const unwrap = (s) => { // CDATA content is already text; anything else needs entity decoding
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return m ? m[1] : decode(s);
};
const esc = (n) => n.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
const tagText = (xml, name) => {
  const m = xml.match(new RegExp(`<${esc(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${esc(name)}>`, "i"));
  return m ? unwrap(m[1]).trim() : "";
};
const tagAttrs = (xml, name) => [...xml.matchAll(new RegExp(`<${esc(name)}(\\s[^>]*?)?/?>`, "gi"))].map((m) => {
  const a = {};
  for (const x of (m[1] || "").matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[x[1].toLowerCase()] = decode(x[3] ?? x[4] ?? "");
  return a;
});
const stripHtml = (html) => decode(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const absolute = (href, base) => { if (!href) return ""; try { const u = new URL(href, base); return /^https?:$/.test(u.protocol) ? u.toString() : ""; } catch { return ""; } };

/** JSON Feed 1.0/1.1 (https://jsonfeed.org). Same result shape as parseFeed. */
function parseJsonFeed(text, baseUrl) {
  let j; try { j = JSON.parse(text); } catch { throw bad("That address is not a valid JSON Feed."); }
  if (!j || typeof j !== "object" || !Array.isArray(j.items) || !/jsonfeed\.org\/version\//i.test(String(j.version || ""))) throw bad("That address is not a JSON Feed (it needs a jsonfeed.org version and an items list).");
  const str = (v) => (typeof v === "string" ? v : "");
  const items = j.items.slice(0, MAX_ITEMS_PER_FEED).map((it) => {
    const link = absolute(str(it.url) || str(it.external_url), baseUrl);
    const html = str(it.content_html), body = str(it.content_text) || (html ? stripHtml(html) : "");
    let image = str(it.image) || str(it.banner_image);
    if (!image && html) { const m = html.match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i); if (m) image = decode(m[1]); }
    const t = Date.parse(str(it.date_published) || str(it.date_modified));
    const tags = Array.isArray(it.tags) ? it.tags.filter((x) => typeof x === "string") : [];
    return {
      guid: str(it.id) || link || str(it.title), title: stripHtml(str(it.title) || str(it.summary)).slice(0, 300), url: link,
      summary: stripHtml(str(it.summary) || body).slice(0, 1500), imageUrl: absolute(image, baseUrl) || null,
      publishedAt: Number.isFinite(t) ? new Date(t).toISOString() : null, category: tags[0] || "",
    };
  }).filter((i) => i.title && i.url);
  return { title: stripHtml(str(j.title)), site: absolute(str(j.home_page_url), baseUrl), items };
}
const looksJson = (text, type = "") => /json/i.test(type) || /^\s*\{/.test(text);
/** RSS, Atom or JSON Feed, decided from what the address returns. */
const parseAny = (text, baseUrl, type = "") => (looksJson(text, type) ? parseJsonFeed(text, baseUrl) : parseFeed(text, baseUrl));

function parseFeed(xml, baseUrl) {
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = [...xml.matchAll(isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi)].map((m) => m[0]);
  if (!blocks.length && !/<(rss|feed|rdf:RDF|channel)[\s>]/i.test(xml)) throw bad("That address is not an RSS, Atom or JSON feed.");
  const head = xml.slice(0, xml.search(isAtom ? /<entry[\s>]/i : /<item[\s>]/i) >>> 0 || xml.length);
  const feedTitle = stripHtml(tagText(head, "title"));
  const feedSite = isAtom ? absolute((tagAttrs(head, "link").find((a) => (a.rel || "alternate") === "alternate") || {}).href || "", baseUrl) : absolute(tagText(head, "link"), baseUrl);

  const items = blocks.slice(0, MAX_ITEMS_PER_FEED).map((b) => {
    const title = stripHtml(tagText(b, "title"));
    let link = "";
    if (isAtom) {
      const ls = tagAttrs(b, "link");
      link = absolute((ls.find((a) => (a.rel || "alternate") === "alternate") || ls[0] || {}).href || "", baseUrl);
    } else link = absolute(tagText(b, "link"), baseUrl) || absolute(tagText(b, "guid"), baseUrl);
    const guid = tagText(b, isAtom ? "id" : "guid") || link || title;
    const rawBody = tagText(b, "content:encoded") || tagText(b, isAtom ? "content" : "description") || tagText(b, "summary");
    const rawSummary = tagText(b, "description") || tagText(b, "summary") || rawBody;
    const when = tagText(b, "pubDate") || tagText(b, "published") || tagText(b, "updated") || tagText(b, "dc:date");
    const t = Date.parse(when);
    // picture: media:content / media:thumbnail / enclosure(image) / first <img> in the body
    let image = "";
    for (const a of [...tagAttrs(b, "media:content"), ...tagAttrs(b, "media:thumbnail")]) if (a.url && (!a.medium || a.medium === "image") && (!a.type || a.type.startsWith("image/"))) { image = a.url; break; }
    if (!image) { const e = tagAttrs(b, "enclosure").find((a) => a.url && (a.type || "").startsWith("image/")); if (e) image = e.url; }
    if (!image) { const m = (unwrapMaybe(rawBody) + " " + unwrapMaybe(rawSummary)).match(/<img[^>]+src\s*=\s*["']([^"']+)["']/i); if (m) image = decode(m[1]); }
    const categories = [...b.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)].map((m) => stripHtml(unwrap(m[1]))).filter(Boolean);
    return {
      guid, title, url: link, summary: stripHtml(rawSummary).slice(0, 1500), imageUrl: absolute(image, baseUrl) || null,
      publishedAt: Number.isFinite(t) ? new Date(t).toISOString() : null, category: categories[0] || "",
    };
  }).filter((i) => i.title && i.url);
  return { title: feedTitle, site: feedSite, items };
}
const unwrapMaybe = (s) => s || "";

/** Accept either a feed address or a normal website address; for a website, follow the page's <link rel="alternate"> feed. */
async function discover(input) {
  const first = String(input || "").trim();
  if (!first) throw bad("Paste a website or feed address first.");
  const url = /^[a-z]+:\/\//i.test(first) ? first : "https://" + first;
  const got = await fetchText(url);
  const looksXml = /^\s*(<\?xml|<rss|<feed|<rdf:RDF)/i.test(got.text) || /xml/i.test(got.type);
  if (looksXml || looksJson(got.text, got.type)) return { feedUrl: got.url, parsed: parseAny(got.text, got.url, got.type) };
  const links = [...got.text.matchAll(/<link\b[^>]*>/gi)].map((m) => tagAttrs(m[0], "link")[0]).filter((a) => a && /alternate/i.test(a.rel || "") && /(rss|atom)\+xml|feed\+json/i.test(a.type || "") && a.href);
  if (!links.length) throw bad("No RSS, Atom or JSON feed found at that address. Try the feed address itself (often ending in /feed or /rss.xml).");
  const feedUrl = absolute(links[0].href, got.url);
  const f = await fetchText(feedUrl);
  return { feedUrl: f.url, parsed: parseAny(f.text, f.url, f.type) };
}

// ---- sources
const publicSource = (s) => {
  const counts = db.prepare(
    `SELECT COUNT(*) total,
            SUM(CASE WHEN l.status = 1 THEN 1 ELSE 0 END) imported
     FROM listings l WHERE l.seller_id = ?`
  ).get(`rss:${s.id}`);
  const jobs = Object.fromEntries(db.prepare(
    `SELECT j.status, COUNT(*) c FROM post_jobs j JOIN listings l ON l.id = j.listing_id WHERE l.seller_id = ? GROUP BY j.status`
  ).all(`rss:${s.id}`).map((r) => [r.status, r.c]));
  return {
    id: s.id, name: s.name, feedUrl: s.feed_url, siteUrl: s.site_url, channelIds: parseJson(s.channel_ids, []), enabled: !!s.enabled,
    intervalMin: s.interval_min, keywords: parseJson(s.keywords, []), lastCheckedAt: s.last_checked_at, lastError: s.last_error,
    lastNewCount: s.last_new_count, createdAt: s.created_at, itemsSeen: counts.total || 0, queued: (jobs.queued || 0) + (jobs.held || 0), sent: jobs.sent || 0,
  };
};

function normalize(b, { partial = false } = {}) {
  const out = {};
  if (!partial || b.name !== undefined) out.name = String(b.name || "").trim().slice(0, 80);
  if (b.channelIds !== undefined || !partial) {
    const ids = [...new Set((Array.isArray(b.channelIds) ? b.channelIds : []).map(Number))].filter(Boolean);
    if (!ids.length) throw bad("Choose at least one channel to post to.");
    const known = new Set(db.prepare("SELECT id FROM channels").all().map((r) => r.id));
    if (ids.some((id) => !known.has(id))) throw bad("One of the chosen channels does not exist.");
    out.channelIds = ids;
  }
  if (b.intervalMin !== undefined || !partial) {
    const n = parseInt(b.intervalMin ?? 30, 10);
    if (!(n >= 5 && n <= 1440)) throw bad("Check interval must be between 5 and 1440 minutes.");
    out.intervalMin = n;
  }
  if (b.keywords !== undefined) out.keywords = (Array.isArray(b.keywords) ? b.keywords : String(b.keywords).split(",")).map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 20);
  if (b.enabled !== undefined) out.enabled = b.enabled ? 1 : 0;
  return out;
}

const matchesKeywords = (item, keywords) => !keywords.length || keywords.some((k) => `${item.title} ${item.summary}`.toLowerCase().includes(k));

/** Public id of a feed item inside PostVolley's listings table. */
const itemId = (sourceId, guid) => crypto.createHash("sha1").update(`${sourceId}\n${guid}`).digest("hex");

/**
 * Fetch one source and queue what is new. `startWith` only matters on the very first check.
 * Returns { newItems, queued, firstCheck }.
 */
async function checkSource(id, { startWith = 0, enqueue, parsed } = {}) {
  const s = db.prepare("SELECT * FROM sources WHERE id = ?").get(id);
  if (!s) throw bad("Source not found.", 404);
  enqueue = enqueue || require("./scheduler").enqueueForListing;
  try {
    if (!parsed) {
      const got = await fetchText(s.feed_url);
      parsed = parseAny(got.text, got.url, got.type);
    }
    const firstCheck = !s.last_checked_at;
    const keywords = parseJson(s.keywords, []);
    const channelIds = parseJson(s.channel_ids, []);
    // oldest first so the planner's "newest first" ordering is decided by dates, not by feed order
    const fresh = parsed.items.filter((it) => !db.prepare("SELECT 1 FROM listings WHERE post_type = ? AND public_id = ?").get(ARTICLE_TYPE, itemId(s.id, it.guid)));
    fresh.sort((a, b) => Date.parse(a.publishedAt || 0) - Date.parse(b.publishedAt || 0));
    const keep = Math.min(Math.max(startWith, 0), 10); // slice(-0) would mean "all", so 0 is handled apart
    const newest = firstCheck ? new Set(keep ? fresh.slice(-keep).map((i) => i.guid) : []) : null;

    let queued = 0, newItems = 0;
    const ids = [];
    tx(() => {
      for (const it of fresh) {
        const wanted = firstCheck ? newest.has(it.guid) : queued < MAX_NEW_PER_CHECK;
        const post = wanted && matchesKeywords(it, keywords);
        const res = upsertListing({
          postType: ARTICLE_TYPE, publicId: itemId(s.id, it.guid), sellerId: `rss:${s.id}`, status: post ? 1 : 3,
          updatedAt: it.publishedAt || iso(), title: it.title.slice(0, 300), url: it.url, imageUrl: it.imageUrl, summary: it.summary,
          category: it.category, businessName: s.name,
        });
        newItems++;
        if (post) { queued++; ids.push(res.id); }
      }
    });
    let jobs = 0;
    for (const lid of ids) jobs += enqueue(lid, { channelIds });
    if (jobs) require("./scheduler").replanAll();
    db.prepare("UPDATE sources SET last_checked_at = ?, last_error = NULL, last_new_count = ?, site_url = COALESCE(NULLIF(?, ''), site_url) WHERE id = ?").run(iso(), queued, parsed.site || "", s.id);
    return { newItems, queued, jobs, firstCheck };
  } catch (e) {
    db.prepare("UPDATE sources SET last_checked_at = ?, last_error = ? WHERE id = ?").run(iso(), e.message, s.id);
    throw e;
  }
}

/** Scheduler tick: check every enabled source that is due. One failing feed never blocks the others. */
async function runDue(now = new Date()) {
  let total = 0;
  for (const s of db.prepare("SELECT * FROM sources WHERE enabled = 1").all()) {
    const due = !s.last_checked_at || new Date(s.last_checked_at).getTime() + s.interval_min * 60000 <= now.getTime();
    if (!due) continue;
    try { total += (await checkSource(s.id)).queued; } catch { /* stored in last_error */ }
  }
  return total;
}

module.exports = { ARTICLE_TYPE, discover, parseFeed, parseJsonFeed, parseAny, fetchText, publicSource, normalize, checkSource, runDue, itemId, matchesKeywords };
