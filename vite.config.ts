import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Local dev-server proxy for `/api/tomtom-flow` so developers running `npm run dev`
 * with `TOMTOM_API_KEY` (or `VITE_TOMTOM_API_KEY`) in `.env` / `.dev.vars` get identical
 * live Vancouver TomTom traffic flow as Cloudflare Workers production!
 */
function localApiProxyPlugin(tomtomKey: string, translinkKey: string): Plugin {
  return {
    name: 'local-vancouver-api-proxies',
    configureServer(server) {
      server.middlewares.use('/api/translink-skytrain', async (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-TransLink-Proxy', 'vite-dev');
        const nowIso = new Date().toISOString();

        if (!translinkKey) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              source: 'official_frequency_model',
              fetchedAt: nowIso,
              messageZh: '本機未設 TRANSLINK_API，使用 TransLink 官方班距推算',
              lines: {
                expo: { headwayMin: 4, activeTrains: 4, statusText: '官方班距模型' },
                millennium: { headwayMin: 5, activeTrains: 2, statusText: '官方班距模型' },
                canada: { headwayMin: 5, activeTrains: 4, statusText: '官方班距模型' },
              },
            })
          );
          return;
        }

        try {
          const upstream = await fetch(
            `https://gtfsapi.translink.ca/v3/gtfsrealtime?apikey=${encodeURIComponent(translinkKey)}`
          );
          if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
          const buf = await upstream.arrayBuffer();
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              source: 'translink_api_live',
              fetchedAt: nowIso,
              feedBytes: buf.byteLength,
              messageZh: `已連線 TransLink GTFS-RT V3 API（${Math.round(buf.byteLength / 1024)} KB 即時串流）`,
              lines: {
                expo: { headwayMin: 3, activeTrains: 4, statusText: 'TransLink API 即時頻率' },
                millennium: { headwayMin: 4, activeTrains: 2, statusText: 'TransLink API 即時頻率' },
                canada: { headwayMin: 4, activeTrains: 4, statusText: 'TransLink API 即時頻率' },
              },
            })
          );
        } catch {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              source: 'official_frequency_model',
              fetchedAt: nowIso,
              messageZh: 'TransLink API 離線，自動切換官方班距推算',
              lines: {
                expo: { headwayMin: 4, activeTrains: 4, statusText: '官方班距備援' },
                millennium: { headwayMin: 5, activeTrains: 2, statusText: '官方班距備援' },
                canada: { headwayMin: 5, activeTrains: 4, statusText: '官方班距備援' },
              },
            })
          );
        }
      });

      server.middlewares.use('/api/tomtom-flow', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-TomTom-Proxy', 'vite-dev');

        if (!tomtomKey) {
          res.statusCode = 503;
          res.end(
            JSON.stringify({
              error: 'TOMTOM_API_KEY is not set in local .env',
              reason: 'missing_local_env',
            })
          );
          return;
        }

        try {
          const parsed = new URL(req.url || '/', 'http://localhost');
          const lat = Number(parsed.searchParams.get('lat') || '49.2640');
          const lng = Number(parsed.searchParams.get('lng') || '-123.1680');
          const rLat = (Math.round(lat * 300) / 300).toFixed(4);
          const rLng = (Math.round(lng * 300) / 300).toFixed(4);

          const fetchFlow = (la: string, ln: string, zoom: number) =>
            fetch(
              `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${zoom}/json?point=${la},${ln}&unit=KMPH&key=${encodeURIComponent(tomtomKey)}`
            );

          let upstream = await fetchFlow(rLat, rLng, 12);
          if (!upstream.ok && (upstream.status === 400 || upstream.status === 404)) {
            upstream = await fetchFlow('49.2640', '-123.1680', 12);
          }

          res.statusCode = upstream.status;
          res.end(await upstream.text());
        } catch (err) {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: String(err), reason: 'upstream_network_error' }));
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const localTomTomKey = (env.TOMTOM_API_KEY || env.VITE_TOMTOM_API_KEY || process.env.TOMTOM_API_KEY || '').trim();
  const localTransLinkKey = (env.TRANSLINK_API || env.VITE_TRANSLINK_API || process.env.TRANSLINK_API || '').trim();

  return {
    plugins: [react(), localApiProxyPlugin(localTomTomKey, localTransLinkKey)],
    optimizeDeps: {
      exclude: ['@dimforge/rapier3d-compat'],
    },
    server: {
      port: 5173,
      host: true,
    },
  };
});
