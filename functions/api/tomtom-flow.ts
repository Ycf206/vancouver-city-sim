/**
 * Cloudflare Pages Function: /api/tomtom-flow
 * Proxies TomTom Traffic Flow Segment API v4 with 5-minute Edge Caching
 * so all drivers share cached Vancouver traffic flow and stay well inside the 2,500/day free tier!
 */
interface Env {
  TOMTOM_API_KEY?: string;
}

export const onRequestGet = async (context: { request: Request; env: Env }): Promise<Response> => {
  const url = new URL(context.request.url);
  const lat = Number(url.searchParams.get('lat') || '49.2640');
  const lng = Number(url.searchParams.get('lng') || '-123.1680');

  const apiKey = context.env.TOMTOM_API_KEY?.trim();
  if (!apiKey) {
    return new Response(JSON.stringify({ error: 'TOMTOM_API_KEY not configured on Pages env' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Round to ~300m grid to maximize Cloudflare edge cache hits across concurrent users
  const rLat = (Math.round(lat * 300) / 300).toFixed(4);
  const rLng = (Math.round(lng * 300) / 300).toFixed(4);
  const upstreamUrl = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${rLat},${rLng}&unit=KMPH&key=${encodeURIComponent(apiKey)}`;

  const upstream = await fetch(upstreamUrl);
  const body = await upstream.text();

  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    },
  });
};
