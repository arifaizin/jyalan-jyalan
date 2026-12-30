export const PRICE_IDR = 10000;

const XENDIT_URL = 'https://api.xendit.co/qr_codes';
const QR_LIFETIME_MS = 15 * 60 * 1000;
const RECHECK_MS = 24 * 60 * 60 * 1000;

/** A licence key is the SHA-256 of the imported file, so it says nothing about the trips in it. */
export const isLicenseKey = (key) => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key);
const isQrId = (id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id);

function demoQrString(referenceId) {
  const field = (id, value) => `${id}${String(value.length).padStart(2, '0')}${value}`;
  return `00020101021226610014ID.CO.QRIS.WWW520459995303360${field('54', String(PRICE_IDR))}5802ID5913JYALAN-JYALAN6007JAKARTA${field('62', field('05', referenceId.slice(0, 25)))}6304DEMO`;
}

/**
 * Who has paid, kept on the server so the browser cannot claim it. `store` is a Netlify Blobs store.
 * Demo, test and live payments are kept apart: a demo unlock ends when a real Xendit key is set.
 */
export function createPayments({ store, xenditKey, request = fetch, now = Date.now }) {
  const mode = !xenditKey ? 'demo' : xenditKey.startsWith('xnd_development_') ? 'test' : 'live';
  const path = (kind, id) => `${mode}/${kind}/${id}`;
  const read = (kind, id) => store.get(path(kind, id), { type: 'json' });

  async function callXendit(suffix, options = {}) {
    const res = await request(XENDIT_URL + suffix, {
      ...options,
      headers: {
        Authorization: `Basic ${btoa(`${xenditKey}:`)}`,
        'api-version': '2022-07-31',
        'Content-Type': 'application/json',
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message || `Xendit ${res.status}`);
    return data;
  }

  async function hasPayment(qrId) {
    if (mode === 'demo') return false;
    const { data } = await callXendit(`/${encodeURIComponent(qrId)}/payments`);
    // Only money received counts. A QR code also stops being active when it merely expires.
    return (Array.isArray(data) ? data : []).some(
      (p) => ['SUCCEEDED', 'COMPLETED'].includes(p?.status) && Number(p.amount) >= PRICE_IDR
    );
  }

  const grant = (licenseKey, qrId) =>
    store.setJSON(path('paid', licenseKey), { qrId, paidAt: new Date(now()).toISOString() });

  async function isPro(licenseKey) {
    if (await read('paid', licenseKey)) return true;
    // Somebody may have paid and closed the tab before the page noticed.
    for (const order of (await read('orders', licenseKey)) || []) {
      if (Date.parse(order.expires_at) + RECHECK_MS < now()) continue;
      if (await hasPayment(order.id)) {
        await grant(licenseKey, order.id);
        return true;
      }
    }
    return false;
  }

  return {
    isPro,

    /** Returns `{ paid: true }` or an open QR code. Reuses one that is still valid. */
    async createOrder(licenseKey) {
      if (await isPro(licenseKey)) return { paid: true };
      const orders = (await read('orders', licenseKey)) || [];
      const open = orders.find((o) => Date.parse(o.expires_at) - now() > 60 * 1000);
      if (open) return open;

      const referenceId = `jyalan_${now()}_${Math.random().toString(36).slice(2, 8)}`;
      const expiresAt = new Date(now() + QR_LIFETIME_MS).toISOString();
      const qr =
        mode === 'demo'
          ? { id: `demo_qr_${crypto.randomUUID()}`, qr_string: demoQrString(referenceId) }
          : await callXendit('', {
              method: 'POST',
              body: JSON.stringify({
                reference_id: referenceId,
                type: 'DYNAMIC',
                currency: 'IDR',
                amount: PRICE_IDR,
                expires_at: expiresAt,
                metadata: { product: 'jyalan-jyalan-pro' },
              }),
            });
      const order = {
        mode: mode === 'demo' ? 'demo' : 'xendit',
        id: qr.id,
        qr_string: qr.qr_string,
        amount: PRICE_IDR,
        expires_at: qr.expires_at || expiresAt,
      };
      // Remember whose code this is, so one payment cannot be claimed for another file.
      await store.setJSON(path('qr', order.id), { licenseKey });
      await store.setJSON(path('orders', licenseKey), [order, ...orders].slice(0, 5));
      return order;
    },

    /** Whether a QR code has been paid. Null when we never issued it. */
    async settle(qrId, { simulate = false } = {}) {
      const owner = isQrId(qrId) ? await read('qr', qrId) : null;
      if (!owner) return null;
      if (await read('paid', owner.licenseKey)) return true;
      const paid = mode === 'demo' ? simulate : await hasPayment(qrId);
      if (paid) await grant(owner.licenseKey, qrId);
      return paid;
    },
  };
}
