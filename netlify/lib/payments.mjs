import { createHash, createHmac } from 'node:crypto';

export const PRICE_IDR = 10000;

const QR_LIFETIME_MS = 15 * 60 * 1000;
const RECHECK_MS = 24 * 60 * 60 * 1000;
const PAID = ['settlement', 'capture'];
const RETURNED = ['refund', 'chargeback'];
// iPaymu: 1 paid, 6 paid but not settled yet, 7 paid and held in escrow, 3 refunded.
const IPAYMU_PAID = [1, 6, 7];
const IPAYMU_RETURNED = 3;
const SITE_URL = 'https://jyalan-jyalan.netlify.app/';

/** A licence key is the SHA-256 of the imported file, so it says nothing about the trips in it. */
export const isLicenseKey = (key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key);
const isOrderId = (id) => typeof id === 'string' && /^[\w-]{1,50}$/.test(id);

function demoQrString(orderId) {
  const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
  return `00020101021226610014ID.CO.QRIS.WWW520459995303360${field('54', String(PRICE_IDR))}5802ID5913JYALAN-JYALAN6007JAKARTA${field('62', field('05', orderId.slice(0, 25)))}6304DEMO`;
}

/** Midtrans and iPaymu write times as "2026-12-30 14:05:00" in Jakarta time. */
const jakartaTime = (text) => Date.parse(`${String(text).replace(' ', 'T')}+07:00`);

/**
 * Who has paid, kept on the server so the browser cannot claim it. `store` is a Netlify Blobs store.
 * Demo, sandbox and production payments are kept apart: a demo or test unlock ends when the site
 * goes live. New orders go to iPaymu when `ipaymu` ({ va, apiKey, isProduction }) is given, otherwise
 * to Midtrans. Both share the same records, so switching gateways keeps everybody's unlocks.
 */
