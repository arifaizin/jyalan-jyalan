// Run with `npm test`. The browser runs parserTests.js directly; the payment rules only exist here.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import test from 'node:test';
import { createPayments, isLicenseKey } from '../netlify/lib/payments.mjs';
import { buildJourney, journeyDuration } from '../src/export/journey.js';
import { haversineMeters } from '../src/map/geoMath.js';
import { createTripStore } from '../src/state/tripStore.js';
import { chromeIntentUrl, isInAppBrowser } from '../src/ui/inAppBrowser.js';
import { legsOnThisDay } from '../src/ui/storyPickerModal.js';
import { SAMPLE_TRIPS } from '../src/data/sampleTrips.js';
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

/** Stand-in for the iPaymu endpoints, with the response shapes from its API collection. */
function fakeIpaymu() {
  const orders = {};
  const calls = [];
  const request = async (url, { body, headers }) => {
    const sent = JSON.parse(body);
    calls.push({ url, headers, body });
    if (url.endsWith('/payment')) {
      const TransactionId = 1000 + calls.length;
      orders[TransactionId] = { TransactionId, ReferenceId: sent.referenceId, Amount: sent.price[0], Status: 0 };
      return Response.json({ Status: 200, Data: { SessionID: 'x', Url: 'https://payment.ipaymu.com/#/x' } });
    }
    return Response.json({ Status: 200, Data: orders[sent.transactionId] });
  };
  const set = (id, change) => Object.assign(Object.values(orders).find((o) => o.ReferenceId === id), change);
  const idOf = (id) => String(Object.values(orders).find((o) => o.ReferenceId === id).TransactionId);
  return { request, calls, set, idOf };
}

function liveIpaymu() {
  const gateway = fakeIpaymu();
  const store = memoryStore();
  const now = () => Date.parse('2026-12-30T00:00:00Z');
  const ipaymu = { va: '123', apiKey: 'secret', isProduction: true };
  return { gateway, store, payments: createPayments({ store, ipaymu, request: gateway.request, now }) };
}

test('iPaymu: a signed order unlocks when paid in full and locks after a refund', async () => {
  const { gateway, payments } = liveIpaymu();
  const order = await payments.createOrder(ALICE);
  assert.equal(order.gateway, 'iPaymu');
  assert.equal(order.pay_url, 'https://payment.ipaymu.com/#/x');
  const { url, headers, body } = gateway.calls[0];
  assert.equal(url, 'https://my.ipaymu.com/api/v2/payment');
  const hash = createHash('sha256').update(body).digest('hex');
  assert.equal(headers.signature, createHmac('sha256', 'secret').update(`POST:123:${hash}:secret`).digest('hex'));
  assert.equal(headers.timestamp, '20261230070000');

  assert.equal(await payments.settle(order.id), false); // nothing heard from iPaymu yet
  const transactionId = gateway.idOf(order.id);
  for (const bad of [{ Status: 0 }, { Status: -2 }, { Status: 5 }, { Status: 1, Amount: 1 }]) {
    gateway.set(order.id, bad);
    assert.equal(await payments.settle(order.id, { transactionId }), false, JSON.stringify(bad));
  }
  gateway.set(order.id, { Status: 6, Amount: 10000 });
  assert.equal(await payments.isPro(ALICE), true);
  assert.equal(await payments.isPro(BOB), false);
  gateway.set(order.id, { Status: 3 });
  await payments.settle(order.id);
  assert.equal(await payments.isPro(ALICE), false);
});

test('iPaymu: a notification that names the transaction of another order unlocks nothing', async () => {
  const { gateway, payments } = liveIpaymu();
  const paid = await payments.createOrder(ALICE);
  const unpaid = await payments.createOrder(BOB);
  gateway.set(paid.id, { Status: 1 });
  assert.equal(await payments.settle(unpaid.id, { transactionId: gateway.idOf(paid.id) }), false);
  assert.equal(await payments.isPro(BOB), false);
});

