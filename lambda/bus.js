// Office-day bus: which bus to take to be at the office on time.
// Uses Entur's open Journey Planner (no key; same API as the AtB skill),
// asking for trips that ARRIVE by a deadline, and keeps only direct trips on your line.

const http = require('./http');

const ENTUR_URL = 'https://api.entur.io/journey-planner/v3/graphql';
const TZ = 'Europe/Oslo';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- Oslo time helpers (as in the AtB skill) ----------

function osloParts(ms) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).reduce((o, x) => ((o[x.type] = x.value), o), {});
  return { ...p, weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), ymd: `${p.year}-${p.month}-${p.day}` };
}

function osloOffsetMinutes(ms) {
  const p = osloParts(ms);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60000);
}

// Oslo wall-clock "YYYY-MM-DD" + "HH:MM" → instant (ms)
function osloInstant(ymd, hhmm) {
  const guess = Date.parse(`${ymd}T${hhmm}:00Z`);
  return guess - osloOffsetMinutes(guess) * 60000;
}

const clock = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(ms));

// ---------- Which day ----------

// The next office day whose deadline hasn't passed: today if it qualifies, else the next one
function nextOfficeDay(commute, now = Date.now()) {
  for (let i = 0; i < 8; i++) {
    const p = osloParts(now + i * 86400000);
    if (!commute.days.includes(p.weekday)) continue;
    const deadline = osloInstant(p.ymd, commute.arriveBy);
    if (deadline > now) return { ymd: p.ymd, weekday: p.weekday, deadline, today: i === 0 };
  }
  return null;
}

function isOfficeMorning(commute, now = Date.now()) {
  const d = nextOfficeDay(commute, now);
  return Boolean(d && d.today);
}

// ---------- Entur ----------

function tripQuery({ from, to, arriveAt, count = 6 }) {
  return `{
  trip(
    from: { place: "${from}" }
    to: { place: "${to}" }
    dateTime: "${new Date(arriveAt).toISOString()}"
    arriveBy: true
    numTripPatterns: ${count}
    modes: { accessMode: foot, egressMode: foot, transportModes: [{ transportMode: bus }, { transportMode: tram }] }
  ) {
    tripPatterns {
      legs {
        mode
        aimedStartTime
        expectedStartTime
        expectedEndTime
        realtime
        fromPlace { name }
        toPlace { name }
        line { publicCode }
      }
    }
  }
}`;
}

// Returns { options: [{ leaves, arrives, delayMin, from, to }], latest } sorted by departure,
// only direct trips on the commute's line that arrive in time
async function findBuses(commute, day, { clientName, timeoutMs = 3000 } = {}) {
  const arriveAt = day.deadline - commute.walkMinutes * 60000;
  const json = await http.postJson(ENTUR_URL, { query: tripQuery({ from: commute.from, to: commute.to, arriveAt }) },
    { headers: { 'ET-Client-Name': clientName }, timeoutMs });
  const patterns = (json.data && json.data.trip && json.data.trip.tripPatterns) || [];
  if (!json.data) throw new Error(`Entur: ${JSON.stringify(json.errors || json).slice(0, 200)}`);

  const options = patterns.map((p) => {
    const rides = p.legs.filter((l) => l.mode !== 'foot');
    if (rides.length !== 1 || !rides[0].line || String(rides[0].line.publicCode) !== String(commute.line)) return null;
    const r = rides[0];
    const leaves = Date.parse(r.expectedStartTime), arrives = Date.parse(r.expectedEndTime);
    return { leaves, arrives, delayMin: Math.round((leaves - Date.parse(r.aimedStartTime)) / 60000), realtime: r.realtime, from: r.fromPlace.name, to: r.toPlace.name };
  }).filter((o) => o && o.arrives <= arriveAt);

  // The same departure can come back twice (different walking routes): keep one
  const unique = [...new Map(options.map((o) => [o.leaves, o])).values()].sort((a, b) => a.leaves - b.leaves);
  return unique;
}

// ---------- Speech ----------

function minutesWords(m) {
  if (m <= 0) return 'now';
  if (m === 1) return 'in 1 minute';
  if (m < 60) return `in ${m} minutes`;
  const h = Math.floor(m / 60), r = m % 60;
  return `in ${h} hour${h > 1 ? 's' : ''}${r ? ` and ${r} minutes` : ''}`;
}

// Sentences for the briefing / "when's my bus"
function speak(commute, day, buses, now = Date.now()) {
  const dayName = DAY_NAMES[day.weekday];
  const lead = day.today ? `It's ${dayName}, an office day.` : `Your next office day is ${dayName}.`;
  const upcoming = buses.filter((b) => b.leaves > now + 60000);

  if (!upcoming.length) {
    return `${lead} The last ${commute.line} that gets you to the office by ${commute.arriveBy} has already left.`;
  }
  // The latest bus that still makes it, plus the one before it as a safer choice
  const best = upcoming[upcoming.length - 1];
  const safer = upcoming.length > 1 ? upcoming[upcoming.length - 2] : null;
  let s = `${lead} To be at the office by ${commute.arriveBy}, take the ${commute.line} from ${best.from} at ${clock(best.leaves)}`;
  if (day.today) s += `, ${minutesWords(Math.round((best.leaves - now) / 60000))}`;
  s += `. It reaches ${best.to} at ${clock(best.arrives)}.`;
  if (day.today && best.realtime && best.delayMin >= 2) s += ` It's running ${best.delayMin} minutes late.`;
  if (safer) s += ` The one before leaves at ${clock(safer.leaves)}.`;
  return s;
}

module.exports = { nextOfficeDay, isOfficeMorning, findBuses, speak, tripQuery, osloInstant, clock };
