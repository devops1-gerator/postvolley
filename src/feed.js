// The optional "listings API" source: pulls items from any JSON endpoint you run, e.g. your shop or marketplace backend.
//   GET {FEED_URL}?since=<ISO>&limit=<n>      header {FEED_API_KEY_HEADER}: {FEED_API_KEY}   (header only sent when a key is set)
//   -> { "items": [ { postType, publicId, status, title, url, imageUrl, price, updatedAt, ... } ], "hasMore": false }
// Items must come back oldest-first by updatedAt; status 1 = publish, anything else cancels pending posts. See docs/feed-api.md.
// RSS, Atom and JSON Feed sources (src/rss.js) need none of this; they are added in the dashboard.
// Items are upserted here; enqueueing is the scheduler's job.
const config = require("./config");
const { db, iso, kvGet, kvSet } = require("./db");

async function fetchPage(since) {
  if (!config.feedUrl) return { items: [], hasMore: false };
  const u = new URL(config.feedUrl);
  u.searchParams.set("since", since);
  u.searchParams.set("limit", "100");
  const res = await fetch(u, {
    headers: config.feedKey ? { [config.feedKeyHeader]: config.feedKey } : {},
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Feed HTTP ${res.status}`);
  const body = await res.json();
  if (body.status === false) throw new Error(`Feed error: ${body.message || "unknown"}`); // optional {status:false,message} error shape
  if (!Array.isArray(body.items)) throw new Error("Feed error: the answer has no items list");
  return body;
}

/** Insert or refresh one listing. Returns { id, isNew, statusChanged, status }. */
function upsertListing(item) {
  const existing = db.prepare("SELECT id, status FROM listings WHERE post_type = ? AND public_id = ?").get(item.postType, item.publicId);
  const payload = JSON.stringify(item);
  if (!existing) {
    const r = db
      .prepare("INSERT INTO listings (post_type, public_id, seller_id, status, payload, source_updated_at) VALUES (?,?,?,?,?,?)")
      .run(item.postType, item.publicId, item.sellerId || null, item.status, payload, item.updatedAt);
    return { id: Number(r.lastInsertRowid), isNew: true, statusChanged: true, status: item.status };
  }
  db.prepare("UPDATE listings SET status = ?, payload = ?, seller_id = ?, source_updated_at = ? WHERE id = ?").run(
    item.status, payload, item.sellerId || null, item.updatedAt, existing.id
  );
  return { id: existing.id, isNew: false, statusChanged: existing.status !== item.status, status: item.status };
}

/** Pulls everything new since the stored cursor. Calls onItem(result, item) for each. */
async function sync(onItem, { maxPages = 10 } = {}) {
  let cursor = kvGet("feed_cursor");
  if (!cursor) {
    // First run ever: don't backfill the whole catalog into Telegram.
    cursor = new Date(Date.now() - config.initialBackfillHours * 3600 * 1000).toISOString();
  }
  let total = 0;
  for (let page = 0; page < maxPages; page++) {
    const { items, hasMore } = await fetchPage(cursor);
    for (const item of items) {
      onItem(upsertListing(item), item);
      total++;
    }
    if (items.length) cursor = items[items.length - 1].updatedAt;
    kvSet("feed_cursor", cursor);
    if (!hasMore || !items.length) break;
  }
  kvSet("last_sync", { at: iso(), count: total, ok: true });
  return total;
}

module.exports = { sync, upsertListing };
