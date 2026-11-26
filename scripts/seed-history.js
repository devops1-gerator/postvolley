// Fake post history + link clicks so you can see the Reports screen filled in.
//   node scripts/seed-history.js        add ~10 days of demo history to every channel
//   node scripts/seed-history.js clear  remove it again
// Everything it adds is labelled "Demo history" and touches no real posts.
const { db } = require("../src/db");

if (process.argv[2] === "clear") {
  db.prepare("DELETE FROM link_clicks WHERE code LIKE 'demo%'").run();
  db.prepare("DELETE FROM short_links WHERE code LIKE 'demo%'").run();
  const r = db.prepare("DELETE FROM post_attempts WHERE listing_title LIKE 'Demo history%'").run();
  console.log("removed", r.changes, "demo history rows");
} else {
  const channels = db.prepare("SELECT id, name FROM channels").all();
  if (!channels.length) { console.error("Add a channel first."); process.exit(1); }
  const insRaw = db.prepare("INSERT INTO post_attempts (at, channel_id, channel_name, listing_title, post_type, outcome, attempt_no, error_code, message, latency_ms, post_url, job_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)");
  const ins = { run: (...a) => insRaw.run(...a, a[5] === "sent" ? 100000 + n : null) };
  const link = db.prepare("INSERT OR IGNORE INTO short_links (code, job_id, listing_id, channel_id, target_url, created_at) VALUES (?,?,?,?,?,?)");
  const click = db.prepare("INSERT INTO link_clicks (code, at, visitor, is_bot, ua) VALUES (?,?,?,?,?)");
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const titles = ["Ceramic coffee set", "Film camera", "Brand identity package", "Running shoes sale", "Freelance photographer", "Leather wallet", "Desk lamp", "Yoga class pack"];
  let n = 0;
  for (let d = 9; d >= 0; d--) {
    for (const ch of channels) {
      const sent = Math.round(8 + rnd() * 20);
      for (let i = 0; i < sent; i++) {
        const t = new Date(Date.now() - d * 86400000 - rnd() * 40000000).toISOString();
        const title = `Demo history ${titles[n % titles.length]} #${++n}`;
        const code = "demo" + n.toString(36);
        ins.run(t, ch.id, ch.name, title, 1 + (n % 5), "sent", 1, null, null, Math.round(180 + rnd() * 400), `https://t.me/c/1/${n}`);
        link.run(code, 100000 + n, null, ch.id, "https://shop.example/product/x", t);
        const people = Math.floor(rnd() * 5);
        for (let k = 0; k < people; k++) click.run(code, new Date(new Date(t).getTime() + (k + 1) * 600000).toISOString(), "v" + n + k, 0, "Mozilla/5.0");
        if (rnd() < 0.3) click.run(code, t, "bot", 1, "TelegramBot");
      }
      for (let i = 0; i < Math.floor(rnd() * 4); i++) ins.run(new Date(Date.now() - d * 86400000 - rnd() * 40000000).toISOString(), ch.id, ch.name, `Demo history failed #${++n}`, 1, "failed", 4, 400, rnd() < 0.5 ? "Bad Request: inline keyboard button URL 'https://x.com/a?id=12345' is invalid" : "network: fetch failed", 900, null);
      for (let i = 0; i < Math.floor(rnd() * 3); i++) ins.run(new Date(Date.now() - d * 86400000 - rnd() * 40000000).toISOString(), ch.id, ch.name, `Demo history held #${++n}`, 1, "held", 0, null, "claims:guaranteed", null, null);
      if (rnd() < 0.5) ins.run(new Date(Date.now() - d * 86400000 - rnd() * 40000000).toISOString(), ch.id, ch.name, `Demo history skipped #${++n}`, 2, "skipped", 0, null, "no_image", null, null);
    }
  }
  console.log("added demo history. Undo with: node scripts/seed-history.js clear");
}
