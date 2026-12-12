// Minimal RSS 2.0 / Atom reader. Feeds are simple enough that a regex parser is
// sturdier here than a dependency: it ignores anything it doesn't understand.

const http = require('./http');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENTITIES ? ENTITIES[n.toLowerCase()] : m));
}

// Text of the first <tag>…</tag> in xml: CDATA unwrapped, entities decoded, HTML tags removed
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  let s = m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = decode(s);                      // entity-encoded HTML becomes real tags…
  s = s.replace(/<[^>]+>/g, ' ');     // …which are then stripped
  s = decode(s);                      // double-encoded entities (&amp;amp;)
  s = s.replace(/\s+/g, ' ').trim();
  return s === 'null' || s === 'undefined' ? '' : s; // ESPN sometimes sends the word "null"
}

function atomLink(xml) {
  const m = xml.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || xml.match(/<link[^>]*href=["']([^"']+)["']/i);
  return m ? decode(m[1]) : '';
}

// Parse a feed into [{ title, description, link, published (ms or null), position }]
function parse(xml) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  return blocks.map((b, position) => {
    const date = tag(b, 'pubDate') || tag(b, 'dc:date') || tag(b, 'published') || tag(b, 'updated');
    const ms = date ? Date.parse(date) : NaN;
    return {
      title: tag(b, 'title'),
      description: tag(b, 'description') || tag(b, 'summary') || tag(b, 'content'),
      link: tag(b, 'link') || atomLink(b) || tag(b, 'guid'),
      published: Number.isFinite(ms) ? ms : null,
      position,
    };
  }).filter((i) => i.title);
}

async function fetchFeed(url, { timeoutMs = 5000, userAgent = 'morning-briefing/1.0' } = {}) {
  const res = await http.get(url, { timeoutMs, headers: { 'User-Agent': userAgent, Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} from ${url}`);
  return parse(res.body);
}

module.exports = { parse, fetchFeed, decode };
