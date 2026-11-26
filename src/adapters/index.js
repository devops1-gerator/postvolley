// Registry of platforms. Adding a platform = one adapter file + one entry here.
const adapters = {
  telegram: require("./telegram"),
  facebook: require("./facebook"),
  instagram: require("./instagram"),
  linkedin: require("./linkedin"),
  whatsapp_channel: require("./whatsapp_channel"),   // unofficial (Whapi.Cloud): see whapi.js
  vk: require("./vk"),
  x: require("./x"),                                 // paid per post by X: see x.js
};

// What to suggest when a channel is created, and what the Channels form should ask for.
// Caps are deliberately small: these are your own brand pages, and a page that posts too much loses reach.
const PLATFORMS = {
  telegram: { label: "Telegram", defaults: { dailyCap: 30, minGapMin: 10, windows: ["09:00-21:00"] }, targetLabel: "Chat ID" },
  facebook: { label: "Facebook Page", defaults: { dailyCap: 6, minGapMin: 90, windows: ["09:00-21:00"] }, targetLabel: "Page ID" },
  instagram: { label: "Instagram", defaults: { dailyCap: 6, minGapMin: 120, windows: ["09:00-21:00"] }, targetLabel: "Instagram account ID" },
  linkedin: { label: "LinkedIn", defaults: { dailyCap: 3, minGapMin: 180, windows: ["09:00-18:00"] }, targetLabel: "Author" },
  // Whapi's own guidance is 1-10 posts a day, well spread out; a banned number loses the Channel, so stay near the low end.
  whatsapp_channel: { label: "WhatsApp Channel", defaults: { dailyCap: 5, minGapMin: 120, windows: ["09:00-21:00"] }, targetLabel: "Channel ID" },
  vk: { label: "VK", defaults: { dailyCap: 6, minGapMin: 90, windows: ["09:00-21:00"] }, targetLabel: "Community ID" },
  // X bills every post ($0.20 with a link, which all of ours have), so the default cap is small. Raise it only on purpose.
  x: { label: "X (Twitter)", defaults: { dailyCap: 6, minGapMin: 120, windows: ["09:00-21:00"] }, targetLabel: "Account" },
};

function get(platform) {
  const a = adapters[platform];
  if (!a) throw new Error(`Unknown platform "${platform}"`);
  return a;
}

module.exports = { get, adapters, PLATFORMS };
