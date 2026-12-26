import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiHandler, isAllowedHost, isAllowedOrigin, isValidJsonContentType, MAX_BODY_BYTES } from '../server/api';
import { classifyModelKind, getEndpoint, parseLmStudioNativeModels } from '../server/endpoints';
import { resolveStaticPath } from '../server/static';

// Never let a test reach a real local LLM server (LM Studio may be running).
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (() => Promise.reject(new Error('network disabled in tests'))) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

type FetchMock = ReturnType<typeof vi.fn<(url: string, init: RequestInit) => Promise<Response>>>;

let server: http.Server;
let port: number;
let fetchMock: FetchMock;

beforeAll(async () => {
  fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const handler = createApiHandler({ fetch: fetchMock as unknown as typeof fetch });
  server = http.createServer((req, res) => {
    void handler(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 418;
        res.end('not api');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

afterEach(() => {
  fetchMock.mockReset();
});

interface Resp {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(opts: { method?: string; path: string; headers?: Record<string, string>; body?: string | Buffer }): Promise<Resp> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method: opts.method ?? 'GET',
        path: opts.path,
        headers: { Host: `127.0.0.1:${port}`, ...opts.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          settled = true;
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', (e) => !settled && reject(e));
      },
    );
    req.on('error', (e) => {
      // The server may close the socket while we are still uploading (413).
      if (!settled) setTimeout(() => !settled && reject(e), 200);
    });
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

const jsonHeaders = { 'Content-Type': 'application/json' };

describe('validation helpers', () => {
  it('accepts only loopback Host headers', () => {
    for (const ok of ['127.0.0.1', '127.0.0.1:4173', 'localhost', 'LOCALHOST:5173', '[::1]', '[::1]:8080']) {
      expect(isAllowedHost(ok), ok).toBe(true);
    }
    for (const bad of [undefined, '', 'evil.com', 'localhost.evil.com', '127.0.0.1.nip.io', 'evil.com:127.0.0.1', '0.0.0.0', '192.168.1.2:4173', 'localhost:abc', '::1']) {
      expect(isAllowedHost(bad), String(bad)).toBe(false);
    }
  });

  it('accepts only http loopback Origins (or none)', () => {
    expect(isAllowedOrigin(undefined)).toBe(true);
    for (const ok of ['http://127.0.0.1:5173', 'http://localhost:4173', 'http://localhost', 'http://[::1]:5173']) {
      expect(isAllowedOrigin(ok), ok).toBe(true);
    }
    for (const bad of ['null', '', 'https://localhost:5173', 'http://evil.com', 'http://localhost.evil.com', 'http://127.0.0.1.nip.io', 'file://', 'chrome-extension://abc', 'not a url']) {
      expect(isAllowedOrigin(bad), bad).toBe(false);
    }
  });

  it('requires application/json content type', () => {
    expect(isValidJsonContentType('application/json')).toBe(true);
    expect(isValidJsonContentType('Application/JSON; charset=utf-8')).toBe(true);
    expect(isValidJsonContentType(undefined)).toBe(false);
    expect(isValidJsonContentType('text/plain')).toBe(false);
    expect(isValidJsonContentType('application/x-www-form-urlencoded')).toBe(false);
    expect(isValidJsonContentType('multipart/form-data; boundary=x')).toBe(false);
  });

  it('endpoint lookup is prototype-safe', () => {
    expect(getEndpoint('lmstudio')?.baseUrl).toBe('http://127.0.0.1:1234');
    expect(getEndpoint('constructor')).toBeUndefined();
    expect(getEndpoint('__proto__')).toBeUndefined();
    expect(getEndpoint('http://evil.com')).toBeUndefined();
  });
});

describe('model discovery parsing', () => {
  it('classifies models', () => {
    expect(classifyModelKind('text-embedding-nomic-embed-text-v1.5', 'embedding')).toBe('embedding');
    expect(classifyModelKind('bge-m3')).toBe('embedding');
    expect(classifyModelKind('flux-schnell-t2i')).toBe('image');
    expect(classifyModelKind('qwen3-8b', 'llm')).toBe('chat');
  });

  it('parses the LM Studio native API', () => {
    const models = parseLmStudioNativeModels({
      models: [
        {
          type: 'llm',
          key: 'qwen/qwen3-8b',
          display_name: 'Qwen3 8B',
          params_string: '8B',
          loaded_instances: [{ config: { context_length: 16384 } }],
          max_context_length: 40960,
          capabilities: { vision: false },
        },
        { type: 'embedding', key: 'text-embedding-nomic-embed-text-v1.5', loaded_instances: [], max_context_length: 2048 },
      ],
    });
    expect(models).toEqual([
      {
        endpointId: 'lmstudio',
        id: 'qwen/qwen3-8b',
        displayName: 'Qwen3 8B',
        kind: 'chat',
        vision: 'no',
        loaded: true,
        contextLength: 16384,
        maxContextLength: 40960,
        params: '8B',
      },
      {
        endpointId: 'lmstudio',
        id: 'text-embedding-nomic-embed-text-v1.5',
        displayName: 'text-embedding-nomic-embed-text-v1.5',
        kind: 'embedding',
        vision: 'unknown',
        loaded: false,
        maxContextLength: 2048,
      },
    ]);
    expect(parseLmStudioNativeModels({ data: [] })).toBeNull();
  });
});

describe('API routing & security', () => {
  it('serves /api/health', async () => {
    const r = await request({ path: '/api/health' });
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('ignores non-API paths', async () => {
    const r = await request({ path: '/index.html' });
    expect(r.status).toBe(418);
  });

  it('rejects foreign Host headers (DNS rebinding) with 403', async () => {
    for (const host of ['evil.com', 'localhost.evil.com', `evil.com:${port}`]) {
      const r = await request({ path: '/api/health', headers: { Host: host } });
      expect(r.status, host).toBe(403);
      expect(JSON.parse(r.body).error.code).toBe('FORBIDDEN_HOST');
    }
  });

  it('rejects foreign Origins with 403', async () => {
    for (const origin of ['http://evil.com', 'null', 'https://localhost:5173', 'http://localhost.evil.com']) {
      const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: { ...jsonHeaders, Origin: origin }, body: '{}' });
      expect(r.status, origin).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts loopback Origins', async () => {
    const r = await request({ path: '/api/health', headers: { Origin: 'http://localhost:5173' } });
    expect(r.status).toBe(200);
  });

  it('rejects unknown endpointId with 400 and never fetches', async () => {
    for (const id of ['openai', 'constructor', '__proto__', encodeURIComponent('http://evil.com')]) {
      const r = await request({ method: 'POST', path: `/api/llm/${id}/chat`, headers: jsonHeaders, body: '{"model":"x"}' });
      expect(r.status, id).toBe(400);
      expect(JSON.parse(r.body).error.code).toBe('UNKNOWN_ENDPOINT');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects non-JSON POST bodies with 415', async () => {
    const r1 = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    expect(r1.status).toBe(415);
    const r2 = await request({ method: 'POST', path: '/api/llm/ollama/embeddings', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=b' });
    expect(r2.status).toBe(415);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: jsonHeaders, body: '{not json' });
    expect(r.status).toBe(400);
  });

  it('rejects oversized bodies with 413 (declared Content-Length)', async () => {
    const big = Buffer.alloc(MAX_BODY_BYTES + 1, 0x20);
    const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: jsonHeaders, body: big });
    expect(r.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects oversized bodies with 413 (chunked, no Content-Length)', async () => {
    const r = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: '/api/llm/lmstudio/embeddings', headers: { Host: `127.0.0.1:${port}`, ...jsonHeaders, 'Transfer-Encoding': 'chunked' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', () => setTimeout(() => reject(new Error('no response')), 500));
      const piece = Buffer.alloc(512 * 1024, 0x20);
      let sent = 0;
      const pump = () => {
        while (sent <= MAX_BODY_BYTES + piece.length) {
          sent += piece.length;
          if (!req.write(piece)) {
            req.once('drain', pump);
            return;
          }
        }
        req.end();
      };
      pump();
    });
    expect(r).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 404 for unmatched API routes and 405 for wrong methods', async () => {
    expect((await request({ path: '/api/nope' })).status).toBe(404);
    expect((await request({ path: '/api/llm/lmstudio/chat' })).status).toBe(405);
  });

  it('refuses upstream redirects with 502 and uses redirect: manual', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'http://evil.com/' } }));
    const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: jsonHeaders, body: '{"model":"m","stream":true}' });
    expect(r.status).toBe(502);
    expect(JSON.parse(r.body).error.code).toBe('UPSTREAM_REDIRECT');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:1234/v1/chat/completions');
    expect(init.redirect).toBe('manual');

    fetchMock.mockResolvedValue(new Response(null, { status: 307, headers: { Location: 'http://evil.com/' } }));
    const r2 = await request({ method: 'POST', path: '/api/llm/vllm/embeddings', headers: jsonHeaders, body: '{"model":"m","input":["a"]}' });
    expect(r2.status).toBe(502);
    expect(fetchMock.mock.calls[1]![0]).toBe('http://127.0.0.1:8000/v1/embeddings');
  });

  it('forwards upstream error status with its message', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: 'context length exceeded (n_ctx: 4096)' } }), { status: 400, headers: { 'Content-Type': 'application/json' } }));
    const r = await request({ method: 'POST', path: '/api/llm/llamacpp/chat', headers: jsonHeaders, body: '{"model":"m"}' });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body).error.message).toContain('n_ctx: 4096');
  });

  it('returns 502 when the upstream is unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const r = await request({ method: 'POST', path: '/api/llm/ollama/chat', headers: jsonHeaders, body: '{"model":"m"}' });
    expect(r.status).toBe(502);
  });

  it('discovers endpoints through the injected fetch (LM Studio native first)', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === 'http://127.0.0.1:1234/api/v1/models') {
        return new Response(JSON.stringify({ models: [{ type: 'llm', key: 'gemma-3-12b', loaded_instances: [] }] }), { status: 200 });
      }
      throw new TypeError('fetch failed');
    });
    const r = await request({ path: '/api/llm/discover' });
    expect(r.status).toBe(200);
    const { endpoints } = JSON.parse(r.body) as { endpoints: Array<{ id: string; reachable: boolean; models: unknown[] }> };
    expect(endpoints.map((e) => e.id)).toEqual(['lmstudio', 'ollama', 'llamacpp', 'vllm']);
    expect(endpoints[0]!.reachable).toBe(true);
    expect(endpoints[0]!.models).toHaveLength(1);
    expect(endpoints.slice(1).every((e) => !e.reachable)).toBe(true);
    for (const [, init] of fetchMock.mock.calls) expect(init.redirect).toBe('manual');
  });

  it('streams SSE back with the right headers and forwards the body verbatim', async () => {
    const sse = 'data: {"choices":[{"delta":{"content":"こんにちは"}}]}\n\ndata: [DONE]\n\n';
    fetchMock.mockResolvedValue(new Response(sse, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: jsonHeaders, body: '{"model":"m","stream":true}' });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('text/event-stream; charset=utf-8');
    expect(r.headers['cache-control']).toBe('no-cache');
    expect(r.headers['x-accel-buffering']).toBe('no');
    expect(r.body).toBe(sse);
    expect(fetchMock.mock.calls[0]![1].body).toBe('{"model":"m","stream":true}');
  });
});

