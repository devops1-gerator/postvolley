// Turns a normalized listing into the exact Telegram message (HTML parse mode).
// Used by BOTH the dashboard preview and the real send, so what you preview is what gets posted.
const { db } = require("./db");
const { getSettings } = require("./settings");

/** The post types from Settings, keyed by id: { 1: { id, label, budget?, imageOptional? }, ... } */
function getPostTypes() {
  return Object.fromEntries((getSettings().postTypes || []).map((t) => [t.id, t]));
}
const typeOf = (id) => getPostTypes()[id] || {};
const imageOptional = (id) => !!typeOf(id).imageOptional;
const isBudget = (id) => !!typeOf(id).budget;

// A line is dropped entirely if it references a {variable} that is empty, so missing
// fields never leave dangling labels like "Condition:".
const COMMON_TAIL = `
{summary}

{hashtags}`;

// One generic starting point; edit it per post type and platform in Compose. Article (6) is the feed-item layout.
const ARTICLE_ID = 6;
function telegramDefault(postType) {
  if (postType === ARTICLE_ID) return `<b>{title}</b>

{summary}

🔗 {link}

{hashtags}`;
  return `<b>{title}</b>

🏷 {category}
✅ Condition: {condition}
💰 ${isBudget(postType) ? "Budget: " : ""}{price}
📍 {location}
🏢 {business}
${COMMON_TAIL}`;
}

const CAPTION_LIMIT = 1024; // Telegram photo caption
const MESSAGE_LIMIT = 4096; // Telegram text message

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

const PLAIN = ["facebook", "instagram", "linkedin", "whatsapp_channel", "vk", "x"];
const isPlain = (platform) => PLAIN.includes(platform);

// Plain-text defaults (no HTML). Same line-dropping rule: a line with an empty {variable} disappears.
const plainDefault = (platform, postType, brand) => {
  // X allows 280 characters and counts a link as 23 of them, so its post is short: title, a few facts, the link, hashtags.
  if (platform === "x") return postType === ARTICLE_ID ? "{title}\n\n👉 {link}\n\n{hashtags}" : `{title}\n\n💰 ${isBudget(postType) ? "Budget: " : ""}{price}\n📍 {location}\n👉 {link}\n\n{hashtags}`;
  if (postType === ARTICLE_ID) {
    const tail = platform === "instagram" ? "🔗 {link}\n(Links in Instagram captions are not clickable.)" : "🔗 Read more: {link}";
    return `${platform === "whatsapp_channel" ? "*{title}*" : "{title}"}\n\n{summary}\n\n${tail}\n\n{hashtags}`;
  }
  const price = isBudget(postType) ? "💰 Budget: {price}" : "💰 {price}";
  if (platform === "whatsapp_channel") return `*{title}*\n\n🏷 {category}\n✅ Condition: {condition}\n${price}\n📍 {location}\n🏢 {business}\n\n{summary}\n\n👉 Full details: {link}\n\n{hashtags}`; // *bold* is WhatsApp's syntax
  const common = `{title}

🏷 {category}
✅ Condition: {condition}
${price}
📍 {location}
🏢 {business}

{summary}
`;
  if (platform === "linkedin") return `${common}
View the full listing on ${brand}: {link}

{hashtags}`;
  if (platform === "instagram") return `${common}
🔗 Full details: {link}
(Links in Instagram captions are not clickable. Copy the address or search the title on ${brand}.)

{hashtags}`;
  return `${common}
👉 Full details: {link}

{hashtags}`; // facebook
};

function defaultTemplate(postType, platform = "telegram") {
  return isPlain(platform) ? plainDefault(platform, postType, getSettings().brandName) : telegramDefault(postType);
}

function getTemplate(postType, platform = "telegram") {
  const r = db.prepare("SELECT body FROM post_templates WHERE platform = ? AND post_type = ?").get(platform, postType);
  return r ? r.body : defaultTemplate(postType, platform);
}

function formatPrice(listing, currency, plain = false) {
  const raw = listing.price;
  if (raw == null || raw === "") return isBudget(listing.postType) ? "" : "Contact for price";
  const num = (v) => Number(String(v).replace(/,/g, ""));
  const f = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const lo = num(raw);
  if (!Number.isFinite(lo)) return plain ? String(raw) : esc(raw);
  const hi = listing.priceMax != null ? num(listing.priceMax) : NaN;
  return Number.isFinite(hi) && hi !== lo ? `${currency} ${f(lo)} – ${f(hi)}` : `${currency} ${f(lo)}`;
}

// Long catalog names make unreadable hashtags (#AMBULATORYINSULININFUSIONPUMPRESERVOIR); skip those.
const tag = (s) => {
  const t = String(s || "").replace(/[^a-zA-Z0-9]/g, "");
  return t.length > 24 ? "" : t;
};

