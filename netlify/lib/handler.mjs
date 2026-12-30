import { getStore } from '@netlify/blobs';
import { createPayments } from './payments.mjs';

/** Wraps a payment endpoint: opens the store, answers in JSON and never lets a reply be cached. */
export function paymentHandler(run) {
  return async (req) => {
    const reply = (body, status = 200) =>
      Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    try {
      const payments = createPayments({
        store: getStore({ name: 'pro-payments', consistency: 'strong' }),
        serverKey: Netlify.env.get('MIDTRANS_SERVER_KEY')?.trim(),
        isProduction: Netlify.env.get('MIDTRANS_IS_PRODUCTION')?.trim() === 'true',
      });
      return await run({ req, url: new URL(req.url), payments, reply });
    } catch (err) {
      console.error(err);
      return reply({ error: 'Layanan pembayaran sedang bermasalah. Coba lagi sebentar.' }, 502);
    }
  };
}
