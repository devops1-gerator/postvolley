<p align="center"><img src="docs/brand/logo-full.png" alt="PostVolley" width="360"></p>

# PostVolley

Open source, self-hosted social auto-poster. Point it at a blog, a shop or your own API, connect your channels, and it posts new
items to **Telegram, Facebook, Instagram, LinkedIn, X, WhatsApp Channels and VK** on a schedule you control: daily caps, minimum
gaps, posting hours, round robin between sellers, a calendar, click counts and alerts. One Node process, one SQLite file.

Licensed under the **GNU AGPL v3 or later** ([LICENSE](LICENSE)). If you run a modified version as a network service, you must offer
its source to the people using it.

## Run it

### Option 1: Docker (one command)

Requires Docker with the Compose plugin.

```
git clone https://github.com/devops1-gerator/postvolley.git
cd postvolley
docker compose up -d --build
```

Open http://localhost:4100. Your data lives in the `postvolley-data` Docker volume, so it survives restarts and rebuilds.
Update later with `git pull && docker compose up -d --build`. Stop with `docker compose down`.

### Option 2: Without Docker

Requires **Node 22.13 or newer** (it uses the built-in `node:sqlite`). `.nvmrc` pins the version, so `nvm use` picks it.

```
git clone https://github.com/devops1-gerator/postvolley.git
cd postvolley
cp .env.example .env        # optional: every setting has a default
npm install
npm run build:web           # builds the dashboard into public/
npm start                   # http://localhost:4100
```

Handy extras: `npm run seed` adds fake items to try the preview, and `npm test` runs the test suite.

### First run

1. Open the app. The first visit asks you to create the **owner account** (email + password).
2. Posting starts **paused**, so nothing goes out until you are ready.
3. In **Settings**, set your dashboard name, logo, brand name and post types.
4. Add a source (an RSS, Atom or JSON feed) and connect a channel such as Telegram.
5. Check the **Compose** preview, then press **Resume**.

No mail server, no third-party login service and no `.env` file are needed to get going.

## Where posts come from

| Source | How |
|---|---|
| **RSS, Atom, JSON Feed** | Dashboard → Sources → paste a website or feed address. New items are picked up every 5 min to 24 h and go to the channels you choose. |
| **Your own API** (optional) | `FEED_URL` in `.env`: one JSON endpoint with prices, categories, locations, several post types. See [docs/feed-api.md](docs/feed-api.md). |
| **Compose** | Write or schedule a post by hand from the dashboard. |

```
source (RSS / Atom / JSON Feed / your API)          postvolley (SQLite)
──────────────────────────────────────────          ───────────────────
new or changed item
        │  CHECK  every 2 min (API) or per source interval (feeds)
        ▼
     listings ── status 1 → one job per eligible channel;  status ≠ 1 → cancel pending jobs
        ▼
     post_jobs  (queued | held | sent | failed | skipped | cancelled)
        │  DISPATCH  every 30 s, per channel:
        │  inside posting window? under daily cap? past min gap? next seller in the round robin?
        ▼
     render template → platform adapter → published
```

Rules baked in: one job per (item, channel) ever, so edits never double-post; jobs older than `maxQueueAgeHours` (72) are skipped as
stale; the first run only looks back `INITIAL_BACKFILL_HOURS` (24); posts containing a restricted word are **held** for review;
items without an image are skipped (unless the post type says an image is not needed); 429s reschedule without burning an attempt.

## Make it yours (Settings, not code)

Brand name, post types (names, "no image needed", "budget"), the restricted-words list, base hashtags, currency, timezone, and the
post template for every post type and platform are all edited in the dashboard.

## Sign-in

Built-in email + password (scrypt hashes, sessions in SQLite, throttled failures). Nobody can sign themselves up: the first owner is
created on first start (or from `SUPER_ADMIN_EMAIL`), everyone else is invited from **Users**, which gives you a one-time link to
hand over (no mail server needed). Roles: super admin, admin, team member. Optional "Continue with Google / GitHub / your SSO (OpenID Connect)" buttons use
Passport.js and are switched on by env vars ([docs/sso.md](docs/sso.md)); they only let in people you invited.

## Telegram setup
1. @BotFather → `/newbot` → copy the token.
2. Create the channel, add the bot as admin with **Post messages**.
3. Dashboard → Channels → add (chat id `@handle` for public, `-100…` for private).

