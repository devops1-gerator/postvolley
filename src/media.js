// Image pipeline. Listing images are usually WebP on S3; Instagram only takes JPEG, in a limited shape and size.
// For each image we download it once, then make the version a platform needs and keep it on disk:
//   original   JPEG, longest side <= 2048 (Facebook)
//   instagram  JPEG, 4:5 to 1.91:1, 320-1440 px wide, < 8 MB. Left alone if already inside the range, otherwise padded with white
//   square     1080 x 1080
//   wide       1200 x 630 (LinkedIn / link-card shape)
// Product photos are PADDED with white, never cropped, so a device is never cut in half.
const crypto = require("node:crypto");
const dns = require("node:dns/promises");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const sharp = require("sharp");
sharp.concurrency(1); // one image at a time: a few posts an hour never needs more, and it keeps CPU/RAM spikes small on a shared server
sharp.cache(false);
const config = require("./config");
const { PlatformError } = require("./adapters/errors");

const MAX_DOWNLOAD = 20 * 1024 * 1024;
const MAX_PIXELS = 40_000_000; // a huge picture could use more memory than the container is allowed; real listing photos are far smaller
const IG = { minRatio: 0.8, maxRatio: 1.91, minWidth: 320, maxWidth: 1440, maxBytes: 8 * 1024 * 1024 };
const FB_MAX_BYTES = 10 * 1024 * 1024;
const VARIANTS = ["original", "instagram", "square", "wide"];
const keyOf = (url) => crypto.createHash("sha1").update(String(url)).digest("hex");
const bad = (msg, o = {}) => new PlatformError("Image: " + msg, { permanent: true, ...o });

// ---- download safely: https only, never a private address
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || (x.startsWith("::ffff:") && isPrivateIp(x.slice(7)));
}
async function assertPublic(url) {
  let u; try { u = new URL(url); } catch { throw bad("the listing's image link is not a valid URL"); }
  if (process.env.MEDIA_ALLOW_PRIVATE === "1") return u; // tests only
  if (u.protocol !== "https:") throw bad("image links must be https");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((r) => r.address);
  if (!ips.length) throw bad(`could not find the image host (${host})`, { permanent: false });
  if (ips.some(isPrivateIp)) throw bad("image link points to a private address");
  return u;
}

async function download(url) {
  await assertPublic(url);
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: "follow" }); }
  catch (e) { throw bad(`could not download (${e.cause?.code || e.message})`, { permanent: false }); }
  if (!res.ok) throw bad(`could not download (HTTP ${res.status})`, { permanent: res.status >= 400 && res.status < 500 && res.status !== 429, code: res.status });
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_DOWNLOAD) throw bad(`file is too big (${Math.round(len / 1e6)} MB, limit 20 MB)`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD) throw bad("file is too big (limit 20 MB)");
  return buf;
}

// ---- processing
async function normalize(buf) {
  try {
    const { data, info } = await sharp(buf, { failOn: "none", limitInputPixels: MAX_PIXELS }).rotate().flatten({ background: "#ffffff" }).toColourspace("srgb").toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (e) {
    if (/pixel limit|exceeds/i.test(e.message)) throw bad(`the picture is too large to process (over ${MAX_PIXELS / 1e6} megapixels)`);
    throw bad("the file is not an image PostVolley can read");
  }
}
const toJpeg = async (input, maxBytes) => {
  for (const q of [88, 80, 72, 64, 55]) {
    const out = await sharp(input).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (out.length <= maxBytes) return out;
  }
  throw bad(`still bigger than ${Math.round(maxBytes / 1e6)} MB after compressing`);
};
async function onCanvas(img, width, height, canvasW, canvasH) {
  const scale = Math.min(canvasW / width, canvasH / height);
  const resized = await sharp(img).resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))).toBuffer();
  return sharp({ create: { width: canvasW, height: canvasH, channels: 3, background: "#ffffff" } }).composite([{ input: resized, gravity: "center" }]).png().toBuffer();
}

/** How Instagram would see this image and what we will do about it. */
function instagramFit(w, h) {
  const r = w / h;
  if (w < IG.minWidth) return { ok: false, fix: "too-small", reason: `${w}px wide, Instagram needs at least ${IG.minWidth}px` };
  if (r < IG.minRatio) return { ok: true, fix: "pad-to-4:5", reason: "taller than 4:5, white sides are added" };
  if (r > IG.maxRatio) return { ok: true, fix: "pad-to-1.91:1", reason: "wider than 1.91:1, white bars are added top and bottom" };
  return { ok: true, fix: "none", reason: "already fits" };
}

