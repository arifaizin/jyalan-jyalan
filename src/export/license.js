/** Pro is free for everyone while testers try the site. */
export const TESTER_PROMO = true;

const SAMPLE_BYTES = 256 * 1024;

const isLocalhost = () => ['localhost', '127.0.0.1'].includes(globalThis.location?.hostname);
// A plain static server on localhost has no functions, so payments are pretended for this visit.
let localOnly = false;
const localPaid = new Set();

async function sha256(...parts) {
  const digest = await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Fingerprint of an imported file. It depends on the file alone, so the same file is recognised
 * after another upload or on another device. Reads only its size and both ends: exports run to
 * hundreds of megabytes.
 */
export function fileLicenseKey(fileOrText) {
  const blob = fileOrText instanceof Blob ? fileOrText : new Blob([fileOrText]);
  return sha256(`${blob.size}:`, blob.slice(0, SAMPLE_BYTES), blob.slice(-SAMPLE_BYTES));
}

/** Trips that did not come from a file, such as samples, are known by their id. */
export const tripLicenseKey = async (trip) => trip.licenseKey || sha256(`trip:${trip.id}`);

async function call(path, options) {
  const res = await fetch(path, options);
  if (res.status === 404 && isLocalhost()) {
    localOnly = true;
    return null;
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'Status pembayaran tidak bisa dicek. Coba lagi.');
  return data;
}

/** Asks the server, every time. Nothing in the browser can answer this question. */
export async function hasPro(licenseKey) {
  if (TESTER_PROMO) return true;
  if (!localOnly) {
    const data = await call(`/api/pro?key=${licenseKey}`);
    if (data) return data.pro === true;
  }
  return localPaid.has(licenseKey);
}

/** Resolves to `{ paid: true }` or an open QR code. */
export async function createPayment(licenseKey) {
  const order = localOnly
    ? null
    : await call('/api/qris/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ licenseKey }),
      });
  return order || { mode: 'demo', id: licenseKey, qr_string: 'JYALAN-JYALAN DEMO' };
}

export async function isPaymentDone(id, { simulate = false } = {}) {
  if (localOnly) {
    if (simulate) localPaid.add(id);
    return localPaid.has(id);
  }
  const data = await call(`/api/qris/status?id=${encodeURIComponent(id)}${simulate ? '&simulate=1' : ''}`);
  return data?.paid === true;
}