## Dashboard
React + Vite + Tailwind v4 + shadcn/ui (new-york, neutral) in `web/`, with shadcn components (indigo primary, Inter, light/dark). `npm run build:web` writes into `public/`, which Express serves; for UI work run `npm --prefix web run dev` (proxies the API to :4177).

- **Queue**: per-channel status (ready / cooling / outside window / cap reached), approve held posts, post now, skip, retry.
- **Compose & Preview**: Telegram-style bubble rendered by the same code that sends, character meter, warnings, template editor per post type, manual post/schedule to chosen channels.
- **Channels**: daily cap, min gap, posting windows (local time), which listing types each channel carries.
- **Settings**: brand name, timezone, currency label, stale age, retries, base hashtags, post types (names and rules), restricted-words list and what to do when a post contains one.

## Deploy
`docker compose up -d --build` (see Quick start). It binds to 127.0.0.1; put Caddy/Nginx in front for HTTPS ([docs/Caddyfile.example](docs/Caddyfile.example)). Back up the `postvolley-data` volume: it holds the database, converted images and `secret.key`.

## Reports, post log, alerts and click counts
- **Reports** page: daily limits per channel (used, left, next free slot, reset time), overview by day (sent, failed, held, skipped, success rate, clicks), failure reasons, per-channel table, top posts by clicks, and a searchable **post log** (every try and every decision). Click a log row to see where a listing stands on every channel. CSV export for the daily summary and the log.
- **Alerts** (Settings): admin gets a Telegram message when a post fails, a bot loses access, the queue is stuck or the feed sync keeps failing, plus a daily summary. Open your bot in Telegram, press Start, then use "Find" to pick your chat id. Repeats are held back (10 min / 1 h / 6 h) and counted in the next alert.
- **Click counting**: every sent post gets a short link `/r/<code>`. Posts only use it when `PUBLIC_BASE_URL` is a public https address; otherwise the plain listing link with UTM tags is used. Link-preview bots are stored but not counted.
- Demo data for the screens: `npm run seed:history` / `npm run seed:history:clear` (and `seed:overflow` for the calendar).

## Facebook, Instagram and LinkedIn
Every channel has a platform. Adding a platform is one adapter file in `src/adapters/` (connect, check, publish) plus one line in `adapters/index.js`.
Each platform has its own template, text limit and preview in Compose, its own calmer default cap, and its own login health shown in Channels.

| | Facebook Page | Instagram | LinkedIn |
|---|---|---|---|
| Connect with | a Facebook login token that manages the Page | the same kind of token; the Page must have a linked Professional Instagram account | an access token (member), or a company page id |
| Needs | `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` | `instagram_basic`, `instagram_content_publish`, `pages_show_list` | `w_member_social`; `w_organization_social` + Community Management API for a company page |
| Picture | the JPEG is uploaded, no public link needed | Meta fetches it from `PUBLIC_BASE_URL/media/...`, so that must be a public https address | the JPEG is uploaded (2 steps) |
| Text | up to 5,000 chars | 2,200 chars, 30 hashtags, links not clickable | 3,000 chars, special characters escaped, hashtags use LinkedIn's template |
| Limits | none fixed | Instagram's own counter (about 100 per 24 h) is read from the API and shown in Reports | rate limits wait and retry |

- **Facebook login:** paste a token in Channels, press "Find pages", choose the Page. With `META_APP_ID` / `META_APP_SECRET` set, the server turns it into a long-lived login and stores a Page token that does not expire. Page tokens never reach the browser.
- **Images:** listing pictures (usually WebP) are downloaded once, converted to JPEG and kept in `MEDIA_DIR`. Instagram gets a legal shape (4:5 to 1.91:1, 320-1440 px, under 8 MB); anything outside is padded with white, never cropped. Only `https` links to public addresses are downloaded.
- **Login health:** checked every 6 hours and on "Check connection". A dead login marks the channel "reconnect" and sends an alert; a login expiring within 7 days sends a daily warning.
- **Try it without real accounts:** `npm run fake` starts a pretend Facebook/Instagram/LinkedIn on :4180 (see the header of `scripts/fake-platforms.js` for the env to point the poster at it). Token `user-ok` / `li-ok` work; anything containing `expired`, `expiring` or `noperm` fails in the matching way.
- **Not verified against the real services:** the code follows the current Meta and LinkedIn docs and is tested against that fake, but it has not talked to a real Page, Instagram account or LinkedIn profile yet.
