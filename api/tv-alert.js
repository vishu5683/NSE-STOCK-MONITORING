import crypto from 'node:crypto';
import { send, readJson } from './_lib/http.js';
import { bearer, verifyToken, loginRequired } from './_lib/auth.js';
import { originAllowed } from './_lib/origin.js';
import { redis, pipeline, redisConfigured } from './_lib/redis.js';

// TradingView webhook receiver (one function; Vercel Hobby allows 12).
//   POST /api/tv-alert?key=<TV_ALERT_KEY>   called by a TradingView alert, JSON body:
//        { symbol, price, time, interval, note }
//   GET  /api/tv-alert                       signed-in browser, newest alerts first
// TradingView cannot send headers, so the shared key travels in the URL. It must stay out of the front end.
const LIST_KEY = 'tv:alerts';
const MAX_KEPT = 100;

const keyOk = (given) => {
  const want = process.env.TV_ALERT_KEY || '';
  if (want.length < 16 || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
};

const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);

export function parseTvAlert(body, now = Date.now()) {
  if (!body || typeof body !== 'object') return { error: 'BAD_BODY' };
  const symbol = text(body.symbol, 40).replace(/^[A-Z]+:/, '');
  if (!symbol) return { error: 'NO_SYMBOL' };
  const price = Number(body.price);
  return {
    alert: {
      symbol,
      price: Number.isFinite(price) ? price : null,
      interval: text(body.interval, 8),
      note: text(body.note, 200),
      at: new Date(now).toISOString(),
    },
  };
}

async function receive(req, res) {
  const key = new URL(req.url, 'http://x').searchParams.get('key');
  if (!keyOk(key)) return send(res, 401, { error: 'UNAUTHORIZED' });
  if (!redisConfigured()) return send(res, 503, { error: 'REDIS_NOT_CONFIGURED' });
  let body;
  try {
    body = await readJson(req, 2048);
  } catch {
    return send(res, 413, { error: 'BODY_TOO_LARGE' });
  }
  const parsed = parseTvAlert(body);
  if (parsed.error) return send(res, 400, { error: parsed.error });
  try {
    await pipeline([['LPUSH', LIST_KEY, JSON.stringify(parsed.alert)], ['LTRIM', LIST_KEY, 0, MAX_KEPT - 1]]);
  } catch (err) {
    return send(res, 502, { error: 'STORE_FAILED', message: err.message });
  }
  return send(res, 200, { ok: true });
}

async function list(req, res) {
  if (!originAllowed(req)) return send(res, 403, { error: 'FORBIDDEN_ORIGIN' });
  if (loginRequired() && !verifyToken(bearer(req))) return send(res, 401, { error: 'UNAUTHORIZED' });
  if (!redisConfigured()) return send(res, 200, { configured: false, alerts: [] });
  try {
    const rows = await redis('LRANGE', LIST_KEY, 0, MAX_KEPT - 1);
    const alerts = (rows || []).map((r) => {
      try {
        return JSON.parse(r);
      } catch {
        return null;
      }
    }).filter(Boolean);
    return send(res, 200, { configured: true, alerts });
  } catch (err) {
    return send(res, 502, { error: 'LIST_FAILED', message: err.message });
  }
}

export default async function handler(req, res) {
  if (req.method === 'POST') return receive(req, res);
  if (req.method === 'GET') return list(req, res);
  return send(res, 405, { error: 'METHOD_NOT_ALLOWED' });
}
