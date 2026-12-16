// 26.11.26.6 01:22AM
// The browser client (SRC/client) builds to BUILD/out/client; the game server serves it.
// In development, `npm run dev:client` proxies the API and the WebSocket to `npm run dev`.
import { defineConfig } from 'vite';
import { BUILD_INFO } from './SRC/server/build-info.js';

export default defineConfig({
  // The build this bundle belongs to; the page offers a reload when the server reports a newer one.
  define: { __FQ_BUILD__: JSON.stringify(BUILD_INFO.build) },
  root: 'SRC/client',
  publicDir: 'public',
  build: { outDir: '../../BUILD/out/client', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0, assetsDir: 'app' },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/assets': 'http://127.0.0.1:3000',
      '/ws': { target: 'ws://127.0.0.1:3000', ws: true },
    },
  },
});
