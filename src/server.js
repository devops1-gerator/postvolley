const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const config = require("./config");
const { db, iso, kvGet } = require("./db");
const { encrypt, decrypt } = require("./crypto");
const { getSettings, saveSettings, applyFirstStart } = require("./settings");
const { getPostTypes, getTemplate, defaultTemplate, PLAIN } = require("./templates");
const { renderFor, PLATFORM_RULES } = require("./render");
const adapters = require("./adapters");
const meta = require("./adapters/meta");
const whapi = require("./adapters/whapi");
const tokens = require("./tokens");
const media = require("./media");
const tg = require("./telegram");
const scheduler = require("./scheduler");
const auth = require("./auth");
const reports = require("./reports");
const alerts = require("./alerts");
const links = require("./links");
const { logDecision, backfillSent } = require("./log");
const rss = require("./rss");
const { zonedToUtc, addDaysStr, localDay } = require("./time");

const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1); // behind Caddy/Nginx, so click counting sees the visitor's ip, not the proxy's
app.use(express.json({ limit: "200kb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const safeEq = (a, b) => {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};
// Catches both sync throws and async rejections, so validation errors keep their 4xx status.
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// --- your backend -> poster nudge (no login; its own key). Just triggers an immediate sync.
app.post("/hooks/ingest-now", wrap(async (req, res) => {
  if (!config.hookKey || !safeEq(req.get("x-internal-api-key") || "", config.hookKey)) throw bad("unauthorized", 401);
  scheduler.runIngest(); // fire and forget; the caller shouldn't wait on it
  res.status(202).json({ ok: true });
}));

// ---- converted images (Instagram fetches them from here). Public on purpose, but only exact hash + variant names are served.
app.get("/media/:key/:file", (req, res) => {
  const { key, file } = req.params;
  if (!/^[a-f0-9]{40}$/.test(key) || !/^(original|instagram|square|wide)\.jpg$/.test(file)) return res.status(404).end();
  const p = path.join(config.mediaDir, key, file);
  if (!require("node:fs").existsSync(p)) return res.status(404).end();
  res.set({ "content-type": "image/jpeg", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" }).sendFile(p);
});

// ---- tracked link: count the click, then send the visitor to the listing (public, no token)
app.get("/r/:code", (req, res) => {
  const target = links.recordClick(String(req.params.code).slice(0, 20), { ip: req.ip, ua: req.get("user-agent") || "" });
  if (!target) return res.status(404).type("text").send("Link not found");
  res.set({ "cache-control": "no-store", "referrer-policy": "no-referrer" }).redirect(302, target);
});

app.get("/brand/logo.png", require("./branding").sendLogo); // public: the sign-in page shows it too
app.get("/health", (req, res) => res.json({ ok: true, lastSync: kvGet("last_sync") }));

// --- everything under /api needs a signed-in person (sign-in -> cookie session). Failed sign-ins are limited per address (see security.js).
auth.bootstrap().catch((e) => console.error("auth bootstrap failed:", e.message)); // the SUPER_ADMIN_EMAIL owner always exists as a super admin
app.use("/api/auth/sso", require("./sso").router); // optional Google / GitHub / OIDC sign-in (Passport)
app.use("/api/auth", auth.publicRouter); // sign in / out: the only /api calls that work without being signed in
app.use("/api", auth.authenticate);
app.use("/api/auth", auth.meRouter);
app.use("/api/users", auth.usersRouter); // super admin only
app.use("/api", auth.need("team_member")); // the "user" (customer) role exists but has no screens yet
const ADMIN = auth.need("admin"); // changing channels, settings, sources and alerts
const branding = require("./branding");
app.put("/api/branding/logo", ADMIN, express.raw({ type: () => true, limit: "3mb" }), wrap(async (req, res) => { await branding.saveLogo(req.body); res.json(branding.info()); }));
app.delete("/api/branding/logo", ADMIN, wrap((req, res) => { branding.resetLogo(); res.json(branding.info()); }));

const publicChannel = (ch) => ({
  id: ch.id, platform: ch.platform, name: ch.name, chatId: ch.chat_id, botUsername: ch.bot_username,
  chat: parseJson(ch.chat_meta, null),
  postTypes: parseJson(ch.post_types, []), dailyCap: ch.daily_cap, minGapMin: ch.min_gap_min,
  windows: parseJson(ch.windows, []), enabled: !!ch.enabled, lastError: ch.last_error,
  platformLabel: adapters.PLATFORMS[ch.platform]?.label || ch.platform, targetLabel: adapters.PLATFORMS[ch.platform]?.targetLabel,
  tokenStatus: ch.token_status || "ok", tokenExpiresAt: ch.token_expires_at || null, tokenCheckedAt: ch.token_checked_at || null,
  config: parseJson(ch.config, {}),
  status: scheduler.channelState(ch),
});

const jobSelect = `
  SELECT j.*, l.post_type, l.public_id, l.seller_id, l.payload, l.status AS listing_status, c.name AS channel_name, c.platform AS channel_platform
  FROM post_jobs j JOIN listings l ON l.id = j.listing_id JOIN channels c ON c.id = j.channel_id`;
const publicJob = (j) => {
  const p = parseJson(j.payload, {});
  return {
    id: j.id, status: j.status, reason: j.reason, scheduledAt: j.scheduled_at, plannedAt: j.planned_at, pinned: !!j.pinned, sentAt: j.sent_at, attempts: j.attempts,
    lastError: j.last_error, postUrl: j.post_url, force: !!j.force, createdAt: j.created_at,
    channelId: j.channel_id, channelName: j.channel_name, channelPlatform: j.channel_platform, listingId: j.listing_id,
    listing: { postType: j.post_type, title: p.title, url: p.url, imageUrl: p.imageUrl, businessName: p.businessName, status: j.listing_status,
      sourceId: /^rss:\d+$/.test(j.seller_id || "") ? Number(j.seller_id.slice(4)) : null }, // which RSS source an Article came from
  };
};

app.get("/api/state", wrap((req, res) => {
  const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) c FROM post_jobs GROUP BY status").all().map((r) => [r.status, r.c]));
  res.json({ now: iso(), settings: getSettings(), counts, lastSync: kvGet("last_sync"), feedConfigured: !!config.feedUrl });
}));

// ---- settings
app.get("/api/settings", wrap((req, res) => res.json(getSettings())));
app.put("/api/settings", ADMIN, wrap((req, res) => {
  const b = req.body || {};
  if (b.timezone) { try { new Intl.DateTimeFormat("en", { timeZone: b.timezone }); } catch { throw bad("invalid timezone"); } }
  const saved = saveSettings(b);
  scheduler.replanAll(); // timezone changes move every slot
  res.json(saved);
}));

// ---- templates (one set per platform)
const platformOf = (v) => (adapters.adapters[v] ? v : "telegram");
app.get("/api/templates", wrap((req, res) => {
  const platform = platformOf(req.query.platform);
  res.json(Object.entries(getPostTypes()).map(([id, t]) => ({
    platform, postType: Number(id), label: t.label, body: getTemplate(Number(id), platform),
    isDefault: !db.prepare("SELECT 1 FROM post_templates WHERE platform=? AND post_type=?").get(platform, Number(id)),
  })));
}));
app.put("/api/templates/:postType", ADMIN, wrap((req, res) => {
  const pt = Number(req.params.postType), platform = platformOf(req.body?.platform ?? req.query.platform);
  if (!getPostTypes()[pt]) throw bad("unknown post type");
  if (req.body?.reset) db.prepare("DELETE FROM post_templates WHERE platform=? AND post_type=?").run(platform, pt);
  else {
    const body = String(req.body?.body || "");
    if (!body.trim()) throw bad("template is empty");
    db.prepare("INSERT INTO post_templates (platform, post_type, body) VALUES (?,?,?) ON CONFLICT(platform, post_type) DO UPDATE SET body=excluded.body").run(platform, pt, body);
  }
  res.json({ ok: true, body: getTemplate(pt, platform), default: defaultTemplate(pt, platform) });
}));

// ---- platforms: what the Channels and Compose screens need to know
app.get("/api/platforms", wrap((req, res) => res.json({
  platforms: Object.entries(adapters.PLATFORMS).map(([id, p]) => ({ id, ...p, rules: PLATFORM_RULES[id] || null })),
  setup: { metaApp: meta.haveApp(), linkedinApp: !!(config.linkedinClientId && config.linkedinClientSecret), publicBase: config.publicBaseUrl || null, publicBaseIsHttps: /^https:\/\//.test(config.publicBaseUrl), graphVersion: config.graphVersion, linkedinVersion: config.linkedinVersion },
})));

// Pages (and linked Instagram accounts) a Facebook login can manage. Tokens never leave the server.
app.post("/api/integrations/meta/pages", ADMIN, wrap(async (req, res) => {
  const { userToken } = req.body || {};
  const pageId = String(req.body?.pageId || "").trim();
  if (!userToken) throw bad("Paste the access token first.");
  if (pageId && !/^\d{1,20}$/.test(pageId)) throw bad("A Page ID is only digits.");
  try {
    const long = await meta.toLongLived(userToken);
    const pages = await meta.listPages(long.token, { pageId });
    res.json({
      exchanged: long.exchanged, pages: pages.map((p) => ({ id: p.id, name: p.name, igUserId: p.igUserId, igUsername: p.igUsername, tasks: p.tasks })),
      ...(pages.length ? {} : { hint: await meta.noPagesMessage(long.token, pageId) }),
    });
  } catch (e) { throw bad(e.message, e.authFailed ? 401 : 502); }
}));

// Channels a Whapi token's number can post to (owner/admin only). Also says why when the number is not linked yet.
app.post("/api/integrations/whapi/channels", ADMIN, wrap(async (req, res) => {
  const { accessToken } = req.body || {};
  if (!accessToken) throw bad("Paste the Whapi API token first.");
  try {
    const h = await whapi.health(accessToken);
    if (h.status !== "AUTH") return res.json({ status: h.status, phone: h.phone, channels: [], hint: `The number is not ready (status ${h.status}). In the Whapi dashboard scan the QR code with WhatsApp (Linked devices), then try again.` });
    const channels = (await whapi.listChannels(accessToken)).filter((c) => ["admin", "owner"].includes(c.role));
    res.json({ status: h.status, phone: h.phone, channels, ...(channels.length ? {} : { hint: "This number does not own or administer any WhatsApp Channel. Create the Channel in WhatsApp first, or make this number an admin of it." }) });
  } catch (e) { throw bad(e.message, e.authFailed ? 401 : 502); }
}));

// ---- channels
app.get("/api/channels", wrap((req, res) => res.json(db.prepare("SELECT * FROM channels ORDER BY id").all().map(publicChannel))));

app.post("/api/channels", ADMIN, wrap(async (req, res) => {
  const { name, platform = "telegram" } = req.body || {};
  if (!adapters.adapters[platform]) throw bad(`Unknown platform "${platform}"`);
  if (!name) throw bad("Give the channel a name.");
  const adapter = adapters.get(platform);
  let c;
  try { c = await adapter.connect(req.body); }
  catch (e) {
    if (platform === "telegram") throw bad(/chat/i.test(e.message) && !/token|unauthorized/i.test(e.message) ? `Bot can't see that chat (${e.message}). Add the bot as a channel admin with "Post messages" rights.` : `Bot token rejected by Telegram: ${e.message}`);
    throw bad(e.message);
  }
  const d = adapters.PLATFORMS[platform].defaults;
  const r = db.prepare("INSERT INTO channels (platform, name, chat_id, token_enc, bot_username, chat_meta, config, daily_cap, min_gap_min, windows) VALUES (?,?,?,?,?,?,?,?,?,?)").run(
    platform, name, c.chatId, encrypt(c.token), c.accountName, JSON.stringify(c.chatMeta || {}), JSON.stringify(c.config || {}), d.dailyCap, d.minGapMin, JSON.stringify(d.windows)
  );
  const id = Number(r.lastInsertRowid);
  await tokens.checkChannel(id); // fills in token expiry and permission status straight away
  res.status(201).json(publicChannel(db.prepare("SELECT * FROM channels WHERE id=?").get(id)));
}));

app.patch("/api/channels/:id", ADMIN, wrap((req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(req.params.id);
  if (!ch) throw bad("not found", 404);
  const b = req.body || {};
  const set = [], val = [];
  const add = (col, v) => { set.push(`${col}=?`); val.push(v); };
  if (b.name !== undefined) add("name", String(b.name));
  if (b.enabled !== undefined) add("enabled", b.enabled ? 1 : 0);
  if (b.dailyCap !== undefined) { const n = parseInt(b.dailyCap, 10); if (!(n >= 0)) throw bad("dailyCap must be >= 0"); add("daily_cap", n); }
  if (b.minGapMin !== undefined) { const n = parseInt(b.minGapMin, 10); if (!(n >= 0)) throw bad("minGapMin must be >= 0"); add("min_gap_min", n); }
  if (b.postTypes !== undefined) {
    if (!Array.isArray(b.postTypes) || b.postTypes.some((t) => !getPostTypes()[t])) throw bad("invalid postTypes");
    add("post_types", JSON.stringify(b.postTypes));
  }
  if (b.windows !== undefined) {
    if (!Array.isArray(b.windows) || b.windows.some((w) => !/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(w))) throw bad('windows must look like ["09:00-12:00"]');
    add("windows", JSON.stringify(b.windows));
  }
  if (set.length) db.prepare(`UPDATE channels SET ${set.join(",")} WHERE id=?`).run(...val, ch.id);
  scheduler.replanAll();
  res.json(publicChannel(db.prepare("SELECT * FROM channels WHERE id=?").get(ch.id)));
}));

app.delete("/api/channels/:id", ADMIN, wrap((req, res) => {
  db.prepare("DELETE FROM channels WHERE id=?").run(req.params.id);
  res.json({ ok: true });
}));

// "Send test": Telegram gets a harmless message. Facebook / Instagram / LinkedIn would publish for real, so they only check the connection.
app.post("/api/channels/:id/test", ADMIN, wrap(async (req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(req.params.id);
  if (!ch) throw bad("not found", 404);
  if (ch.platform !== "telegram") {
    const r = await tokens.checkChannel(ch.id);
    if (!r.ok) throw bad(r.detail, 502);
    return res.json({ ok: true, checkedOnly: true, detail: r.detail });
  }
  try {
    const m = await tg.call(decrypt(ch.token_enc), "sendMessage", { chat_id: ch.chat_id, text: "✅ PostVolley test message. Connection works.", parse_mode: "HTML" });
    res.json({ ok: true, messageId: m.message_id });
  } catch (e) { throw bad(e.message, 502); }
}));

app.post("/api/channels/:id/check", ADMIN, wrap(async (req, res) => {
  if (!db.prepare("SELECT 1 FROM channels WHERE id=?").get(req.params.id)) throw bad("not found", 404);
  const r = await tokens.checkChannel(Number(req.params.id));
  res.json({ ...r, channel: publicChannel(db.prepare("SELECT * FROM channels WHERE id=?").get(req.params.id)) });
}));

// ---- listings (what the sources have told us about)
app.get("/api/listings", wrap((req, res) => {
  const q = `%${String(req.query.q || "").trim()}%`;
  const only = req.query.published ? "AND status = 1" : "";
  const rows = db.prepare(`SELECT * FROM listings WHERE payload LIKE ? ${only} ORDER BY source_updated_at DESC LIMIT 100`).all(q);
  res.json(rows.map((l) => ({ id: l.id, status: l.status, ...parseJson(l.payload, {}) })));
}));

// ---- preview: identical code path to a real send, for any platform
app.post("/api/preview", wrap(async (req, res) => {
  const { listingId, template, postType, channelId } = req.body || {};
  const l = db.prepare("SELECT * FROM listings WHERE id=?").get(listingId);
  if (!l) throw bad("listing not found", 404);
  const ch = channelId ? db.prepare("SELECT platform FROM channels WHERE id=?").get(channelId) : null;
  const platform = platformOf(req.body?.platform ?? ch?.platform);
  const listing = { ...parseJson(l.payload, {}), status: l.status };
  const type = postType || listing.postType;
  // The real short link is made when the post is sent; show a sample of its shape (same length) so the preview matches the post.
  const shownUrl = links.trackingEnabled() ? links.linkUrl("a1b2c3d") : listing.url;
  const out = renderFor(platform, { ...listing, postType: type, url: shownUrl }, { template: template ?? getTemplate(type, platform) });
  // what the platform will do to the picture (WebP -> JPEG, padding for Instagram...). Never blocks the preview.
  let image = null;
  if (platform !== "telegram" && listing.imageUrl) image = await media.inspect(listing.imageUrl).catch((e) => ({ error: e.message }));
  res.json({ ...out, image, listing: { title: listing.title, url: listing.url, postType: listing.postType } });
}));

// ---- queue / history
app.get("/api/jobs", wrap((req, res) => {
  const { status, channelId } = req.query;
  const where = [], val = [];
  if (status) { where.push(`j.status IN (${String(status).split(",").map(() => "?").join(",")})`); val.push(...String(status).split(",")); }
  if (channelId) { where.push("j.channel_id=?"); val.push(channelId); }
  const order = status && /sent|failed|skipped|cancelled/.test(status) ? "COALESCE(j.sent_at, j.created_at) DESC" : "j.scheduled_at ASC";
  const rows = db.prepare(`${jobSelect} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT ?`).all(...val, Math.min(parseInt(req.query.limit, 10) || 100, 500));
  res.json(rows.map(publicJob));
}));

const jobAction = {
  // held -> approved & queued. reason="approved" lets the claims check pass at send time.
  approve: (id) => db.prepare("UPDATE post_jobs SET status='queued', reason='approved' WHERE id=? AND status IN ('held','skipped','failed','cancelled')").run(id),
  retry: (id) => db.prepare("UPDATE post_jobs SET status='queued', attempts=0, last_error=NULL, scheduled_at=? WHERE id=? AND status IN ('failed','skipped','cancelled')").run(iso(), id),
  hold: (id) => db.prepare("UPDATE post_jobs SET status='held', reason='manual' WHERE id=? AND status='queued'").run(id),
  skip: (id) => db.prepare("UPDATE post_jobs SET status='skipped', reason='manual' WHERE id=? AND status IN ('queued','held')").run(id),
  cancel: (id) => db.prepare("UPDATE post_jobs SET status='cancelled', reason='manual' WHERE id=? AND status IN ('queued','held','failed')").run(id),
  "post-now": (id) => db.prepare("UPDATE post_jobs SET status='queued', force=1, reason=CASE WHEN status='held' THEN 'approved' ELSE reason END, scheduled_at=? WHERE id=? AND status IN ('queued','held','failed','skipped')").run(iso(), id),
};
app.post("/api/jobs/:id/:action", wrap(async (req, res) => {
  const fn = jobAction[req.params.action];
  if (!fn) throw bad("unknown action");
  const r = fn(req.params.id);
  if (!Number(r.changes)) throw bad("job is not in a state that allows this", 409);
  const decisions = { hold: ["held", "held by admin"], skip: ["skipped", "skipped by admin"], cancel: ["cancelled", "cancelled by admin"] };
  if (decisions[req.params.action]) logDecision(Number(req.params.id), ...decisions[req.params.action]);
  scheduler.replanAll();
  if (req.params.action === "post-now") await scheduler.runDispatch();
  res.json({ ok: true, job: publicJob(db.prepare(`${jobSelect} WHERE j.id=?`).get(req.params.id)) });
}));

// ---- manual compose / schedule: post a listing to chosen channels now or later
app.post("/api/listings/:id/schedule", wrap((req, res) => {
  const { channelIds, scheduledAt } = req.body || {};
  if (!Array.isArray(channelIds) || !channelIds.length) throw bad("pick at least one channel");
  if (scheduledAt && Number.isNaN(new Date(scheduledAt).getTime())) throw bad("invalid scheduledAt");
  const l = db.prepare("SELECT status FROM listings WHERE id=?").get(req.params.id);
  if (!l) throw bad("listing not found", 404);
  if (l.status !== 1) throw bad("Only published listings can be posted (this one is pending, archived, expired or in rework).", 409);
  if (scheduledAt) {
    for (const cid of channelIds) {
      const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(Number(cid));
      if (!ch) throw bad("channel not found", 404);
      const problem = scheduler.checkPinnedTime(ch, new Date(scheduledAt).getTime(), 0);
      if (problem) throw bad(`${ch.name}: ${problem}`, 409);
    }
  }
  res.status(201).json({ jobIds: scheduler.enqueueManual(Number(req.params.id), channelIds.map(Number), scheduledAt) });
}));

// ---- calendar: where every post is planned to go out, plus daily usage per channel
app.get("/api/calendar", wrap((req, res) => {
  const tz = getSettings().timezone;
  scheduler.replanAll();
  const today = localDay(new Date(), tz);
  const fromDay = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || "") ? req.query.from : today;
  const span = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 62);
  const days = Array.from({ length: span }, (_, i) => addDaysStr(fromDay, i));
  const fromIso = zonedToUtc(days[0], 0, tz).toISOString();
  const toIso = zonedToUtc(addDaysStr(days[span - 1], 1), 0, tz).toISOString();
  const chFilter = req.query.channelId ? "AND j.channel_id = ?" : "";
  const chArg = req.query.channelId ? [Number(req.query.channelId)] : [];

  const rows = db.prepare(
    `${jobSelect} WHERE ((j.status='queued' AND j.planned_at >= ? AND j.planned_at < ?) OR (j.status='sent' AND j.sent_at >= ? AND j.sent_at < ?)) ${chFilter}
     ORDER BY COALESCE(j.sent_at, j.planned_at)`
  ).all(fromIso, toIso, fromIso, toIso, ...chArg);
  const items = rows.map((j) => {
    const at = j.status === "sent" ? j.sent_at : j.planned_at;
    const day = localDay(new Date(at), tz);
    const readyDay = localDay(new Date(j.created_at), tz); // the day this post first became eligible
    // "moved from": it could not go out on the day it was queued (cap full / outside hours) so it rolled forward
    return { ...publicJob(j), at, day, movedFrom: !j.pinned && day > readyDay ? readyDay : null };
  });

  const channels = db.prepare("SELECT * FROM channels WHERE enabled=1").all().filter((c) => !req.query.channelId || c.id === Number(req.query.channelId));
  const usage = days.map((date) => ({
    date,
    channels: channels.map((c) => {
      const mine = items.filter((i) => i.channelId === c.id && i.day === date);
      const sent = mine.filter((i) => i.status === "sent").length;
      const planned = mine.length - sent;
      return { channelId: c.id, name: c.name, cap: c.daily_cap, sent, planned, pinned: mine.filter((i) => i.pinned).length, remaining: Math.max(0, c.daily_cap - sent - planned) };
    }),
  }));

  const waiting = db.prepare("SELECT status, COUNT(*) c FROM post_jobs WHERE (status='held') OR (status='queued' AND planned_at IS NULL AND force=0) GROUP BY status").all();
  res.json({
    timezone: tz, today, from: days[0], to: days[span - 1], days: usage, items,
    unplanned: { held: waiting.find((w) => w.status === "held")?.c || 0, noSlot: waiting.find((w) => w.status === "queued")?.c || 0 },
  });
}));

// ---- move a planned post to a time chosen by hand (it stays there), or hand it back to the planner
app.patch("/api/jobs/:id/time", wrap((req, res) => {
  const j = db.prepare("SELECT * FROM post_jobs WHERE id=?").get(req.params.id);
  if (!j) throw bad("not found", 404);
  if (j.status !== "queued") throw bad("Only queued posts can be moved.", 409);
  if (req.body?.unpin) {
    db.prepare("UPDATE post_jobs SET pinned=0, planned_at=NULL, scheduled_at=? WHERE id=?").run(iso(), j.id);
  } else {
    const ch = db.prepare("SELECT * FROM channels WHERE id=?").get(j.channel_id);
    let when;
    if (req.body?.day) {
      // dropped on a day (not on a time): take the first free slot that day
      if (!/^\d{4}-\d{2}-\d{2}$/.test(req.body.day)) throw bad("day must look like 2026-10-28");
      when = scheduler.firstFreeSlot(ch, req.body.day, j.id);
      if (!when) throw bad(`No free slot left on ${req.body.day} (cap, posting hours or gap).`, 409);
    } else {
      when = new Date(req.body?.plannedAt);
      if (Number.isNaN(when.getTime())) throw bad("plannedAt must be a valid date/time");
    }
    const problem = scheduler.checkPinnedTime(ch, when.getTime(), j.id);
    if (problem) throw bad(problem, 409);
    db.prepare("UPDATE post_jobs SET pinned=1, planned_at=?, scheduled_at=? WHERE id=?").run(when.toISOString(), when.toISOString(), j.id);
  }
  scheduler.replanAll();
  res.json({ ok: true, job: publicJob(db.prepare(`${jobSelect} WHERE j.id=?`).get(j.id)) });
}));

app.post("/api/replan", ADMIN, wrap((req, res) => res.json({ moved: scheduler.replanAll() })));

// ---- Day 3: post log, daily limits, reports, alerts
app.get("/api/attempts", wrap((req, res) => res.json(reports.listAttempts({ ...req.query }))));
app.get("/api/listings/:id/posts", wrap((req, res) => {
  const out = reports.listingPosts(Number(req.params.id));
  if (!out.listing) throw bad("listing not found", 404);
  res.json(out);
}));
app.get("/api/limits", wrap(async (req, res) => {
  const limits = scheduler.channelLimits();
  const rows = db.prepare("SELECT * FROM channels").all();
  await Promise.all(limits.map(async (l) => {
    const ch = rows.find((r) => r.id === l.channelId);
    l.tokenStatus = ch.token_status || "ok"; l.tokenExpiresAt = ch.token_expires_at || null;
    l.quota = await tokens.quotaFor(ch); // Instagram's own publishing counter (null for platforms without one)
    if (ch.platform !== "telegram") l.hint = adapters.PLATFORMS[ch.platform].label + ": the cap here is your own choice to keep the page from feeling spammy." + (l.quota ? " Instagram's own limit is shown below." : "");
  }));
  res.json({ timezone: getSettings().timezone, channels: limits });
}));
app.get("/api/reports", wrap((req, res) => res.json(reports.report({ days: req.query.days, channelId: req.query.channelId }))));
app.get("/api/reports/export", wrap((req, res) => {
  const kind = req.query.kind === "log" ? "log" : "daily";
  res.set({ "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="postvolley-${kind}.csv"` })
    .send(reports.exportCsv({ kind, days: req.query.days, channelId: req.query.channelId }));
}));
app.get("/api/links/base", wrap((req, res) => res.json({ base: links.trackingEnabled() ? require("./config").linkBaseUrl : `${req.protocol}://${req.get("host")}`, tracking: links.trackingEnabled() })));

app.get("/api/alerts", ADMIN, wrap((req, res) => res.json(alerts.getAlerts())));
app.put("/api/alerts", ADMIN, wrap((req, res) => res.json(alerts.saveAlerts(req.body || {}))));
app.post("/api/alerts/test", ADMIN, wrap(async (req, res) => {
  const r = await alerts.sendAdmin("✅ <b>PostVolley alerts are working.</b>\nYou will get a message here when a post fails, a bot loses access, the queue gets stuck, and a short summary each day.");
  if (!r.ok) throw bad(r.error, 502);
  res.json({ ok: true });
}));
app.post("/api/alerts/detect-chat", ADMIN, wrap(async (req, res) => {
  try { res.json({ chats: await alerts.detectChats(req.body?.botChannelId ? Number(req.body.botChannelId) : null) }); }
  catch (e) { throw bad(e.message, 502); }
}));

// ---- sources: RSS / Atom feeds whose new items are posted to chosen channels
const sourceRow = (id) => { const s = db.prepare("SELECT * FROM sources WHERE id=?").get(id); if (!s) throw bad("not found", 404); return s; };
const samples = (parsed) => ({ title: parsed.title, site: parsed.site, total: parsed.items.length, items: parsed.items.slice(0, 5).map((i) => ({ title: i.title, url: i.url, imageUrl: i.imageUrl, publishedAt: i.publishedAt })) });

app.get("/api/sources", wrap((req, res) => res.json(db.prepare("SELECT * FROM sources ORDER BY id").all().map(rss.publicSource))));

// "Fetch": look at an address (website or feed) without saving anything
app.post("/api/sources/preview", ADMIN, wrap(async (req, res) => {
  const { feedUrl, parsed } = await rss.discover(req.body?.url);
  res.json({ feedUrl, ...samples(parsed) });
}));

app.post("/api/sources", ADMIN, wrap(async (req, res) => {
  const b = req.body || {};
  const v = rss.normalize(b);
  const { feedUrl, parsed } = await rss.discover(b.url);
  if (db.prepare("SELECT 1 FROM sources WHERE feed_url=?").get(feedUrl)) throw bad("That feed is already added.", 409);
  const name = v.name || parsed.title || new URL(feedUrl).hostname;
  const r = db.prepare("INSERT INTO sources (name, feed_url, site_url, channel_ids, keywords, interval_min) VALUES (?,?,?,?,?,?)")
    .run(name, feedUrl, parsed.site || null, JSON.stringify(v.channelIds), JSON.stringify(v.keywords || []), v.intervalMin);
  const id = Number(r.lastInsertRowid);
  const startWith = Math.min(Math.max(parseInt(b.startWith, 10) || 0, 0), 10);
  const result = await rss.checkSource(id, { startWith, parsed });
  res.status(201).json({ source: rss.publicSource(sourceRow(id)), result });
}));

app.patch("/api/sources/:id", ADMIN, wrap((req, res) => {
  const s = sourceRow(req.params.id);
  const v = rss.normalize(req.body || {}, { partial: true });
  const set = [], val = [];
  const add = (col, x) => { set.push(`${col}=?`); val.push(x); };
  if (v.name) add("name", v.name);
  if (v.channelIds) add("channel_ids", JSON.stringify(v.channelIds));
  if (v.intervalMin !== undefined) add("interval_min", v.intervalMin);
  if (v.keywords) add("keywords", JSON.stringify(v.keywords));
  if (v.enabled !== undefined) add("enabled", v.enabled);
  if (set.length) db.prepare(`UPDATE sources SET ${set.join(",")} WHERE id=?`).run(...val, s.id);
  res.json(rss.publicSource(sourceRow(s.id)));
}));

// Removing a source stops it and cancels what it still had waiting; posts already sent stay in the history.
app.delete("/api/sources/:id", ADMIN, wrap((req, res) => {
  const s = sourceRow(req.params.id);
  const lids = db.prepare("SELECT id FROM listings WHERE seller_id=? AND post_type=6").all(`rss:${s.id}`).map((r) => r.id);
  lids.forEach((id) => scheduler.cancelPendingForListing(id, "source_removed"));
  db.prepare("DELETE FROM sources WHERE id=?").run(s.id);
  res.json({ ok: true, cancelled: lids.length });
}));

app.post("/api/sources/:id/check", ADMIN, wrap(async (req, res) => {
  const s = sourceRow(req.params.id);
  let result;
  try { result = await rss.checkSource(s.id); } catch (e) { throw bad(e.message, e.status || 502); }
  res.json({ result, source: rss.publicSource(sourceRow(s.id)) });
}));

app.post("/api/ingest-now", ADMIN, wrap(async (req, res) => res.json(await scheduler.runIngest())));
app.post("/api/pause", ADMIN, wrap((req, res) => res.json(saveSettings({ paused: !!req.body?.paused }))));

// Client-side dashboard routes need the app shell on a direct visit or reload.
app.get(/^\/dashboard(?:\/[^/]+)?\/?$/, (req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));

app.use((err, req, res, next) => res.status(err.status >= 400 && err.status < 500 ? err.status : 500).json({ error: err.status === 413 ? "That upload is too big." : err.message })); // eslint-disable-line

if (require.main === module) {
  if (!/^[0-9a-fA-F]{64}$/.test(config.secretKey)) { console.error("SECRET_KEY must be 64 hex chars (openssl rand -hex 32)"); process.exit(1); }
  app.listen(config.port, () => {
    console.log(`postvolley listening on :${config.port}`);
    media.cleanupOld(30);
    const filled = backfillSent();
    if (filled) console.log(`post log: added ${filled} earlier sent post(s) that were sent before the log existed`);
    if (applyFirstStart({ startPaused: config.startPaused })) console.log("first start of a new server: posting is PAUSED. Add your channels, then press Resume in the dashboard.");
    scheduler.start();
  });
}

module.exports = app;
