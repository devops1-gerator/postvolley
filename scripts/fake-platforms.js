// A pretend Facebook / Instagram / LinkedIn so you can click through the connect and posting flow without real accounts.
//   npm run fake            (listens on http://127.0.0.1:4180)
// Then start the poster pointing at it (e.g. in .env):
//   GRAPH_BASE_URL=http://127.0.0.1:4180  LINKEDIN_API_BASE=http://127.0.0.1:4180  LINKEDIN_AUTH_BASE=http://127.0.0.1:4180
//   PUBLIC_BASE_URL=https://poster.test   MEDIA_ALLOW_PRIVATE=1   META_APP_ID=x META_APP_SECRET=y
// Tokens that work:   Facebook / Instagram login: user-ok     LinkedIn: li-ok
// WhatsApp Channel (Whapi): WHAPI_API_BASE=http://127.0.0.1:4180   token wa-ok works, wa-qr = number not linked, wa-follower = only follows, wa-expired = dead
// Tokens that fail:   anything containing "expired" (dead), "expiring" (3 days left), "noperm" (missing permission)
const { startFake } = require("../test/fakes");
startFake(parseInt(process.env.FAKE_PORT, 10) || 4180).then(({ base, st }) => {
  console.log(`fake platforms running at ${base}`);
  console.log("Test images:", ["ok.webp", "wide.webp", "tall.png", "tiny.webp", "huge.jpg"].map((n) => `${base}/img/${n}`).join("  "));
  setInterval(() => { st.calls.length = Math.min(st.calls.length, 500); }, 60000).unref();
});
