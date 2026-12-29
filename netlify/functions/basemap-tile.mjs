const ALLOWED_STYLES = {
  dark_all: 'dark_all',
  light_all: 'light_all',
  voyager: 'rastertiles/voyager',
};

export default async (req, context) => {
  const { style, z, x, y } = context.params;
  const cartoPath = ALLOWED_STYLES[style];
  if (!cartoPath) {
    return new Response('Unsupported basemap style', { status: 400 });
  }

  const zi = Number.parseInt(z, 10);
  const xi = Number.parseInt(x, 10);
  const yi = Number.parseInt(y, 10);
  if (
    !Number.isFinite(zi) ||
    !Number.isFinite(xi) ||
    !Number.isFinite(yi) ||
    zi < 0 ||
    zi > 20 ||
    xi < 0 ||
    yi < 0
  ) {
    return new Response('Invalid tile coordinates', { status: 400 });
  }

  const sub = ['a', 'b', 'c', 'd'][(xi + yi) % 4];
  const apiKey = Netlify.env.get('BASEMAP_API_KEY')?.trim();
  const baseUrl = `https://${sub}.basemaps.cartocdn.com/${cartoPath}/${zi}/${xi}/${yi}.png`;
  const targetUrl = apiKey
    ? `${baseUrl}?key=${encodeURIComponent(apiKey)}`
    : baseUrl;

  const fetchHeaders = {
    Accept: 'image/png,image/*;q=0.8',
    'User-Agent': 'Jyalan-Jyalan-PWA/1.0',
    Referer: req.headers.get('referer') || 'https://jyalan-jyalan.netlify.app/',
  };

  try {
    let upstream = await fetch(targetUrl, { headers: fetchHeaders });

    // If provider rejects ?key= (e.g. public CARTO raster CDN returning 401/403), fall back to keyless raster tile
    if (apiKey && (upstream.status === 401 || upstream.status === 403)) {
      upstream = await fetch(baseUrl, { headers: fetchHeaders });
    }

    if (!upstream.ok) {
      return new Response('Tile upstream error', { status: upstream.status });
    }

    const body = await upstream.arrayBuffer();
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'image/png',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return new Response('Failed to fetch basemap tile', { status: 502 });
  }
};

export const config = {
  path: '/api/tiles/:style/:z/:x/:y',
  method: ['GET'],
};
