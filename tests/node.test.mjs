// Run with `npm test`. The browser runs parserTests.js directly; the payment rules only exist here.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPayments, isLicenseKey } from '../netlify/lib/payments.mjs';
import { runParserTests } from './parserTests.js';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

function memoryStore() {
  const data = new Map();
  return {
    get: async (key) => (data.has(key) ? JSON.parse(data.get(key)) : null),
    setJSON: async (key, value) => void data.set(key, JSON.stringify(value)),
  };
}

/** Stand-in for Xendit: `payments[qrId]` is what its payments endpoint would list. */
function fakeXendit() {
  const payments = {};
  let created = 0;
  const request = async (url, { method = 'GET' } = {}) => {
    if (method === 'POST') {
      created += 1;
      return Response.json({ id: `qr_${created}`, qr_string: 'QR', status: 'ACTIVE' });
    }
    return Response.json({ data: payments[url.split('/').at(-2)] || [] });
  };
  return { request, payments, created: () => created };
}

function live(overrides = {}) {
  const xendit = fakeXendit();
  const store = memoryStore();
  const options = { store, xenditKey: 'xnd_production_x', request: xendit.request, ...overrides };
  return { xendit, store, options, payments: createPayments(options) };
}

test('parser and journey tests', async () => {
  const { failed, results } = await runParserTests();
  assert.equal(failed, 0, JSON.stringify(results.filter((r) => !r.passed)));
});

test('a payment unlocks its own file on every device, and no other file', async () => {
  const { xendit, options, payments } = live();
  const order = await payments.createOrder(ALICE);
  assert.equal(await payments.settle(order.id), false);
  xendit.payments[order.id] = [{ status: 'SUCCEEDED', amount: 10000 }];
  assert.equal(await payments.settle(order.id), true);

  const otherDevice = createPayments(options);
  assert.equal(await otherDevice.isPro(ALICE), true);
  assert.equal(await otherDevice.isPro(BOB), false);
  assert.deepEqual(await otherDevice.createOrder(ALICE), { paid: true });
});

test('paying and closing the tab still unlocks on the next visit', async () => {
  const { xendit, payments } = live();
  const order = await payments.createOrder(ALICE);
  xendit.payments[order.id] = [{ status: 'SUCCEEDED', amount: 10000 }];
  assert.equal(await payments.isPro(ALICE), true);
});

test('simulating, made-up codes, failed and too small payments unlock nothing', async () => {
  const { xendit, payments } = live();
  const order = await payments.createOrder(ALICE);
  assert.equal(await payments.settle(order.id, { simulate: true }), false);
  assert.equal(await payments.settle('demo_qr_1', { simulate: true }), null);
  assert.equal(await payments.settle('../paid/x'), null);
  xendit.payments[order.id] = [{ status: 'FAILED', amount: 10000 }, { status: 'SUCCEEDED', amount: 1 }];
  assert.equal(await payments.settle(order.id), false);
  assert.equal(await payments.isPro(ALICE), false);
});

test('an open code is reused, an expired one is replaced', async () => {
  let time = Date.parse('2026-12-30T00:00:00Z');
  const { xendit, payments } = live({ now: () => time });
  const first = await payments.createOrder(ALICE);
  assert.equal((await payments.createOrder(ALICE)).id, first.id);
  time += 16 * 60 * 1000;
  assert.notEqual((await payments.createOrder(ALICE)).id, first.id);
  assert.equal(xendit.created(), 2);
});

test('demo unlocks do not survive the switch to real payments', async () => {
  const store = memoryStore();
  const demo = createPayments({ store });
  const order = await demo.createOrder(ALICE);
  assert.equal(await demo.settle(order.id, { simulate: true }), true);
  assert.equal(await demo.isPro(ALICE), true);
  assert.equal(await live({ store }).payments.isPro(ALICE), false);
});

test('Xendit being down is an error, not a free unlock or a lost payment', async () => {
  const { payments, options } = live();
  await payments.createOrder(ALICE);
  const broken = createPayments({ ...options, request: async () => new Response('oops', { status: 500 }) });
  await assert.rejects(broken.isPro(ALICE));
});

test('licence keys are SHA-256 hex only', () => {
  assert.equal(isLicenseKey(ALICE), true);
  for (const bad of [undefined, '', 'A'.repeat(64), `${ALICE}/`, ['a'.repeat(64)]]) assert.equal(isLicenseKey(bad), false);
});
