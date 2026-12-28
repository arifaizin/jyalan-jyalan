export default async (req) => {
  const url = new URL(req.url);
  const id = url.searchParams.get('id')?.trim();
  const simulate = url.searchParams.get('simulate') === '1';

  if (!id) {
    return Response.json({ error: 'Missing QR id' }, { status: 400 });
  }

  const xenditKey = Netlify.env.get('XENDIT_SECRET_KEY')?.trim();

  if (!xenditKey || id.startsWith('demo_qr_')) {
    return Response.json({
      mode: 'demo',
      id,
      paid: simulate,
      status: simulate ? 'COMPLETED' : 'ACTIVE',
    });
  }

  try {
    const authToken = btoa(`${xenditKey}:`);
    const headers = {
      Authorization: `Basic ${authToken}`,
      'api-version': '2022-07-31',
    };

    const [qrRes, payRes] = await Promise.all([
      fetch(`https://api.xendit.co/qr_codes/${encodeURIComponent(id)}`, { headers }),
      fetch(`https://api.xendit.co/qr_codes/${encodeURIComponent(id)}/payments`, { headers }),
    ]);

    const qrData = qrRes.ok ? await qrRes.json() : null;
    const payData = payRes.ok ? await payRes.json() : null;

    const hasSucceededPayment =
      Array.isArray(payData?.data) &&
      payData.data.some((p) => p?.status === 'SUCCEEDED' || p?.status === 'COMPLETED');

    const paid =
      qrData?.status === 'COMPLETED' ||
      qrData?.status === 'SUCCEEDED' ||
      hasSucceededPayment;

    return Response.json({
      mode: 'xendit',
      id,
      paid,
      status: paid ? 'COMPLETED' : qrData?.status || 'ACTIVE',
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || 'Failed to check Xendit QRIS status' },
      { status: 502 }
    );
  }
};

export const config = {
  path: '/api/qris/status',
  method: ['GET'],
};