describe('upstream cancellation', () => {
  function hangingUpstream(): { signalRef: { current: AbortSignal | null }; impl: (url: string, init: RequestInit) => Promise<Response> } {
    const signalRef: { current: AbortSignal | null } = { current: null };
    const impl = async (_url: string, init: RequestInit) => {
      signalRef.current = init.signal ?? null;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'));
          init.signal?.addEventListener('abort', () => controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
    return { signalRef, impl };
  }

  async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
    const start = Date.now();
    while (!cond()) {
      if (Date.now() - start > ms) throw new Error('timeout waiting for condition');
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it('does NOT abort upstream when the request body is consumed (req close), but DOES when the client disconnects', async () => {
    const { signalRef, impl } = hangingUpstream();
    fetchMock.mockImplementation(impl);
    const firstChunk = await new Promise<{ req: http.ClientRequest; res: http.IncomingMessage }>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: '/api/llm/lmstudio/chat', headers: { Host: `127.0.0.1:${port}`, ...jsonHeaders } },
        (res) => {
          res.once('data', () => resolve({ req, res }));
        },
      );
      req.on('error', () => undefined);
      req.end('{"model":"m","stream":true}');
      setTimeout(() => reject(new Error('no data')), 2000);
    });
    expect(signalRef.current).not.toBeNull();
    // The request body has been fully read (so `req` 'close' already fired server-side);
    // generation must continue.
    await new Promise((r) => setTimeout(r, 100));
    expect(signalRef.current!.aborted).toBe(false);

    // Client goes away mid-stream → upstream must be cancelled.
    firstChunk.res.destroy();
    firstChunk.req.destroy();
    await waitFor(() => signalRef.current!.aborted);
    expect(signalRef.current!.aborted).toBe(true);
  });

  it('does not abort upstream after a normally completed stream', async () => {
    let captured: AbortSignal | null = null;
    fetchMock.mockImplementation(async (_url, init) => {
      captured = init.signal ?? null;
      return new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });
    const r = await request({ method: 'POST', path: '/api/llm/lmstudio/chat', headers: jsonHeaders, body: '{"model":"m"}' });
    expect(r.status).toBe(200);
    await new Promise((res) => setTimeout(res, 50));
    expect(captured).not.toBeNull();
    expect(captured!.aborted).toBe(false);
  });
});

describe('static path resolution', () => {
  const dist = '/srv/app/dist';
  it('keeps paths inside dist', () => {
    expect(resolveStaticPath(dist, '/assets/app.js')).toBe('/srv/app/dist/assets/app.js');
    expect(resolveStaticPath(dist, '/')).toBe('/srv/app/dist');
  });
  it('blocks traversal, encoded traversal, NUL and malformed escapes', () => {
    expect(resolveStaticPath(dist, '/../secret')).toBe('/srv/app/dist/secret');
    expect(resolveStaticPath(dist, '/%2e%2e/%2e%2e/etc/passwd')).toBe('/srv/app/dist/etc/passwd');
    expect(resolveStaticPath(dist, '/..%5c..%5cetc/passwd')).toBe('/srv/app/dist/etc/passwd');
    expect(resolveStaticPath(dist, '/a%00b')).toBeNull();
    expect(resolveStaticPath(dist, '/%E0%A4%A')).toBeNull();
    for (const p of ['/../x', '/%2e%2e/x', '/..%2f..%2fx']) {
      const r = resolveStaticPath(dist, p);
      expect(r === null || r.startsWith(dist + '/') || r === dist).toBe(true);
    }
  });
});
