import { paymentHandler } from '../lib/handler.mjs';
import { isLicenseKey } from '../lib/payments.mjs';

export default paymentHandler(async ({ req, payments, reply }) => {
  const { licenseKey } = await req.json().catch(() => ({}));
  if (!isLicenseKey(licenseKey)) return reply({ error: 'Invalid key' }, 400);
  return reply(await payments.createOrder(licenseKey));
});

export const config = {
  path: '/api/qris/create',
  method: ['POST'],
};
