// AES-256-GCM for bot tokens at rest. Key comes from env (SECRET_KEY, 64 hex chars), never the DB.
const crypto = require("node:crypto");
const config = require("./config");

function key() {
  if (!/^[0-9a-fA-F]{64}$/.test(config.secretKey)) {
    throw new Error("SECRET_KEY must be 64 hex chars (openssl rand -hex 32)");
  }
  return Buffer.from(config.secretKey, "hex");
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}

function decrypt(blob) {
  const [iv, tag, enc] = String(blob).split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

module.exports = { encrypt, decrypt };
