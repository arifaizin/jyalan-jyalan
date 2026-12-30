import { paymentHandler } from '../lib/handler.mjs';

export default paymentHandler(async ({ url, payments, reply }) => {
  const paid = await payments.settle(url.searchParams.get('id'), {
    simulate: url.searchParams.get('simulate') === '1', // only honoured in demo mode
  });
  return paid === null ? reply({ error: 'Unknown QR id' }, 404) : reply({ paid });
});

export const config = {
  path: '/api/qris/status',
  method: ['GET'],
};
