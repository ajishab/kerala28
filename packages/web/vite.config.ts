import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev/preview proxy: the server sends no CORS headers BY DESIGN (production
// serves the PWA as static assets from the same Worker — same origin), so
// dev keeps all /api traffic same-origin and proxies it (HTTP + WebSocket).
// The DEFAULT TARGET IS THE DB-LESS STAGING WORKER so that no local run —
// manual dev or the Playwright webServer — can ever write to the production
// database (on staging, gameplay fully works; /api/me shows empty records
// and ranked queues use the 1500 default rating). Override explicitly:
//   K28_PROXY_TARGET=http://127.0.0.1:8787                        # local `wrangler dev`
//   K28_PROXY_TARGET=https://kerala28-server.ajishab.workers.dev  # production (explicit opt-in)
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server-staging.ajishab.workers.dev';

// Shared by dev AND preview. Vite's preview.proxy defaults to server.proxy,
// but the Playwright tier (playwright.config.ts webServer → `vite preview`)
// depends on it, so it is stated explicitly rather than inherited.
const apiProxy = {
  '/api': { target: proxyTarget, changeOrigin: true, ws: true },
};

export default defineConfig({
  plugins: [preact()],
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        sw: fileURLToPath(new URL('src/sw.ts', import.meta.url)),
      },
      output: {
        // sw.js must be a stable, unhashed path at the scope root.
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  server: {
    proxy: apiProxy,
  },
  preview: {
    proxy: apiProxy,
    port: 4173,
    strictPort: true,
  },
});
