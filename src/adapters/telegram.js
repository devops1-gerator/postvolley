// Telegram channel posting. The wire code lives in ../telegram.js; this wraps it in the common adapter shape.
const tg = require("../telegram");

async function connect({ chatId, botToken }) {
  const me = await tg.getMe(botToken);
  const chat = await tg.getChat(botToken, chatId);
  return { chatId: String(chatId), token: botToken, accountName: me.username, chatMeta: { username: chat.username || null, title: chat.title || null, type: chat.type }, config: {} };
}

async function check(channel, token) {
  const me = await tg.getMe(token);
  await tg.getChat(token, channel.chat_id); // fails when the bot was removed from the channel
  return { ok: true, status: "ok", accountName: me.username, expiresAt: null, detail: "Bot is connected. Telegram bot tokens do not expire." };
}

async function publish({ channel, token, post }) {
  const msg = await tg.sendPost(token, channel.chat_id, post, post.url);
  let chat = null; try { chat = channel.chat_meta ? JSON.parse(channel.chat_meta) : null; } catch { /* none */ }
  const url = tg.messageUrl(chat || (String(channel.chat_id).startsWith("@") ? { username: channel.chat_id.slice(1) } : null), channel.chat_id, msg.message_id);
  return { externalId: String(msg.message_id), url };
}

module.exports = { id: "telegram", label: "Telegram", media: null, connect, check, publish };
