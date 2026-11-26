// Facebook Page posting through the Graph API. Photo posts upload the file itself (multipart), so no public image link is needed.
const meta = require("./meta");
const { PlatformError } = require("./errors");

const NEEDED = ["pages_manage_posts"];

async function connect({ pageId, userToken, pageToken }) {
  if (!pageId && !userToken) throw new PlatformError("Paste a login token (or a Page access token) and choose the Page.", { permanent: true });
  let token = pageToken, page = null;
  if (!token) {
    const long = await meta.toLongLived(userToken);
    const pages = await meta.listPages(long.token, { pageId });
    page = pages.find((p) => p.id === String(pageId)) || (pages.length === 1 && !pageId ? pages[0] : null);
    if (!page) throw new PlatformError(`That login can't manage the Page${pageId ? ` ${pageId}` : ""}. ${pages.length ? `It sees ${pages.map((p) => `${p.name} (${p.id})`).join(", ")}.` : await meta.noPagesMessage(long.token, pageId)}`, { permanent: true });
    token = page.token; pageId = page.id;
  }
  const me = await meta.graph(String(pageId), { token, params: { fields: "id,name" } });
  return {
    chatId: String(me.id), token, accountName: me.name,
    chatMeta: { pageId: me.id, name: me.name, igUserId: page?.igUserId || null, igUsername: page?.igUsername || null }, config: { mode: "photo" },
  };
}

async function check(channel, token) {
  const me = await meta.graph("me", { token, params: { fields: "id,name" } });
  if (String(me.id) !== String(channel.chat_id)) throw new PlatformError(`This token belongs to "${me.name}" (${me.id}), not to the connected Page ${channel.chat_id}.`, { permanent: true, authFailed: true });
  const dbg = await meta.debugToken(token).catch(() => ({ known: false }));
  const missing = dbg.known ? NEEDED.filter((s) => !dbg.scopes.includes(s)) : [];
  const status = meta.tokenStatus({ valid: dbg.known ? dbg.valid : true, expiresAt: dbg.expiresAt });
  return {
    ok: status !== "needs_reauth" && !missing.length, status: missing.length ? "needs_reauth" : status, accountName: me.name, expiresAt: dbg.expiresAt || null,
    detail: missing.length ? `Missing permission: ${missing.join(", ")}` : dbg.known ? (dbg.expiresAt ? `Token expires ${dbg.expiresAt.slice(0, 10)}` : "Token does not expire") : "Connected (set META_APP_ID and META_APP_SECRET to also see token expiry)",
  };
}

async function publish({ channel, token, post, media }) {
  const pageId = channel.chat_id;
  let data;
  if (media) {
    const fd = new FormData();
    fd.append("caption", post.text); fd.append("published", "true");
    fd.append("source", new Blob([media.bytes], { type: media.mime }), "photo.jpg");
    data = await meta.graph(`${pageId}/photos`, { method: "POST", token, multipart: fd, timeoutMs: 60000 });
  } else {
    data = await meta.graph(`${pageId}/feed`, { method: "POST", token, form: { message: post.text, ...(post.url ? { link: post.url } : {}) } });
  }
  const id = data.post_id || data.id;
  return { externalId: String(id), url: `https://www.facebook.com/${id}` };
}

module.exports = { id: "facebook", label: "Facebook", media: { variant: "original" }, connect, check, publish };
