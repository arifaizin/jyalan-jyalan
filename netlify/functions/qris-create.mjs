const EXPORT_PRICE_IDR = 10000;

function buildDemoQrisPayload(referenceId, amount) {
  const amtStr = String(amount);
  const amtField = `54${String(amtStr.length).padStart(2, '0')}${amtStr}`;
  const refField = `05${String(referenceId.length).padStart(2, '0')}${referenceId}`;
  return `00020101021226610014ID.CO.QRIS.WWW011893600914000000000002152026122800000010303UMI51440014ID.CO.QRIS.WWW0215ID10260000000010303UMI520459995303360${amtField}5802ID5913JYALAN-JYALAN6007JAKARTA61051011062${String(refField.length).padStart(2, '0')}${refField}6304DEMO`;
}

export default async (req) => {
  if (req.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  let body = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const tripTitle = String(body.tripTitle || 'Jyalan-Jyalan Trip').slice(0, 60);
  const aspectRatio = String(body.aspectRatio || '9:16');
  const referenceId = `jyalan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  const xenditKey = Netlify.env.get('XENDIT_SECRET_KEY')?.trim();

  if (!xenditKey) {
    const demoId = `demo_qr_${Date.now().toString(36)}`;
    return Response.json({
      mode: 'demo',
      id: demoId,
      reference_id: referenceId,
      amount: EXPORT_PRICE_IDR,
      currency: 'IDR',
      status: 'ACTIVE',
      expires_at: expiresAt,
      qr_string: buildDemoQrisPayload(referenceId, EXPORT_PRICE_IDR),
      description: `Export Video ${aspectRatio} (${tripTitle})`,
    });
  }

  try {
    const authToken = btoa(`${xenditKey}:`);
    const res = await fetch('https://api.xendit.co/qr_codes', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authToken}`,
        'api-version': '2022-07-31',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        reference_id: referenceId,
        type: 'DYNAMIC',
        currency: 'IDR',
        amount: EXPORT_PRICE_IDR,
        expires_at: expiresAt,
        metadata: {
          product: 'jyalan-jyalan-export',
          aspectRatio,
          tripTitle,
        },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      return Response.json(
        {
          error: data?.message || 'Xendit QRIS creation failed',
          code: data?.error_code || 'XENDIT_ERROR',
        },
        { status: res.status }
      );
    }

    return Response.json({
      mode: 'xendit',
      id: data.id,
      reference_id: data.reference_id,
      amount: data.amount ?? EXPORT_PRICE_IDR,
      currency: data.currency || 'IDR',
      status: data.status || 'ACTIVE',
      expires_at: data.expires_at || expiresAt,
      qr_string: data.qr_string,
      description: `Export Video ${aspectRatio} (${tripTitle})`,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || 'Failed to connect to Xendit QRIS' },
      { status: 502 }
    );
  }
};

export const config = {
  path: '/api/qris/create',
  method: ['POST'],
};