async function render(source, variant, maxBytes) {
  const { data, width, height } = source;
  if (variant === "original") {
    const out = await sharp(data).resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).toBuffer();
    return toJpeg(out, maxBytes);
  }
  if (variant === "square") return toJpeg(await onCanvas(data, width, height, 1080, 1080), maxBytes);
  if (variant === "wide") return toJpeg(await onCanvas(data, width, height, 1200, 630), maxBytes);
  if (variant === "instagram") {
    const fit = instagramFit(width, height);
    if (!fit.ok) throw bad(fit.reason);
    let img = data, w = width, h = height;
    if (fit.fix === "pad-to-4:5") { const cw = Math.round(h * IG.minRatio); img = await onCanvas(data, w, h, cw, h); w = cw; }
    else if (fit.fix === "pad-to-1.91:1") { const ch = Math.ceil(w / IG.maxRatio) + 1; img = await onCanvas(data, w, h, w, ch); h = ch; }
    if (w > 1080) img = await sharp(img).resize({ width: 1080 }).toBuffer(); // Instagram's own sweet spot; hard limit is 1440
    return toJpeg(img, maxBytes);
  }
  throw new Error("unknown image variant " + variant);
}

const publicUrl = (key, variant) => (config.publicBaseUrl ? `${config.publicBaseUrl}/media/${key}/${variant}.jpg` : null);

/**
 * Make (or reuse) the JPEG a platform needs.
 * @returns {{key, variant, file, bytes:Buffer, width, height, size, mime, publicUrl}}
 */
async function prepare(imageUrl, variant) {
  if (!imageUrl) throw bad("this listing has no image");
  if (!VARIANTS.includes(variant)) throw new Error("unknown image variant " + variant);
  const key = keyOf(imageUrl), dir = path.join(config.mediaDir, key), file = path.join(dir, `${variant}.jpg`);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(file)) {
    const src = path.join(dir, "source.bin");
    const buf = fs.existsSync(src) ? fs.readFileSync(src) : await download(imageUrl);
    const source = await normalize(buf);
    if (!fs.existsSync(src)) fs.writeFileSync(src, buf);
    const out = await render(source, variant, variant === "instagram" ? IG.maxBytes : FB_MAX_BYTES);
    fs.writeFileSync(file + ".tmp", out); fs.renameSync(file + ".tmp", file); // never leave half a file for the public route to serve
  }
  const bytes = fs.readFileSync(file);
  const meta = await sharp(bytes).metadata();
  return { key, variant, file, bytes, width: meta.width, height: meta.height, size: bytes.length, mime: "image/jpeg", publicUrl: publicUrl(key, variant) };
}

/** For the preview screen: size, shape, and what each platform will have to do. Downloads once and caches. */
async function inspect(imageUrl) {
  if (!imageUrl) return null;
  const key = keyOf(imageUrl), dir = path.join(config.mediaDir, key), src = path.join(dir, "source.bin");
  fs.mkdirSync(dir, { recursive: true });
  const buf = fs.existsSync(src) ? fs.readFileSync(src) : await download(imageUrl);
  const meta = await sharp(buf, { failOn: "none" }).metadata().catch(() => { throw bad("the file is not an image PostVolley can read"); });
  if (!fs.existsSync(src)) fs.writeFileSync(src, buf);
  const w = meta.autoOrient?.width ?? meta.width, h = meta.autoOrient?.height ?? meta.height;
  return { width: w, height: h, ratio: Math.round((w / h) * 100) / 100, format: meta.format, bytes: buf.length, instagram: instagramFit(w, h), converted: meta.format !== "jpeg" };
}

/** Drop cached images nobody has used for a while. */
function cleanupOld(days = 30) {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(config.mediaDir)) {
      const dir = path.join(config.mediaDir, name);
      if (Date.now() - fs.statSync(dir).mtimeMs > days * 86400000) { fs.rmSync(dir, { recursive: true, force: true }); removed++; }
    }
  } catch { /* directory does not exist yet */ }
  return removed;
}

module.exports = { prepare, inspect, instagramFit, cleanupOld, keyOf, VARIANTS, IG };
