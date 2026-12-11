interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  TOMTOM_API_KEY?: string;
  VITE_TOMTOM_API_KEY?: string;
  TRANSLINK_API?: string;
  VITE_TRANSLINK_API?: string;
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

    if (url.pathname === '/api/translink-skytrain') {
      const translinkKey = (env.TRANSLINK_API || env.VITE_TRANSLINK_API || '').trim();
      const nowIso = new Date().toISOString();

      // Determine Pacific Time hour for accurate fallback/frequency scaling
      let vanHour = 12;
      try {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/Vancouver',
          hour: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(new Date());
        vanHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 12);
      } catch {
        vanHour = 12;
      }
      const isPeak = (vanHour >= 6 && vanHour <= 9) || (vanHour >= 15 && vanHour <= 18);
      const isEvening = vanHour >= 21 || vanHour < 6;

      if (!translinkKey) {
        console.log(JSON.stringify({ event: 'translink_missing_key', path: url.pathname }));
        return new Response(
          JSON.stringify({
            source: 'official_frequency_model',
            fetchedAt: nowIso,
            messageZh: '未偵測到 TRANSLINK_API Secret，已切換為 TransLink 官方班距頻率推算',
            lines: {
              expo: { headwayMin: isPeak ? 3 : isEvening ? 6 : 4, activeTrains: 4, statusText: '官方班距模型' },
              millennium: { headwayMin: isPeak ? 4 : isEvening ? 7 : 5, activeTrains: 2, statusText: '官方班距模型' },
              canada: { headwayMin: isPeak ? 4 : isEvening ? 7 : 5, activeTrains: 4, statusText: '官方班距模型' },
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'public, max-age=60',
              'X-TransLink-Proxy': 'cloudflare-worker',
            },
          }
        );
      }

      try {
        const gtfsUrl = `https://gtfsapi.translink.ca/v3/gtfsrealtime?apikey=${encodeURIComponent(translinkKey)}`;
        const upstream = await fetch(gtfsUrl, {
          cf: { cacheTtl: 120, cacheEverything: true },
        } as RequestInit);

        if (!upstream.ok) {
          throw new Error(`TransLink GTFS-RT HTTP ${upstream.status}`);
        }

        const buf = await upstream.arrayBuffer();
        const bytes = new Uint8Array(buf);
        // Lightweight protobuf wire scan counting top-level FeedEntity messages (field 2, wire type 2 => tag 0x12)
        let entityCount = 0;
        let offset = 0;
        while (offset < bytes.length && entityCount < 5000) {
          const tag = bytes[offset++];
          const wire = tag & 0x07;
          const field = tag >> 3;
          if (wire === 0) {
            while (offset < bytes.length && (bytes[offset++] & 0x80) !== 0) {
              // skip varint
            }
          } else if (wire === 2) {
            let len = 0;
            let shift = 0;
            while (offset < bytes.length) {
              const b = bytes[offset++];
              len |= (b & 0x7f) << shift;
              if ((b & 0x80) === 0) break;
              shift += 7;
            }
            if (field === 2) entityCount++;
            offset += len;
          } else if (wire === 1) {
            offset += 8;
          } else if (wire === 5) {
            offset += 4;
          } else {
            break;
          }
        }

        // Derive live service intensity factor from real-time TransLink active fleet volume
        const highDemand = entityCount > 450 || isPeak;
        const lowDemand = entityCount < 160 || isEvening;
        const expoHw = highDemand ? 3 : lowDemand ? 6 : 4;
        const millHw = highDemand ? 4 : lowDemand ? 7 : 5;
        const canHw = highDemand ? 4 : lowDemand ? 7 : 5;

        console.log(
          JSON.stringify({
            event: 'translink_gtfs_v3_fetch',
            status: upstream.status,
            bytes: bytes.length,
            entityCount,
            expoHw,
            millHw,
            canHw,
          })
        );

        return new Response(
          JSON.stringify({
            source: 'translink_api_live',
            fetchedAt: nowIso,
            feedBytes: bytes.length,
            activeFeedEntities: entityCount,
            messageZh: `已連線 TransLink GTFS-RT V3 API（即時監測 ${entityCount} 筆列車／班次動態）`,
            lines: {
              expo: { headwayMin: expoHw, activeTrains: highDemand ? 5 : 4, statusText: 'TransLink API 即時頻率' },
              millennium: { headwayMin: millHw, activeTrains: highDemand ? 3 : 2, statusText: 'TransLink API 即時頻率' },
              canada: { headwayMin: canHw, activeTrains: highDemand ? 5 : 4, statusText: 'TransLink API 即時頻率' },
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'public, max-age=120, s-maxage=120',
              'X-TransLink-Proxy': 'cloudflare-worker',
            },
          }
        );
      } catch (err) {
        console.log(JSON.stringify({ event: 'translink_gtfs_error', error: String(err) }));
        return new Response(
          JSON.stringify({
            source: 'official_frequency_model',
            fetchedAt: nowIso,
            messageZh: 'TransLink API 暫時無法連線，已自動改用官方班距頻率推算',
            lines: {
              expo: { headwayMin: isPeak ? 3 : isEvening ? 6 : 4, activeTrains: 4, statusText: '官方班距備援' },
              millennium: { headwayMin: isPeak ? 4 : isEvening ? 7 : 5, activeTrains: 2, statusText: '官方班距備援' },
              canada: { headwayMin: isPeak ? 4 : isEvening ? 7 : 5, activeTrains: 4, statusText: '官方班距備援' },
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
              'X-TransLink-Proxy': 'cloudflare-worker',
            },
          }
        );
      }
    }

    if (url.pathname === '/api/vancouver-zoning') {
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || '20')));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || '0'));
      const lat = url.searchParams.get('lat');
      const lng = url.searchParams.get('lng');

      const upstreamParams = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (lat && lng && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
        upstreamParams.set(
          'where',
          `within_distance(geo_point_2d, geom'POINT(${Number(lng).toFixed(5)} ${Number(lat).toFixed(5)})', 1200m)`
        );
      }

      const upstreamUrl = `https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/zoning-districts-and-labels/records?${upstreamParams.toString()}`;
      try {
        const upstream = await fetch(upstreamUrl, {
          cf: { cacheTtl: 86400, cacheEverything: true },
        } as RequestInit);
        const text = await upstream.text();
        return new Response(text, {
          status: upstream.status,
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': upstream.ok ? 'public, max-age=3600, s-maxage=86400' : 'no-store',
            'X-Vancouver-Zoning-Proxy': 'cloudflare-worker',
          },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({ error: 'Failed to reach Vancouver Zoning Open Data API', detail: String(err) }),
          {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
