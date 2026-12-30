export const PRICE_IDR = 10000;

const QR_LIFETIME_MS = 15 * 60 * 1000;
const RECHECK_MS = 24 * 60 * 60 * 1000;
const PAID = ['settlement', 'capture'];
const RETURNED = ['refund', 'chargeback'];

/** A licence key is the SHA-256 of the imported file, so it says nothing about the trips in it. */
export const isLicenseKey = (key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key);
const isOrderId = (id) => typeof id === 'string' && /^[\w-]{1,50}$/.test(id);

function demoQrString(orderId) {
  const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
  return `00020101021226610014ID.CO.QRIS.WWW520459995303360${field('54', String(PRICE_IDR))}5802ID5913JYALAN-JYALAN6007JAKARTA${field('62', field('05', orderId.slice(0, 25)))}6304DEMO`;
}

/** Midtrans writes times as "2026-12-30 14:05:00" in Jakarta time. */
const jakartaTime = (text) => Date.parse(`${String(text).replace(' ', 'T')}+07:00`);

/**
 * Who has paid, kept on the server so the browser cannot claim it. `store` is a Netlify Blobs store.
 * Demo, sandbox and production payments are kept apart: a demo or test unlock ends when the site
 * goes live.
 */
export function createPayments({ store, serverKey, isProduction = false, request = fetch, now = Date.now }) {
  const mode = !serverKey ? 'demo' : isProduction ? 'live' : 'sandbox';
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

  /** Asks Midtrans about an order and stores the outcome. Returns whether it is paid. */
  async function refresh(orderId, licenseKey) {
    if (mode === 'demo') return false;
    const order = await callMidtrans(`/${encodeURIComponent(orderId)}/status`);
    if (!order || order.order_id !== orderId) return false;
    const isPaid =
      PAID.includes(order.transaction_status) &&
      (order.fraud_status ?? 'accept') === 'accept' &&
      (order.currency ?? 'IDR') === 'IDR' &&
      Number(order.gross_amount) >= PRICE_IDR;
    if (isPaid) await grant(licenseKey, orderId);
    if (RETURNED.includes(order.transaction_status)) {
      const current = await read('paid', licenseKey);
      // The file may have been paid for again with another order.
      if (current?.orderId === orderId) await store.delete(path('paid', licenseKey));
    }
    return isPaid;
  }

  const grant = (licenseKey, orderId) =>
    store.setJSON(path('paid', licenseKey), { orderId, paidAt: new Date(now()).toISOString() });

  async function isPro(licenseKey) {
    if (await read('paid', licenseKey)) return true;
    // Somebody may have paid and closed the tab before the page noticed.
    for (const order of (await read('orders', licenseKey)) || []) {
      if (Date.parse(order.expires_at) + RECHECK_MS < now()) continue;
      if (await refresh(order.id, licenseKey)) return true;
    }
    return false;
  }

  async function requestQr(orderId) {
    if (mode === 'demo') return { qr_string: demoQrString(orderId) };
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

    /** Returns `{ paid: true }` or an open QR code. Reuses one that is still valid. */
    async createOrder(licenseKey) {
      if (await isPro(licenseKey)) return { paid: true };
      const orders = (await read('orders', licenseKey)) || [];
      const open = orders.find((o) => Date.parse(o.expires_at) - now() > 60 * 1000);
      if (open) return open;

      const id = `jyalan-${now()}-${Math.random().toString(36).slice(2, 8)}`;
      // Remember whose order this is, so one payment cannot be claimed for another file.
      await store.setJSON(path('owner', id), { licenseKey });
      const { qr_string, qr_image, expiry } = await requestQr(id);
      const order = {
        mode,
        id,
        qr_string,
        qr_image,
        amount: PRICE_IDR,
        expires_at: new Date(expiry || now() + QR_LIFETIME_MS).toISOString(),
      };
      await store.setJSON(path('orders', licenseKey), [order, ...orders].slice(0, 5));
      return order;
    },

    /** Whether an order has been paid. Null when we never issued it. */
    async settle(orderId, { simulate = false } = {}) {
      const owner = isOrderId(orderId) ? await read('owner', orderId) : null;
      if (!owner) return null;
      if (mode === 'demo') {
        if (simulate) await grant(owner.licenseKey, orderId);
        return Boolean(await read('paid', owner.licenseKey));
      }
      return refresh(orderId, owner.licenseKey);
    },
  };
}
