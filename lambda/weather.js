// Weather from MET Norway's Locationforecast 2.0 (the forecast yr.no shows).
// Terms: https://docs.api.met.no/doc/TermsOfService
//  - identify the app with a User-Agent that includes a contact (website or email)
//  - at most 4 decimals in coordinates
//  - cache until "Expires", then re-ask with If-Modified-Since
// Data: CC BY 4.0, MET Norway.

const http = require('./http');

const TZ = 'Europe/Oslo';
const MET_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';

// One cache per warm Lambda container: { key, expires, lastModified, data }
let cache = null;

async function fetchForecast({ lat, lon, userAgent, timeoutMs = 3000 }) {
  const la = Number(lat).toFixed(4), lo = Number(lon).toFixed(4);
  const key = `${la},${lo}`;
  if (cache && cache.key === key && Date.now() < cache.expires) return cache.data;

  const headers = { 'User-Agent': userAgent };
  if (cache && cache.key === key && cache.lastModified) headers['If-Modified-Since'] = cache.lastModified;
  const res = await http.get(`${MET_URL}?lat=${la}&lon=${lo}`, { headers, timeoutMs });

  if (res.status === 304 && cache) {
    cache.expires = Date.parse(res.headers.expires) || Date.now() + 10 * 60000;
    return cache.data;
  }
  if (res.status !== 200 && res.status !== 203) throw new Error(`MET HTTP ${res.status}`);
  const data = JSON.parse(res.body);
  cache = {
    key,
    data,
    expires: Date.parse(res.headers.expires) || Date.now() + 10 * 60000,
    lastModified: res.headers['last-modified'] || null,
  };
  return data;
}

// ---------- Turning numbers into words ----------

// MET symbol codes, e.g. "lightsnowshowers_day" → "light snow showers"
function describeSymbol(code) {
  if (!code) return '';
  const base = code.split('_')[0];
  const fixed = { clearsky: 'clear skies', fair: 'mostly clear skies', partlycloudy: 'partly cloudy', cloudy: 'cloudy', fog: 'fog' };
  if (fixed[base]) return fixed[base];
  const m = base.match(/^(lights?|heavy)?(rain|sleet|snow)(showers)?(andthunder)?$/);
  if (!m) return base;
  const intensity = m[1] ? (m[1].startsWith('light') ? 'light ' : 'heavy ') : '';
  return `${intensity}${m[2]}${m[3] ? ' showers' : ''}${m[4] ? ' and thunder' : ''}`;
}

const isWet = (code) => /rain|sleet|snow/.test(code || '');

// "it's 4 degrees" + "and cloudy" / "with light snow"
function skyPhrase(code) {
  const words = describeSymbol(code);
  if (!words) return '';
  return isWet(code) || /skies|fog/.test(words) ? `with ${words}` : `and ${words}`;
}

function degrees(t) {
  const n = Math.round(t);
  const word = Math.abs(n) === 1 ? 'degree' : 'degrees';
  return n < 0 ? `minus ${-n} ${word}` : `${n} ${word}`;
}
const temp = (t) => { const n = Math.round(t); return n < 0 ? `minus ${-n}` : `${n}`; };

const osloDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms));
const osloHour = (ms) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(ms)));
function spokenHour(ms) {
  const h = osloHour(ms);
  if (h === 0) return 'midnight';
  if (h === 12) return 'noon';
  return h < 12 ? `${h} AM` : `${h - 12} PM`;
}

// Build the facts the skill reads out. Pure function of the forecast and "now".
function summarize(forecast, now = Date.now()) {
  const series = (forecast.properties && forecast.properties.timeseries || [])
    .map((t) => ({ ...t, ms: Date.parse(t.time) }))
    .filter((t) => t.data && t.data.instant);
  if (!series.length) throw new Error('empty forecast');

  // Current hour: the last entry that has started, or the first one
  const current = [...series].reverse().find((t) => t.ms <= now) || series[0];
  const later = series.filter((t) => t.ms > current.ms);
  const today = osloDate(now);
  const tomorrow = osloDate(now + 24 * 3600000);
  const next12 = later.filter((t) => t.ms <= now + 12 * 3600000);

  const nowTemp = current.data.instant.details.air_temperature;
  const nowSymbol = (current.data.next_1_hours || current.data.next_6_hours || {}).summary?.symbol_code;

  const restOfToday = later.filter((t) => osloDate(t.ms) === today);
  const todayTemps = restOfToday.map((t) => t.data.instant.details.air_temperature);
  const high = todayTemps.length ? Math.max(...todayTemps) : null;
  const low = todayTemps.length ? Math.min(...todayTemps) : null;

  // First hour in the next 12 with real precipitation
  const wet = next12.find((t) => t.data.next_1_hours && t.data.next_1_hours.details
    && t.data.next_1_hours.details.precipitation_amount >= 0.2 && isWet(t.data.next_1_hours.summary.symbol_code));
  const wetNow = current.data.next_1_hours && current.data.next_1_hours.details
    && current.data.next_1_hours.details.precipitation_amount >= 0.2;

  const winds = [current, ...next12].map((t) => t.data.instant.details.wind_speed || 0);
  const maxWind = Math.max(...winds);

  const tmr = series.filter((t) => osloDate(t.ms) === tomorrow);
  let tomorrowFacts = null;
  if (tmr.length) {
    const temps = tmr.map((t) => t.data.instant.details.air_temperature);
    const noon = tmr.reduce((best, t) => (Math.abs(osloHour(t.ms) - 12) < Math.abs(osloHour(best.ms) - 12) ? t : best));
    const sym = (noon.data.next_6_hours || noon.data.next_12_hours || noon.data.next_1_hours || {}).summary?.symbol_code;
    tomorrowFacts = { low: Math.min(...temps), high: Math.max(...temps), symbol: sym };
  }

  return { nowTemp, nowSymbol, high, low, wet: wetNow ? null : wet ? { ms: wet.ms, symbol: wet.data.next_1_hours.summary.symbol_code } : null, maxWind, tomorrow: tomorrowFacts };
}

// Sentences for Alexa. place: e.g. "Oslo"
function speak(facts, place, { tomorrow = true } = {}) {
  const parts = [];
  parts.push(`In ${place} it's ${degrees(facts.nowTemp)} ${skyPhrase(facts.nowSymbol)}.`.replace(' .', '.'));

  if (facts.high !== null && facts.high >= facts.nowTemp + 1.5) parts.push(`It'll reach ${temp(facts.high)} later today.`);
  else if (facts.low !== null && facts.low <= facts.nowTemp - 1.5) parts.push(`It'll drop to ${temp(facts.low)} later today.`);

  if (facts.wet) parts.push(`Expect ${describeSymbol(facts.wet.symbol)} from around ${spokenHour(facts.wet.ms)}.`);
  else if (!isWet(facts.nowSymbol)) parts.push('It looks dry for the next 12 hours.');

  if (facts.maxWind >= 8) parts.push(`It'll be windy, up to ${Math.round(facts.maxWind)} metres per second.`);

  if (tomorrow && facts.tomorrow) {
    const t = facts.tomorrow;
    const sky = describeSymbol(t.symbol);
    const range = Math.round(t.low) === Math.round(t.high) ? `around ${degrees(t.low)}` : `${temp(t.low)} to ${degrees(t.high)}`;
    parts.push(`Tomorrow: ${range}${sky ? `, ${sky}` : ''}.`);
  }
  return parts.join(' ');
}

module.exports = { fetchForecast, summarize, speak, describeSymbol, _resetCache: () => { cache = null; } };
