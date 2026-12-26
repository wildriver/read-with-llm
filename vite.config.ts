import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

type ApiHandler = (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;

function localApiPlugin(): Plugin {
  const handlerCache = new WeakMap<object, ApiHandler>();
  return {
    name: 'read-with-llm-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? '';
        if (!url.startsWith('/api/') && url !== '/api') {
          next();
          return;
        }
        try {
          const mod = (await server.ssrLoadModule('/server/api.ts')) as {
            createApiHandler: () => ApiHandler;
          };
          let handler = handlerCache.get(mod);
          if (!handler) {
            handler = mod.createApiHandler();
            handlerCache.set(mod, handler);
          }
          const handled = await handler(req, res);
          if (!handled && !res.headersSent) {
            next();
          }
        } catch (err) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(
              JSON.stringify({
                error: {
                  code: 'DEV_API_ERROR',
                  message: err instanceof Error ? err.message : String(err),
                },
              })
            );
          }
        }
      });
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [react(), tailwindcss(), localApiPlugin()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['@huggingface/transformers'],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
});
