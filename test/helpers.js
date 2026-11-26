const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
// Isolated DB + key per test file; must run before any src/ module is required.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gs-test-"));
process.env.DB_PATH = path.join(dir, "t.db");
process.env.SECRET_KEY = "a".repeat(64);
process.env.FEED_URL = "";
process.env.MEDIA_DIR = path.join(dir, "media");
process.env.MEDIA_ALLOW_PRIVATE = "1"; // the fake image host is on 127.0.0.1
process.env.IG_POLL_MS = "5";
process.env.META_APP_ID = "app-id"; process.env.META_APP_SECRET = "app-secret";
process.env.LINKEDIN_CLIENT_ID = "li-id"; process.env.LINKEDIN_CLIENT_SECRET = "li-secret";

// A signed-in super admin without going through the sign-in screen: writes the user and session rows the server would.
let cookie;
exports.testCookie = () => {
  if (cookie) return cookie;
  const crypto = require("node:crypto");
  const { db } = require("../src/db");
  const raw = crypto.randomBytes(32).toString("base64url");
  const u = db.prepare("INSERT INTO users (email, role, status) VALUES ('tester@test.local', 'super_admin', 'active')").run();
  db.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?,?,?)").run(crypto.createHash("sha256").update(raw).digest("hex"), u.lastInsertRowid, new Date(Date.now() + 864e5).toISOString());
  return (cookie = "pv_session=" + raw);
};
