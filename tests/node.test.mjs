// Run with `npm test`. The browser runs parserTests.js directly; the payment rules only exist here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPayments, isLicenseKey } from '../netlify/lib/payments.mjs';
import { chromeIntentUrl, isInAppBrowser } from '../src/ui/inAppBrowser.js';
import { runParserTests } from './parserTests.js';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

function memoryStore() {
  const data = new Map();
  return {
    get: async (key) => (data.has(key) ? JSON.parse(data.get(key)) : null),
    setJSON: async (key, value) => void data.set(key, JSON.stringify(value)),
    delete: async (key) => void data.delete(key),
  };
}

/** Stand-in for Midtrans, which reports failures as HTTP 200 with a status_code in the body. */
function fakeMidtrans() {
  const orders = {};
  const calls = [];
  const request = async (url, { body, headers }) => {
    calls.push({ url, headers });
    if (body) {
      const { order_id, gross_amount } = JSON.parse(body).transaction_details;
      orders[order_id] = { order_id, gross_amount: `${gross_amount}.00`, currency: 'IDR', transaction_status: 'pending', status_code: '201' };
      const actions = [{ name: 'generate-qr-code', url: 'https://api.midtrans.com/v2/qris/x/qr-code' }];
      return Response.json({ ...orders[order_id], actions });
    }
    return Response.json(orders[url.split('/').at(-2)] || { status_code: '404', status_message: "Transaction doesn't exist." });
  };
  const pay = (id, change = {}) => Object.assign(orders[id], { transaction_status: 'settlement', status_code: '200' }, change);
  return { request, orders, calls, pay, created: () => Object.keys(orders).length };
}

function live(overrides = {}) {
  const midtrans = fakeMidtrans();
  const store = memoryStore();
  const options = { store, serverKey: 'Mid-server-x', isProduction: true, request: midtrans.request, ...overrides };
  return { midtrans, store, options, payments: createPayments(options) };
}

test('parser and journey tests', async () => {
  const { failed, results } = await runParserTests();
  assert.equal(failed, 0, JSON.stringify(results.filter((r) => !r.passed)));
});

test('a payment unlocks its own file on every device, and no other file', async () => {
  const { midtrans, options, payments } = live();
  const order = await payments.createOrder(ALICE);
  assert.equal(await payments.settle(order.id), false);
  midtrans.pay(order.id);
  assert.equal(await payments.settle(order.id), true);

  const otherDevice = createPayments(options);
  assert.equal(await otherDevice.isPro(ALICE), true);
  assert.equal(await otherDevice.isPro(BOB), false);
  assert.deepEqual(await otherDevice.createOrder(ALICE), { paid: true });
});

test('paying and closing the tab still unlocks on the next visit', async () => {
  const { midtrans, payments } = live();
  const order = await payments.createOrder(ALICE);
  midtrans.pay(order.id);
  assert.equal(await payments.isPro(ALICE), true);
});

test('simulating, made-up codes, failed and too small payments unlock nothing', async () => {
  const { midtrans, payments } = live();
  const order = await payments.createOrder(ALICE);
  assert.equal(await payments.settle(order.id, { simulate: true }), false);
  assert.equal(await payments.settle('demo_qr_1', { simulate: true }), null);
  assert.equal(await payments.settle('../paid/x'), null);
  for (const bad of [
    { transaction_status: 'deny' },
    { transaction_status: 'expire' },
    { gross_amount: '1.00' },
    { gross_amount: '10000.00', currency: 'USD' },
    { currency: 'IDR', fraud_status: 'challenge' },
  ]) {
    midtrans.pay(order.id, bad);
    assert.equal(await payments.settle(order.id), false, JSON.stringify(bad));
  }
  assert.equal(await payments.isPro(ALICE), false);
});

test('an open code is reused, an expired one is replaced', async () => {
  let time = Date.parse('2026-12-30T00:00:00Z');
  const { midtrans, payments } = live({ now: () => time });
  const first = await payments.createOrder(ALICE);
  assert.equal((await payments.createOrder(ALICE)).id, first.id);
  time += 16 * 60 * 1000;
  assert.notEqual((await payments.createOrder(ALICE)).id, first.id);
  assert.equal(midtrans.created(), 2);
});

test('demo unlocks do not survive the switch to real payments', async () => {
  const store = memoryStore();
  const demo = createPayments({ store });
  const order = await demo.createOrder(ALICE);
  assert.equal(await demo.settle(order.id, { simulate: true }), true);
  assert.equal(await demo.isPro(ALICE), true);
  assert.equal(await live({ store }).payments.isPro(ALICE), false);
});

test('a refund locks the file again, but not one paid for by a later order', async () => {
  let time = Date.parse('2026-12-30T00:00:00Z');
  const { midtrans, payments } = live({ now: () => time });
  const first = await payments.createOrder(ALICE);
  midtrans.pay(first.id);
  assert.equal(await payments.settle(first.id), true);
  midtrans.pay(first.id, { transaction_status: 'refund' });
  await payments.settle(first.id);
  assert.equal(await payments.isPro(ALICE), false);

  time += 16 * 60 * 1000;
  const second = await payments.createOrder(ALICE);
  midtrans.pay(second.id);
  assert.equal(await payments.settle(second.id), true);
  await payments.settle(first.id); // a late notification about the refunded order
  assert.equal(await payments.isPro(ALICE), true);
});

test('sandbox and production use their own address, key and records', async () => {
  const { midtrans, store, payments } = live({ isProduction: false, serverKey: 'SB-Mid-server-x' });
  const order = await payments.createOrder(ALICE);
  assert.equal(order.mode, 'sandbox');
  assert.equal(order.qr_image, 'https://api.midtrans.com/v2/qris/x/qr-code');
  const { url, headers } = midtrans.calls[0];
  assert.equal(url, 'https://api.sandbox.midtrans.com/v2/charge');
  assert.equal(headers.Authorization, `Basic ${btoa('SB-Mid-server-x:')}`);
  midtrans.pay(order.id);
  assert.equal(await payments.isPro(ALICE), true);
  assert.equal(await live({ store }).payments.isPro(ALICE), false);
});

test('Midtrans being down is an error, not a free unlock or a lost payment', async () => {
  const { payments, options } = live();
  await payments.createOrder(ALICE);
  const broken = createPayments({ ...options, request: async () => new Response('oops', { status: 500 }) });
  await assert.rejects(broken.isPro(ALICE));
});

test('in-app browsers are told apart from real ones', () => {
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 8';
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  assert.ok(isInAppBrowser(`${android}; wv) AppleWebKit/537.36 Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36`));
  assert.ok(isInAppBrowser(`${iphone} Mobile/22A3354 Barcelona 400.0`));
  assert.ok(isInAppBrowser(`${iphone} Mobile/22A3354 Instagram 400.0`));
  assert.ok(!isInAppBrowser(`${android}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36`));
  assert.ok(!isInAppBrowser(`${iphone} Version/18.0 Mobile/15E148 Safari/604.1`));
  assert.equal(
    chromeIntentUrl(new URL('https://example.com/a?b=1')),
    'intent://example.com/a?b=1#Intent;scheme=https;package=com.android.chrome;end'
  );
});

test('licence keys are SHA-256 hex only', () => {
  assert.equal(isLicenseKey(ALICE), true);
  for (const bad of [undefined, '', 'A'.repeat(64), `${ALICE}/`, ['a'.repeat(64)]]) assert.equal(isLicenseKey(bad), false);
});
