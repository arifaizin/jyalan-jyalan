import { paymentHandler } from '../lib/handler.mjs';
import { isLicenseKey } from '../lib/payments.mjs';

export default paymentHandler(async ({ url, payments, reply }) => {
  const key = url.searchParams.get('key');
  if (!isLicenseKey(key)) return reply({ error: 'Invalid key' }, 400);
  return reply({ pro: await payments.isPro(key) });
});

export const config = {
  path: '/api/pro',
  method: ['GET'],
};
