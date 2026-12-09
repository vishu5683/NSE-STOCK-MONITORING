import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TV_ALERT_KEY = 'test-key-0123456789abcdef';
process.env.UPSTASH_REDIS_REST_URL = 'https://fake.upstash.io';
process.env.UPSTASH_REDIS_REST_TOKEN = 'x';
delete process.env.SITE_PASSWORD;

const store = [];
globalThis.fetch = async (url, init) => {
  const cmds = JSON.parse(init.body);
  const run = (c) => {
    if (c[0] === 'LPUSH') store.unshift(c[2]);
    if (c[0] === 'LTRIM') store.length = Math.min(store.length, c[3] + 1);
    if (c[0] === 'LRANGE') return { result: store.slice(0, c[3] + 1) };
    return { result: 1 };
  };
  const out = String(url).endsWith('/pipeline') ? cmds.map(run) : run(cmds);
  return { ok: true, status: 200, json: async () => out };
};

const { default: handler, parseTvAlert, telegramText } = await import('../api/tv-alert.js');

const call = async (method, url, body) => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = JSON.parse(b); } };
  await handler({ method, url, headers: {}, body }, res);
  return res;
};

test('rejects a wrong or missing key', async () => {
  assert.equal((await call('POST', '/api/tv-alert?key=bad', { symbol: 'X' })).statusCode, 401);
  assert.equal((await call('POST', '/api/tv-alert', { symbol: 'X' })).statusCode, 401);
});

test('stores a valid alert and lists it', async () => {
  const r = await call('POST', '/api/tv-alert?key=test-key-0123456789abcdef', { symbol: 'NSE:RELIANCE', price: 1310.5, interval: '15', note: 'TEST alert' });
  assert.equal(r.statusCode, 200);
  const l = await call('GET', '/api/tv-alert');
  assert.equal(l.body.alerts[0].symbol, 'RELIANCE');
  assert.equal(l.body.alerts[0].price, 1310.5);
});

test('rejects an alert with no symbol and cleans text', async () => {
  assert.equal((await call('POST', '/api/tv-alert?key=test-key-0123456789abcdef', { price: 1 })).statusCode, 400);
  assert.equal(parseTvAlert({ symbol: 'A', note: '<b>x</b>' }).alert.note, 'b x /b');
});

test('telegram text is built from cleaned fields', () => {
  const t = telegramText({ symbol: 'RELIANCE', price: 1309.1, interval: '15', note: 'ORB breakout' }, Date.UTC(2026, 11, 9, 7, 30));
  assert.match(t, /RELIANCE @ ₹1309.1/);
  assert.match(t, /ORB breakout/);
  assert.match(t, /13:00 IST · 15m/);
});
