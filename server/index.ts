import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApiHandler } from './api.js';
import { serveStatic } from './static.js';

// tsconfig.server.json (rootDir ".") compiles this file to
// dist-server/server/index.js, so dist/ is two levels up.
const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 4173;

const apiHandler = createApiHandler();

const server = http.createServer((req, res) => {
  const url = req.url ?? '/';
  if (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?')) {
    apiHandler(req, res).catch((err: unknown) => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) } }));
      } else if (!res.writableEnded) {
        res.end();
      }
    });
    return;
  }
  try {
    serveStatic(req, res, distDir);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
    }
    console.error('[read-with-llm] static error:', err);
  }
});

// LLM streams can be long-lived; disable the default request timeout.
server.requestTimeout = 0;
server.headersTimeout = 60_000;

server.listen(PORT, HOST, () => {
  console.log(`[read-with-llm] http://${HOST}:${PORT}  (dist: ${distDir})`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
