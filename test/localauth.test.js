// Built-in sign-in: first-run setup, password login, invite and reset links.
require("./helpers");
process.env.SUPER_ADMIN_EMAIL = ""; // brand-new install: nobody configured yet
const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/server");
const auth = require("../src/auth");
const { db } = require("../src/db");

let server, base;
test.before(() => { server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

const call = async (path, { cookie, method, body } = {}) => {
  const r = await fetch(base + path, { method: method || (body ? "POST" : "GET"), headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})), cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
};
const tokenOf = (link) => new URL(link.replace("/#", "")).searchParams.get("token");

test("password hashing round-trips and rejects wrong passwords", async () => {
  const h = await auth.hashPassword("correct horse battery");
  assert.ok(h.startsWith("scrypt$"));
  assert.equal(await auth.verifyPassword("correct horse battery", h), true);
  assert.equal(await auth.verifyPassword("wrong horse battery", h), false);
  assert.equal(await auth.verifyPassword("x", "not-a-hash"), false);
});

let ownerCookie;
test("a brand-new install offers setup once; the first account becomes the owner", async () => {
  const cfg = await call("/api/auth/config");
  assert.equal(cfg.body.setup, true); assert.deepEqual(cfg.body.sso, []);
  assert.equal((await call("/api/auth/setup", { body: { email: "nope", password: "long-enough-password" } })).status, 400);
  assert.equal((await call("/api/auth/setup", { body: { email: "owner@example.com", password: "short" } })).status, 400);
  const ok = await call("/api/auth/setup", { body: { email: "Owner@Example.com", password: "long-enough-password" } });
  assert.equal(ok.status, 201); ownerCookie = ok.cookie;
  const me = await call("/api/auth/me", { cookie: ownerCookie });
  assert.equal(me.body.email, "owner@example.com"); assert.equal(me.body.role, "super_admin");
  assert.equal((await call("/api/auth/config")).body.setup, false);
  assert.equal((await call("/api/auth/setup", { body: { email: "evil@example.com", password: "long-enough-password" } })).status, 409);
});

test("password login: right password works, wrong or unknown gives the same message", async () => {
  const good = await call("/api/auth/login", { body: { email: "owner@example.com", password: "long-enough-password" } });
  assert.equal(good.status, 200); assert.ok(good.cookie.startsWith("pv_session="));
  const bad1 = await call("/api/auth/login", { body: { email: "owner@example.com", password: "wrong-password-here" } });
  const bad2 = await call("/api/auth/login", { body: { email: "nobody@example.com", password: "wrong-password-here" } });
  assert.equal(bad1.status, 401); assert.equal(bad2.status, 401); assert.equal(bad1.body.error, bad2.body.error);
  assert.equal(JSON.stringify(good.body).includes("scrypt"), false);
});

test("invite returns a one-time link; the person sets a password and gets in; the link then dies", async () => {
  const inv = await call("/api/users", { cookie: ownerCookie, body: { email: "Team@Example.com", role: "team_member" } });
  assert.equal(inv.status, 201); assert.match(inv.body.setupLink, /\/#\/set-password\?token=/);
  const token = tokenOf(inv.body.setupLink);
  assert.deepEqual((await call(`/api/auth/token-info?token=${token}`)).body, { email: "team@example.com", purpose: "invite" });
  assert.equal((await call("/api/auth/set-password", { body: { token, password: "short" } })).status, 400);
  const set = await call("/api/auth/set-password", { body: { token, password: "team-member-pass-1" } });
  assert.equal(set.status, 200);
  assert.equal((await call("/api/auth/me", { cookie: set.cookie })).body.role, "team_member");
  assert.equal((await call("/api/auth/set-password", { body: { token, password: "another-pass-123" } })).status, 400); // used up
  assert.equal((await call("/api/auth/login", { body: { email: "team@example.com", password: "team-member-pass-1" } })).status, 200);
  const list = (await call("/api/users", { cookie: ownerCookie })).body;
  const row = list.find((u) => u.email === "team@example.com");
  assert.equal(row.status, "active"); assert.equal(row.hasPassword, true);
  assert.ok(!JSON.stringify(list).includes("password_hash"));
});

test("reset link changes the password and signs out other browsers; disabled people can't sign in", async () => {
  const team = (await call("/api/users", { cookie: ownerCookie })).body.find((u) => u.email === "team@example.com");
  const old = await call("/api/auth/login", { body: { email: "team@example.com", password: "team-member-pass-1" } });
  const link = (await call(`/api/users/${team.id}/link`, { cookie: ownerCookie, method: "POST", body: {} })).body.setupLink;
  assert.match(link, /set-password/);
  assert.equal((await call("/api/auth/token-info?token=" + tokenOf(link))).body.purpose, "reset");
  const set = await call("/api/auth/set-password", { body: { token: tokenOf(link), password: "brand-new-password" } });
  assert.equal(set.status, 200);
  assert.equal((await call("/api/auth/me", { cookie: old.cookie })).status, 401);
  assert.equal((await call("/api/auth/login", { body: { email: "team@example.com", password: "team-member-pass-1" } })).status, 401);
  assert.equal((await call("/api/auth/login", { body: { email: "team@example.com", password: "brand-new-password" } })).status, 200);
  await call(`/api/users/${team.id}`, { cookie: ownerCookie, method: "PATCH", body: { status: "disabled" } });
  assert.equal((await call("/api/auth/login", { body: { email: "team@example.com", password: "brand-new-password" } })).status, 403);
  assert.equal((await call(`/api/users/${team.id}/link`, { cookie: ownerCookie, method: "POST", body: {} })).status, 400);
});

test("repeated wrong passwords get throttled", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await call("/api/auth/login", { body: { email: "owner@example.com", password: "guess-number-" + i + "-xx" } });
  assert.equal(last.status, 429);
  assert.equal((await call("/api/auth/login", { body: { email: "owner@example.com", password: "long-enough-password" } })).status, 429);
});
