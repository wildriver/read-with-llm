import type { IncomingMessage, ServerResponse } from 'node:http';
import { discoverAllEndpoints, getEndpoint } from './endpoints.js';

type FetchLike = typeof fetch;

export interface ApiHandlerOptions {
  /** Injected fetch (tests). Defaults to global fetch at call time. */
  fetch?: FetchLike;
  /** Probe timeout for discovery. */
  discoverTimeoutMs?: number;
  /** Time allowed for upstream chat response headers (LM Studio JIT loading). */
  chatHeadersTimeoutMs?: number;
  /** Total timeout for upstream embeddings. */
  embeddingsTimeoutMs?: number;
}

export const MAX_BODY_BYTES = 4 * 1024 * 1024;
const DEFAULT_CHAT_HEADERS_TIMEOUT_MS = 120_000;
const DEFAULT_EMBEDDINGS_TIMEOUT_MS = 60_000;

// Exact loopback hostnames with an optional port. Anchored so that
// `localhost.evil.com` / `127.0.0.1.nip.io` never match.
const HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i;
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isAllowedHost(host?: string): boolean {
  if (typeof host !== 'string' || host.length === 0) return false;
  return HOST_RE.test(host.trim());
}

export function isAllowedOrigin(origin?: string): boolean {
  if (origin === undefined) return true; // same-origin GET / non-browser clients
  if (typeof origin !== 'string' || origin.length === 0 || origin === 'null') return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:') return false;
  if (url.username || url.password) return false;
  if (url.pathname !== '/' && url.pathname !== '') return false;
  return LOOPBACK_HOSTNAMES.has(url.hostname.toLowerCase());
}

export function isValidJsonContentType(contentType?: string): boolean {
  if (typeof contentType !== 'string') return false;
  const mime = contentType.split(';')[0]?.trim().toLowerCase();
  return mime === 'application/json';
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res: ServerResponse, status: number, code: string, message: string, extraHeaders?: Record<string, string>): void {
  sendJson(res, status, { error: { code, message } }, extraHeaders);
}

function headerValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Reads the request body as UTF-8 with a hard byte cap. */
function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(headerValue(req.headers['content-length']));
    if (Number.isFinite(declared) && declared > limit) {
      reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${limit} bytes`));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return; // keep draining so the client can read our 413
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', `Request body exceeds ${limit} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!tooLarge) reject(err);
    });
  });
}

async function readJsonObject(req: IncomingMessage): Promise<{ raw: string; json: Record<string, unknown> }> {
  if (!isValidJsonContentType(headerValue(req.headers['content-type']))) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
  }
  const raw = await readBody(req, MAX_BODY_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
  }
  return { raw, json: json as Record<string, unknown> };
}

/** Extracts a human-readable message from an upstream error body, preserving its text. */
function extractUpstreamMessage(text: string, status: number): string {
  const trimmed = text.trim();
  if (!trimmed) return `Upstream returned HTTP ${status}`;
  try {
    const j = JSON.parse(trimmed) as unknown;
    if (j && typeof j === 'object') {
      const rec = j as Record<string, unknown>;
      const err = rec.error;
      if (typeof err === 'string') return err;
      if (err && typeof err === 'object' && typeof (err as Record<string, unknown>).message === 'string') {
        return (err as Record<string, string>).message;
      }
      if (typeof rec.message === 'string') return rec.message;
      if (typeof rec.detail === 'string') return rec.detail;
    }
  } catch {
    /* plain text */
  }
  return trimmed.slice(0, 2000);
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function describeFetchError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    if (cause && typeof cause === 'object' && typeof (cause as Record<string, unknown>).code === 'string') {
      return `${err.message} (${(cause as Record<string, string>).code})`;
    }
    return err.message;
  }
  return String(err);
}

