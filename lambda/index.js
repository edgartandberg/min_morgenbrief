// Morning Briefing – Alexa skill
// Your bus on office days (Entur), the weather from MET Norway (yr.no's forecast),
// and the top stories from NRK, The Washington Post and ESPN.
// Everything is fetched live when you ask: no AI model and no API keys.
// Runs as a Lambda in your own AWS account (eu-west-1), which also translates NRK with Amazon Translate.

const Alexa = require('ask-sdk-core');
const news = require('./news');
const weather = require('./weather');
const bus = require('./bus');

// ===================== CONFIG =====================
// The settings in CAPITALS marked "env" can be set in the Lambda console under
// Configuration → Environment variables, so you never need to edit this file.
// Weather location (4 decimals is plenty; MET refuses more). Central Trondheim:
const PLACE = {
  name: process.env.WEATHER_PLACE || 'Trondheim',        // env WEATHER_PLACE
  lat: Number(process.env.WEATHER_LAT || 63.4305),       // env WEATHER_LAT
  lon: Number(process.env.WEATHER_LON || 10.3951),       // env WEATHER_LON
};

// Your email or website. MET Norway requires a contact in every weather request.
const CONTACT_EMAIL = process.env.CONTACT_EMAIL || '';   // env CONTACT_EMAIL, e.g. you@example.com
const USER_AGENT = `morning-briefing-alexa/1.0${CONTACT_EMAIL ? ` ${CONTACT_EMAIL}` : ''}`;

// Office days: on these days, before ARRIVE_BY, the briefing starts with your bus.
// days: 0 = Sunday, 1 = Monday, … 6 = Saturday.
// from / to: Entur stop IDs. Find them with:  node find-stop.js "Pirbadet"
//   from: your home stop (the same ID as "home" in the AtB skill)
//   to:   the stop by the office
// walkMinutes: from the bus stop to your desk; the bus must arrive this much before ARRIVE_BY.
const COMMUTE = {
  days: [1, 3],
  line: '28',
  from: process.env.HOME_STOP || 'NSR:StopPlace:60447',  // env HOME_STOP
  to: process.env.OFFICE_STOP || 'NSR:StopPlace:41586',  // env OFFICE_STOP; default: Pirbadet
  arriveBy: '09:00',
  walkMinutes: 5,
};
// Entur asks every app to identify itself: "<company>-<app>"
const ENTUR_CLIENT_NAME = 'edgar-morningbriefing';

// News: feeds, how many stories from each, and what you care about
const NEWS = {
  feeds: [
    { source: 'NRK', language: 'no', url: 'https://www.nrk.no/toppsaker.rss', candidates: 8 },
    { source: 'The Washington Post', language: 'en', url: 'https://www.washingtonpost.com/arcio/rss/', candidates: 8 },
    { source: 'The Washington Post', language: 'en', url: 'https://feeds.washingtonpost.com/rss/world', candidates: 4 },
    { source: 'ESPN', language: 'en', url: 'https://www.espn.com/espn/rss/news', candidates: 6 },
  ],
  mix: { NRK: 2, 'The Washington Post': 2, ESPN: 1 }, // the main briefing
  extraStories: 3,                                     // kept for "more news"
  interests: ['Trondheim', 'Norway', 'Premier League', 'Champions League', 'NBA'],
  avoid: ['fantasy', 'betting', 'horoscope', 'quiz'],
  avoidLinks: ['/opinions/', '/fantasy/', '/live-updates/'],
  maxAgeHours: 24,
  halfLifeHours: 8,
  // NRK is translated with Amazon Translate in your AWS account (see README)
  feedTimeoutMs: 2500,
  translateTimeoutMs: 2000,
  userAgent: USER_AGENT,
};
const BRIEFING_COUNT = 5; // stories in the full briefing
const MORE_COUNT = 3;     // stories per "more news"
// ==================================================

const TZ = 'Europe/Oslo';

// ---------- Fetching (each part fails on its own; the rest still plays) ----------

async function safely(name, fn) {
  try { return await fn(); } catch (err) { console.log(`${name} unavailable:`, err.message); return null; }
}

const loadNews = () => safely('News', async () => { const s = await news.getNews(NEWS); return s.length ? s : null; });
const loadWeather = () => safely('Weather', async () => weather.summarize(await weather.fetchForecast({ lat: PLACE.lat, lon: PLACE.lon, userAgent: USER_AGENT, timeoutMs: 3000 })));

async function loadCommute({ onlyThisMorning }) {
  if (!COMMUTE.to) return onlyThisMorning ? null : { missing: true };
  const day = bus.nextOfficeDay(COMMUTE);
  if (!day || (onlyThisMorning && !day.today)) return null;
  const buses = await safely('Bus', () => bus.findBuses(COMMUTE, day, { clientName: ENTUR_CLIENT_NAME }));
  return buses ? { day, buses } : { error: true };
}

