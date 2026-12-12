// Ranks feed items with a fixed, explainable score: prominence in the feed,
// freshness, your interests, duplicates removed. No AI model involved.

const STOP = new Set('a an the and or of in on at to for from with by is are was were be as it its this that og i på en et er til av for med som den det de har vil'.split(' '));

function words(s) {
  return (s || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
}

function similarity(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size);
}

const containsPhrase = (text, phrase) => new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

// items: [{ source, title, description, link, published, position }]
function score(item, cfg, now) {
  const text = `${item.title} ${item.description}`;
  if ((cfg.avoid || []).some((p) => containsPhrase(text, p))) return -1;
  if ((cfg.avoidLinks || []).some((p) => (item.link || '').includes(p))) return -1;
  const ageH = item.published ? Math.max(0, (now - item.published) / 3600000) : 6; // undated: treat as 6 hours old
  if (ageH > (cfg.maxAgeHours || 24)) return -1;
  const prominence = 1 / (1 + 0.15 * item.position);
  const freshness = Math.pow(0.5, ageH / (cfg.halfLifeHours || 8));
  const interest = Math.min(3, (cfg.interests || []).filter((p) => containsPhrase(text, p)).length) * 0.25;
  return prominence * freshness + interest;
}

// Returns candidates sorted by score, duplicates removed, per-feed quotas applied
function rank(itemsByFeed, cfg, now = Date.now()) {
  const scored = [];
  itemsByFeed.forEach(({ feed, items }) => {
    items
      .map((it) => ({ ...it, source: feed.source, language: feed.language, score: score(it, cfg, now) }))
      .filter((it) => it.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, feed.candidates || 8)
      .forEach((it) => scored.push(it));
  });
  scored.sort((a, b) => b.score - a.score);

  const kept = [];
  for (const it of scored) {
    const dupe = kept.find((k) => (k.link && k.link === it.link) || similarity(k.title, it.title) >= 0.6);
    if (!dupe) kept.push(it);
  }
  return kept.map((it, i) => ({ ...it, id: `c${i + 1}` }));
}

module.exports = { rank, score, similarity, words };
