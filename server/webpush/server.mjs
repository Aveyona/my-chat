// My Chat – doručovanie notifikácií Web Push na serveri (Hetzner, služba webpush v docker compose).
//
// Web (WordPress) notifikáciu sám zašifruje (RFC 8291) a podpíše (VAPID, RFC 8292) – kľúče ostávajú na webe.
// Sem pošle jednu dávku pre všetky zariadenia naraz; služba ich doručí súbežne, odpovie výsledkami prvého pokusu
// (404/410 = odber zanikol, web ho zmaže) a pri dočasnej chybe (429, 5xx, sieť) skúša znova na pozadí.
//
// POST /push/send   hlavička X-API-Key (kľúč HTTP API Centrifugo z .env – CENT_API, ten istý pozná web)
//   { "items": [ { "id": "…", "endpoint": "https://…", "auth": "vapid t=…, k=…", "body": "<base64>", "ttl": 86400, "urgency": "high" } ] }
//   → { "ok": true, "results": [ { "id": "…", "code": 201 } ] }
// GET  /push/health → "ok <verzia>"
// GET  /push/stats  (X-API-Key) → počítadlá od štartu a za posledných 24 h
//
// Bez externých knižníc (Node 22: fetch, AbortSignal.timeout).
import http from 'node:http';

const VERSION = '1.0.0';
const KEY = process.env.CENT_API || '';
const PORT = Number(process.env.PORT || 8093);
const MAX_ITEMS = 1000;
const MAX_BODY = 4 * 1024 * 1024;
const CONCURRENCY = 32;
const RETRY = [5, 30, 120]; // s – opakovanie pri dočasnej chybe
// len známe služby notifikácií (žiadne iné adresy – ochrana pred zneužitím servera)
const HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

const stats = { since: Date.now(), batches: 0, items: 0, ok: 0, gone: 0, fail: 0, retries: 0, hosts: {} };
const hourly = new Map(); // "YYYY-MM-DDTHH" → { ok, gone, fail }

function count(kind, host) {
  stats[kind]++;
  const h = (stats.hosts[host] ||= { ok: 0, gone: 0, fail: 0 });
  if (kind in h) h[kind]++;
  const k = new Date().toISOString().slice(0, 13);
  const b = hourly.get(k) || { ok: 0, gone: 0, fail: 0 };
  b[kind] = (b[kind] || 0) + 1;
  hourly.set(k, b);
  for (const key of hourly.keys()) if (hourly.size > 26) hourly.delete(key); else break;
}

function allowed(ep) {
  try {
    const u = new URL(ep);
    return u.protocol === 'https:' && HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

async function deliver(it) {
  try {
    const r = await fetch(it.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        TTL: String(Math.max(0, Math.min(2419200, Number(it.ttl) || 86400))),
        Urgency: ['very-low', 'low', 'normal', 'high'].includes(it.urgency) ? it.urgency : 'high',
        Authorization: String(it.auth || ''),
      },
      body: Buffer.from(String(it.body || ''), 'base64'),
      signal: AbortSignal.timeout(8000),
    });
    const ra = Number(r.headers.get('retry-after')) || 0;
    await r.arrayBuffer().catch(() => {});
    return { code: r.status, ra };
  } catch {
    return { code: 0, ra: 0 };
  }
}

const transient = (c) => c === 0 || c === 429 || c >= 500;
const host = (ep) => { try { return new URL(ep).hostname.replace(/^.*\.(?=[^.]+\.[^.]+$)/, ''); } catch { return '?'; } };

function result(it, res) {
  const h = host(it.endpoint);
  if (res.code >= 200 && res.code < 300) count('ok', h);
  else if (res.code === 404 || res.code === 410) count('gone', h);
  else if (!transient(res.code)) count('fail', h);
}

function retryLater(it, attempt, ra) {
  if (attempt >= RETRY.length) {
    count('fail', host(it.endpoint));
    return;
  }
  const wait = Math.min(300, Math.max(RETRY[attempt], ra)) * 1000;
  stats.retries++;
  setTimeout(async () => {
    const res = await deliver(it);
    if (transient(res.code)) retryLater(it, attempt + 1, res.ra);
    else result(it, res);
  }, wait).unref();
}

async function batch(items) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const n = i++;
      const it = items[n];
      if (!allowed(it.endpoint)) {
        out[n] = { id: it.id, code: 400 };
        continue;
      }
      const res = await deliver(it);
      out[n] = { id: it.id, code: res.code };
      if (transient(res.code)) retryLater(it, 0, res.ra);
      else result(it, res);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return out;
}

function send(res, code, obj) {
  const s = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': typeof obj === 'string' ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store' });
  res.end(s);
}

http.createServer((req, res) => {
  const path = (req.url || '').split('?')[0];
  if (req.method === 'GET' && path === '/push/health') return send(res, 200, 'ok ' + VERSION);
  if (!KEY || req.headers['x-api-key'] !== KEY) return send(res, 403, { ok: false, error: 'key' });
  if (req.method === 'GET' && path === '/push/stats') {
    const day = { ok: 0, gone: 0, fail: 0 };
    for (const b of hourly.values()) for (const k in day) day[k] += b[k] || 0;
    return send(res, 200, { ok: true, version: VERSION, stats, day });
  }
  if (req.method !== 'POST' || path !== '/push/send') return send(res, 404, { ok: false });
  let size = 0;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) req.destroy();
    else chunks.push(c);
  });
  req.on('end', async () => {
    let items;
    try {
      items = JSON.parse(Buffer.concat(chunks).toString('utf8')).items;
    } catch {
      return send(res, 400, { ok: false, error: 'json' });
    }
    if (!Array.isArray(items) || items.length > MAX_ITEMS) return send(res, 400, { ok: false, error: 'items' });
    stats.batches++;
    stats.items += items.length;
    send(res, 200, { ok: true, results: await batch(items) });
  });
}).listen(PORT, () => console.log('webpush ' + VERSION + ' na porte ' + PORT));