// ---------- Speech ----------

const esc = (s) => String(s).replace(/&/g, 'and').replace(/</g, ' ').replace(/>/g, ' ');
const pause = (ms) => `<break time="${ms}ms"/>`;

function greeting(now = Date.now()) {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));
  return h < 5 ? 'Hello.' : h < 12 ? 'Good morning.' : h < 18 ? 'Good afternoon.' : 'Good evening.';
}

function commuteSpeech(c) {
  if (!c) return null;
  if (c.missing) return 'Your office bus stop isn\'t set up yet. Add the stop ID in the skill\'s config.';
  if (c.error) return 'I couldn\'t get the bus times from Entur right now.';
  return esc(bus.speak(COMMUTE, c.day, c.buses));
}

const storySpeech = (s, long = false) => `From ${esc(s.source)}: ${esc(long ? s.detail : s.summary)}`;
const storiesSpeech = (list) => list.map((s) => storySpeech(s)).join(` ${pause(700)} `);

// ---------- Session state: stories, which were read, and the last one ----------

function remember(h, stories, readIds) {
  const attrs = h.attributesManager.getSessionAttributes();
  attrs.read = [...new Set([...(attrs.read || []), ...readIds])];
  attrs.stories = stories;
  if (readIds.length) attrs.last = readIds[readIds.length - 1];
  h.attributesManager.setSessionAttributes(attrs);
  return stories.filter((s) => !attrs.read.includes(s.id)).length;
}

async function sessionStories(h) {
  const attrs = h.attributesManager.getSessionAttributes();
  return attrs.stories && attrs.stories.length ? attrs.stories : loadNews();
}

function respond(h, speech, remaining, card) {
  const rb = h.responseBuilder;
  if (card) rb.withSimpleCard(card.title, card.text);
  if (remaining > 0) {
    const prompt = 'Say "more news" for the next stories, "tell me more" about the last one, or "stop".';
    return rb.speak(`${speech} ${pause(500)} ${prompt}`).reprompt(prompt).getResponse();
  }
  return rb.speak(speech).withShouldEndSession(true).getResponse();
}

// A card in the Alexa app with the links to the stories you heard
function linksCard(list) {
  return { title: 'Your briefing', text: list.map((s) => `${s.source}: ${s.headline}\n${s.link}`).join('\n\n') };
}

// ---------- Handlers ----------

const isIntent = (h, ...names) => Alexa.getRequestType(h.requestEnvelope) === 'IntentRequest' && names.includes(Alexa.getIntentName(h.requestEnvelope));

const BriefingHandler = {
  canHandle(h) { return Alexa.getRequestType(h.requestEnvelope) === 'LaunchRequest' || isIntent(h, 'BriefingIntent'); },
  async handle(h) {
    const [commute, wx, stories] = await Promise.all([loadCommute({ onlyThisMorning: true }), loadWeather(), loadNews()]);
    const parts = [greeting()];
    const busLine = commuteSpeech(commute);
    if (busLine) parts.push(busLine);
    parts.push(wx ? weather.speak(wx, PLACE.name) : "I couldn't get the weather right now.");
    if (!stories) {
      parts.push("And I couldn't reach the news sources. Try again in a minute.");
      return h.responseBuilder.speak(parts.join(` ${pause(700)} `)).withShouldEndSession(true).getResponse();
    }
    const first = stories.slice(0, BRIEFING_COUNT);
    const remaining = remember(h, stories, first.map((s) => s.id));
    parts.push("Here's the news.", storiesSpeech(first), "That's your briefing.");
    return respond(h, parts.join(` ${pause(800)} `), remaining, linksCard(first));
  },
};

const CommuteHandler = {
  canHandle(h) { return isIntent(h, 'CommuteIntent'); },
  async handle(h) {
    const c = await loadCommute({ onlyThisMorning: false });
    const speech = commuteSpeech(c) || 'You have no office days set up.';
    return h.responseBuilder.speak(speech).withShouldEndSession(true).getResponse();
  },
};

const WeatherHandler = {
  canHandle(h) { return isIntent(h, 'WeatherIntent'); },
  async handle(h) {
    const wx = await loadWeather();
    return h.responseBuilder.speak(wx ? weather.speak(wx, PLACE.name) : "Sorry, I couldn't get the weather from MET Norway right now.").withShouldEndSession(true).getResponse();
  },
};

const SOURCE_BY_SLOT = { norway: 'NRK', world: 'The Washington Post', sports: 'ESPN' };

function slotSource(h) {
  const slot = Alexa.getSlot(h.requestEnvelope, 'source');
  if (!slot || !slot.value) return null;
  const auth = slot.resolutions && slot.resolutions.resolutionsPerAuthority;
  const match = (auth || []).find((a) => a.status && a.status.code === 'ER_SUCCESS_MATCH');
  return SOURCE_BY_SLOT[match ? match.values[0].value.id : slot.value.toLowerCase()] || null;
}

