// Small HTTPS GET helper with a timeout, gzip and redirects. No dependencies.
// Tests replace http.get / http.postJson with fakes, so always call it as http.get(...), never destructure it.

const https = require('https');
const zlib = require('zlib');

function get(url, { headers = {}, timeoutMs = 5000, redirects = 3 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol === 'http:') u.protocol = 'https:'; // every source here serves HTTPS
    const req = https.get(u, { headers: { 'Accept-Encoding': 'gzip', ...headers } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        resolve(get(new URL(res.headers.location, u).toString(), { headers, timeoutMs, redirects: redirects - 1 }));
        return;
      }
      const stream = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      const chunks = [];
      stream.on('data', (c) => chunks.push(c));
      stream.on('error', reject);
      stream.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs} ms: ${u.host}`)));
    req.on('error', reject);
  });
}

// POST a JSON body, parse a JSON answer. Used for Entur's GraphQL API.
function postJson(url, payload, { headers = {}, timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = https.request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...headers },
    }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} from ${new URL(url).host}`));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs} ms: ${new URL(url).host}`)));
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

module.exports = { get, postJson };
