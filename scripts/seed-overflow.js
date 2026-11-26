// Fills the queue with fake published listings so you can see the scheduler spread them over days.
//   node scripts/seed-overflow.js        add 100 demo listings (from 8 sellers) and queue them on every channel
//   node scripts/seed-overflow.js clear  remove them again
// Posting should be PAUSED while you do this, or the demo posts will really be sent to your channels.
const { db } = require("../src/db");
const { upsertListing } = require("../src/feed");
const sch = require("../src/scheduler");

if (process.argv[2] === "clear") {
  const r = db.prepare("DELETE FROM listings WHERE public_id LIKE 'ovf-%'").run();
  sch.replanAll();
  console.log("removed", r.changes, "demo listings");
} else {
  const paused = require("../src/settings").getSettings().paused;
  if (!paused) { console.error("Posting is NOT paused. Pause it in the dashboard first, or these fake posts will go to your real channels."); process.exit(1); }
  const N = 100;
  for (let i = 1; i <= N; i++) {
    const l = upsertListing({
      postType: 1 + (i % 4), postTypeSlug: "product", publicId: "ovf-" + i, sellerId: "seller-" + (i <= 40 ? 1 : (i % 7) + 2), status: 1,
      updatedAt: new Date(Date.now() - i * 60000).toISOString(), title: "Overflow demo listing " + i,
      url: "https://shop.example/product/ovf-" + i + "/x", imageUrl: "https://picsum.photos/seed/" + i + "/600/400", summary: "Demo listing for the calendar.", businessName: "Demo Co",
    });
    sch.enqueueForListing(l.id);
  }
  sch.replanAll();
  console.log("queued", N, "demo listings. Undo with: node scripts/seed-overflow.js clear");
}