test('switching from iPaymu to Midtrans keeps unlocks and does not reuse the iPaymu code', async () => {
  const { gateway, store, payments } = liveIpaymu();
  const paid = await payments.createOrder(ALICE);
  gateway.set(paid.id, { Status: 1 });
  assert.equal(await payments.settle(paid.id, { transactionId: gateway.idOf(paid.id) }), true);
  await payments.createOrder(BOB);

  const back = live({ store, now: () => Date.parse('2026-12-30T00:01:00Z') }).payments;
  assert.equal(await back.isPro(ALICE), true);
  assert.equal((await back.createOrder(BOB)).gateway, 'Midtrans');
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

test('"on this day" covers every earlier year by local date, and only when something moves', () => {
  const now = new Date(2026, 11, 31, 20);
  const home = [-6.89, 107.61];
  const leg = (id, date, to) => ({
    id,
    vehicle: 'car',
    distanceMeters: 5000,
    startTime: date.toISOString(),
    endTime: new Date(+date + 1800000).toISOString(),
    waypoints: [home, to].map(([lat, lng]) => ({ lat, lng })),
  });
  const nearby = leg('a', new Date(2013, 11, 31, 5), [-6.891, 107.611]); // 05:00 is the day before in UTC
  const far = leg('b', new Date(2020, 11, 31, 23), [-6.6, 106.8]);
  const others = [leg('c', new Date(2020, 11, 30, 12), [-6.6, 106.8]), leg('d', new Date(2026, 11, 31, 9), [-6.6, 106.8])];
  const legs = [nearby, others[0], far, others[1]];
  assert.deepEqual(legsOnThisDay(legs, now).map((l) => l.id), ['a', 'b']);
  assert.deepEqual(legsOnThisDay([nearby, ...others], now), []);

  const store = createTripStore();
  store.addImportedTrips([{ name: 'x', legs }], { replace: true });
  store.setTimelineFilter({ legIds: ['a', 'b'] });
  assert.equal(store.getFilteredTrip().legs.length, 2);
  store.setTimelineFilter({ year: 'all' });
  assert.equal(store.getFilteredTrip().legs.length, 4);
});

test('a video of a single flight keeps moving', () => {
  const flight = {
    vehicle: 'plane',
    distanceMeters: 5800000,
    startTime: '2025-06-10T02:00:00Z',
    endTime: '2025-06-10T09:00:00Z',
    waypoints: [{ lat: -6.9, lng: 107.6 }, { lat: 35.7, lng: 139.7 }],
  };
  const { stays, tStart, tEnd } = buildJourney({ legs: [flight] }, { durationSec: 15, width: 400, height: 711 });
  assert.ok(stays[0].from - tStart > (tEnd - tStart) / 2);
});

test('sparse points are joined by a curve that passes through all of them', () => {
  const points = [[-6.9, 107.6], [-6.8, 107.7], [-6.8, 107.9], [-7, 108]].map(([lat, lng]) => ({ lat, lng }));
  const leg = { vehicle: 'car', distanceMeters: 60000, startTime: '2025-06-10T02:00:00Z', endTime: '2025-06-10T03:00:00Z', waypoints: points };
  const { nodes, totalMeters } = buildJourney({ legs: [leg] }, { durationSec: 15, width: 400, height: 711 });
  const near = (p, meters) => nodes.some((n) => haversineMeters(p, { lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * n.y))) * 180) / Math.PI, lng: n.x * 360 - 180 }) < meters);
  for (const p of points) assert.ok(near(p, 100), `Missed ${p.lat}, ${p.lng}`);
  assert.ok(!near({ lat: -6.8, lng: 107.8 }, 300), 'The long middle part must bend');
  assert.equal(totalMeters, 60000);
  assert.ok(nodes.every((n, i) => !i || n.t >= nodes[i - 1].t));
});

test('a video is as long as its trip needs, and the pace changes that', () => {
  const [trip] = SAMPLE_TRIPS;
  const one = { legs: trip.legs.slice(0, 1) };
  assert.ok(journeyDuration(one) < journeyDuration(trip));
  assert.ok(journeyDuration(trip, 1.5) < journeyDuration(trip) && journeyDuration(trip) < journeyDuration(trip, 0.75));
  const year = { legs: Array.from({ length: 200 }, () => trip.legs).flat() };
  assert.equal(journeyDuration(year), 45);
});

test('the camera does not shake along with short trips back and forth', () => {
  const [home, shop] = [{ lat: -6.9, lng: 107.6 }, { lat: -6.95, lng: 107.7 }];
  const legs = Array.from({ length: 60 }, (_, i) => ({
    vehicle: 'car',
    distanceMeters: 12000,
    startTime: new Date(Date.UTC(2026, 0, 1 + i, 1)).toISOString(),
    endTime: new Date(Date.UTC(2026, 0, 1 + i, 2)).toISOString(),
    waypoints: i % 2 ? [shop, home] : [home, shop],
  }));
  const { frameAt, tStart, tEnd } = buildJourney({ legs }, { durationSec: 15, width: 400, height: 711 });
  let travelled = 0;
  for (let t = tStart + 2; t < tEnd - 2; t += 1 / 30) {
    const [a, b] = [frameAt(t).camera, frameAt(t + 1 / 30).camera];
    travelled += Math.hypot(b.x - a.x, b.y - a.y) * 512 * 2 ** b.zoom;
  }
  assert.ok(travelled < 300, `The camera moved ${travelled.toFixed(0)} px`);
});

test('the camera never leaves the marker behind at the edge of the frame', () => {
  for (const trip of SAMPLE_TRIPS) {
    const { frameAt, tStart, tEnd } = buildJourney(trip, { durationSec: 15, width: 400, height: 711 });
    for (let t = tStart; t <= tEnd; t += 1 / 30) {
      const { camera, dot } = frameAt(t);
      const world = 512 * 2 ** camera.zoom;
      const x = Math.abs(dot.x - camera.x) * world;
      const y = Math.abs(355.5 + (dot.y - camera.y) * world - 310.5); // middle of the area above the text
      assert.ok(x < 144 * 1.05 && y < 200.5 * 1.05, `${trip.name} at ${t.toFixed(2)} s: ${x}, ${y}`);
    }
  }
});

test('licence keys are SHA-256 hex only', () => {
  assert.equal(isLicenseKey(ALICE), true);
  for (const bad of [undefined, '', 'A'.repeat(64), `${ALICE}/`, ['a'.repeat(64)]]) assert.equal(isLicenseKey(bad), false);
});
