import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// The Worker serves book.html for a field book's address and for the local
// viewer. Do the same in `npm run dev`.
const mapPage = (): Plugin => ({
  name: 'openfieldview-map-page',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split('?')[0] ?? '';
      if (path === '/viewer' || path.startsWith('/b/')) req.url = '/book.html';
      next();
    });
  },
});

export default defineConfig({
  plugins: [react(), mapPage()],
  build: {
    // MapLibre alone is ~1 MB minified. The rest of the map page is the file
    // readers (the DWG reader among them) and the PDF and DXF export, kept in
    // one file so that opening a file from the device and saving a plan work
    // where the signal has gone since the page loaded.
    chunkSizeWarningLimit: 1700,
    rollupOptions: {
      input: {
        // The app shell: sign in, your field books, admin.
        index: resolve(import.meta.dirname, 'index.html'),
        // The map page.
        book: resolve(import.meta.dirname, 'book.html'),
      },
    },
  },
  server: {
    // `npm run dev:api` runs the Worker here.
    proxy: { '/api': 'http://localhost:8787' },
  },
});
