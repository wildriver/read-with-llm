import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
});

export function mimeTypeFor(filePath: string): string {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Resolves a request pathname to an absolute file path strictly inside
 * `distDir`. Returns null for malformed or escaping paths.
 */
export function resolveStaticPath(distDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  // Treat backslashes as separators too (Windows) before resolving.
  const normalized = decoded.replace(/\\/g, '/');
  const root = path.resolve(distDir);
  const resolved = path.resolve(root, '.' + path.posix.normalize('/' + normalized));
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Same containment check after resolving symlinks. */
function realpathInside(root: string, p: string): boolean {
  try {
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(p);
    return real === realRoot || real.startsWith(realRoot + path.sep);
  } catch {
    return false;
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, filePath: string, cacheControl: string): void {
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': mimeTypeFor(filePath),
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'X-Content-Type-Options': 'nosniff' });
  res.end(text);
}

/** Serves `dist/` with SPA fallback for extension-less routes. */
export function serveStatic(req: IncomingMessage, res: ServerResponse, distDir: string): void {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendText(res, 405, 'Method Not Allowed');
    return;
  }
  const rawPath = (req.url ?? '/').split('?')[0]?.split('#')[0] ?? '/';
  const filePath = resolveStaticPath(distDir, rawPath);
  if (!filePath) {
    sendText(res, 400, 'Bad Request');
    return;
  }

  let target = filePath;
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
  } catch {
    /* not found; handled below */
  }

  if (isFile(target) && realpathInside(distDir, target)) {
    const isHtml = target.endsWith('.html');
    const isHashedAsset = rawPath.startsWith('/assets/');
    sendFile(req, res, target, isHtml ? 'no-cache' : isHashedAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    return;
  }

  // SPA fallback only for extension-less routes (never for missing assets / API).
  const isApi = rawPath === '/api' || rawPath.startsWith('/api/');
  const hasExtension = path.posix.extname(rawPath) !== '';
  const indexHtml = path.join(distDir, 'index.html');
  if (!isApi && !hasExtension && isFile(indexHtml)) {
    sendFile(req, res, indexHtml, 'no-cache');
    return;
  }
  sendText(res, 404, 'Not Found');
}
