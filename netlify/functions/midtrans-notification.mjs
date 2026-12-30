import { paymentHandler } from '../lib/handler.mjs';

/**
 * Payment Notification URL for the Midtrans dashboard. The message is only a hint to look the order
 * up: its contents are never trusted, so a forged one can do nothing.
 */
export default paymentHandler(async ({ req, payments, reply }) => {
  const { order_id: orderId } = await req.json().catch(() => ({}));
  await payments.settle(orderId);
  return reply({ received: true });
});

export const config = {
  path: '/api/midtrans/notification',
  method: ['POST'],
};
