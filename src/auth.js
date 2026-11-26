// Who is signed in and what they may do.
//   identity  = a local password (scrypt hash in SQLite), or optionally Google / GitHub / OIDC through Passport (src/sso.js), matched by verified email
//               Nobody signs themselves up: the first owner is created on first start, everyone else is invited and sets a password via a one-time link.
//   session   = our own HttpOnly cookie, looked up in SQLite on every request (so disabling someone works at once)
//   role      = the poster's own `users` table (super_admin > admin > team_member > user)
// SUPER_ADMIN_EMAIL in .env is the owner: always a super admin and always able to sign in, so nobody can be locked out.
const crypto = require("node:crypto");
const express = require("express");
const config = require("./config");
const { db, iso } = require("./db");
const { makeFailLimiter } = require("./security");

// ---------- passwords (scrypt, no dependency)
const scrypt = (pw, salt, n = 16384) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: n, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$16384$${salt.toString("base64")}$${(await scrypt(pw, salt)).toString("base64")}`;
}
async function verifyPassword(pw, stored) {
  const [alg, n, salt, hash] = String(stored || "").split("$");
  if (alg !== "scrypt" || !hash) return false;
  const want = Buffer.from(hash, "base64"), got = await scrypt(pw, Buffer.from(salt, "base64"), Number(n));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const DUMMY_HASH = "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$" + Buffer.alloc(64).toString("base64"); // so a wrong email costs as much time as a wrong password
const checkPassword = (pw) => {
  if (typeof pw !== "string" || pw.length < 10) throw Object.assign(new Error("Choose a password of at least 10 characters."), { status: 400 });
  if (pw.length > 200) throw Object.assign(new Error("That password is too long (200 characters at most)."), { status: 400 });
  return pw;
};

const ROLES = ["user", "team_member", "admin", "super_admin"]; // lowest to highest ("user" = future customers: no screens yet)
const ASSIGNABLE = ["team_member", "admin", "super_admin"]; // what the Users page may hand out today
const rank = (role) => ROLES.indexOf(role);
const COOKIE = "pv_session";
const SESSION_DAYS = 7;

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const cookieOf = (req, name) => {
  for (const part of (req.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return "";
};

const audit = (actor, action, target, detail) =>
  db.prepare("INSERT INTO audit_log (at, actor, action, target_email, detail) VALUES (?,?,?,?,?)").run(iso(), actor, action, target || null, detail || null);

// ---------- the owner from .env
const isOwner = (email) => !!config.ownerEmail && email === config.ownerEmail;

// Makes sure the owner has a super_admin row that is not turned off. Runs at start and on every owner sign-in,
// so removing or demoting the owner in the Users page can never lock them out.
function ensureOwner() {
  const email = config.ownerEmail;
  if (!email) return;
  const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!row) {
    db.prepare("INSERT INTO users (email, role, status, invited_by) VALUES (?, 'super_admin', 'invited', 'SUPER_ADMIN_EMAIL')").run(email);
    audit("system", "bootstrap", email, "owner from SUPER_ADMIN_EMAIL");
  } else if (row.role !== "super_admin" || row.status === "disabled") {
    db.prepare("UPDATE users SET role='super_admin', status=? WHERE id=?").run(row.last_login_at || row.password_hash ? "active" : "invited", row.id);
    audit("system", "restore", email, "owner restored from SUPER_ADMIN_EMAIL");
  }
}
const baseUrl = (req) => config.publicBaseUrl || (req ? `${req.protocol}://${req.get("host")}` : `http://localhost:${config.port}`);

/** A one-time link that lets someone choose a password (invite or reset). Older links for the same person stop working. */
function makeLink(userId, purpose, req, hours = 72) {
  const raw = crypto.randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM user_tokens WHERE user_id=?").run(userId);
  db.prepare("DELETE FROM user_tokens WHERE expires_at < ?").run(iso());
  db.prepare("INSERT INTO user_tokens (token_hash, user_id, purpose, expires_at) VALUES (?,?,?,?)").run(sha(raw), userId, purpose, new Date(Date.now() + hours * 3600e3).toISOString());
  return `${baseUrl(req)}/#/set-password?token=${raw}`;
}

