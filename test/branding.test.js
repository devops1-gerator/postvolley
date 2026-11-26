// Name and logo are changeable in Settings; the logo is re-encoded so nothing hostile is ever served back.
const { testCookie } = require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const app = require("../src/server");
const { saveSettings } = require("../src/settings");

let server, base, cookie;
test.before(() => { server = app.listen(0); base = `http://127.0.0.1:${server.address().port}`; cookie = testCookie(); });
test.after(() => server.close());
const put = (body, type = "image/png", c = cookie) => fetch(base + "/api/branding/logo", { method: "PUT", headers: { cookie: c, "content-type": type }, body });
const config = async () => (await fetch(base + "/api/auth/config")).json();

test("defaults: PostVolley name and the built-in logo, both public", async () => {
  const c = await config();
  assert.equal(c.brand.name, "PostVolley"); assert.equal(c.brand.custom, false);
  const r = await fetch(base + "/brand/logo.png");
  assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), "image/png");
});

test("the dashboard name is a setting, trimmed, and falls back when emptied", async () => {
  saveSettings({ appName: "  Acme Poster  " });
  assert.equal((await config()).brand.name, "Acme Poster");
  saveSettings({ appName: "   " });
  assert.equal((await config()).brand.name, "PostVolley");
});

test("an uploaded picture becomes a 256 px PNG logo; reset brings the original back", async () => {
  const jpg = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#e11d48" } }).jpeg().toBuffer();
  const r = await put(jpg, "image/jpeg");
  assert.equal(r.status, 200);
  const info = await r.json();
  assert.equal(info.custom, true); assert.match(info.logo, /^\/brand\/logo\.png\?v=\d+$/);
  const got = Buffer.from(await (await fetch(base + info.logo)).arrayBuffer());
  const m = await sharp(got).metadata();
  assert.deepEqual([m.format, m.width, m.height], ["png", 256, 256]);       // wide picture is fitted, not stretched
  assert.equal((await config()).brand.custom, true);
  const back = await (await fetch(base + "/api/branding/logo", { method: "DELETE", headers: { cookie } })).json();
  assert.equal(back.custom, false);
  assert.notEqual(back.logo, info.logo);                                     // new ?v= so browsers drop the old picture
});

test("SVG, non-pictures, empty and oversized uploads are refused; a team member can't change it", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await put(svg, "image/svg+xml")).status, 400);
  assert.equal((await put(Buffer.from("not a picture"), "image/png")).status, 400);
  assert.equal((await put(Buffer.alloc(0), "image/png")).status, 400);
  assert.equal((await put(Buffer.alloc(4 * 1024 * 1024, 1), "image/png")).status, 413);
  assert.equal((await fetch(base + "/api/branding/logo", { method: "PUT", body: "x" })).status, 401);   // signed out
  const { db } = require("../src/db");
  const crypto = require("node:crypto");
  const raw = crypto.randomBytes(32).toString("base64url");
  const u = db.prepare("INSERT INTO users (email, role, status) VALUES ('tm@test.local','team_member','active')").run();
  db.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES (?,?,?)").run(crypto.createHash("sha256").update(raw).digest("hex"), u.lastInsertRowid, new Date(Date.now() + 864e5).toISOString());
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#000" } }).png().toBuffer();
  assert.equal((await put(png, "image/png", "pv_session=" + raw)).status, 403);
});
