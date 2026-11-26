// "Sign in with ..." through Passport, tested against a pretend OpenID Connect provider. Invite-only is still enforced.
require("./helpers");
process.env.SUPER_ADMIN_EMAIL = "boss@example.com";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const app = require("../src/server");
const config = require("../src/config");
const { db } = require("../src/db");

// ---- the pretend provider: /authorize bounces back with a code, /token and /userinfo answer from `who`
let who = { email: "boss@example.com", email_verified: true, name: "The Boss" };
let idp, idpBase, server, base;
test.before(async () => {
  idp = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/authorize") { const to = new URL(u.searchParams.get("redirect_uri")); to.searchParams.set("code", "c1"); to.searchParams.set("state", u.searchParams.get("state")); res.writeHead(302, { location: to }); return res.end(); }
    if (u.pathname === "/token") { req.resume(); res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ access_token: "tok", token_type: "Bearer" })); }
    if (u.pathname === "/userinfo") { res.setHeader("content-type", "application/json"); return res.end(req.headers.authorization === "Bearer tok" ? JSON.stringify(who) : "{}"); }
    if (u.pathname === "/.well-known/openid-configuration") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ authorization_endpoint: idpBase + "/authorize", token_endpoint: idpBase + "/token", userinfo_endpoint: idpBase + "/userinfo" })); }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => idp.listen(0, "127.0.0.1", r));
  idpBase = `http://127.0.0.1:${idp.address().port}`;
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`;
  require("../src/auth").bootstrap();
});
test.after(() => { server.close(); idp.close(); });
const setOidc = (o) => { config.sso.oidc = { id: "cid", secret: "sec", label: "Acme SSO", issuer: "", authorizationUrl: "", tokenUrl: "", userinfoUrl: "", ...o }; };
const manual = (url, cookie) => fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} });
const cookieOf = (r) => (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");

/** The whole dance: start at PostVolley, bounce through the provider, come back. Returns the final PostVolley response. */
async function signInThroughSso({ tamper } = {}) {
  const start = await manual(`${base}/api/auth/sso/oidc`);
  assert.equal(start.status, 302);
  const authUrl = new URL(start.headers.get("location"));
  assert.equal(authUrl.searchParams.get("client_id"), "cid");
  assert.equal(authUrl.searchParams.get("redirect_uri"), `${base}/api/auth/sso/oidc/callback`);
  const jar = cookieOf(start);
  const bounce = await manual(authUrl);
  const cb = new URL(bounce.headers.get("location"));
  if (tamper) cb.searchParams.set("state", "forged");
  return manual(cb, jar);
}

test("providers are listed only when set up; unknown or unconfigured ones are refused", async () => {
  assert.deepEqual((await (await fetch(base + "/api/auth/config")).json()).sso, []);
  assert.match((await manual(`${base}/api/auth/sso/oidc`)).headers.get("location"), /sso_error=/);
  setOidc({ authorizationUrl: idpBase + "/authorize", tokenUrl: idpBase + "/token", userinfoUrl: idpBase + "/userinfo" });
  assert.deepEqual((await (await fetch(base + "/api/auth/config")).json()).sso, [{ id: "oidc", label: "Acme SSO" }]);
  assert.match((await manual(`${base}/api/auth/sso/nope`)).headers.get("location"), /sso_error=/);
});

test("an invited person signs in through the provider and gets a normal session", async () => {
  const r = await signInThroughSso();
  assert.equal(r.status, 302); assert.equal(r.headers.get("location"), "/");
  const cookie = cookieOf(r);
  assert.match(cookie, /^pv_session=/);
  const me = await (await fetch(base + "/api/auth/me", { headers: { cookie } })).json();
  assert.deepEqual([me.email, me.role], ["boss@example.com", "super_admin"]);
  assert.equal(db.prepare("SELECT status FROM users WHERE email='boss@example.com'").get().status, "active");
});

test("people who were not invited, are disabled, or have an unverified email are refused", async () => {
  who = { email: "stranger@example.com", email_verified: true };
  let r = await signInThroughSso();
  assert.match(decodeURIComponent(r.headers.get("location")), /sso_error=stranger@example.com hasn't been given access/);
  assert.ok(!cookieOf(r).includes("pv_session"));
  assert.equal(db.prepare("SELECT COUNT(*) c FROM users WHERE email='stranger@example.com'").get().c, 0);

  db.prepare("INSERT INTO users (email, role, status) VALUES ('off@example.com','team_member','disabled')").run();
  who = { email: "off@example.com", email_verified: true };
  r = await signInThroughSso(); assert.match(decodeURIComponent(r.headers.get("location")), /access has been turned off/);

  db.prepare("INSERT INTO users (email, role, status) VALUES ('new@example.com','team_member','invited')").run();
  who = { email: "new@example.com", email_verified: false };
  r = await signInThroughSso(); assert.match(decodeURIComponent(r.headers.get("location")), /verified email/);
  who = { email: "new@example.com", email_verified: true, name: "Newbie" };
  r = await signInThroughSso(); assert.equal(r.headers.get("location"), "/");
  const row = db.prepare("SELECT * FROM users WHERE email='new@example.com'").get();
  assert.deepEqual([row.status, row.name], ["active", "Newbie"]);
  who = { email: "boss@example.com", email_verified: true };
});

test("a forged or missing state is refused (login CSRF)", async () => {
  const r = await signInThroughSso({ tamper: true });
  assert.match(decodeURIComponent(r.headers.get("location")), /expired or came from somewhere else/);
  assert.ok(!cookieOf(r).includes("pv_session"));
  const cb = await manual(`${base}/api/auth/sso/oidc/callback?code=c1&state=abc`); // no cookie at all
  assert.match(decodeURIComponent(cb.headers.get("location")), /sso_error=/);
});

test("OIDC endpoints can be discovered from the issuer", async () => {
  setOidc({ issuer: idpBase });
  const r = await signInThroughSso();
  assert.equal(r.headers.get("location"), "/");
});
