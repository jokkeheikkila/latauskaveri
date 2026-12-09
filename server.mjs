import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const PORT = Number(process.env.PORT) || 3000;
const DIST_DIR = path.resolve(process.cwd(), 'dist', 'client');
const SPOT_CACHE_TTL_MS = 15 * 60 * 1000;
const FALLBACK_CACHE_TTL_MS = 2 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

let cachedSpot = null;
let inflightSpot = null;

function buildFallbackPrices() {
  const prices = [];
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (let i = 0; i < 48; i++) {
    const t = new Date(startOfToday + i * 3_600_000);
    const h = t.getHours();
    let base = 7.5;
    if (h >= 1 && h <= 5) base = 3.5 + h * 0.3;
    else if (h >= 7 && h <= 10) base = 12.5 + (h - 7) * 0.5;
    else if (h >= 17 && h <= 21) base = 14.0 - (h - 17) * 0.8;
    const withTax = Math.max(0.1, base + Math.sin(i * 0.5) * 1.5);
    prices.push({
      dateTime: t.toISOString(),
      priceWithTaxCents: Number(withTax.toFixed(3)),
      priceNoTaxCents: Number((withTax / 1.255).toFixed(3)),
    });
  }
  return {
    success: true,
    prices,
    isFallback: true,
    warning: 'Pörssisähkö-rajapintaan ei saatu yhteyttä. Käytetään arvioitua tuntihintaa.',
  };
}

async function fetchLiveSpotPrices() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://api.porssisahko.net/v1/latest-prices.json', {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'latauskaveri/2.0 (+https://latauskaveri.johei.fi)',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !Array.isArray(data.prices)) throw new Error('Invalid payload');

    const prices = data.prices
      .filter(
        (p) =>
          p &&
          typeof p.startDate === 'string' &&
          !Number.isNaN(Date.parse(p.startDate)) &&
          typeof p.price === 'number' &&
          Number.isFinite(p.price)
      )
      .map((p) => ({
        dateTime: p.startDate,
        priceWithTaxCents: Number(p.price.toFixed(3)),
        priceNoTaxCents: Number((p.price / 1.255).toFixed(3)),
      }))
      .sort((a, b) => Date.parse(a.dateTime) - Date.parse(b.dateTime));

    if (prices.length === 0) throw new Error('Empty prices');
    return { success: true, prices, isFallback: false };
  } finally {
    clearTimeout(timer);
  }
}

async function getSpotPrices() {
  if (cachedSpot && Date.now() < cachedSpot.expiresAt) return cachedSpot.payload;
  if (!inflightSpot) {
    inflightSpot = fetchLiveSpotPrices()
      .then((payload) => {
        cachedSpot = { payload, expiresAt: Date.now() + SPOT_CACHE_TTL_MS };
        return payload;
      })
      .catch((err) => {
        console.warn('Spot price fetch failed, using fallback:', err?.message || err);
        const payload = buildFallbackPrices();
        cachedSpot = { payload, expiresAt: Date.now() + FALLBACK_CACHE_TTL_MS };
        return payload;
      })
      .finally(() => {
        inflightSpot = null;
      });
  }
  return inflightSpot;
}

function sendJson(res, status, body, cacheControl = 'no-store', headOnly = false) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  });
  res.end(headOnly ? undefined : data);
}

async function serveStatic(res, urlPath, headOnly = false) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(headOnly ? undefined : 'Bad Request');
  }

  const clean = path.normalize(decodedPath === '/' ? '/index.html' : decodedPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.resolve(DIST_DIR, clean.replace(/^[/\\]+/, ''));

  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(headOnly ? undefined : 'Forbidden');
  }

  try {
    const stat = await fs.stat(filePath);
    if (stat.isDirectory()) filePath = path.join(DIST_DIR, 'index.html');
  } catch {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  try {
    const content = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    const isImmutable =
      filePath.startsWith(path.join(DIST_DIR, 'assets') + path.sep) ||
      filePath.startsWith(path.join(DIST_DIR, 'fonts') + path.sep);
    const cache = isImmutable
      ? 'public, max-age=31536000, immutable'
      : ext === '.html' || filePath.endsWith('sw.js') || filePath.endsWith('manifest.json')
        ? 'no-cache'
        : 'public, max-age=3600';

    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache,
    });
    res.end(headOnly ? undefined : content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(headOnly ? undefined : 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Content-Security-Policy', CSP);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method Not Allowed');
  }
  const headOnly = req.method === 'HEAD';

  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(headOnly ? undefined : 'Bad Request');
  }

  try {
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { status: 'ok' }, 'no-store', headOnly);
    }
    if (url.pathname === '/api/spot-prices-today') {
      const payload = await getSpotPrices();
      return sendJson(
        res,
        200,
        payload,
        payload.isFallback ? 'no-store' : 'public, max-age=300',
        headOnly
      );
    }
    return await serveStatic(res, url.pathname, headOnly);
  } catch (err) {
    console.error('Request error:', err?.message || err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end(headOnly ? undefined : 'Internal Server Error');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Latauskaveri listening on http://0.0.0.0:${PORT}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  });
}
