const { db, kvGet, kvSet } = require("./db");

// Post types are what a feed item can be (a product, an offer, an article...). Ids are stable numbers the feed sends as `postType`;
// labels are yours. imageOptional: may be posted without a picture. budget: a missing price drops the price line instead of saying
// "Contact for price", and the default template says "Budget:". Id 6 is where RSS/Atom/JSON Feed items land and can't be removed.
const DEFAULT_POST_TYPES = [
  { id: 1, label: "Product" },
  { id: 2, label: "Service" },
  { id: 3, label: "Offer" },
  { id: 4, label: "Announcement" },
  { id: 5, label: "Request", budget: true, imageOptional: true },
  { id: 6, label: "Article", imageOptional: true },
];
// Wording that can get a post or a page restricted by the networks. Posts that contain one are held for review.
// Whole words or phrases, any letter case. Empty the list in Settings to switch the check off.
const DEFAULT_RESTRICTED_WORDS = ["cure", "cures", "cured", "guarantee", "guaranteed", "100%", "miracle", "risk-free", "clinically proven"];

const DEFAULTS = {
  appName: "PostVolley", // the dashboard's own name (sidebar, sign-in page, browser tab); brandName below is what your posts say
  brandName: "Your brand", // shown in previews and on the "View on ..." button
  accentColor: "#2563EB",
  postTypes: DEFAULT_POST_TYPES,
  restrictedWords: DEFAULT_RESTRICTED_WORDS,
  timezone: "UTC",
  currency: "USD",
  paused: false, // global kill switch
  requireImage: true, // skip listings with no image (jobs exempt, they only have a logo)
  maxQueueAgeHours: 72, // queued longer than this -> skipped as stale
  maxAttempts: 4,
  claimsAction: "hold", // hold | block-words-removed(not implemented) -> "hold" puts flagged posts in review
  hashtagsBase: [],
};

function getSettings() {
  return { ...DEFAULTS, ...(kvGet("settings", {}) || {}) };
}
const bad = (m) => Object.assign(new Error(m), { status: 400 });

/** Checks what the Settings page sends; returns the cleaned value or throws a plain-language error. */
function cleanSetting(key, v) {
  if (key === "postTypes") {
    if (!Array.isArray(v) || !v.length || v.length > 30) throw bad("Add between 1 and 30 post types.");
    const seen = new Set();
    const out = v.map((t) => {
      const id = Number(t?.id), label = String(t?.label || "").trim().slice(0, 30);
      if (!Number.isInteger(id) || id < 1 || id > 99) throw bad("A post type id must be a whole number from 1 to 99.");
      if (seen.has(id)) throw bad(`Post type id ${id} is used twice.`);
      if (!label) throw bad(`Give post type ${id} a name.`);
      seen.add(id);
      return { id, label, ...(t.budget ? { budget: true } : {}), ...(t.imageOptional || id === 6 ? { imageOptional: true } : {}) };
    });
    if (!seen.has(6)) throw bad("Post type 6 (feed articles) can't be removed. You can rename it.");
    return out.sort((a, b) => a.id - b.id);
  }
  if (key === "restrictedWords") {
    if (!Array.isArray(v)) throw bad("Restricted words must be a list.");
    return [...new Set(v.map((w) => String(w).trim()).filter(Boolean))].slice(0, 200).map((w) => w.slice(0, 60));
  }
  if (key === "hashtagsBase") return (Array.isArray(v) ? v : []).map((t) => String(t).trim().replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean).slice(0, 10);
  if (key === "appName") return String(v || "").trim().slice(0, 40) || DEFAULTS.appName;
  if (key === "brandName") return String(v || "").trim().slice(0, 60) || DEFAULTS.brandName;
  if (key === "accentColor") return /^#[\da-f]{6}$/i.test(String(v || "")) ? String(v).toUpperCase() : DEFAULTS.accentColor;
  return v;
}

function saveSettings(patch) {
  const next = { ...getSettings() };
  for (const k of Object.keys(DEFAULTS)) if (patch[k] !== undefined) next[k] = cleanSetting(k, patch[k]);
  kvSet("settings", next);
  return next;
}

module.exports = { getSettings, saveSettings, DEFAULTS, DEFAULT_POST_TYPES, DEFAULT_RESTRICTED_WORDS };

/**
 * First start of a NEW server: begin with posting paused, so connecting channels can never publish by surprise.
 * Runs once ever (remembered in the database), so a later restart never undoes a "Resume".
 * An already-running install (it has channels) is only marked, never paused.
 * @returns {boolean} true if it paused posting just now
 */
function applyFirstStart({ startPaused }) {
  if (kvGet("initialized")) return false;
  kvSet("initialized", new Date().toISOString());
  const fresh = db.prepare("SELECT COUNT(*) c FROM channels").get().c === 0;
  if (startPaused && fresh) { saveSettings({ paused: true }); return true; }
  return false;
}

module.exports.applyFirstStart = applyFirstStart;
