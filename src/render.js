// One entry point to turn a listing into the post for any platform. Preview and real send both come through here.
const { getSettings } = require("./settings");
const T = require("./templates");

// ---- X counts "weighted" characters (twitter-text v3): links are 23, most Latin text is 1, everything outside those ranges is 2.
const TWEET_LIMIT = 280, LINK_WEIGHT = 23;
const light = (cp) => cp <= 4351 || (cp >= 8192 && cp <= 8205) || (cp >= 8208 && cp <= 8223) || (cp >= 8242 && cp <= 8247);
function tweetLength(text) {
  let n = 0;
  const bare = String(text).replace(/https?:\/\/[^\s]+/gi, () => { n += LINK_WEIGHT; return ""; });
  for (const ch of bare) n += light(ch.codePointAt(0)) ? 1 : 2; // emoji sequences are counted per code point: a safe overestimate
  return n;
}
/** Make a post fit: drop hashtags from the end first, then shorten the title (the first line). Never touches the link. */
function fitTweet(text, limit = TWEET_LIMIT) {
  const lines = text.split("\n");
  const tagAt = lines.map((l) => /^\s*(#[\p{L}\p{N}_]+\s*)+$/u.test(l)).lastIndexOf(true);
  let tags = tagAt >= 0 ? lines[tagAt].trim().split(/\s+/) : [];
  let title = lines[0] || "", cutTitle = false;
  const build = () => {
    const out = [...lines]; out[0] = cutTitle ? title.trimEnd() + "…" : title;
    if (tagAt >= 0) { if (tags.length) out[tagAt] = tags.join(" "); else out.splice(tagAt, 1); }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  while (tweetLength(build()) > limit && tags.length) tags.pop();
  while (tweetLength(build()) > limit && title.length > 10) { title = title.slice(0, -1); cutTitle = true; }
  return build();
}

// Per platform: the text limit, where the feed cuts the text with "see more", whether an image is mandatory, and notes shown in the preview.
const PLATFORM_RULES = {
  telegram: { label: "Telegram", textLimit: T.MESSAGE_LIMIT, captionLimit: T.CAPTION_LIMIT, seeMoreAt: null, needsImage: false },
  facebook: { label: "Facebook", textLimit: 5000, seeMoreAt: 480, needsImage: false, notes: [] }, // API allows 63,206; 5,000 keeps posts readable
  instagram: { label: "Instagram", textLimit: 2200, seeMoreAt: 125, needsImage: true, maxHashtags: 30, notes: ["Links in Instagram captions are not clickable."] },
  linkedin: { label: "LinkedIn", textLimit: 3000, seeMoreAt: 210, needsImage: false, notes: [] },
  // 1024 is cautious: Whapi does not state a Channel text/caption limit, and image captions are the tighter one.
  whatsapp_channel: { label: "WhatsApp Channel", textLimit: 1024, seeMoreAt: null, needsImage: false, notes: ["Posted through an unofficial service: WhatsApp can ban the linked number. Keep the daily cap low."] },
  vk: { label: "VK", textLimit: 4000, seeMoreAt: null, needsImage: false, notes: [] }, // VK allows 16,384; 4,000 keeps posts readable
  // 280 "weighted" characters: a link counts 23 whatever its length and many non-Latin characters and emoji count 2. Each post is billed by X.
  x: { label: "X", textLimit: 280, seeMoreAt: null, needsImage: false, measure: tweetLength, fit: fitTweet, notes: ["X bills every post: about $0.20 with a link. Keep the daily cap low."] },
};

const hashtagCount = (t) => (t.match(/(^|\s)#[\p{L}\p{N}_]+/gu) || []).length;

/** Plain-text platforms (Facebook, Instagram, LinkedIn). */
function renderPlain(platform, listing, { template, settings } = {}) {
  settings = settings || getSettings();
  const rules = PLATFORM_RULES[platform];
  const body = template ?? T.getTemplate(listing.postType, platform);
  const hasImage = !!listing.imageUrl;
  const len = rules.measure || ((t) => t.length);

  // Shrink only the description until the whole post fits.
  let summaryMax = 600, truncated = false;
  let text = T.fill(body, T.buildVars(listing, settings, summaryMax, true));
  while (len(text) > rules.textLimit && summaryMax > 0) {
    summaryMax = summaryMax > 120 ? summaryMax - 80 : 0; truncated = true;
    text = T.fill(body, T.buildVars(listing, settings, summaryMax, true));
  }
  if (rules.fit && len(text) > rules.textLimit) { text = rules.fit(text, rules.textLimit); truncated = true; }

  const warnings = [...(rules.notes || [])], blockers = [];
  if (len(text) > rules.textLimit) warnings.push(`Post is ${len(text)} characters, over ${rules.label}'s ${rules.textLimit} limit even without the description.`);
  if (truncated) warnings.push(rules.fit ? `Shortened to fit ${rules.label}'s ${rules.textLimit} characters.` : "Description was shortened to fit.");
  const tags = hashtagCount(text);
  if (rules.maxHashtags && tags > rules.maxHashtags) warnings.push(`${tags} hashtags, ${rules.label} allows ${rules.maxHashtags}.`);
  const claims = T.findClaims(listing, settings);
  if (claims.length) warnings.push(`Restricted wording found: "${[...new Set(claims)].join('", "')}".`);
  if (!listing.title) blockers.push("missing_title");
  if (!listing.url) blockers.push("missing_url");
  if (!hasImage) {
    if (rules.needsImage) blockers.push("no_image");
    else if (settings.requireImage && !T.imageOptional(listing.postType)) blockers.push("no_image");
    else warnings.push("No image: this will be a text post.");
  }
  if (rules.seeMoreAt && text.length > rules.seeMoreAt) warnings.push(`${rules.label} shows about the first ${rules.seeMoreAt} characters, then "see more". Put the important part first.`);

  return {
    platform, text, html: null, imageUrl: listing.imageUrl || null, buttons: [], length: len(text), limit: rules.textLimit, truncated,
    warnings, blockers, claims: [...new Set(claims)], hasImage, seeMoreAt: rules.seeMoreAt, hashtags: tags,
  };
}

function renderFor(platform, listing, opts = {}) {
  if (!T.isPlain(platform)) {
    const r = T.renderTelegram(listing, { template: opts.template, settings: opts.settings });
    return { platform: "telegram", text: r.html.replace(/<[^>]+>/g, ""), ...r };
  }
  return renderPlain(platform, listing, opts);
}

module.exports = { renderFor, renderPlain, PLATFORM_RULES, tweetLength, fitTweet };
