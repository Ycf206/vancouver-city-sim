interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  TOMTOM_API_KEY?: string;
  VITE_TOMTOM_API_KEY?: string;
}

/**
 * Exact City of Vancouver municipal boundary polygon [lng, lat].
 * Strictly restricts TomTom API flow queries to City of Vancouver ONLY
 * (excludes North Vancouver, Richmond, and Burnaby!).
 */
const CITY_OF_VANCOUVER_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [-123.2245, 49.2775],
  [-123.1950, 49.2795],
  [-123.1480, 49.2790],
  [-123.1460, 49.2995],
  [-123.1415, 49.3138],
  [-123.1160, 49.2965],
  [-123.0760, 49.2885],
  [-123.0232, 49.2932], // Boundary Rd NE (excludes Burnaby)
  [-123.0232, 49.2008], // Boundary Rd SE (excludes Burnaby & Richmond)
  [-123.0580, 49.2050],
  [-123.1050, 49.2065],
  [-123.1360, 49.2015],
  [-123.1620, 49.2075],
  [-123.1945, 49.2185],
  [-123.2180, 49.2345],
  [-123.2245, 49.2610],
];

function isInsideCityOfVancouver(lat: number, lng: number): boolean {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < 49.1995 ||
    lat > 49.3145 ||
    lng < -123.225 ||
    lng > -123.0232
  ) {
    return false;
  }
  let inside = false;
  for (let i = 0, j = CITY_OF_VANCOUVER_POLYGON.length - 1; i < CITY_OF_VANCOUVER_POLYGON.length; j = i++) {
    const [xi, yi] = CITY_OF_VANCOUVER_POLYGON[i];
    const [xj, yj] = CITY_OF_VANCOUVER_POLYGON[j];
    const hit = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

async function queryTomTomSegment(lat: string, lng: string, zoom: number, apiKey: string) {
  const upstreamUrl = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${zoom}/json?point=${lat},${lng}&unit=KMPH&key=${encodeURIComponent(apiKey)}`;
  const upstream = await fetch(upstreamUrl, {
    cf: { cacheTtl: 300, cacheEverything: true },
  } as RequestInit);
  const text = await upstream.text();
  return { status: upstream.status, ok: upstream.ok, text };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/tomtom-flow') {
      const apiKey = (env.TOMTOM_API_KEY || env.VITE_TOMTOM_API_KEY || '').trim();
      if (!apiKey) {
        console.log(JSON.stringify({ event: 'tomtom_missing_key', path: url.pathname }));
        return new Response(
          JSON.stringify({
            error: 'TOMTOM_API_KEY is not configured on Cloudflare Worker',
            reason: 'missing_worker_secret',
          }),
          {
            status: 503,
            headers: {
              'Content-Type': 'application/json',
              'X-TomTom-Proxy': 'cloudflare-worker',
            },
          }
        );
      }

      const rawLat = Number(url.searchParams.get('lat') || '49.2640');
      const rawLng = Number(url.searchParams.get('lng') || '-123.1680');

      // Strictly enforce City of Vancouver municipal boundary (NO North Van, Richmond, or Burnaby!)
      const inCity = isInsideCityOfVancouver(rawLat, rawLng);
      const safeLat = inCity ? rawLat : 49.2640;
      const safeLng = inCity ? rawLng : -123.1680;

      // Quantize to ~300m grid so multiple drivers share Cloudflare Edge Cache hits cleanly
      const rLat = (Math.round(safeLat * 300) / 300).toFixed(4);
      const rLng = (Math.round(safeLng * 300) / 300).toFixed(4);

      // Query zoom=12 (arterial + collector precision); fallback to zoom=10 or W Broadway & Macdonald if no road hit!
      let res = await queryTomTomSegment(rLat, rLng, 12, apiKey);
      if (!res.ok && (res.status === 400 || res.status === 404)) {
        res = await queryTomTomSegment(rLat, rLng, 10, apiKey);
      }
      if (!res.ok && (res.status === 400 || res.status === 404)) {
        res = await queryTomTomSegment('49.2640', '-123.1680', 12, apiKey);
      }

      console.log(
        JSON.stringify({
          event: 'tomtom_flow_fetch',
          vancouverOnly: true,
          clamped: !inCity,
          lat: rLat,
          lng: rLng,
          status: res.status,
        })
      );

      return new Response(res.text, {
        status: res.status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': res.ok ? 'public, max-age=300, s-maxage=300' : 'no-store',
          'X-Vancouver-Boundary-Enforced': 'true',
          'X-TomTom-Proxy': 'cloudflare-worker',
        },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
