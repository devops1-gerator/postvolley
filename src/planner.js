// Auto scheduler brain. Pure functions only (no DB), so every rule can be unit tested.
//
// For one channel it answers: "given the cap, gap, posting hours, what was already sent today and the
// jobs waiting, at what time should each job go out?"  Extra jobs that don't fit today roll to
// tomorrow, then the day after, and so on (40 published with a cap of 30 = 30 today, 10 tomorrow).
//
// Slots sit on a fixed grid so the plan doesn't jitter: each day the posting hours are cut into slots
// spaced max(minGap, hoursOpen / cap) apart. A 09:00-21:00 window with cap 30 gives a slot every 24 min.
const { parseWindow, zonedToUtc, addDaysStr, localDay } = require("./time");

const GRACE_MS = 90 * 1000; // a slot that just passed is still usable (dispatcher ticks every 30 s)
const GAP_TOL_MS = 60 * 1000; // sends are up to one tick late, so don't treat that as breaking the gap
const DAY_MIN = 1440;

/** Slot times (ms, ascending) for one local day. */
function daySlots({ day, tz, windows, cap, gapMin }) {
  if (!(cap > 0)) return [];
  let segs = [];
  const list = windows && windows.length ? windows : ["00:00-24:00"];
  for (const w of list) {
    const p = parseWindow(w);
    if (!p) continue;
    const [s, e] = p;
    if (s <= e) segs.push([s, e]);
    else segs.push([s, DAY_MIN], [0, e]); // window that wraps midnight, both halves belong to this local day
  }
  segs = segs.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const total = segs.reduce((n, [s, e]) => n + (e - s), 0);
  if (!total) return [];
  const step = Math.max(gapMin || 0, Math.floor(total / cap), 1);
  const out = [];
  let prev = -Infinity;
  for (const [s, e] of segs) {
    for (let t = s; t < e; t += step) {
      const at = zonedToUtc(day, t, tz).getTime();
      if (at - prev < (gapMin || 0) * 60000 - 1000) continue; // two adjacent windows must still respect the gap
      out.push(at);
      prev = at;
    }
  }
  return out;
}

/**
 * Priority order. Sellers take turns (round robin) so one seller with 40 listings can't fill the day, and
 * inside one seller the newest listing goes first. A job's rank = posts that seller already got today on this
 * channel + its place in the seller's own line, so the rotation stays fair when the plan is recalculated
 * after every post. Ties go to whoever has waited longest.
 */
function orderJobs(jobs, sentBySeller = {}) {
  const bySeller = new Map();
  for (const j of jobs) {
    const k = j.sellerId ?? `job-${j.id}`;
    if (!bySeller.has(k)) bySeller.set(k, []);
    bySeller.get(k).push(j);
  }
  const ranked = [];
  for (const [seller, list] of bySeller) {
    list.sort((a, b) => (b.listingUpdatedAt || "").localeCompare(a.listingUpdatedAt || "") || b.id - a.id);
    const waitingSince = list.reduce((m, j) => (j.createdAt < m ? j.createdAt : m), "9999");
    list.forEach((job, i) => ranked.push({ job, rank: (sentBySeller[seller] || 0) + i, waitingSince, i }));
  }
  ranked.sort((a, b) => a.rank - b.rank || a.waitingSince.localeCompare(b.waitingSince) || a.i - b.i);
  return ranked.map((r) => r.job);
}

/**
 * @param {object} a
 * @param {number} a.now           ms
 * @param {string} a.tz
 * @param {{cap:number,gapMin:number,windows:string[]}} a.channel
 * @param {number[]} a.sentTimes   ms, posts already sent (only today's count against today's cap)
 * @param {Object<string,number>} [a.sentBySeller]  posts each seller already got today on this channel (keeps the rotation fair)
 * @param {{id:number,at:number}[]} a.pinned  admin-chosen times, never moved, they use up cap
 * @param {{id:number,sellerId:string,createdAt:string,listingUpdatedAt:string,notBefore:number}[]} a.jobs
 * @param {number} [a.horizonDays=30]
 * @returns {{plans: Map<number, number|null>}}  jobId -> planned time (ms) or null if nothing free inside the horizon
 */
function planChannel({ now, tz, channel, sentTimes = [], sentBySeller = {}, pinned = [], jobs, horizonDays = 30 }) {
  const { cap, gapMin = 0, windows = [] } = channel;
  const today = localDay(new Date(now), tz);
  const gapMs = gapMin * 60000;

  const used = new Map(); // day -> posts already using up cap (sent + pinned)
  const bump = (ms) => { const d = localDay(new Date(ms), tz); used.set(d, (used.get(d) || 0) + 1); };
  sentTimes.forEach(bump);
  pinned.forEach((p) => bump(p.at));
  const externals = [...sentTimes, ...pinned.map((p) => p.at)]; // times a new slot must keep its distance from

  const slots = [];
  for (let i = 0; i < horizonDays; i++) {
    const day = addDaysStr(today, i);
    const left = Math.max(0, cap - (used.get(day) || 0));
    if (!left) continue;
    for (const at of daySlots({ day, tz, windows, cap, gapMin })) slots.push({ at, day });
  }
  // per-day remaining capacity (mutable)
  const capLeft = new Map();
  for (const s of slots) if (!capLeft.has(s.day)) capLeft.set(s.day, Math.max(0, cap - (used.get(s.day) || 0)));

  const free = slots.filter((s) => !externals.some((e) => Math.abs(s.at - e) < gapMs - GAP_TOL_MS));
  const taken = new Set();
  const plans = new Map();

  for (const job of orderJobs(jobs, sentBySeller)) {
    const from = Math.max(job.notBefore || 0, now - GRACE_MS);
    // first slot at/after `from` (binary search, `free` is ascending)
    let lo = 0, hi = free.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (free[mid].at < from) lo = mid + 1; else hi = mid; }
    let pick = null;
    for (let i = lo; i < free.length; i++) {
      if (taken.has(i) || capLeft.get(free[i].day) <= 0) continue;
      pick = i; break;
    }
    if (pick === null) { plans.set(job.id, null); continue; }
    taken.add(pick);
    capLeft.set(free[pick].day, capLeft.get(free[pick].day) - 1);
    plans.set(job.id, free[pick].at);
  }
  return { plans };
}

module.exports = { planChannel, daySlots, orderJobs, GRACE_MS, GAP_TOL_MS };
