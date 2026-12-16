// 26.11.26.6 01:22AM
// The admin panel (SRC/admin) builds to BUILD/out/admin and is served at FQ_ADMIN_PATH (default /admin/).
// In development, `npm run dev:admin` proxies the admin API to `npm run dev`.
import { defineConfig } from 'vite';
import { BUILD_INFO } from './SRC/server/build-info.js';

export default defineConfig({
  // The build this bundle belongs to; the page offers a reload when the server reports a newer one.
  define: { __FQ_BUILD__: JSON.stringify(BUILD_INFO.build) },
  root: 'SRC/admin',
  // Relative, so the built panel works under any FQ_ADMIN_PATH.
  base: './',
  publicDir: false,
  build: { outDir: '../../BUILD/out/admin', emptyOutDir: true, target: 'es2022', assetsDir: 'app' },
  server: { port: 5174, proxy: { '/admin/api': 'http://127.0.0.1:3000' } },
});
