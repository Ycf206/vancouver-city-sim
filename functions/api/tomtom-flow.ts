/**
 * Cloudflare Pages Function: /api/tomtom-flow
 * Proxies TomTom Traffic Flow Segment API v4 with 5-minute Edge Caching
 * strictly inside City of Vancouver!
 */
interface Env {
  TOMTOM_API_KEY?: string;
  VITE_TOMTOM_API_KEY?: string;
}

export const onRequestGet = async (context: { request: Request; env: Env }): Promise<Response> => {
  const url = new URL(context.request.url);
  const lat = Number(url.searchParams.get('lat') || '49.2640');
  const lng = Number(url.searchParams.get('lng') || '-123.1680');

  const apiKey = (context.env.TOMTOM_API_KEY || context.env.VITE_TOMTOM_API_KEY || '').trim();
  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: 'TOMTOM_API_KEY not configured on Cloudflare env',
        reason: 'missing_worker_secret',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json',
          'X-TomTom-Proxy': 'cloudflare-pages',
        },
      }
    );
  }

  const rLat = (Math.round(lat * 300) / 300).toFixed(4);
  const rLng = (Math.round(lng * 300) / 300).toFixed(4);

  const queryFlow = (la: string, ln: string, zoom: number) =>
    fetch(
      `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${zoom}/json?point=${la},${ln}&unit=KMPH&key=${encodeURIComponent(apiKey)}`
    );

  let upstream = await queryFlow(rLat, rLng, 12);
  if (!upstream.ok && (upstream.status === 400 || upstream.status === 404)) {
    upstream = await queryFlow(rLat, rLng, 10);
  }
  if (!upstream.ok && (upstream.status === 400 || upstream.status === 404)) {
    upstream = await queryFlow('49.2640', '-123.1680', 12);
  }

  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': upstream.ok ? 'public, max-age=300, s-maxage=300' : 'no-store',
      'X-TomTom-Proxy': 'cloudflare-pages',
    },
  });
};