export function createPayments({ store, serverKey, isProduction = false, ipaymu, request = fetch, now = Date.now }) {
  const gateway = ipaymu ? 'iPaymu' : 'Midtrans';
  const isLive = ipaymu ? ipaymu.isProduction : isProduction;
  const mode = !ipaymu && !serverKey ? 'demo' : isLive ? 'live' : 'sandbox';
  const baseUrl = `https://api.${isProduction ? '' : 'sandbox.'}midtrans.com/v2`;
  const path = (kind, id) => `${mode}/${kind}/${id}`;
  const read = (kind, id) => store.get(path(kind, id), { type: 'json' });

  async function callMidtrans(suffix, body) {
    const res = await request(baseUrl + suffix, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${btoa(`${serverKey}:`)}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    // Midtrans often answers HTTP 200 and puts the real status in the body.
    const status = Number(data?.status_code) || res.status;
    if (status === 404) return null;
    if (status >= 300 && status !== 407) {
      throw new Error(`Midtrans ${status}: ${data?.status_message || data?.error || 'no message'}`);
    }
    return data;
  }

  async function callIpaymu(suffix, payload) {
    const { va, apiKey } = ipaymu;
    const body = JSON.stringify(payload);
    const bodyHash = createHash('sha256').update(body).digest('hex');
    const res = await request(`https://${ipaymu.isProduction ? 'my' : 'sandbox'}.ipaymu.com/api/v2${suffix}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        va,
        signature: createHmac('sha256', apiKey).update(`POST:${va}:${bodyHash}:${apiKey}`).digest('hex'),
        timestamp: new Date(now() + 7 * 60 * 60 * 1000).toISOString().replace(/\D/g, '').slice(0, 14),
      },
      body,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.Status !== 200 || !data.Data) {
      throw new Error(`iPaymu ${data?.Status ?? res.status}: ${data?.Message || 'no message'}`);
    }
    return data.Data;
  }

  async function askIpaymu(orderId, transactionId) {
    const order = await callIpaymu('/transaction', { transactionId });
    // The id may come from a forged notification, so it has to belong to this order.
    if (Number(order.TransactionId) !== Number(transactionId) || order.ReferenceId !== orderId) return null;
    const status = Number(order.Status);
    return {
      isPaid: IPAYMU_PAID.includes(status) && Number(order.Amount) >= PRICE_IDR,
      isReturned: status === IPAYMU_RETURNED,
    };
  }

  async function askMidtrans(orderId) {
    const order = await callMidtrans(`/${encodeURIComponent(orderId)}/status`);
    if (!order || order.order_id !== orderId) return null;
    const isPaid =
      PAID.includes(order.transaction_status) &&
      (order.fraud_status ?? 'accept') === 'accept' &&
      (order.currency ?? 'IDR') === 'IDR' &&
      Number(order.gross_amount) >= PRICE_IDR;
    return { isPaid, isReturned: RETURNED.includes(order.transaction_status) };
  }

  /** Asks the gateway that opened an order and stores the outcome. Returns whether it is paid. */
  async function refresh(orderId, owner, transactionId = owner.transactionId) {
    const { licenseKey } = owner;
    const isIpaymu = owner.gateway === 'iPaymu';
    if (isIpaymu ? !ipaymu : !serverKey) return false;
    // iPaymu looks orders up by a transaction id, which only its first notification tells us.
    if (isIpaymu && !transactionId) return false;
    const outcome = isIpaymu ? await askIpaymu(orderId, transactionId) : await askMidtrans(orderId);
    if (!outcome) return false;
    if (isIpaymu && transactionId !== owner.transactionId) {
      await store.setJSON(path('owner', orderId), { ...owner, transactionId });
    }
    if (outcome.isPaid) await grant(licenseKey, orderId);
    if (outcome.isReturned) {
      const current = await read('paid', licenseKey);
      // The file may have been paid for again with another order.
      if (current?.orderId === orderId) await store.delete(path('paid', licenseKey));
    }
    return outcome.isPaid;
  }

  const grant = (licenseKey, orderId) =>
    store.setJSON(path('paid', licenseKey), { orderId, paidAt: new Date(now()).toISOString() });

  async function isPro(licenseKey) {
    if (await read('paid', licenseKey)) return true;
    // Somebody may have paid and closed the tab before the page noticed.
    for (const order of (await read('orders', licenseKey)) || []) {
      if (Date.parse(order.expires_at) + RECHECK_MS < now()) continue;
      const owner = await read('owner', order.id);
      if (owner && (await refresh(order.id, owner))) return true;
    }
    return false;
  }

  async function requestQr(orderId) {
    if (mode === 'demo') return { qr_string: demoQrString(orderId) };
    if (ipaymu) {
      // Its API for showing the QR code ourselves answers "Suspicious buyer" until iPaymu approves the
      // account, so people pay on its own page.
      const session = await callIpaymu('/payment', {
        product: ['Jyalan-Jyalan Pro'],
        qty: [1],
        price: [PRICE_IDR],
        referenceId: orderId,
        returnUrl: SITE_URL,
        cancelUrl: SITE_URL,
        notifyUrl: `${SITE_URL}api/ipaymu/notification`,
        paymentMethod: 'qris',
        feeDirection: 'MERCHANT',
        lang: 'id',
      });
      const page = new URL(session.Url);
      if (page.protocol !== 'https:' || !page.hostname.endsWith('.ipaymu.com')) throw new Error('iPaymu sent no payment page');
      return { pay_url: page.href };
    }
    const charge = await callMidtrans('/charge', {
      payment_type: 'qris',
      transaction_details: { order_id: orderId, gross_amount: PRICE_IDR },
      item_details: [{ id: 'pro', name: 'Jyalan-Jyalan Pro', price: PRICE_IDR, quantity: 1 }],
      qris: { acquirer: 'gopay' },
    });
    if (charge?.transaction_status !== 'pending') throw new Error('Midtrans did not open the QRIS order');
    const image = charge.actions?.find((a) => a.name === 'generate-qr-code')?.url;
    const isTrusted = image && new URL(image).protocol === 'https:' && new URL(image).hostname.endsWith('.midtrans.com');
    if (!charge.qr_string && !isTrusted) throw new Error('Midtrans sent no QR code');
    return { qr_string: charge.qr_string, qr_image: isTrusted ? image : undefined, expiry: jakartaTime(charge.expiry_time) };
  }

  return {
    isPro,

    /** Returns `{ paid: true }` or an open QR code or payment page. Reuses one that is still valid. */
    async createOrder(licenseKey) {
      if (await isPro(licenseKey)) return { paid: true };
      const orders = (await read('orders', licenseKey)) || [];
      const open = orders.find((o) => o.gateway === gateway && Date.parse(o.expires_at) - now() > 60 * 1000);
      if (open) return open;

      const id = `jyalan-${now()}-${Math.random().toString(36).slice(2, 8)}`;
      const { qr_string, qr_image, pay_url, expiry } = await requestQr(id);
      // Remember whose order this is, so one payment cannot be claimed for another file.
      await store.setJSON(path('owner', id), { licenseKey, gateway });
      const order = {
        mode,
        gateway,
        id,
        qr_string,
        qr_image,
        pay_url,
        amount: PRICE_IDR,
        expires_at: new Date(expiry || now() + QR_LIFETIME_MS).toISOString(),
      };
      await store.setJSON(path('orders', licenseKey), [order, ...orders].slice(0, 5));
      return order;
    },

    /** Whether an order has been paid. Null when we never issued it. */
    async settle(orderId, { simulate = false, transactionId } = {}) {
      const owner = isOrderId(orderId) ? await read('owner', orderId) : null;
      if (!owner) return null;
      if (mode === 'demo') {
        if (simulate) await grant(owner.licenseKey, orderId);
        return Boolean(await read('paid', owner.licenseKey));
      }
      return refresh(orderId, owner, transactionId);
    },
  };
}
