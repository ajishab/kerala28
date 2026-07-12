import preact from '@preact/preset-vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Dev-server proxy: the deployed server sends no CORS headers, so dev keeps
// all /api traffic same-origin and proxies it (HTTP + WebSocket) to the real
// server. Point it at a local `wrangler dev` with:
//   K28_PROXY_TARGET=http://127.0.0.1:8787 pnpm -F @kerala28/web dev
const proxyTarget = process.env.K28_PROXY_TARGET ?? 'https://kerala28-server.ajishab.workers.dev';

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
