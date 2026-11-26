// Everything that used to be fixed in code is a setting now: post types, restricted words, brand name, hashtags.
require("./helpers");
const test = require("node:test");
const assert = require("node:assert/strict");
const { getSettings, saveSettings, DEFAULTS } = require("../src/settings");
const { renderTelegram, findClaims, getTemplate, getPostTypes } = require("../src/templates");
const { renderFor } = require("../src/render");

const item = { postType: 1, title: "Handmade mug", url: "https://shop.test/mug", imageUrl: "https://img/x.jpg", businessName: "Mug Co", price: "12", summary: "Nice mug", category: "Kitchen" };

test("defaults are generic: no brand, no hashtags, no medical wording in templates", () => {
  const s = getSettings();
  assert.equal(s.brandName, "Your brand"); assert.deepEqual(s.hashtagsBase, []);
  assert.ok(!JSON.stringify(DEFAULTS).match(/gerator/i));
  for (const t of Object.keys(getPostTypes())) assert.ok(!/gerator|oem|🩺/i.test(getTemplate(+t)), `template ${t}`);
});

test("brand name drives the button and the LinkedIn/Instagram wording", () => {
  saveSettings({ brandName: "Mug Co" });
  assert.equal(renderTelegram(item).buttons[0].text, "View on Mug Co");
  assert.match(renderFor("linkedin", item).text, /View the full listing on Mug Co/);
  assert.match(renderFor("instagram", item).text, /search the title on Mug Co/);
});

test("post types come from settings: renamed labels, budget and image-optional flags, validation", () => {
  saveSettings({ postTypes: [{ id: 1, label: "Mug" }, { id: 2, label: "Wanted", budget: true, imageOptional: true }, { id: 6, label: "News" }] });
  assert.equal(getPostTypes()[1].label, "Mug");
  assert.match(renderTelegram({ ...item, postType: 2, price: "20" }).html, /Budget: USD 20/);
  assert.doesNotMatch(renderTelegram({ ...item, postType: 2, price: null }).html, /Budget|Contact/);
  assert.match(renderTelegram({ ...item, price: null }).html, /Contact for price/);
  assert.deepEqual(renderTelegram({ ...item, postType: 2, imageUrl: null }).blockers, []);       // imageOptional
  assert.deepEqual(renderTelegram({ ...item, imageUrl: null }).blockers, ["no_image"]);           // type 1 needs one
  assert.throws(() => saveSettings({ postTypes: [{ id: 1, label: "x" }] }), /Post type 6/);
  assert.throws(() => saveSettings({ postTypes: [{ id: 6, label: "a" }, { id: 6, label: "b" }] }), /twice/);
  assert.throws(() => saveSettings({ postTypes: [{ id: 6, label: " " }] }), /name/);
  assert.equal(getPostTypes()[1].label, "Mug"); // a refused save changes nothing
});

test("restricted words are a list in settings: edit it, empty it, use phrases and symbols", () => {
  const bad = { title: "Miracle mug", summary: "100% guaranteed, risk free? no: risk-free" };
  assert.deepEqual(findClaims(bad).map((x) => x.toLowerCase()).sort(), ["100%", "guaranteed", "miracle", "risk-free"]);
  saveSettings({ restrictedWords: ["mug", "Best  Price", "  ", "mug"] });
  assert.deepEqual(getSettings().restrictedWords, ["mug", "Best  Price"]);
  assert.deepEqual(findClaims({ title: "Big MUG", summary: "best price ever" }), ["MUG", "best price"]);
  assert.deepEqual(findClaims({ title: "Mugs and mugwort" }), []);                               // whole words only
  assert.match(renderTelegram({ ...item, title: "a mug" }).warnings.join(), /Restricted wording found: "mug"/);
  saveSettings({ restrictedWords: [] });
  assert.deepEqual(findClaims(bad), []);
});

test("base hashtags are cleaned and used", () => {
  saveSettings({ hashtagsBase: ["#Mugs", "Hand made!", ""] });
  assert.deepEqual(getSettings().hashtagsBase, ["Mugs", "Handmade"]);
  assert.match(renderTelegram(item).html, /#Mugs #Handmade #Kitchen/);
});
