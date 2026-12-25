import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../js/config.js';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
CONFIG.productId = 42;
const KEY = '38b1460a-5104-4067-a91d-77b872934d51';
const reply = (...bodies) => { const calls = []; globalThis.fetch = async (url, init) => { calls.push([url.split('/').pop(), Object.fromEntries(init.body)]); const b = bodies.shift(); if (b instanceof Error) throw b; return { status: b.status || 200, json: async () => b }; }; return calls; };
const { activate, isLicensed, recheck } = await import('../js/license.js');

test('rejects malformed keys without a request', async () => {
  const calls = reply(); assert.equal(await activate('hello'), 'invalid'); assert.equal(calls.length, 0);
});
test('rejects a valid key that belongs to another product', async () => {
  const calls = reply({ valid: true, meta: { product_id: 7 } });
  assert.equal(await activate(KEY), 'invalid'); assert.deepEqual(calls.map((c) => c[0]), ['validate']); assert.equal(isLicensed(), false);
});
test('reports the computer limit and outages separately', async () => {
  reply({ valid: true, meta: { product_id: 42 } }, { activated: false, error: 'This license key has reached the activation limit.' });
  assert.equal(await activate(KEY), 'limit');
  reply(new TypeError('offline')); assert.equal(await activate(KEY), 'offline');
  reply({ status: 503 }); assert.equal(await activate(KEY), 'offline');
});
test('activates, stores, and sends only the key and a random label', async () => {
  const calls = reply({ valid: true, meta: { product_id: 42 } }, { activated: true, instance: { id: 'i1' } });
  assert.equal(await activate(` ${KEY} `), 'ok'); assert.equal(isLicensed(), true);
  assert.deepEqual(Object.keys(calls[1][1]).sort(), ['instance_name', 'license_key']);
});
test('a refunded key stops working at the next check, an outage does not', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 15 * 86_400_000 });
  reply(new TypeError('offline')); await recheck(); assert.equal(isLicensed(), true);
  reply({ valid: false }); await recheck(); assert.equal(isLicensed(), false); assert.equal(store.size, 0);
});
