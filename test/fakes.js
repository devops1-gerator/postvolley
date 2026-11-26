// A local stand-in for the Graph API, LinkedIn's API and an image host, shaped after the documented behaviour
// (token checks, error codes, container polling, two-step image upload). Tests point the adapters at it.
const http = require("node:http");
const sharp = require("sharp");

const img = (w, h, fmt = "webp", color = { r: 20, g: 120, b: 200 }) => sharp({ create: { width: w, height: h, channels: 3, background: color } })[fmt]().toBuffer();

async function startFake(port = 0) {
  const st = {
    calls: [], hits: {}, igPolls: 0, igPollsBeforeReady: 2, igUsed: 0, igContainerStatus: null, igErr: null, fbErr: null, liErr: null, liPostErr: null, graphDown: false,
    vkErr: null, vkOldShape: false, vkUpload: null, vkUploadReply: null, vkPost: null, vkSave: null, vkLast: null, xCalls: [], xErr: null, xNoV2Upload: false, xUpload: null, xTweet: null,
  };
  const images = {
    "ok.webp": await img(1000, 800), "wide.webp": await img(1600, 400), "tall.png": await img(400, 1200, "png"), "tiny.webp": await img(200, 200),
    "huge.jpg": await img(4000, 3000, "jpeg"), "gigantic.jpg": await img(7000, 6000, "jpeg"), "big-ok.jpg": await img(6000, 4000, "jpeg"), "junk.bin": Buffer.from("this is not an image"),
  };
  const gErr = (res, status, code, message, sub) => json(res, status, { error: { message, type: "OAuthException", code, error_subcode: sub, fbtrace_id: "x" } });
  const json = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), url = new URL(req.url, "http://x"), path = url.pathname;
    const ctype = req.headers["content-type"] || "";
    const form = /urlencoded/.test(ctype) ? Object.fromEntries(new URLSearchParams(raw.toString())) : {};
    const body = /json/.test(ctype) ? JSON.parse(raw.toString() || "{}") : {};
    const bearer = (req.headers.authorization || "").replace(/^Bearer /, "");
    const token = bearer || url.searchParams.get("access_token") || form.access_token || "";
    st.calls.push({ method: req.method, path, query: Object.fromEntries(url.searchParams), form, body, headers: req.headers, token, bytes: raw.length, ctype });

    // ---- image host
    if (path.startsWith("/img/")) {
      const name = path.slice(5); st.hits[name] = (st.hits[name] || 0) + 1;
      if (name === "missing.png") { res.writeHead(404); return res.end(); }
      if (name === "boom.png") { res.writeHead(500); return res.end(); }
      const buf = images[name]; if (!buf) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": name.endsWith(".webp") ? "image/webp" : "image/png" }); return res.end(buf);
    }

    // ---- Graph API (prefix /v25.0)
    if (/^\/v\d+\.\d+\//.test(path)) {
      const p = path.replace(/^\/v\d+\.\d+\//, "");
      if (st.graphDown) return json(res, 500, { error: { message: "Service unavailable", code: 2 } });
      if (p === "oauth/access_token") return form.x || url.searchParams.get("client_id") === "app-id" ? json(res, 200, { access_token: "long-" + url.searchParams.get("fb_exchange_token") }) : gErr(res, 400, 101, "bad app");
      if (p === "debug_token") {
        const t = url.searchParams.get("input_token");
        if (t.includes("expired")) return json(res, 200, { data: { is_valid: false, scopes: [] } });
        const scopes = t.includes("noperm") ? ["pages_show_list"] : ["pages_manage_posts", "pages_show_list", "instagram_basic", "instagram_content_publish"];
        return json(res, 200, { data: { is_valid: true, expires_at: t.includes("expiring") ? Math.floor(Date.now() / 1000) + 3 * 86400 : 0, scopes } });
      }
      if (token.includes("expired") && !p.startsWith("debug")) return gErr(res, 401, 190, "Error validating access token: Session has expired", 463);
      if (p === "me/permissions") return json(res, 200, { data: (st.perms || ["pages_show_list", "pages_manage_posts"]).map((permission) => ({ permission, status: "granted" })) });
      if (p === "me/accounts" && st.emptyAccounts) return json(res, 200, { data: [] });
      if (p === "me/accounts") return json(res, 200, { data: [
        { id: "111", name: "Acme Page", access_token: "page-" + token, instagram_business_account: { id: "222", username: "acme_ig" }, tasks: ["CREATE_CONTENT"] },
        { id: "333", name: "Other Page", access_token: "page-other", tasks: [] },
      ] });
      if (p === "me") return json(res, 200, { id: token.includes("other") ? "333" : "111", name: "Acme Page" });
      if (p === "111" && (url.searchParams.get("fields") || "").includes("access_token")) return json(res, 200, { id: "111", name: "Acme Page", access_token: "page-direct-" + token, instagram_business_account: { id: "222", username: "acme_ig" } });
      if (p === "111") return json(res, 200, { id: "111", name: "Acme Page" });
      if (p === "111/photos" && req.method === "POST") {
        if (st.fbErr) return gErr(res, st.fbErr.status || 400, st.fbErr.code, st.fbErr.message);
        const text = raw.toString("latin1"); const cap = /name="caption"\r\n\r\n([\s\S]*?)\r\n--/.exec(text);
        st.lastPhoto = { caption: cap ? Buffer.from(cap[1], "latin1").toString("utf8") : null, isJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])), multipart: /multipart/.test(ctype), bytes: raw.length };
        return json(res, 200, { id: "9001", post_id: "111_9001" });
      }
      if (p === "111/feed" && req.method === "POST") { if (st.fbErr) return gErr(res, 400, st.fbErr.code, st.fbErr.message); st.lastFeed = form; return json(res, 200, { id: "111_9002" }); }
      if (p === "222") return json(res, 200, { id: "222", username: "acme_ig", name: "Acme" });
      if (p === "222/content_publishing_limit") return json(res, 200, { data: [{ quota_usage: st.igUsed, config: { quota_total: 100, quota_duration: 86400 } }] });
      if (p === "222/media" && req.method === "POST") { if (st.igErr) return gErr(res, 400, st.igErr.code, st.igErr.message, st.igErr.sub); st.igPolls = 0; st.lastContainer = form; return json(res, 200, { id: "c1" }); }
      if (p === "c1") { st.igPolls++; const ready = st.igPolls > st.igPollsBeforeReady; return json(res, 200, { status_code: st.igContainerStatus || (ready ? "FINISHED" : "IN_PROGRESS"), status: st.igContainerStatus ? "Error: bad image" : undefined }); }
      if (p === "222/media_publish") { st.published = form; return json(res, 200, { id: "m1" }); }
      if (p === "m1") return json(res, 200, { permalink: "https://www.instagram.com/p/ABC123/" });
      return gErr(res, 404, 100, `Unknown path ${p}`);
    }

    // ---- Whapi.Cloud (unofficial WhatsApp Channel posting). Token words: "expired" = 401, "qr" = number not linked, "follower" = only follows the channel.
    if (path === "/health" || path.startsWith("/newsletters") || path.startsWith("/messages/")) {
      if (bearer.includes("expired")) return json(res, 401, { error: { code: 401, message: "Need channel authorization for send message" } });
      const channels = [
        { id: "120363111111111111@newsletter", name: "Acme Updates", role: bearer.includes("follower") ? "subscriber" : "admin", subscribers_count: 42, invite_code: "0029VaAbC" },
        { id: "120363222222222222@newsletter", name: "Some other channel", role: "subscriber", subscribers_count: 9000 },
      ];
      if (path === "/health") return json(res, 200, { status: { code: 4, text: bearer.includes("qr") ? "QR" : st.waStatus || "AUTH" }, user: { phone: "919800000000", name: "Acme Bot" } });
      if (path === "/newsletters") return json(res, 200, { newsletters: channels, count: 2, total: 2, offset: 0 });
      if (path.startsWith("/newsletters/")) { const c = channels.find((x) => x.id === decodeURIComponent(path.slice(13))); return c ? json(res, 200, c) : json(res, 404, { error: { message: "Newsletter not found" } }); }
      if (req.method === "POST" && (path === "/messages/text" || path === "/messages/image")) {
        if (st.waErr) return json(res, st.waErr.status, { error: { message: st.waErr.message } }, st.waErr.status === 429 ? { "retry-after": "90" } : {});
        if (path === "/messages/text") { st.waText = body; return json(res, 200, { sent: true, message: { id: "wamid.T1" } }); }
        st.waImage = body; return json(res, 200, { sent: true, message: { id: "wamid.I1" } });
      }
      return json(res, 404, { error: { message: "not found " + path } });
    }

    // ---- VK. Token words: "expired" = error 5, "norights" = photo calls get error 15, "cannotpost" = group says can_post 0, "notadmin" = is_admin 0.
    if (path.startsWith("/method/") || path === "/vkupload") {
      if (path === "/vkupload") { st.vkUpload = { bytes: raw.length, ctype, isJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])), field: /name="photo"/.test(raw.toString("latin1")) }; return json(res, 200, st.vkUploadReply || { server: 7, photo: "[{\"photo\":\"x\"}]", hash: "h4sh" }); }
      const m = path.slice(8), t = form.access_token || "";
      const verr = (error_code, error_msg) => json(res, 200, { error: { error_code, error_msg, request_params: [] } });
      st.vkLast = { m, form };
      if (!form.v) return verr(8, "Invalid request: v is required");
      if (t.includes("expired")) return verr(5, "User authorization failed: invalid access_token (4).");
      if (st.vkErr && (!st.vkErr.method || st.vkErr.method === m)) return verr(st.vkErr.code, st.vkErr.msg || "VK error");
      if (m === "groups.getById") {
        if (form.group_ids === "999") return json(res, 200, { response: { groups: [] } });
        const g = { id: Number(form.group_ids), name: "Acme", screen_name: "acme_com", ...(t.includes("cannotpost") ? { can_post: 0 } : {}), ...(t.includes("notadmin") ? { is_admin: 0 } : {}) };
        return json(res, 200, { response: st.vkOldShape ? [g] : { groups: [g] } });
      }
      if (m === "photos.getWallUploadServer") { if (t.includes("norights")) return verr(15, "Access denied: no access to call this method"); return json(res, 200, { response: { upload_url: `http://${req.headers.host}/vkupload`, album_id: 1, user_id: 0 } }); }
      if (m === "photos.saveWallPhoto") { st.vkSave = form; return json(res, 200, { response: [{ id: 457, owner_id: -Number(form.group_id), sizes: [] }] }); }
      if (m === "wall.post") { st.vkPost = form; return json(res, 200, { response: { post_id: 1234 } }); }
      return verr(3, "Unknown method passed");
    }

    // ---- X (OAuth 1.0a). Verifies the signature with its own implementation, so a signing bug in the adapter cannot pass unnoticed.
    if (path.startsWith("/2/") || path.startsWith("/1.1/")) {
      const auth = req.headers.authorization || "";
      const o = Object.fromEntries([...auth.matchAll(/(oauth_\w+)="([^"]*)"/g)].map((x) => [x[1], decodeURIComponent(x[2])]));
      const pct = (v) => encodeURIComponent(v).replace(/[!*'()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
      const pairs = [...url.searchParams].concat(Object.entries(o).filter(([k]) => k !== "oauth_signature")).map(([k, v]) => [pct(k), pct(v)]).sort((a, b) => (a[0] + "=" + a[1] < b[0] + "=" + b[1] ? -1 : 1));
      const base = [req.method, pct(`http://${req.headers.host}${path}`), pct(pairs.map((x) => x.join("=")).join("&"))].join("&");
      const sig = require("node:crypto").createHmac("sha1", `${pct("api-secret")}&${pct("access-secret")}`).update(base).digest("base64");
      st.xCalls.push({ method: req.method, path, auth: o });
      const xerr = (status, body, headers = {}) => json(res, status, body, headers);
      if (o.oauth_signature_method !== "HMAC-SHA1" || o.oauth_version !== "1.0" || !o.oauth_nonce || !o.oauth_timestamp) return xerr(401, { title: "Unauthorized", detail: "Unauthorized", status: 401 });
      if (o.oauth_consumer_key !== "api-key" || o.oauth_token.includes("expired") || o.oauth_signature !== sig) return xerr(401, { title: "Unauthorized", detail: "Unauthorized", status: 401, sigOk: o.oauth_signature === sig });
      if (st.xErr && (!st.xErr.path || st.xErr.path === path)) return xerr(st.xErr.status, st.xErr.body || { title: "Error", detail: st.xErr.detail || "error", status: st.xErr.status }, st.xErr.headers || {});
      if (path === "/2/users/me") return xerr(200, { data: { id: "4242", name: "Acme", username: "acme_com" } });
      if (path === "/2/media/upload" && req.method === "POST") {
        if (st.xNoV2Upload) return xerr(404, { title: "Not Found", detail: "Not Found", status: 404 });
        st.xUpload = { v: 2, bytes: raw.length, isJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])), category: /name="media_category"\r\n\r\ntweet_image/.test(raw.toString("latin1")), field: /name="media"/.test(raw.toString("latin1")), ctype, signedBody: o.oauth_signature != null };
        return xerr(200, { data: { id: "mid-v2", media_key: "3_1" } });
      }
      if (path === "/1.1/media/upload.json" && req.method === "POST") { st.xUpload = { v: 1, bytes: raw.length, isJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])) }; return xerr(200, { media_id: 1, media_id_string: "mid-v1" }); }
      if (path === "/2/tweets" && req.method === "POST") {
        if (!/json/.test(ctype)) return xerr(400, { title: "Unsupported Media Type", detail: "JSON required", status: 400 });
        st.xTweet = body; return xerr(201, { data: { id: "1900000000000000001", text: body.text } });
      }
      return xerr(404, { title: "Not Found", detail: "no route " + path, status: 404 });
    }

    // ---- LinkedIn
    if (path === "/v2/userinfo") return bearer.includes("expired") ? json(res, 401, { message: "EMPTY_ACCESS_TOKEN", status: 401 }) : json(res, 200, { sub: "abc123", name: "Hemant K" });
    if (path === "/oauth/v2/introspectToken") return json(res, 200, { active: !form.token.includes("expired"), expires_at: Math.floor(Date.now() / 1000) + (form.token.includes("expiring") ? 3 : 50) * 86400, scope: "w_member_social" });
    if (path === "/rest/images" && url.searchParams.get("action") === "initializeUpload") {
      if (st.liErr) return json(res, st.liErr.status, { message: st.liErr.message });
      if (!req.headers["linkedin-version"] || req.headers["x-restli-protocol-version"] !== "2.0.0") return json(res, 400, { message: "missing version headers" });
      st.lastInit = body; return json(res, 200, { value: { uploadUrl: `http://${req.headers.host}/upload/1`, image: "urn:li:image:IMG1", uploadUrlExpiresAt: Date.now() + 1e6 } });
    }
    if (path === "/upload/1" && req.method === "PUT") { st.lastUpload = { bytes: raw.length, ctype, auth: req.headers.authorization, isJpeg: raw.includes(Buffer.from([0xff, 0xd8, 0xff])) }; return json(res, 201, {}); }
    if (path === "/rest/posts" && req.method === "POST") {
      if (st.liPostErr) return json(res, st.liPostErr.status, { message: st.liPostErr.message }, st.liPostErr.status === 429 ? { "retry-after": "120" } : {});
      st.lastPost = body; return json(res, 201, {}, { "x-restli-id": "urn:li:share:777" });
    }
    json(res, 404, { message: "not found " + path });
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { st, base, images, close: () => new Promise((r) => server.close(r)), reset() { Object.assign(st, { calls: [], hits: {}, igPolls: 0, igPollsBeforeReady: 2, igUsed: 0, igContainerStatus: null, igErr: null, fbErr: null, liErr: null, liPostErr: null, graphDown: false, emptyAccounts: false, perms: null, waErr: null, waText: null, waImage: null, waStatus: null, lastPhoto: null, lastFeed: null, lastContainer: null, published: null, lastInit: null, lastUpload: null, lastPost: null, vkErr: null, vkOldShape: false, vkUpload: null, vkUploadReply: null, vkPost: null, vkSave: null, vkLast: null, xCalls: [], xErr: null, xNoV2Upload: false, xUpload: null, xTweet: null }); } };
}

module.exports = { startFake, img };
