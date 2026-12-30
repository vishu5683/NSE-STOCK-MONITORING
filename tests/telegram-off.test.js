import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = 'bot-tok';
process.env.TELEGRAM_CHAT_ID = '111';
process.env.TELEGRAM_OWNER_CHAT_ID = '999';
delete process.env.TELEGRAM_ALERTS;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { sendTelegram, deliver, ownerOnce, ownerChat } = await import('../api/_lib/telegram.js');

test('nothing is sent to any chat unless TELEGRAM_ALERTS=on', async () => {
  await sendTelegram('client');
  await sendTelegram('owner', ownerChat());
  await ownerOnce('k', 'warning');
  const r = await deliver('Pullback', [{ s: 'RELIANCE', k: 'new', p: 1, c: 1 }]);
  assert.equal(r.sent, 0);
  assert.equal(calls.length, 0);
  process.env.TELEGRAM_ALERTS = 'on';
  await sendTelegram('client');
  assert.equal(calls.length, 1);
  delete process.env.TELEGRAM_ALERTS;
});
