// Instagram (Business/Creator account linked to a Facebook Page) through the Graph API.
// Flow: create a media container from a PUBLIC jpeg link, wait until Instagram has fetched it, then publish the container.
const config = require("../config");
const meta = require("./meta");
const { PlatformError } = require("./errors");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pollMs = () => parseInt(process.env.IG_POLL_MS, 10) || 2500;
const NEEDED = ["instagram_basic", "instagram_content_publish"];

async function connect({ pageId, userToken, pageToken, igUserId }) {
  let token = pageToken, ig = igUserId;
  if (!token) {
    if (!userToken) throw new PlatformError("Paste a login token and choose the Page that is linked to the Instagram account.", { permanent: true });
    const long = await meta.toLongLived(userToken);
    const pages = await meta.listPages(long.token, { pageId });
    const page = pages.find((p) => p.id === String(pageId)) || pages.find((p) => p.igUserId === String(igUserId)) || (pages.length === 1 ? pages[0] : null);
    if (!page) throw new PlatformError(`That login can't manage the Page${pageId ? ` ${pageId}` : ""}. ${pages.length ? `It sees ${pages.map((p) => `${p.name} (${p.id})`).join(", ")}.` : await meta.noPagesMessage(long.token, pageId)}`, { permanent: true });
    if (!page.igUserId) throw new PlatformError(`The Page "${page.name}" has no Instagram account linked. In Instagram switch to a Professional account, then link it under the Page's settings (Linked accounts).`, { permanent: true });
    token = page.token; ig = page.igUserId;
  }
  if (!ig) throw new PlatformError("Instagram account id is missing.", { permanent: true });
  const me = await meta.graph(String(ig), { token, params: { fields: "id,username,name" } });
  return { chatId: String(me.id), token, accountName: me.username ? `@${me.username}` : me.name, chatMeta: { igUserId: me.id, username: me.username }, config: {} };
}

/** { used, total, windowSec } from Instagram's own publishing counter (it is the authority on the limit). */
async function quota(channel, token) {
  const d = await meta.graph(`${channel.chat_id}/content_publishing_limit`, { token, params: { fields: "quota_usage,config" } });
  const row = (d.data || [])[0] || {};
  return { used: row.quota_usage ?? 0, total: row.config?.quota_total ?? 100, windowSec: row.config?.quota_duration ?? 86400 };
}

async function check(channel, token) {
  const me = await meta.graph(String(channel.chat_id), { token, params: { fields: "id,username" } });
  const dbg = await meta.debugToken(token).catch(() => ({ known: false }));
  const missing = dbg.known ? NEEDED.filter((s) => !dbg.scopes.includes(s)) : [];
  const q = await quota(channel, token).catch(() => null);
  const status = missing.length ? "needs_reauth" : meta.tokenStatus({ valid: dbg.known ? dbg.valid : true, expiresAt: dbg.expiresAt });
  return {
    ok: status === "ok" || status === "expiring", status, accountName: me.username ? `@${me.username}` : String(me.id), expiresAt: dbg.expiresAt || null,
    detail: missing.length ? `Missing permission: ${missing.join(", ")}` : q ? `Publishing quota used ${q.used} of ${q.total}` : "Connected",
  };
}

async function publish({ channel, token, post, media }) {
  const ig = channel.chat_id;
  if (!media?.publicUrl || !/^https:\/\//.test(media.publicUrl))
    throw new PlatformError("Instagram needs a public https image link. Set PUBLIC_BASE_URL on the server to its public address (or host the images on S3).", { permanent: true });

  const q = await quota(channel, token).catch(() => null); // if the counter is unreachable, let the publish call decide
  if (q && q.used >= q.total) throw new PlatformError(`Instagram's publishing limit is reached (${q.used} of ${q.total} in 24 hours).`, { retryAfter: 3600 });

  const container = await meta.graph(`${ig}/media`, { method: "POST", token, form: { image_url: media.publicUrl, caption: post.text } });
  let ready = false, last = "";
  for (let i = 0; i < 20 && !ready; i++) {
    const s = await meta.graph(String(container.id), { token, params: { fields: "status_code,status" } });
    last = s.status_code;
    if (s.status_code === "FINISHED") ready = true;
    else if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new PlatformError(`Instagram could not use the image (${s.status_code}${s.status ? `: ${s.status}` : ""}).`, { permanent: true });
    else await sleep(pollMs());
  }
  if (!ready) throw new PlatformError(`Instagram is still processing the image (${last}). It will be tried again.`, {}); // transient: retried by the scheduler

  const pub = await meta.graph(`${ig}/media_publish`, { method: "POST", token, form: { creation_id: container.id } });
  const info = await meta.graph(String(pub.id), { token, params: { fields: "permalink" } }).catch(() => ({}));
  return { externalId: String(pub.id), url: info.permalink || `https://www.instagram.com/` };
}

module.exports = { id: "instagram", label: "Instagram", media: { variant: "instagram", needsPublicUrl: true }, connect, check, publish, quota };
