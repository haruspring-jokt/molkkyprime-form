import { resolve } from 'node:path';
import { defineConfig, normalizePath } from 'vite';
import { handleRequest } from './src/server.ts';

export default defineConfig({
  root: 'public',
  publicDir: false,
  envFile: false,
  plugins: [{
    name: 'form-development-server',
    transformIndexHtml(html) {
      const source = normalizePath(resolve('src', 'app.ts'));
      return html.replace('src="/app.js"', `src="/@fs/${source}"`);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = new URL(req.url || '/', 'http://localhost').pathname;
        if (path === '/healthz' || path.startsWith('/api/')) {
          void handleRequest(req, res);
        } else {
          next();
        }
      });
    }
  }]
});