/** Start-up: make sure the owner exists, and that they have a way in (SUPER_ADMIN_PASSWORD, or a one-time link in the log). */
async function bootstrap() {
  ensureOwner();
  const email = config.ownerEmail;
  if (!email) {
    if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) console.log("postvolley: no account yet. Open the dashboard in your browser to create the first (owner) account.");
    return;
  }
  const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (row.password_hash || row.last_login_at) return;
  if (config.ownerPassword) {
    db.prepare("UPDATE users SET password_hash=?, status='active' WHERE id=?").run(await hashPassword(checkPassword(config.ownerPassword)), row.id);
    audit("system", "bootstrap", email, "owner password set from SUPER_ADMIN_PASSWORD");
  } else {
    console.log(`postvolley: set the password for ${email} with this one-time link (valid 72 h):\n  ${makeLink(row.id, "invite", null)}`);
  }
}

// ---------- sessions
function startSession(req, res, userId) {
  const raw = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400e3);
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(iso());
  db.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?,?,?)").run(sha(raw), userId, expires.toISOString());
  res.append("Set-Cookie", `${COOKIE}=${raw}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${req.secure ? "; Secure" : ""}`);
}
function endSession(req, res) {
  const raw = cookieOf(req, COOKIE);
  if (raw) db.prepare("DELETE FROM sessions WHERE id_hash=?").run(sha(raw));
  res.append("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${req.secure ? "; Secure" : ""}`);
}
function userFromSession(req) {
  const raw = cookieOf(req, COOKIE);
  if (!raw) return null;
  const u = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
                        WHERE s.id_hash=? AND s.expires_at > ? AND u.status='active'`).get(sha(raw), iso());
  return u ? { id: u.id, email: u.email, name: u.name, role: u.role } : null;
}

// ---------- middleware
function authenticate(req, res, next) {
  const u = userFromSession(req);
  if (!u) return res.status(401).json({ error: "unauthorized" });
  // A cookie is sent by the browser on its own, so state-changing calls must come from our own page.
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.get("origin");
    if (origin && new URL(origin).host !== req.get("host")) return res.status(403).json({ error: "cross-site request refused" });
  }
  req.user = u;
  next();
}

/** Lets through anyone whose role is at least `min`. Use AFTER authenticate. */
const need = (min) => (req, res, next) =>
  rank(req.user?.role) >= rank(min) ? next() : res.status(403).json({ error: min === "super_admin" ? "Only a super admin can do this." : "You don't have permission to do this." });

// ---------- public: sign in / out
const loginLimit = makeFailLimiter();
const publicRouter = express.Router();

const endpointOpen = (ip) => {
  const wait = loginLimit.wait(ip);
  if (wait) throw Object.assign(bad(`Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`, 429), { wait });
};
const asError = (res, e) => { if (e.wait) res.set("Retry-After", String(e.wait)); res.status(e.status || 500).json({ error: e.message }); };
const wrapLimited = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { asError(res, e); } };
const setupOpen = () => !config.ownerEmail && !db.prepare("SELECT 1 FROM users LIMIT 1").get(); // true only on a brand-new install with no owner configured

// What the sign-in page needs to know: is this a brand-new install, and which "Continue with ..." buttons are set up?
publicRouter.get("/config", wrap((req, res) => res.json({ setup: setupOpen(), sso: require("./sso").providers(), brand: require("./branding").info() })));

async function localLogin(req, res, ip) {
  const email = String(req.body.email || "").trim().toLowerCase(), pw = req.body.password;
  let row = email ? db.prepare("SELECT * FROM users WHERE email=?").get(email) : null;
  const ok = await verifyPassword(pw, row?.password_hash || DUMMY_HASH);
  if (!row || !row.password_hash || !ok) { loginLimit.fail(ip); throw bad("Wrong email or password.", 401); }
  if (isOwner(email)) { ensureOwner(); row = db.prepare("SELECT * FROM users WHERE id=?").get(row.id); } // the owner can never be locked out
  if (row.status === "disabled") throw bad("Your access has been turned off. Ask a super admin.", 403);
  db.prepare("UPDATE users SET status='active', last_login_at=? WHERE id=?").run(iso(), row.id);
  loginLimit.reset(ip);
  startSession(req, res, row.id);
  res.json({ ok: true });
}

// First start of a brand-new install (no SUPER_ADMIN_EMAIL set, no accounts): whoever opens the page first creates the owner.
// Put the app behind HTTPS and only expose it once this is done, or set SUPER_ADMIN_EMAIL to skip this step.
publicRouter.post("/setup", wrapLimited(async (req, res) => {
  const ip = req.ip || "unknown"; endpointOpen(ip);
  if (!setupOpen()) throw bad("This server is already set up.", 409);
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw bad("Enter a valid email address.");
  const hash = await hashPassword(checkPassword(req.body?.password));
  if (!setupOpen()) throw bad("This server is already set up.", 409); // somebody else finished while we hashed
  const r = db.prepare("INSERT INTO users (email, role, status, password_hash, name, invited_by, last_login_at) VALUES (?, 'super_admin', 'active', ?, ?, 'setup', ?)")
    .run(email, hash, String(req.body?.name || "").trim().slice(0, 80) || null, iso());
  audit("system", "bootstrap", email, "owner created on first start");
  startSession(req, res, Number(r.lastInsertRowid));
  res.status(201).json({ ok: true });
}));

// The one-time link from an invite or reset: look at it, then use it to choose a password.
publicRouter.get("/token-info", wrap((req, res) => {
  const t = db.prepare("SELECT t.purpose, u.email FROM user_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.expires_at > ?").get(sha(String(req.query.token || "")), iso());
  if (!t) throw bad("This link has expired or was already used. Ask for a new one.", 404);
  res.json({ email: t.email, purpose: t.purpose });
}));
publicRouter.post("/set-password", wrapLimited(async (req, res) => {
  const ip = req.ip || "unknown"; endpointOpen(ip);
  const t = db.prepare("SELECT t.*, u.status ustatus FROM user_tokens t JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.expires_at > ?").get(sha(String(req.body?.token || "")), iso());
  if (!t) { loginLimit.fail(ip); throw bad("This link has expired or was already used. Ask for a new one.", 400); }
  if (t.ustatus === "disabled") throw bad("Your access has been turned off. Ask a super admin.", 403);
  const hash = await hashPassword(checkPassword(req.body?.password));
  db.prepare("UPDATE users SET password_hash=?, status='active', last_login_at=? WHERE id=?").run(hash, iso(), t.user_id);
  db.prepare("DELETE FROM user_tokens WHERE user_id=?").run(t.user_id);
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(t.user_id); // a reset signs out every other browser
  loginLimit.reset(ip);
  startSession(req, res, t.user_id);
  audit("system", t.purpose === "reset" ? "password_reset" : "password_set", db.prepare("SELECT email FROM users WHERE id=?").get(t.user_id).email);
  res.json({ ok: true });
}));

publicRouter.post("/login", wrap(async (req, res) => {
  const ip = req.ip || "unknown";
  const wait = loginLimit.wait(ip);
  if (wait) { res.set("Retry-After", String(wait)); throw bad(`Too many failed sign-ins. Try again in ${Math.ceil(wait / 60)} minute(s).`, 429); }
  if (typeof req.body?.password !== "string") throw bad("Enter your email and password.", 400);
  return localLogin(req, res, ip);
}));

/**
 * Signs in someone an outside provider (Google, GitHub, your SSO) has already identified. Only people who were invited get in:
 * the email must match a row in `users`. Throws a plain-language error otherwise. The owner can never be locked out.
 */
function signInByEmail(req, res, email, name) {
  email = String(email || "").trim().toLowerCase();
  if (isOwner(email)) ensureOwner();
  const row = email ? db.prepare("SELECT * FROM users WHERE email=?").get(email) : null;
  if (!row) throw bad(`${email || "That account"} hasn't been given access to PostVolley. Ask a super admin to invite this email.`, 403);
  if (row.status === "disabled") throw bad("Your access has been turned off. Ask a super admin.", 403);
  db.prepare("UPDATE users SET status='active', name=COALESCE(name, NULLIF(?, '')), last_login_at=? WHERE id=?").run(String(name || "").slice(0, 80), iso(), row.id);
  startSession(req, res, row.id);
  return row;
}

publicRouter.post("/logout", wrap((req, res) => { endSession(req, res); res.json({ ok: true }); }));

// ---------- signed in: who am I, and user management (admins: team members only; super admins: everyone)
const meRouter = express.Router();
meRouter.get("/me", wrap((req, res) => res.json(req.user)));

const usersRouter = express.Router();
usersRouter.use(need("admin"));
// Admins look after team members only; super admins manage everyone.
const canGrant = (actor, role) => actor.role === "super_admin" || role === "team_member";
const canManage = (actor, target) => actor.role === "super_admin" || ["team_member", "user"].includes(target.role);
const mayGrant = (req, role) => { if (!canGrant(req.user, role)) throw bad("Admins can only give the Team member role.", 403); };
const mayManage = (req, target) => { if (!canManage(req.user, target)) throw bad("Admins can only manage team members.", 403); };

const publicUser = (u) => ({ hasPassword: !!u.password_hash, owner: isOwner(u.email), id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, invitedBy: u.invited_by, createdAt: u.created_at, lastLoginAt: u.last_login_at });
const getUser = (id) => db.prepare("SELECT * FROM users WHERE id=?").get(Number(id)) || (() => { throw bad("User not found", 404); })();
const activeSuperAdmins = (exceptId) => db.prepare("SELECT COUNT(*) c FROM users WHERE role='super_admin' AND status!='disabled' AND id != ?").get(exceptId).c;
const actorOf = (req) => req.user.email;
const checkRole = (r) => { if (!ASSIGNABLE.includes(r)) throw bad("Unknown role"); return r; };
const notOwner = (u) => { if (isOwner(u.email)) throw bad("This is the owner set in .env. It can't be changed or removed here."); };

usersRouter.get("/", wrap((req, res) => res.json(db.prepare("SELECT * FROM users ORDER BY id").all().map(publicUser))));
usersRouter.get("/audit", wrap((req, res) => res.json(db.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT 50").all())));

usersRouter.post("/", wrap((req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw bad("Enter a valid email address.");
  const role = checkRole(req.body?.role || "team_member");
  mayGrant(req, role);
  if (db.prepare("SELECT 1 FROM users WHERE email=?").get(email)) throw bad("That email already has access.", 409);
  const r = db.prepare("INSERT INTO users (email, role, status, invited_by) VALUES (?,?, 'invited', ?)").run(email, role, actorOf(req));
  audit(actorOf(req), "invite", email, role);
  // No mail server needed: the admin gets a one-time link to hand over. (It stops working once used, or after 72 hours.)
  res.status(201).json({ ...publicUser(getUser(r.lastInsertRowid)), setupLink: makeLink(Number(r.lastInsertRowid), "invite", req) });
}));

usersRouter.patch("/:id", wrap((req, res) => {
  const u = getUser(req.params.id), b = req.body || {};
  mayManage(req, u);
  const touchesSelf = req.user.id === u.id;
  const loses = (role, status) => u.role === "super_admin" && u.status !== "disabled" && (role !== "super_admin" || status === "disabled");
  let role = u.role, status = u.status;
  if (b.role !== undefined) { role = checkRole(b.role); if (role !== u.role) mayGrant(req, role); }
  if (b.status !== undefined) {
    if (!["active", "disabled"].includes(b.status)) throw bad("Status must be active or disabled");
    status = b.status === "active" && !u.last_login_at && !u.password_hash ? "invited" : b.status; // never-signed-in people go back to "invited", not "active"
  }
  if (role === u.role && status === u.status) return res.json(publicUser(u));
  notOwner(u);
  if (touchesSelf) throw bad("You can't change your own role or access. Ask another super admin.");
  if (loses(role, status) && activeSuperAdmins(u.id) === 0) throw bad("There must always be one active super admin.");
  db.prepare("UPDATE users SET role=?, status=? WHERE id=?").run(role, status, u.id);
  if (status === "disabled") db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
  if (role !== u.role) audit(actorOf(req), "role", u.email, `${u.role} -> ${role}`);
  if (status !== u.status) audit(actorOf(req), status === "disabled" ? "disable" : "enable", u.email);
  res.json(publicUser(getUser(u.id)));
}));

// A fresh one-time link, for a forgotten password or an invite that was lost.
usersRouter.post("/:id/link", wrap((req, res) => {
  const u = getUser(req.params.id);
  mayManage(req, u);
  if (u.status === "disabled") throw bad("Turn their access back on first.");
  if (req.user.id === u.id) throw bad("To change your own password, ask another admin for a link.");
  audit(actorOf(req), "link", u.email);
  res.json({ setupLink: makeLink(u.id, u.password_hash || u.last_login_at ? "reset" : "invite", req) });
}));

usersRouter.delete("/:id", wrap((req, res) => {
  const u = getUser(req.params.id);
  mayManage(req, u);
  notOwner(u);
  if (req.user.id === u.id) throw bad("You can't remove yourself.");
  if (u.role === "super_admin" && u.status !== "disabled" && activeSuperAdmins(u.id) === 0) throw bad("There must always be one active super admin.");
  db.prepare("DELETE FROM users WHERE id=?").run(u.id); // sessions go with it (ON DELETE CASCADE)
  audit(actorOf(req), "remove", u.email, u.role);
  res.json({ ok: true });
}));

module.exports = { hashPassword, verifyPassword, ROLES, authenticate, need, publicRouter, meRouter, usersRouter, bootstrap, signInByEmail, loginLimit, audit, baseUrl };
