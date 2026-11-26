// The dashboard's own name and logo, changeable in Settings so each install can look like its owner's project.
// The name is a setting (appName). The logo is one uploaded picture, re-encoded as a 256 px PNG (so a hostile file or an SVG with
// scripts can never be served back), kept next to the database. Without one, the PostVolley logo from the build is used.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const config = require("./config");
const { kvGet, kvSet } = require("./db");
const { getSettings } = require("./settings");

const file = () => path.join(path.dirname(config.dbPath), "brand-logo.png");
const fallback = path.join(__dirname, "..", "public", "logo.png");
const MAX_BYTES = 3 * 1024 * 1024;

/** What the pages need to draw themselves, also for the sign-in screen (so it is public). */
const info = () => ({ name: getSettings().appName, logo: `/brand/logo.png?v=${kvGet("logo_version", 0)}`, custom: fs.existsSync(file()) });

async function saveLogo(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw Object.assign(new Error("Choose a picture first."), { status: 400 });
  if (buf.length > MAX_BYTES) throw Object.assign(new Error("That picture is over 3 MB."), { status: 400 });
  let png;
  try {
    // SVG is refused on purpose: only real pictures (PNG, JPG, WebP, GIF, AVIF) are accepted.
    const meta = await sharp(buf, { failOn: "error" }).metadata();
    if (!meta.width || meta.format === "svg") throw new Error("not a picture");
    png = await sharp(buf, { failOn: "error" }).rotate().resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  } catch { throw Object.assign(new Error("That file is not a picture PostVolley can read. Use PNG, JPG or WebP."), { status: 400 }); }
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), png);
  kvSet("logo_version", Date.now());
}
function resetLogo() { fs.rmSync(file(), { force: true }); kvSet("logo_version", Date.now()); }

const sendLogo = (req, res) => res.set({ "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" }).type("png").sendFile(fs.existsSync(file()) ? file() : fallback);

module.exports = { info, saveLogo, resetLogo, sendLogo };
