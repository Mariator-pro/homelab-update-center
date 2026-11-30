import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { bundledFiles } from './scripts/licenses.ts';

const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version: string };

// In development the API server runs inside Vite on a free port; Vite forwards /api to it and puts its key
// into the page.
function apiServer(): Plugin {
  let page = (html: string) => html;
  let close = async () => {};
  return {
    name: 'update-center-api',
    apply: 'serve',
    async config() {
      const { startServer } = await import('./src/server/server.ts');
      const { ensureRoot, paths } = await import('./src/core/paths.ts');
      const p = paths();
      await ensureRoot(p);
      const s = await startServer({ paths: p, port: 0, licensesFile: resolve(import.meta.dirname, 'dist', 'THIRD_PARTY_LICENSES.txt') });
      ({ page, close } = s);
      return { server: { proxy: { '/api/': s.url.replace('localhost', '127.0.0.1') } } };
    },
    configureServer(server) {
      server.httpServer?.once('close', () => void close());
    },
    transformIndexHtml: (html) => page(html),
  };
}

export default defineConfig({
  root: 'src/ui',
  plugins: [react(), tailwindcss(), apiServer(), bundledFiles()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { outDir: '../../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
});
