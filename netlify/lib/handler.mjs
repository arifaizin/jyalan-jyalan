import { getStore } from '@netlify/blobs';
import { createPayments } from './payments.mjs';

/** Wraps a payment endpoint: opens the store, answers in JSON and never lets a reply be cached. */
export function paymentHandler(run) {
  return async (req) => {
    const reply = (body, status = 200) =>
      Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    try {
      const env = (name) => Netlify.env.get(name)?.trim();
      const va = env('IPAYMU_VA');
      const apiKey = env('IPAYMU_API_KEY');
      const payments = createPayments({
        store: getStore({ name: 'pro-payments', consistency: 'strong' }),
        serverKey: env('MIDTRANS_SERVER_KEY'),
        isProduction: env('MIDTRANS_IS_PRODUCTION')?.toLowerCase() === 'true',
        ipaymu: va && apiKey ? { va, apiKey, isProduction: env('IPAYMU_IS_PRODUCTION')?.toLowerCase() === 'true' } : undefined,
      });
      return await run({ req, url: new URL(req.url), payments, reply });
    } catch (err) {
      console.error(err);
      return reply({ error: 'Layanan pembayaran sedang bermasalah. Coba lagi sebentar.' }, 502);
    }
  };
}
