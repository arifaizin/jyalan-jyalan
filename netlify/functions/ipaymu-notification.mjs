import { paymentHandler } from '../lib/handler.mjs';

/**
 * iPaymu sends its notifications here, as a form or as JSON depending on a dashboard setting. Like the
 * Midtrans one, the message only says which order to look up: its contents are never trusted.
 */
export default paymentHandler(async ({ req, payments, reply }) => {
  const text = await req.text();
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    message = Object.fromEntries(new URLSearchParams(text));
  }
  const transactionId = String(message?.trx_id ?? '');
  if (!/^\d{1,20}$/.test(transactionId)) return reply({ error: 'Invalid trx_id' }, 400);
  await payments.settle(message.reference_id, { transactionId });
  return reply({ received: true });
});

export const config = {
  path: '/api/ipaymu/notification',
  method: ['POST'],
};
