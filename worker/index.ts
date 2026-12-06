interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  TOMTOM_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/tomtom-flow') {
      const apiKey = env.TOMTOM_API_KEY?.trim();
      if (!apiKey) {
        console.log(JSON.stringify({ event: 'tomtom_missing_key', path: url.pathname }));
        return new Response(
          JSON.stringify({ error: 'TOMTOM_API_KEY is not set in Cloudflare Variables and Secrets' }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }

      const lat = Number(url.searchParams.get('lat') || '49.2640');
      const lng = Number(url.searchParams.get('lng') || '-123.1680');

      // Quantize to ~300m grid so multiple drivers share Cloudflare Edge Cache hits
      const rLat = (Math.round(lat * 300) / 300).toFixed(4);
      const rLng = (Math.round(lng * 300) / 300).toFixed(4);
      const upstreamUrl = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${rLat},${rLng}&unit=KMPH&key=${encodeURIComponent(apiKey)}`;

      const upstream = await fetch(upstreamUrl, {
        cf: { cacheTtl: 300, cacheEverything: true },
      } as RequestInit);

      const body = await upstream.text();
      console.log(
        JSON.stringify({
          event: 'tomtom_flow_fetch',
          lat: rLat,
          lng: rLng,
          status: upstream.status,
        })
      );

      return new Response(body, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300, s-maxage=300',
        },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
