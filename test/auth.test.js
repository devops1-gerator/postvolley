require("./helpers");
process.env.SUPER_ADMIN_EMAIL = "Boss@Example.com";
const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/server");
const auth = require("../src/auth");
const config = require("../src/config");
const { db } = require("../src/db");

const PW = "test-password-123";
const jwt = (over = {}) => ({ email: over.email || "boss@example.com" }); // who signs in (kept short for the call sites below)

let server, base;
test.before(() => { server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`; auth.bootstrap(); });
test.after(() => server.close());

const call = (path, { cookie, method, body, headers } = {}) => fetch(base + path, {
  method: method || (body ? "POST" : "GET"),
  headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers },
  body: body ? JSON.stringify(body) : undefined,
});
// who = { email } signs in with the right password (given one first if the row has none yet); a string is a wrong-password attempt.
async function login(who) {
  if (typeof who !== "string") {
    const row = db.prepare("SELECT id, password_hash FROM users WHERE email=?").get(who.email);
    if (row && !row.password_hash) db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(await auth.hashPassword(PW), row.id);
  }
  const body = typeof who === "string" ? { email: "boss@example.com", password: "wrong-" + who } : { email: who.email, password: PW };
  const r = await call("/api/auth/login", { body });
  const c = (r.headers.get("set-cookie") || "").split(";")[0];
  return { r, cookie: c };
}
const forget = (email) => db.prepare("DELETE FROM users WHERE email=?").run(email);

test("SUPER_ADMIN_EMAIL seeds the owner as an invited super admin; first sign-in opens a session", async () => {
  const row = db.prepare("SELECT * FROM users WHERE email='boss@example.com'").get();
  assert.equal(row.role, "super_admin"); assert.equal(row.status, "invited"); assert.equal(row.last_login_at, null);
  const { r, cookie } = await login(jwt());
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie"), /HttpOnly/);
  assert.match(r.headers.get("set-cookie"), /SameSite=Lax/);
  const after = db.prepare("SELECT * FROM users WHERE email='boss@example.com'").get();
  assert.ok(after.last_login_at); assert.equal(after.status, "active");
  const me = await (await call("/api/auth/me", { cookie })).json();
  assert.equal(me.role, "super_admin"); assert.equal(me.email, "boss@example.com");
  assert.equal((await call("/api/state", { cookie })).status, 200);
});

test("a person who was never invited gets no access and no row is created", async () => {
  const r = await login(jwt({ email: "stranger@x.com" }));
  assert.equal(r.r.status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE email='stranger@x.com'").get().c, 0);
});

test("API needs a session; a cross-site POST with the cookie is refused", async () => {
  assert.equal((await call("/api/state")).status, 401);
  const { cookie } = await login(jwt());
  const r = await call("/api/pause", { cookie, body: { paused: true }, headers: { origin: "https://evil.example" } });
  assert.equal(r.status, 403);
  assert.equal((await call("/api/pause", { cookie, body: { paused: false }, headers: { origin: base } })).status, 200);
});

test("super admin invites people; roles limit what they can do; disabling cuts them off at once", async () => {
  const { cookie: boss } = await login(jwt());
  const inv = async (email, role) => (await call("/api/users", { cookie: boss, body: { email, role } }));
  assert.equal((await inv("not-an-email", "admin")).status, 400);
  assert.equal((await inv("Team@example.com", "team_member")).status, 201);
  assert.equal((await inv("team@example.com", "admin")).status, 409);
  assert.equal((await inv("adm@example.com", "admin")).status, 201);
  assert.equal((await inv("x@example.com", "emperor")).status, 400);
  assert.equal((await inv("x@example.com", "user")).status, 400);   // customer role is not handed out yet

  const team = (await login(jwt({ email: "team@example.com" }))).cookie;
  const adm = (await login(jwt({ email: "adm@example.com" }))).cookie;

  assert.equal((await call("/api/state", { cookie: team })).status, 200);          // team member can read and compose
  assert.equal((await call("/api/pause", { cookie: team, body: { paused: false } })).status, 403);
  assert.equal((await call("/api/settings", { cookie: team, method: "PUT", body: {} })).status, 403);
  assert.equal((await call("/api/users", { cookie: team })).status, 403);

  assert.equal((await call("/api/pause", { cookie: adm, body: { paused: false } })).status, 200); // admin can operate
  assert.equal((await call("/api/users", { cookie: adm })).status, 200);                           // admin can open the Users page...
  const aInv = (email, role) => call("/api/users", { cookie: adm, body: { email, role } });
  assert.equal((await aInv("t2@example.com", "team_member")).status, 201);                         // ...and add team members
  assert.equal((await aInv("a2@example.com", "admin")).status, 403);                               // but not admins or super admins
  assert.equal((await aInv("s2@example.com", "super_admin")).status, 403);
  const rows = await (await call("/api/users", { cookie: adm })).json();
  const t2 = rows.find((u) => u.email === "t2@example.com"), bossRow = rows.find((u) => u.email === "boss@example.com"), admRow = rows.find((u) => u.email === "adm@example.com");
  const patchA = (id, body) => call(`/api/users/${id}`, { cookie: adm, method: "PATCH", body });
  assert.equal((await patchA(t2.id, { role: "admin" })).status, 403);                              // can't promote a team member
  assert.equal((await patchA(t2.id, { status: "disabled" })).status, 200);                         // can turn a team member off
  assert.equal((await patchA(bossRow.id, { status: "disabled" })).status, 403);                    // can't touch a super admin
  assert.equal((await call(`/api/users/${bossRow.id}`, { cookie: adm, method: "DELETE" })).status, 403);
  assert.equal((await call(`/api/users/${t2.id}`, { cookie: adm, method: "DELETE" })).status, 200);
  const adm2 = (await call("/api/users", { cookie: boss, body: { email: "adm2@example.com", role: "admin" } }));
  assert.equal((await patchA((await adm2.json()).id, { status: "disabled" })).status, 403);       // nor another admin
  assert.ok(admRow);
  forget("adm2@example.com");

  // a customer-role row (reserved for later) is signed in but gets no screens
  db.prepare("INSERT INTO users (email, role, status) VALUES ('cust@example.com','user','active')").run();
  const cust = (await login(jwt({ email: "cust@example.com" }))).cookie;
  assert.equal((await call("/api/auth/me", { cookie: cust })).status, 200);
  assert.equal((await call("/api/state", { cookie: cust })).status, 403);

  const list = await (await call("/api/users", { cookie: boss })).json();
  const teamRow = list.find((u) => u.email === "team@example.com");
  assert.equal(teamRow.status, "active");
  assert.equal((await call(`/api/users/${teamRow.id}`, { cookie: boss, method: "PATCH", body: { status: "disabled" } })).status, 200);
  assert.equal((await call("/api/state", { cookie: team })).status, 401);          // session died with the access
  assert.equal((await login(jwt({ email: "team@example.com" }))).r.status, 403);
  assert.equal((await call(`/api/users/${teamRow.id}`, { cookie: boss, method: "PATCH", body: { status: "active" } })).status, 200);
  assert.equal((await login(jwt({ email: "team@example.com" }))).r.status, 200);

  const audit = await (await call("/api/users/audit", { cookie: boss })).json();
  assert.ok(audit.some((a) => a.action === "invite" && a.target_email === "adm@example.com"));
  ["team@example.com", "adm@example.com", "cust@example.com"].forEach(forget);
});

test("the owner from .env can't be changed or removed, and signing in restores them if the row was lost", async () => {
  const { cookie: boss } = await login(jwt());
  const bossRow = (await (await call("/api/users", { cookie: boss })).json()).find((u) => u.email === "boss@example.com");
  assert.equal(bossRow.owner, true);

  await call("/api/users", { cookie: boss, body: { email: "two@example.com", role: "super_admin" } });
  const two = (await login(jwt({ email: "two@example.com" }))).cookie;
  // another super admin cannot touch the owner
  for (const body of [{ role: "admin" }, { status: "disabled" }]) assert.equal((await call(`/api/users/${bossRow.id}`, { cookie: two, method: "PATCH", body })).status, 400);
  assert.equal((await call(`/api/users/${bossRow.id}`, { cookie: two, method: "DELETE" })).status, 400);
  // ...but can manage others, and the other super admin can be demoted by the owner
  const twoRow = (await (await call("/api/users", { cookie: boss })).json()).find((u) => u.email === "two@example.com");
  assert.equal(twoRow.owner, false);
  assert.equal((await call(`/api/users/${twoRow.id}`, { cookie: boss, method: "PATCH", body: { role: "admin" } })).status, 200);

  // the fallback: even if the row is deleted or turned off behind the app's back, the owner can sign in again
  db.prepare("DELETE FROM users WHERE email='boss@example.com'").run();
  assert.equal((await login(jwt())).r.status, 401);          // no row, no password
  await auth.bootstrap();                                    // start-up puts the owner row back
  assert.equal((await login(jwt())).r.status, 200);
  db.prepare("UPDATE users SET role='team_member', status='disabled' WHERE email='boss@example.com'").run();
  const back = await login(jwt());
  assert.equal(back.r.status, 200);
  assert.equal((await (await call("/api/auth/me", { cookie: back.cookie })).json()).role, "super_admin");
  forget("two@example.com");
});

test("lockout protections: not yourself, never the last super admin", async () => {
  config.ownerEmail = ""; // no owner for this one, so the "last super admin" rule is what protects
  try {
    const { cookie: boss } = await login(jwt());
    const me = (await (await call("/api/users", { cookie: boss })).json()).find((u) => u.email === "boss@example.com");
    for (const body of [{ role: "admin" }, { status: "disabled" }]) assert.equal((await call(`/api/users/${me.id}`, { cookie: boss, method: "PATCH", body })).status, 400);
    assert.equal((await call(`/api/users/${me.id}`, { cookie: boss, method: "DELETE" })).status, 400);

    await call("/api/users", { cookie: boss, body: { email: "two@example.com", role: "super_admin" } });
    const two = (await login(jwt({ email: "two@example.com" }))).cookie;
    const rows = await (await call("/api/users", { cookie: two })).json();
    const bossRow = rows.find((u) => u.email === "boss@example.com"), twoRow = rows.find((u) => u.email === "two@example.com");
    assert.equal((await call(`/api/users/${bossRow.id}`, { cookie: two, method: "PATCH", body: { role: "admin" } })).status, 200); // two is now the last one
    db.prepare("UPDATE users SET role='super_admin' WHERE email='boss@example.com'").run();
    db.prepare("UPDATE users SET role='admin' WHERE email='boss@example.com'").run();
    // boss (admin) cannot manage users at all; two is the only super admin and can't be removed by itself
    assert.equal((await call(`/api/users/${twoRow.id}`, { cookie: two, method: "DELETE" })).status, 400);
  } finally { config.ownerEmail = "boss@example.com"; db.prepare("UPDATE users SET role='super_admin' WHERE email='boss@example.com'").run(); forget("two@example.com"); }
});

test("logout ends the session; the old shared token no longer works", async () => {
  const { cookie } = await login(jwt());
  assert.equal((await call("/api/auth/logout", { cookie, method: "POST", body: {} })).status, 200);
  assert.equal((await call("/api/state", { cookie })).status, 401);
  assert.equal((await fetch(base + "/api/state", { headers: { authorization: "Bearer t" } })).status, 401);
});

test("repeated failed sign-ins are throttled per address", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await login("garbage");
  assert.equal(last.r.status, 429);
});