/** Waits for 'drain' but also wakes up when the response closes or the upstream is aborted. */
function waitForDrain(res: ServerResponse, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    res.on('drain', done);
    res.on('close', done);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Discards the rest of an unread request body so the client can read our
 * error response (closing the socket mid-upload would surface as ECONNRESET
 * instead of e.g. 413). Gives up and destroys the socket past a hard cap.
 */
const DRAIN_CAP_BYTES = 64 * 1024 * 1024;
function drainRequest(req: IncomingMessage): void {
  let drained = 0;
  req.on('data', (chunk: Buffer) => {
    drained += chunk.length;
    if (drained > DRAIN_CAP_BYTES) req.destroy();
  });
  req.resume();
}

export function createApiHandler(options: ApiHandlerOptions = {}): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const getFetch = (): FetchLike => options.fetch ?? globalThis.fetch;
  const discoverTimeoutMs = options.discoverTimeoutMs ?? 1500;
  const chatHeadersTimeoutMs = options.chatHeadersTimeoutMs ?? DEFAULT_CHAT_HEADERS_TIMEOUT_MS;
  const embeddingsTimeoutMs = options.embeddingsTimeoutMs ?? DEFAULT_EMBEDDINGS_TIMEOUT_MS;

  async function handleChat(req: IncomingMessage, res: ServerResponse, endpointId: string): Promise<void> {
    const endpoint = getEndpoint(endpointId);
    if (!endpoint) throw new HttpError(400, 'UNKNOWN_ENDPOINT', `Unknown endpointId: ${endpointId}`);
    const { raw } = await readJsonObject(req);

    const upstreamAbort = new AbortController();
    // Cancel upstream generation only when the client really goes away before
    // we finished writing. `req` 'close' fires as soon as the request body is
    // consumed, so it must NOT be used here.
    res.on('close', () => {
      if (!res.writableFinished) upstreamAbort.abort();
    });
    const headersTimer = setTimeout(() => upstreamAbort.abort(new Error('headers-timeout')), chatHeadersTimeoutMs);

    let upstream: Response;
    try {
      upstream = await getFetch()(`${endpoint.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        redirect: 'manual',
        signal: upstreamAbort.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
        body: raw,
      });
    } catch (err) {
      clearTimeout(headersTimer);
      if (res.destroyed || res.writableEnded) return;
      if (upstreamAbort.signal.aborted) {
        sendError(res, 504, 'UPSTREAM_TIMEOUT', `${endpoint.label} did not respond within ${Math.round(chatHeadersTimeoutMs / 1000)}s`);
      } else {
        sendError(res, 502, 'UPSTREAM_UNREACHABLE', `${endpoint.label} (${endpoint.baseUrl}) に接続できません: ${describeFetchError(err)}`);
      }
      return;
    }
    clearTimeout(headersTimer);

    if (isRedirect(upstream.status)) {
      void upstream.body?.cancel().catch(() => undefined);
      sendError(res, 502, 'UPSTREAM_REDIRECT', `Upstream redirect (${upstream.status}) refused`);
      return;
    }
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      sendError(res, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, 'UPSTREAM_ERROR', extractUpstreamMessage(text, upstream.status));
      return;
    }

    const upstreamType = upstream.headers.get('content-type') ?? '';
    if (!upstream.body) {
      sendError(res, 502, 'UPSTREAM_EMPTY', 'Upstream returned an empty body');
      return;
    }
    if (upstreamType.toLowerCase().includes('application/json')) {
      // Non-streaming upstream response (stream: false) — forward as JSON.
      const text = await upstream.text();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(text);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    res.flushHeaders();

    const reader = upstream.body.getReader();
    try {
      while (true) {
        if (upstreamAbort.signal.aborted || res.destroyed) break;
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const ok = res.write(value);
          if (!ok) await waitForDrain(res, upstreamAbort.signal);
        }
      }
    } catch {
      // Upstream aborted or failed mid-stream; nothing more to send.
    } finally {
      if (upstreamAbort.signal.aborted) {
        await reader.cancel().catch(() => undefined);
      } else {
        reader.releaseLock();
      }
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  }

  async function handleEmbeddings(req: IncomingMessage, res: ServerResponse, endpointId: string): Promise<void> {
    const endpoint = getEndpoint(endpointId);
    if (!endpoint) throw new HttpError(400, 'UNKNOWN_ENDPOINT', `Unknown endpointId: ${endpointId}`);
    const { raw } = await readJsonObject(req);

    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) ac.abort();
    });
    const timer = setTimeout(() => ac.abort(new Error('timeout')), embeddingsTimeoutMs);
    try {
      let upstream: Response;
      try {
        upstream = await getFetch()(`${endpoint.baseUrl}/v1/embeddings`, {
          method: 'POST',
          redirect: 'manual',
          signal: ac.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: raw,
        });
      } catch (err) {
        if (res.destroyed || res.writableEnded) return;
        if (ac.signal.aborted) sendError(res, 504, 'UPSTREAM_TIMEOUT', `${endpoint.label} embeddings timed out`);
        else sendError(res, 502, 'UPSTREAM_UNREACHABLE', `${endpoint.label} (${endpoint.baseUrl}) に接続できません: ${describeFetchError(err)}`);
        return;
      }
      if (isRedirect(upstream.status)) {
        void upstream.body?.cancel().catch(() => undefined);
        sendError(res, 502, 'UPSTREAM_REDIRECT', `Upstream redirect (${upstream.status}) refused`);
        return;
      }
      const text = await upstream.text();
      if (!upstream.ok) {
        sendError(res, upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, 'UPSTREAM_ERROR', extractUpstreamMessage(text, upstream.status));
        return;
      }
      try {
        JSON.parse(text);
      } catch {
        sendError(res, 502, 'UPSTREAM_INVALID_JSON', 'Upstream returned invalid JSON');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(text);
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        if (ac.signal.aborted) sendError(res, 504, 'UPSTREAM_TIMEOUT', `${endpoint.label} embeddings timed out`);
        else sendError(res, 502, 'UPSTREAM_ERROR', describeFetchError(err));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return async function apiHandler(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const rawUrl = req.url ?? '';
    if (rawUrl !== '/api' && !rawUrl.startsWith('/api/') && !rawUrl.startsWith('/api?')) return false;

    try {
      if (!isAllowedHost(headerValue(req.headers.host))) {
        throw new HttpError(403, 'FORBIDDEN_HOST', 'Host header must be a loopback address');
      }
      if (!isAllowedOrigin(headerValue(req.headers.origin))) {
        throw new HttpError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed');
      }

      const pathname = rawUrl.split('?')[0] ?? '';
      const method = (req.method ?? 'GET').toUpperCase();

      if (pathname === '/api/health') {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Use GET');
        sendJson(res, 200, { ok: true });
        return true;
      }

      if (pathname === '/api/llm/discover') {
        if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Use GET');
        const endpoints = await discoverAllEndpoints(discoverTimeoutMs, getFetch());
        sendJson(res, 200, { endpoints });
        return true;
      }

      const m = /^\/api\/llm\/([^/]+)\/(chat|embeddings)$/.exec(pathname);
      if (m) {
        if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Use POST');
        let endpointId: string;
        try {
          endpointId = decodeURIComponent(m[1] ?? '');
        } catch {
          throw new HttpError(400, 'UNKNOWN_ENDPOINT', 'Malformed endpointId');
        }
        if (endpointId === 'browser' || endpointId === 'webllm') {
          throw new HttpError(400, 'BROWSER_ONLY_ENDPOINT', `${endpointId} runs strictly in the browser (WebGPU) and cannot be proxied by the server`);
        }
        if (!getEndpoint(endpointId)) {
          throw new HttpError(400, 'UNKNOWN_ENDPOINT', `Unknown endpointId: ${endpointId}`);
        }
        if (m[2] === 'chat') await handleChat(req, res, endpointId);
        else await handleEmbeddings(req, res, endpointId);
        return true;
      }

      throw new HttpError(404, 'NOT_FOUND', `No API route for ${method} ${pathname}`);
    } catch (err) {
      if (err instanceof HttpError) {
        sendError(res, err.status, err.code, err.message);
        if (!req.complete) drainRequest(req);
      } else if (!res.headersSent && !res.destroyed) {
        sendError(res, 500, 'INTERNAL_ERROR', err instanceof Error ? err.message : String(err));
      } else if (!res.writableEnded) {
        res.end();
      }
      return true;
    }
  };
}
