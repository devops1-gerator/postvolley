// WhatsApp Channel posting (the public "Updates" feed) through Whapi.Cloud. UNOFFICIAL: see whapi.js. Use a dedicated number
// that administers your Channel, never a personal or main business number, and keep the daily cap low.
const whapi = require("./whapi");
const { PlatformError } = require("./errors");

const CAN_POST = new Set(["admin", "owner"]);

const notReady = (status) => ({
  QR: "The number is not linked yet. In the Whapi dashboard scan the QR code with WhatsApp (Settings > Linked devices > Link a device).",
  NOT_INIT: "The Whapi channel is not started. Open it in the Whapi dashboard.",
  ERROR: "Whapi reports an error on this number. Open the channel in the Whapi dashboard.",
}[status] || `Whapi says the number is not ready (status ${status}).`);

async function connect({ accessToken, channelId }) {
  if (!accessToken) throw new PlatformError("Paste the Whapi API token.", { permanent: true });
  const h = await whapi.health(accessToken);
  if (h.status !== "AUTH") throw new PlatformError(notReady(h.status), { permanent: true });

  let ch;
  if (channelId) ch = await whapi.getChannel(accessToken, channelId);
  else {
    const mine = (await whapi.listChannels(accessToken)).filter((c) => CAN_POST.has(c.role));
    if (!mine.length) throw new PlatformError("This number does not own or administer any WhatsApp Channel. Create the Channel in WhatsApp first, or add this number as an admin.", { permanent: true });
    if (mine.length > 1) throw new PlatformError(`This number administers ${mine.length} Channels (${mine.map((c) => c.name).join(", ")}). Pick one.`, { permanent: true });
    ch = mine[0];
  }
  if (!CAN_POST.has(ch.role)) throw new PlatformError(`The linked number only follows "${ch.name}". It must be the owner or an admin to post.`, { permanent: true });
  return {
    chatId: ch.id, token: accessToken, accountName: ch.name,
    chatMeta: { name: ch.name, role: ch.role, subscribers: ch.subscribers, inviteCode: ch.inviteCode, phone: h.phone }, config: {},
  };
}

async function check(channel, token) {
  const h = await whapi.health(token); // a dead token throws an authFailed error: the channel is marked "needs login"
  if (["QR", "NOT_INIT", "ERROR"].includes(h.status)) return { ok: false, status: "needs_reauth", accountName: channel.bot_username, expiresAt: null, detail: notReady(h.status) };
  const ch = await whapi.getChannel(token, channel.chat_id);
  if (!CAN_POST.has(ch.role)) return { ok: false, status: "needs_reauth", accountName: ch.name, expiresAt: null, detail: `The linked number is no longer an admin of "${ch.name}".` };
  const starting = ["INIT", "LAUNCH", "SYNC_ERROR"].includes(h.status);
  return { ok: true, status: "ok", accountName: ch.name, expiresAt: null, detail: `${starting ? `Number is ${h.status === "SYNC_ERROR" ? "syncing" : "starting"}. ` : ""}Linked number ${h.phone || ""} administers this Channel${ch.subscribers != null ? ` (${ch.subscribers} followers)` : ""}. Whapi tokens do not expire.` };
}

async function publish({ channel, token, post, media }) {
  const id = media ? await whapi.sendImage(token, channel.chat_id, media, post.text) : await whapi.sendText(token, channel.chat_id, post.text);
  let meta = {}; try { meta = channel.chat_meta ? JSON.parse(channel.chat_meta) : {}; } catch { /* none */ }
  // WhatsApp gives no address for a single update: link to the Channel itself when its invite code is known.
  return { externalId: id || "sent", url: meta.inviteCode ? `https://whatsapp.com/channel/${meta.inviteCode}` : null };
}

module.exports = { id: "whatsapp_channel", label: "WhatsApp Channel", media: { variant: "original" }, connect, check, publish };
