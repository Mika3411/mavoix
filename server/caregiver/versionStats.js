const { createHash, randomBytes } = require("crypto");

// Anonymous count of the links still using an old app (one that sends the raw
// key) and of those already updated (they send the proof). It tells when every
// caregiver app is up to date, so CAREGIVER_SEALED_WRITES can be turned on
// without anyone seeing unreadable messages.
//
// Nothing personal is kept: no name, no text, no key, no IP. A link is only
// remembered as a salted hash of its channel, in memory, for 8 days; the salt
// changes at every restart. Each day's totals are also written to the server
// log so they survive a restart.

const KEEP_DAYS = 8;
const WINDOW_DAYS = 7;
const MAX_LINKS_PER_BUCKET = 5000;
const MODES = ["oldVersion", "newVersion", "noKey"];
const salt = randomBytes(16);
const startedAt = new Date().toISOString();
const days = new Map();
let loggedDay = "";

function dayOf(date) {
  return date.toISOString().slice(0, 10);
}

/** Which kind of app made the request, from its User-Agent only. */
function appKindOf(userAgent) {
  const ua = String(userAgent || "");
  if (!ua.trim()) return "windows";
  if (/Dalvik|okhttp/i.test(ua)) return "aidantAndroid";
  if (/CFNetwork|Darwin/i.test(ua)) return "aidantIphone";
  if (/; wv\)/.test(ua)) return "maVoixAndroid";
  if (/Mozilla/i.test(ua)) return "web";
  return "autre";
}

function linkId(channel) {
  return createHash("sha256").update(salt).update(String(channel)).digest("base64url").slice(0, 16);
}

function emptyDay() {
  const day = {};
  for (const mode of MODES) day[mode] = new Map();
  return day;
}

function summarize(dayEntries) {
  const result = {};
  for (const mode of MODES) {
    const links = new Set();
    const byApp = {};
    for (const day of dayEntries) {
      for (const [app, set] of day[mode]) {
        if (!byApp[app]) byApp[app] = new Set();
        for (const id of set) {
          links.add(id);
          byApp[app].add(id);
        }
      }
    }
    result[mode] = {
      links: links.size,
      byApp: Object.fromEntries(Object.entries(byApp).map(([app, set]) => [app, set.size])),
    };
  }
  return result;
}

function logLine(day, summary) {
  const part = (mode, label) => {
    const apps = Object.entries(summary[mode].byApp).map(([app, n]) => `${app} ${n}`).join(", ");
    return `${label}=${summary[mode].links}${apps ? ` (${apps})` : ""}`;
  };
  return `[chiffrement-versions] ${day} ${part("oldVersion", "ancienne")} ${part("newVersion", "nouvelle")} ${part("noKey", "sansCle")}`;
}

function prune(today) {
  const oldest = new Date(`${today}T00:00:00Z`);
  oldest.setUTCDate(oldest.getUTCDate() - (KEEP_DAYS - 1));
  const limit = dayOf(oldest);
  for (const key of days.keys()) if (key < limit) days.delete(key);
}

/** Records one request; mode is "oldVersion", "newVersion" or "noKey". */
function recordCaregiverAccess({ channel, mode, userAgent, now = new Date() }) {
  if (!channel || !MODES.includes(mode)) return;
  const today = dayOf(now);
  if (loggedDay && loggedDay !== today && days.has(loggedDay)) {
    console.log(logLine(loggedDay, summarize([days.get(loggedDay)])));
  }
  loggedDay = today;
  if (!days.has(today)) {
    days.set(today, emptyDay());
    prune(today);
  }
  const bucket = days.get(today)[mode];
  const app = appKindOf(userAgent);
  if (!bucket.has(app)) bucket.set(app, new Set());
  const set = bucket.get(app);
  if (set.size < MAX_LINKS_PER_BUCKET) set.add(linkId(channel));
}

/** Totals for the last 7 days and for each kept day; numbers only. */
function getCaregiverVersionStats(now = new Date()) {
  const today = dayOf(now);
  const first = new Date(`${today}T00:00:00Z`);
  first.setUTCDate(first.getUTCDate() - (WINDOW_DAYS - 1));
  const windowStart = dayOf(first);
  const keys = [...days.keys()].sort();
  return {
    countingSince: startedAt,
    lastDays: WINDOW_DAYS,
    total: summarize(keys.filter((key) => key >= windowStart && key <= today).map((key) => days.get(key))),
    days: keys.map((key) => ({ day: key, ...summarize([days.get(key)]) })),
  };
}

function resetCaregiverVersionStats() {
  days.clear();
  loggedDay = "";
}

module.exports = {
  appKindOf,
  getCaregiverVersionStats,
  recordCaregiverAccess,
  resetCaregiverVersionStats,
};
