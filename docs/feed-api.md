# Listings API (optional source)

RSS, Atom and JSON Feed sources are added in the dashboard (**Sources**) and need no code. If you run your own shop, marketplace
or CMS and want richer posts (price, category, location, seller, several post types), expose one JSON endpoint and point PostVolley at it:

```
FEED_URL=https://api.example.com/social/listings
FEED_API_KEY=some-long-secret              # optional, sent in a header
FEED_API_KEY_HEADER=x-api-key              # optional, header name (default x-api-key)
```

PostVolley calls `GET {FEED_URL}?since=<ISO date>&limit=100` every 2 minutes and expects:

```json
{
  "items": [
    {
      "postType": 1,
      "publicId": "sku-1042",
      "sellerId": "shop-7",
      "status": 1,
      "updatedAt": "2026-11-24T09:30:00.000Z",
      "title": "Handmade ceramic pour-over set",
      "url": "https://shop.example/p/sku-1042",
      "imageUrl": "https://shop.example/img/1042.jpg",
      "summary": "Dripper, carafe and two cups.",
      "category": "Kitchen",
      "condition": "New",
      "price": "48",
      "priceMax": null,
      "city": "Porto",
      "country": "Portugal",
      "businessName": "Clay & Co"
    }
  ],
  "hasMore": false
}
```

| Field | Notes |
|---|---|
| `postType` | A number that matches a post type in **Settings → Post types** (1–5 by default; 6 is for RSS/JSON Feed items). Picks the template. |
| `publicId` | Stable id, unique inside its `postType`. The same id is never posted twice to the same channel. |
| `status` | `1` = published (gets posted). Anything else cancels posts that have not gone out yet. |
| `updatedAt` | ISO date. Return items **oldest first**; PostVolley remembers the last one it saw and asks `since` that date next time. Bump it on every change, including re-publish. |
| `sellerId` | Optional. Posts take turns between sellers so one seller cannot fill the whole day. |
| `title`, `url` | Required. `imageUrl` is required unless the post type is marked "no image needed". |
| the rest | Optional. Empty fields simply drop their line from the template. `price` is a number or text; `priceMax` makes a range. |

On failure answer a non-2xx status (or `{"status": false, "message": "..."}`); PostVolley keeps the cursor and retries, and the
admin gets an alert after 15 minutes. To skip the 2-minute wait, call `POST /hooks/ingest-now` with the header
`x-internal-api-key: $POSTER_HOOK_KEY`.

The first run only looks back `INITIAL_BACKFILL_HOURS` (24), so your whole catalog is not posted at once.