function buildVars(listing, settings, summaryMax, plain = false) {
  const e = plain ? (x) => String(x ?? "") : esc; // plain platforms take raw text, Telegram takes HTML-escaped text
  const loc = [listing.city, listing.country].filter(Boolean).join(", ");
  const tags = [...settings.hashtagsBase, tag(listing.category), tag(listing.oem), tag(listing.country)]
    .filter(Boolean)
    .filter((t, i, a) => a.indexOf(t) === i)
    .slice(0, 6)
    .map((t) => `#${t}`)
    .join(" ");

  let summary = listing.summary || "";
  // >= : some feeds already cut descriptions at exactly 600 characters (often mid-word), so a full-length one counts as cut too.
  if (summary && summary.length >= summaryMax) summary = summary.slice(0, Math.max(0, summaryMax - 1)).replace(/\s+\S*$/, "") + "…";

  return {
    title: e(listing.title),
    category: e(listing.category),
    oem: e(listing.oem),
    condition: e(listing.condition),
    price: e(formatPrice(listing, settings.currency, plain)),
    location: e(loc),
    business: e(listing.businessName),
    summary: e(summary),
    hashtags: e(tags),
    link: plain ? String(listing.url || "") : escAttr(listing.url),
    type: e(typeOf(listing.postType).label || ""),
  };
}

function fill(template, vars) {
  const out = [];
  for (const line of template.split("\n")) {
    const names = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    if (names.some((n) => !vars[n])) continue; // drop lines with an empty/unknown variable
    out.push(line.replace(/\{(\w+)\}/g, (_, n) => vars[n]));
  }
  // collapse runs of blank lines left behind by dropped lines
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Only tags Telegram supports are allowed; anything else is stripped (never trust template edits).
function sanitizeTelegramHtml(html) {
  let openLinks = 0; // only emit </a> for an <a> we actually kept, or Telegram rejects the message
  return html.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (full, name, attrs) => {
    const n = name.toLowerCase();
    const closing = full.startsWith("</");
    if (["b", "strong", "i", "em", "u", "s", "code", "pre"].includes(n)) return closing ? `</${n}>` : `<${n}>`;
    if (n === "a") {
      if (closing) return openLinks > 0 ? (openLinks--, "</a>") : "";
      const m = attrs.match(/href\s*=\s*"(https?:\/\/[^"]+)"/i);
      if (!m) return "";
      openLinks++;
      return `<a href="${m[1]}">`;
    }
    return "";
  });
}

const visibleLength = (html) =>
  html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').length;

/** One pattern per restricted word or phrase: whole words only, any letter case, spaces match any run of spaces. */
function claimPatterns(words) {
  return words.map((w) => {
    const body = String(w).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    if (!body) return null;
    return new RegExp(`${/^\w/.test(w) ? "\\b" : ""}${body}${/\w$/.test(w) ? "\\b" : ""}`, "i");
  }).filter(Boolean);
}

function findClaims(listing, settings = getSettings()) {
  const text = [listing.title, listing.summary].filter(Boolean).join(" \n ");
  return claimPatterns(settings.restrictedWords || []).filter((re) => re.test(text)).map((re) => text.match(re)[0]);
}

/**
 * @returns {{html:string, imageUrl:string|null, buttons:{text:string,url:string}[], length:number,
 *            limit:number, truncated:boolean, warnings:string[], blockers:string[], hasImage:boolean}}
 */
function renderTelegram(listing, { template, settings } = {}) {
  settings = settings || getSettings();
  const body = template ?? getTemplate(listing.postType);
  const hasImage = !!listing.imageUrl;
  const limit = hasImage ? CAPTION_LIMIT : MESSAGE_LIMIT;

  // Shrink only the description until the whole post fits.
  let summaryMax = 600;
  let html = sanitizeTelegramHtml(fill(body, buildVars(listing, settings, summaryMax)));
  let truncated = false;
  while (visibleLength(html) > limit && summaryMax > 0) {
    summaryMax = summaryMax > 120 ? summaryMax - 80 : 0;
    html = sanitizeTelegramHtml(fill(body, buildVars(listing, settings, summaryMax)));
    truncated = true;
  }
  const length = visibleLength(html);

  const warnings = [];
  const blockers = [];
  if (length > limit) warnings.push(`Post is ${length} chars, over Telegram's ${limit} limit even without the description.`);
  if (truncated) warnings.push("Description was shortened to fit Telegram's limit.");
  const claims = findClaims(listing, settings);
  if (claims.length) warnings.push(`Restricted wording found: "${[...new Set(claims)].join('", "')}".`);
  if (!listing.title) blockers.push("missing_title");
  if (!listing.url) blockers.push("missing_url");
  if (!hasImage) {
    if (settings.requireImage && !imageOptional(listing.postType)) blockers.push("no_image");
    else warnings.push("No image: will be sent as a text message with a link preview.");
  }

  return {
    html,
    imageUrl: listing.imageUrl || null,
    buttons: listing.url ? [{ text: `View on ${settings.brandName}`, url: listing.url }] : [],
    length,
    limit,
    truncated,
    warnings,
    blockers,
    claims: [...new Set(claims)],
    hasImage,
  };
}

module.exports = {
  getPostTypes, typeOf, imageOptional, isBudget, ARTICLE_ID, CAPTION_LIMIT, MESSAGE_LIMIT,
  getTemplate, defaultTemplate, isPlain, PLAIN, renderTelegram, sanitizeTelegramHtml, findClaims, fill, buildVars, visibleLength,
};
