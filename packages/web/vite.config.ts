import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

// Dev-server proxy: the deployed server sends no CORS headers, so dev keeps
// all /api traffic same-origin and proxies it (HTTP + WebSocket) to the real
// server. Point it at a local `wrangler dev` with:
//   K28_PROXY_TARGET=http://127.0.0.1:8787 pnpm -F @kerala28/web dev
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server.ajishab.workers.dev';

export default defineConfig({
  plugins: [preact()],
  server: {
    proxy: {
      '/api': { target: proxyTarget, changeOrigin: true, ws: true },
    },
  },
});
