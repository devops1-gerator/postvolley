// Tiny .env loader (no dependency) + typed access to env.
const fs = require("node:fs");
const path = require("node:path");

const envFile = path.join(__dirname, "..", ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const env = process.env;

// The key that encrypts channel tokens in the database. Set SECRET_KEY yourself, or leave it out: a random one is created once and
// kept next to the database (data/secret.key), so a plain `docker run` just works. Back that file up together with the database.
function secretKey(dbFile) {
  if (env.SECRET_KEY) return env.SECRET_KEY;
  const file = path.join(path.dirname(dbFile), "secret.key");
  try { return fs.readFileSync(file, "utf8").trim(); } catch { /* not created yet */ }
  const key = require("node:crypto").randomBytes(32).toString("hex");
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, key + "\n", { mode: 0o600 });
    console.log(`postvolley: created ${file} (encrypts your channel tokens). Back it up with the database.`);
    return key;
  } catch { return ""; }
}
const dbPath = path.resolve(__dirname, "..", env.DB_PATH || "./data/poster.db");
const dyn = (name, fallback) => () => (process.env[name] || fallback).replace(/\/$/, "");
module.exports = {
  // Platform API addresses are read at call time so tests can point them at a local fake.
  get graphBase() { return dyn("GRAPH_BASE_URL", "https://graph.facebook.com")(); },
  get graphVersion() { return process.env.GRAPH_API_VERSION || "v25.0"; }, // v26.0 is newest (Jul 2026); v25.0 stays available until 2028
  get whapiApi() { return dyn("WHAPI_API_BASE", "https://gate.whapi.cloud")(); },
  get vkApi() { return dyn("VK_API_BASE", "https://api.vk.com")(); },
  get vkVersion() { return process.env.VK_API_VERSION || "5.199"; },
  get xApi() { return dyn("X_API_BASE", "https://api.x.com")(); },
  get xUploadApi() { return dyn("X_UPLOAD_BASE", "https://upload.x.com")(); }, // only used if the v2 picture upload is unavailable
  get linkedinApi() { return dyn("LINKEDIN_API_BASE", "https://api.linkedin.com")(); },
  get linkedinAuth() { return dyn("LINKEDIN_AUTH_BASE", "https://www.linkedin.com")(); },
  get linkedinVersion() { return process.env.LINKEDIN_API_VERSION || "202609"; }, // YYYYMM; 202511 is sunset on 2026-11-16
  metaAppId: env.META_APP_ID || "", metaAppSecret: env.META_APP_SECRET || "",
  linkedinClientId: env.LINKEDIN_CLIENT_ID || "", linkedinClientSecret: env.LINKEDIN_CLIENT_SECRET || "",
  mediaDir: path.resolve(__dirname, "..", env.MEDIA_DIR || "./data/media"),
  port: parseInt(env.PORT, 10) || 4100,
  // The owner: always a super admin and always able to sign in, even if removed or turned off in the Users page (the fallback).
  // (SUPER_ADMIN_EMAILS is the older name; only its first entry is used.)
  // Optional "Sign in with ..." buttons. Each turns on when its client id and secret are set. See docs/sso.md.
  sso: {
    google: { id: env.GOOGLE_CLIENT_ID || "", secret: env.GOOGLE_CLIENT_SECRET || "" },
    github: { id: env.GITHUB_CLIENT_ID || "", secret: env.GITHUB_CLIENT_SECRET || "" },
    oidc: { // any OpenID Connect provider: Keycloak, Authentik, Okta, Microsoft Entra, Auth0 ...
      id: env.OIDC_CLIENT_ID || "", secret: env.OIDC_CLIENT_SECRET || "", label: env.OIDC_LABEL || "SSO",
      issuer: (env.OIDC_ISSUER || "").replace(/\/$/, ""), // e.g. https://auth.example.com/realms/main  (endpoints are discovered from it)
      authorizationUrl: env.OIDC_AUTHORIZATION_URL || "", tokenUrl: env.OIDC_TOKEN_URL || "", userinfoUrl: env.OIDC_USERINFO_URL || "", // or set the three by hand
    },
  },
  ownerPassword: env.SUPER_ADMIN_PASSWORD || "", // optional: sets the owner's first password at start-up (only if they have none yet)
  ownerEmail: (env.SUPER_ADMIN_EMAIL || (env.SUPER_ADMIN_EMAILS || "").split(",")[0] || "").trim().toLowerCase(),
  secretKey: secretKey(dbPath),
  feedUrl: (env.FEED_URL || "").trim(), // optional listings API, see docs/feed-api.md. Leave empty to use RSS / Atom / JSON Feed sources only.
  feedKey: env.FEED_API_KEY || "",
  feedKeyHeader: env.FEED_API_KEY_HEADER || "x-api-key",
  hookKey: env.POSTER_HOOK_KEY || "",
  publicBaseUrl: (env.PUBLIC_BASE_URL || "").replace(/\/$/, ""), // e.g. https://postvolley.example.com: where this app is reachable (Instagram fetches pictures from here)
  // The address shown to readers in a post's tracked link, e.g. https://example.com (then example.com/r/<code> must forward to this app).
  // Defaults to PUBLIC_BASE_URL. Set it only after that forwarding works, or the links in posts would be dead.
  linkBaseUrl: (env.LINK_BASE_URL || env.PUBLIC_BASE_URL || "").replace(/\/$/, ""),
  trustProxy: env.TRUST_PROXY === "1",
  startPaused: env.START_PAUSED !== "0", // a brand-new server starts with posting paused (set START_PAUSED=0 to start live)
  initialBackfillHours: parseInt(env.INITIAL_BACKFILL_HOURS, 10) || 24,
  dbPath,
  ingestEveryMs: parseInt(env.INGEST_EVERY_MS, 10) || 2 * 60 * 1000,
  dispatchEveryMs: parseInt(env.DISPATCH_EVERY_MS, 10) || 30 * 1000,
};
