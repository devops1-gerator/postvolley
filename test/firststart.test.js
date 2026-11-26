require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, kvGet } = require("../src/db");
const { encrypt } = require("../src/crypto");
const { getSettings, saveSettings, applyFirstStart } = require("../src/settings");

const wipe = () => { db.exec("DELETE FROM kv; DELETE FROM channels;"); };

test("a brand-new server starts with posting paused, and says so", () => {
  wipe();
  assert.equal(getSettings().paused, false);
  assert.equal(applyFirstStart({ startPaused: true }), true);
  assert.equal(getSettings().paused, true);
  assert.ok(kvGet("initialized"));
});

test("a later restart never undoes the admin's Resume", () => {
  wipe(); applyFirstStart({ startPaused: true });
  saveSettings({ paused: false });                       // admin pressed Resume
  assert.equal(applyFirstStart({ startPaused: true }), false);
  assert.equal(getSettings().paused, false);
});

test("an install that already has channels is never paused by the upgrade", () => {
  wipe(); saveSettings({ paused: false });
  db.prepare("INSERT INTO channels (name, chat_id, token_enc) VALUES ('Live','@x',?)").run(encrypt("t"));
  assert.equal(applyFirstStart({ startPaused: true }), false);
  assert.equal(getSettings().paused, false);
  assert.ok(kvGet("initialized"), "still marked, so the decision is made once");
});

test("START_PAUSED=0 starts live", () => {
  wipe(); saveSettings({ paused: false });
  assert.equal(applyFirstStart({ startPaused: false }), false);
  assert.equal(getSettings().paused, false);
});
