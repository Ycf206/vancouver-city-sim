import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Local dev-server proxy for `/api/tomtom-flow` so developers running `npm run dev`
 * with `TOMTOM_API_KEY` (or `VITE_TOMTOM_API_KEY`) in `.env` / `.dev.vars` get identical
 * live Vancouver TomTom traffic flow as Cloudflare Workers production!
 */
function localTomTomProxyPlugin(apiKey: string): Plugin {
  return {
    name: 'local-tomtom-flow-proxy',
    configureServer(server) {
      server.middlewares.use('/api/tomtom-flow', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-TomTom-Proxy', 'vite-dev');

        if (!apiKey) {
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
              `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/${zoom}/json?point=${la},${ln}&unit=KMPH&key=${encodeURIComponent(apiKey)}`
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
  const localKey = (env.TOMTOM_API_KEY || env.VITE_TOMTOM_API_KEY || process.env.TOMTOM_API_KEY || '').trim();

  return {
    plugins: [react(), localTomTomProxyPlugin(localKey)],
    optimizeDeps: {
      exclude: ['@dimforge/rapier3d-compat'],
    },
    server: {
      port: 5173,
      host: true,
    },
  };
});
