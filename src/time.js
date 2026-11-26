// Local-time helpers (default Asia/Kolkata) using Intl only.
function parts(date, tz) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const o = Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]));
  return { day: `${o.year}-${o.month}-${o.day}`, minutes: parseInt(o.hour, 10) * 60 + parseInt(o.minute, 10) };
}

// "09:00-12:30" -> [540, 750]
function parseWindow(w) {
  const m = String(w).match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return [parseInt(m[1], 10) * 60 + parseInt(m[2], 10), parseInt(m[3], 10) * 60 + parseInt(m[4], 10)];
}

// windows: array of "HH:MM-HH:MM"; empty = always open. A window with end < start wraps midnight.
function inWindows(date, tz, windows) {
  if (!windows || windows.length === 0) return true;
  const { minutes } = parts(date, tz);
  return windows.some((w) => {
    const p = parseWindow(w);
    if (!p) return false;
    const [s, e] = p;
    return s <= e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
  });
}

// Start of the local day containing `date`, as a UTC ISO string (for "sent today" counts).
function startOfLocalDayIso(date, tz) {
  const { day } = parts(date, tz);
  // Offset of tz at `date`: compare the local wall clock to UTC.
  const { minutes } = parts(date, tz);
  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  let diff = minutes - utcMinutes; // may wrap across a day
  if (diff > 12 * 60) diff -= 24 * 60;
  if (diff < -12 * 60) diff += 24 * 60;
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - diff * 60000).toISOString();
}

// Offset (ms) of `tz` from UTC at the given instant.
function tzOffsetMs(date, tz) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const o = Object.fromEntries(f.formatToParts(date).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

// Wall-clock `minutes` after midnight on local day "YYYY-MM-DD" -> real instant (handles DST).
function zonedToUtc(dayStr, minutes, tz) {
  const [y, m, d] = dayStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const off = tzOffsetMs(new Date(guess), tz);
  let t = guess - off;
  const off2 = tzOffsetMs(new Date(t), tz);
  if (off2 !== off) t = guess - off2;
  return new Date(t);
}

function addDaysStr(dayStr, n) {
  const [y, m, d] = dayStr.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
}

const localDay = (date, tz) => parts(date, tz).day;

module.exports = { parts, parseWindow, inWindows, startOfLocalDayIso, tzOffsetMs, zonedToUtc, addDaysStr, localDay };