const NewsHandler = {
  canHandle(h) { return isIntent(h, 'NewsIntent'); },
  async handle(h) {
    const source = slotSource(h);
    const stories = await sessionStories(h);
    if (!stories) return h.responseBuilder.speak("Sorry, I couldn't reach the news sources right now.").withShouldEndSession(true).getResponse();
    const pool = source ? stories.filter((s) => s.source === source) : stories;
    if (!pool.length) {
      const why = source === 'NRK' ? " The translation service may be busy; try again later." : '';
      return h.responseBuilder.speak(`I don't have any stories from ${esc(source)} right now.${why}`).withShouldEndSession(true).getResponse();
    }
    const pick = pool.slice(0, source ? MORE_COUNT : BRIEFING_COUNT);
    return respond(h, storiesSpeech(pick), remember(h, stories, pick.map((s) => s.id)), linksCard(pick));
  },
};

const MoreNewsHandler = {
  canHandle(h) { return isIntent(h, 'MoreNewsIntent', 'AMAZON.NextIntent', 'AMAZON.YesIntent'); },
  async handle(h) {
    const stories = (await sessionStories(h)) || [];
    const read = h.attributesManager.getSessionAttributes().read || [];
    const unread = stories.filter((s) => !read.includes(s.id));
    if (!unread.length) return h.responseBuilder.speak("That's all the news I have for now.").withShouldEndSession(true).getResponse();
    const pick = unread.slice(0, Alexa.getIntentName(h.requestEnvelope) === 'AMAZON.NextIntent' ? 1 : MORE_COUNT);
    return respond(h, storiesSpeech(pick), remember(h, stories, pick.map((s) => s.id)), linksCard(pick));
  },
};

const TellMeMoreHandler = {
  canHandle(h) { return isIntent(h, 'TellMeMoreIntent'); },
  async handle(h) {
    const attrs = h.attributesManager.getSessionAttributes();
    const story = (attrs.stories || []).find((s) => s.id === attrs.last);
    if (!story) return h.responseBuilder.speak('Ask for your briefing first, then say "tell me more" after a story.').reprompt('Say "my briefing".').getResponse();
    await news.translateDetail(story, NEWS);
    h.attributesManager.setSessionAttributes(attrs);
    const remaining = attrs.stories.filter((s) => !(attrs.read || []).includes(s.id)).length;
    const speech = `${storySpeech(story, true)} ${pause(400)} I've put the link to the full story in your Alexa app.`;
    return respond(h, speech, remaining, { title: story.headline, text: `${story.source}\n${story.link}` });
  },
};

const HelpHandler = {
  canHandle(h) { return isIntent(h, 'AMAZON.HelpIntent'); },
  handle(h) {
    const speech = 'I tell you your office bus on Mondays and Wednesdays, the weather, and the top stories from NRK, The Washington Post and ESPN. '
      + 'Say "my briefing", "my bus", "the weather", "sports", "Norwegian news" or "world news". '
      + 'During the news, say "more news", "next", or "tell me more". Weather from MET Norway; bus times from Entur.';
    return h.responseBuilder.speak(speech).reprompt('What would you like?').getResponse();
  },
};

const StopHandler = {
  canHandle(h) { return isIntent(h, 'AMAZON.StopIntent', 'AMAZON.CancelIntent', 'AMAZON.NoIntent', 'AMAZON.PauseIntent'); },
  handle(h) { return h.responseBuilder.speak('Have a good day.').withShouldEndSession(true).getResponse(); },
};

const FallbackHandler = {
  canHandle(h) { return isIntent(h, 'AMAZON.FallbackIntent'); },
  handle(h) { return h.responseBuilder.speak('Sorry, I didn\'t get that. Say "my briefing", "my bus", "the weather", "more news" or "stop".').reprompt('What would you like?').getResponse(); },
};

const SessionEndedHandler = {
  canHandle(h) { return Alexa.getRequestType(h.requestEnvelope) === 'SessionEndedRequest'; },
  handle(h) { return h.responseBuilder.getResponse(); },
};

const ErrorHandler = {
  canHandle() { return true; },
  handle(h, error) {
    console.log('Error:', error && error.stack);
    return h.responseBuilder.speak('Sorry, something went wrong with your briefing. Please try again.').withShouldEndSession(true).getResponse();
  },
};

exports.handler = Alexa.SkillBuilders.custom()
  .addRequestHandlers(BriefingHandler, CommuteHandler, WeatherHandler, NewsHandler, MoreNewsHandler, TellMeMoreHandler, HelpHandler, StopHandler, FallbackHandler, SessionEndedHandler)
  .addErrorHandlers(ErrorHandler)
  .lambda();

exports._config = { PLACE, COMMUTE, NEWS };
