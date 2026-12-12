// News: fetch the feeds, rank, pick the mix, translate NRK (Amazon Translate). No AI model.

const rss = require('./rss');
const translate = require('./translate');
const { rank, similarity } = require('./rank');

let cache = null; // { at, key, stories } – feeds are re-read at most every 10 minutes

const words = (s) => (s || '').split(/\s+/).filter(Boolean);
function trimWords(s, n) {
  const w = words(s);
  return w.length > n ? `${w.slice(0, n).join(' ')}…` : s;
}

// The first sentence or two of the feed text, up to maxWords
function lede(text, maxWords) {
  const sentences = (text || '').match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [];
  let out = '';
  for (const s of sentences) {
    if (words(out + s).length > maxWords) break;
    out += s;
  }
  return (out || trimWords(text, maxWords)).trim();
}

// Spoken text: the headline, then the feed's own summary when it adds something
function spoken(title, description, maxWords) {
  const t = title.replace(/[.!?]?$/, '.');
  if (!description || similarity(title, description) >= 0.6) return t;
  return trimWords(`${t} ${lede(description, maxWords)}`, maxWords + 15);
}

function toStory(c) {
  return {
    id: (c.link || c.title).slice(-60),
    source: c.source,
    language: c.language,
    headline: c.title,
    summary: spoken(c.title, c.description, 35),
    detail: spoken(c.title, c.description, 90),
    link: c.link,
  };
}

// Pick the briefing: the mix first (e.g. 2 NRK, 2 WaPo, 1 ESPN) in score order, then extras
function pick(candidates, cfg) {
  const chosen = [];
  for (const [source, n] of Object.entries(cfg.mix)) chosen.push(...candidates.filter((c) => c.source === source).slice(0, n));
  chosen.sort((a, b) => b.score - a.score);
  const extras = candidates.filter((c) => !chosen.includes(c)).slice(0, cfg.extraStories);
  return [...chosen, ...extras];
}

// Translate only the short text up front (about 250 characters a story);
// the longer one is translated later, only if you say "tell me more".
async function translateNorwegian(stories, cfg) {
  await Promise.all(stories.map(async (s) => {
    if (s.language === 'en') return;
    try {
      s.summary = await translate.toEnglish(s.summary, { from: s.language, timeoutMs: cfg.translateTimeoutMs });
      s.headline = s.summary.split(/(?<=[.!?])\s/)[0];
      s.original = s.language; // detail is still Norwegian: see translateDetail
    } catch (err) {
      console.log(`Leaving out "${s.headline}": ${err.message}`);
      s.dropped = true;
    }
  }));
  return stories.filter((s) => !s.dropped);
}

// "tell me more" on an NRK story: translate its longer text now
async function translateDetail(story, cfg) {
  if (!story.original) return story.detail;
  try {
    story.detail = await translate.toEnglish(story.detail, { from: story.original, timeoutMs: cfg.translateTimeoutMs });
  } catch (err) {
    console.log('Detail translation failed:', err.message);
    story.detail = story.summary;
  }
  delete story.original;
  return story.detail;
}

// cfg: { feeds, mix, extraStories, interests, avoid, maxAgeHours, halfLifeHours,
//        feedTimeoutMs, translateTimeoutMs, userAgent }
async function getNews(cfg, now = Date.now()) {
  if (cache && now - cache.at < 10 * 60000) return cache.stories;

  const results = await Promise.allSettled(cfg.feeds.map((f) => rss.fetchFeed(f.url, { timeoutMs: cfg.feedTimeoutMs, userAgent: cfg.userAgent })));
  const fetched = results.map((r, i) => {
    if (r.status !== 'fulfilled') console.log(`Feed failed (${cfg.feeds[i].url}): ${r.reason.message}`);
    return { feed: cfg.feeds[i], items: r.status === 'fulfilled' ? r.value : [] };
  });
  const candidates = rank(fetched, cfg, now);
  let stories = pick(candidates, cfg).map(toStory);
  stories = await translateNorwegian(stories, cfg);

  // If NRK had to be left out, top the briefing up with the next English stories
  const wanted = Object.values(cfg.mix).reduce((a, b) => a + b, 0) + cfg.extraStories;
  if (stories.length < wanted) {
    const have = new Set(stories.map((s) => s.id));
    candidates.filter((c) => c.language === 'en').map(toStory).filter((s) => !have.has(s.id))
      .slice(0, wanted - stories.length).forEach((s) => stories.push(s));
  }
  if (stories.length) cache = { at: now, stories };
  return stories;
}

module.exports = { getNews, translateDetail, pick, spoken, lede, _resetCache: () => { cache = null; } };
