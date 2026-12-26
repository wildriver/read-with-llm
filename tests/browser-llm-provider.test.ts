import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../server/api';
import {
  BROWSER_LLM_CONTEXT_LENGTH,
  BROWSER_LLM_ERROR_CODES,
  DEFAULT_BROWSER_LLM_MODEL_ID,
  getCuratedBrowserLlmModels,
  getBrowserLlmStatus,
  isWebGpuSupported,
  preloadBrowserLlmModel,
  streamBrowserLlmChat,
  subscribeBrowserLlmStatus,
  unloadBrowserLlmModel,
  type BrowserLlmEngineLike,
  type BrowserLlmGenerateOptions,
  type BrowserLlmRawEvent,
} from '../src/lib/llm/browserLlm';
import {
  discoverEndpoints,
  embedTexts,
  getRemoteTransport,
  parseParamsBillions,
  pickDefaultModels,
  resetRemoteTransports,
  streamChat,
} from '../src/lib/llm/client';
import { browserLlmMaxTokens, type PromptMessage } from '../src/lib/llm/prompts';
import { isReasoningIncomplete } from '../src/lib/llm/streamParser';
import type { BrowserLlmStatus, ChatRequest, EndpointInfo, ModelInfo, StreamEvent } from '../src/types/index';

afterEach(() => {
  resetRemoteTransports();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function browserEndpoint(reachable: boolean): EndpointInfo {
  return {
    id: 'browser',
    label: 'ブラウザ内蔵 (Transformers.js)',
    baseUrl: 'browser://webgpu',
    reachable,
    models: getCuratedBrowserLlmModels(),
  };
}

function remoteModel(id: string, params: string | undefined, loaded: boolean | null): ModelInfo {
  const m: ModelInfo = { endpointId: 'lmstudio', id, displayName: id, kind: 'chat', vision: 'unknown', loaded };
  if (params) m.params = params;
  return m;
}

function lmstudio(models: ModelInfo[]): EndpointInfo {
  return { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234', reachable: true, models };
}

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of it) out.push(ev);
  return out;
}

function fakeEngine(events: BrowserLlmRawEvent[], opts: { hang?: boolean } = {}): {
  engine: BrowserLlmEngineLike;
  calls: Array<{ messages: PromptMessage[]; options: BrowserLlmGenerateOptions }>;
} {
  const calls: Array<{ messages: PromptMessage[]; options: BrowserLlmGenerateOptions }> = [];
  const engine: BrowserLlmEngineLike = {
    async *generate(messages, options, signal) {
      calls.push({ messages, options });
      for (const ev of events) {
        if (signal.aborted) {
          yield { type: 'aborted' };
          return;
        }
        yield ev;
      }
      if (opts.hang && !signal.aborted) {
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        yield { type: 'aborted' };
      }
    },
  };
  return { engine, calls };
}

describe('curated Transformers.js VLM models', () => {
  it('lists 5 Vision-capable models with Qwen3.5 4B recommended', () => {
    const models = getCuratedBrowserLlmModels();
    expect(models).toHaveLength(5);
    expect(
      models.every(
        (m) =>
          m.endpointId === 'browser' &&
          m.kind === 'chat' &&
          m.vision === 'yes' &&
          m.contextLength === BROWSER_LLM_CONTEXT_LENGTH &&
          m.loaded === false,
      ),
    ).toBe(true);
    expect(models.filter((m) => m.recommended).map((m) => m.id)).toEqual([DEFAULT_BROWSER_LLM_MODEL_ID]);
    expect(DEFAULT_BROWSER_LLM_MODEL_ID).toBe('onnx-community/Qwen3.5-4B-ONNX-OPT');
  });

  it('reports no WebGPU in Node', () => {
    expect(isWebGpuSupported()).toBe(false);
    expect(getBrowserLlmStatus()).toMatchObject({ supported: false, phase: 'idle', modelId: null });
  });
});

describe('pickDefaultModels & discoverEndpoints', () => {
  const huge = remoteModel('qwen3.8-flash-next', '512x56B', false);
  const gemma = remoteModel('gemma-4-26b-a4b-it', '26B-A4B', false);

  it('defaults to browser + Qwen3.5 4B when WebGPU is reachable', () => {
    const picked = pickDefaultModels([browserEndpoint(true), lmstudio([remoteModel('muse-glimmer', undefined, true)])]);
    expect(picked).toEqual({
      endpointId: 'browser',
      chatModelId: 'onnx-community/Qwen3.5-4B-ONNX-OPT',
      embeddingEndpointId: null,
      embeddingModelId: null,
    });
  });

  it('falls back to a remote server when WebGPU is unreachable', () => {
    const picked = pickDefaultModels([
      browserEndpoint(false),
      lmstudio([huge, gemma, { ...remoteModel('nomic-embed-text', undefined, null), kind: 'embedding' }]),
    ]);
    expect(picked).toEqual({
      endpointId: 'lmstudio',
      chatModelId: 'gemma-4-26b-a4b-it',
      embeddingEndpointId: 'lmstudio',
      embeddingModelId: 'nomic-embed-text',
    });
  });

  it('returns browser + unreachable stubs when /api/llm/discover fails (static hosting)', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    const eps = await discoverEndpoints();
    expect(eps.map((e) => e.id)).toEqual(['browser', 'lmstudio', 'ollama', 'llamacpp', 'vllm']);
    expect(eps[0]).toMatchObject({ id: 'browser', reachable: true });
    expect(eps[0]!.models).toHaveLength(5);
    expect(eps.slice(1).every((e) => !e.reachable && e.transport === 'direct')).toBe(true);
  });

  it('falls back to direct 127.0.0.1 LM Studio discovery and routes chat/embeddings directly', async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calledUrls.push(url);
        if (url === '/api/llm/discover') {
          return new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
        }
        if (url === 'http://127.0.0.1:1234/api/v1/models') {
          return new Response(
            JSON.stringify({
              models: [
                {
                  key: 'gemma-4-26b-a4b-it',
                  display_name: 'Gemma 4 26B A4B',
                  type: 'vlm',
                  params_string: '26B-A4B',
                  capabilities: { vision: true },
                  max_context_length: 262144,
                  loaded_instances: [{ config: { context_length: 32768 } }],
                },
                {
                  key: 'text-embedding-nomic-embed-text-v1.5',
                  type: 'embedding',
                  loaded_instances: [],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'http://127.0.0.1:1234/v1/chat/completions') {
          return new Response('data: {"choices":[{"delta":{"content":"direct"}}]}\n\ndata: [DONE]\n\n', {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        if (url === 'http://127.0.0.1:1234/v1/embeddings') {
          return new Response(JSON.stringify({ data: [{ index: 0, embedding: [0.1, 0.2] }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return Promise.reject(new TypeError('connection refused'));
      }),
    );

    const eps = await discoverEndpoints();
    const lm = eps.find((e) => e.id === 'lmstudio')!;
    expect(lm.reachable).toBe(true);
    expect(lm.transport).toBe('direct');
    expect(getRemoteTransport('lmstudio')).toBe('direct');
    expect(lm.models).toEqual([
      {
        endpointId: 'lmstudio',
        id: 'gemma-4-26b-a4b-it',
        displayName: 'Gemma 4 26B A4B',
        kind: 'chat',
        vision: 'yes',
        loaded: true,
        contextLength: 32768,
        maxContextLength: 262144,
        params: '26B-A4B',
      },
      {
        endpointId: 'lmstudio',
        id: 'text-embedding-nomic-embed-text-v1.5',
        displayName: 'text-embedding-nomic-embed-text-v1.5',
        kind: 'embedding',
        vision: 'unknown',
        loaded: false,
      },
    ]);

    const chatEvents = await collect(
      streamChat(
        {
          endpointId: 'lmstudio',
          modelId: 'gemma-4-26b-a4b-it',
          contextLength: 32768,
          scope: { kind: 'document' },
          userPrompt: 'hello',
          history: [],
          retrieval: { modeUsed: 'bm25', citations: [] },
          explainStyle: 'concise',
          temperature: 0.2,
          maxTokens: 512,
        },
        new AbortController().signal,
      ),
    );
    expect(chatEvents.some((e) => e.type === 'content')).toBe(true);

    const vectors = await embedTexts('lmstudio', 'text-embedding-nomic-embed-text-v1.5', ['test'], 'query');
    expect(vectors).toHaveLength(1);
    expect(Array.from(vectors[0]!)).toEqual([expect.closeTo(0.1), expect.closeTo(0.2)]);
    expect(calledUrls).toContain('http://127.0.0.1:1234/v1/chat/completions');
    expect(calledUrls).toContain('http://127.0.0.1:1234/v1/embeddings');
    expect(calledUrls).not.toContain('/api/llm/lmstudio/chat');
    expect(calledUrls).not.toContain('/api/llm/lmstudio/embeddings');
  });

  it('uses proxy transport and skips direct probes when /api/llm/discover succeeds', async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calledUrls.push(url);
        return new Response(
          JSON.stringify({
            endpoints: [
              { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234', reachable: false, models: [], error: 'ECONNREFUSED' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const eps = await discoverEndpoints();
    expect(calledUrls).toEqual(['/api/llm/discover']);
    expect(eps.slice(1).every((e) => e.transport === 'proxy')).toBe(true);
    expect(getRemoteTransport('lmstudio')).toBe('proxy');
  });

  it('rejects immediately without probing 127.0.0.1 when signal is already aborted', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const ac = new AbortController();
    ac.abort();
    await expect(discoverEndpoints(ac.signal)).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses GPU embeddings in browser mode (BM25 only)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(embedTexts('browser', 'x', ['a'], 'document')).rejects.toThrow(/BM25/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('parses model parameter counts and clamps max tokens', () => {
    expect(parseParamsBillions('E2B')).toBe(2);
    expect(parseParamsBillions('4B')).toBe(4);
    expect(browserLlmMaxTokens(8192, 4096)).toBe(2048);
    expect(browserLlmMaxTokens(8192, 512)).toBe(512);
    expect(browserLlmMaxTokens(512, 4000)).toBe(256);
  });
});

describe('streamBrowserLlmChat', () => {
  const OPTS: BrowserLlmGenerateOptions = {
    modelId: DEFAULT_BROWSER_LLM_MODEL_ID,
    temperature: 0.3,
    maxTokens: 1024,
  };

  it('handles prefilled <think> from Qwen3.5 template', async () => {
    const { engine, calls } = fakeEngine([
      { type: 'start', initialInThinking: true },
      { type: 'chunk', text: 'まず式を' },
      { type: 'chunk', text: '確認</thi' },
      { type: 'chunk', text: 'nk>\n\nこの式は損失関数です。' },
      { type: 'done', finishReason: 'stop' },
    ]);
    const msgs: PromptMessage[] = [
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
          { type: 'text', text: 'この数式を解説して' },
        ],
      },
    ];
    const events = await collect(streamBrowserLlmChat(msgs, OPTS, new AbortController().signal, engine));
    expect(calls[0]!.messages).toEqual(msgs);
    expect(events.filter((e) => e.type === 'reasoning').map((e) => (e as { text: string }).text).join('')).toBe('まず式を確認');
    expect(events.filter((e) => e.type === 'content').map((e) => (e as { text: string }).text).join('')).toBe('この式は損失関数です。');
    expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'stop' });
    expect(isReasoningIncomplete(events.at(-1)!)).toBe(false);
  });

  it('splits Gemma 4 <|channel>thought...<channel|> across chunks', async () => {
    const { engine } = fakeEngine([
      { type: 'start', initialInThinking: false },
      { type: 'chunk', text: '<|chan' },
      { type: 'chunk', text: 'nel>thought\n推論' },
      { type: 'chunk', text: '中<chan' },
      { type: 'chunk', text: 'nel|>\n答えは $$E=mc^2$$' },
      { type: 'done', finishReason: 'stop' },
    ]);
    const events = await collect(streamBrowserLlmChat([{ role: 'user', content: 'hi' }], OPTS, new AbortController().signal, engine));
    expect(events.filter((e) => e.type === 'reasoning').map((e) => (e as { text: string }).text).join('')).toBe('推論中');
    expect(events.filter((e) => e.type === 'content').map((e) => (e as { text: string }).text).join('')).toBe('答えは $$E=mc^2$$');
  });

  it('emits ABORTED on mid-stream abort', async () => {
    const ac = new AbortController();
    const { engine } = fakeEngine([{ type: 'start' }, { type: 'chunk', text: '途中' }], { hang: true });
    const out: StreamEvent[] = [];
    for await (const ev of streamBrowserLlmChat([{ role: 'user', content: 'hi' }], OPTS, ac.signal, engine)) {
      out.push(ev);
      if (ev.type === 'content') ac.abort();
    }
    expect(out.at(-1)).toMatchObject({ type: 'error', code: 'ABORTED' });
  });

  it('reports WEBGPU_UNSUPPORTED without engine override in Node', async () => {
    const events = await collect(streamBrowserLlmChat([{ role: 'user', content: 'hi' }], OPTS, new AbortController().signal));
    expect(events).toEqual([
      { type: 'error', code: BROWSER_LLM_ERROR_CODES.WEBGPU_UNSUPPORTED, message: 'このブラウザは WebGPU に対応していません' },
    ]);
  });

  it('rejects preload when WebGPU is absent and notifies subscribers', async () => {
    const seen: BrowserLlmStatus[] = [];
    const unsub = subscribeBrowserLlmStatus((s) => seen.push(s));
    await expect(preloadBrowserLlmModel(DEFAULT_BROWSER_LLM_MODEL_ID)).rejects.toThrow(/WebGPU/);
    await unloadBrowserLlmModel();
    unsub();
    expect(seen.some((s) => s.phase === 'error')).toBe(true);
    expect(seen.at(-1)?.phase).toBe('idle');
  });
});

describe('worker lifecycle with fake Worker', () => {
  type Listener = (ev: { data?: unknown; message?: string }) => void;

  class FakeWorker {
    static instances: FakeWorker[] = [];
    posted: unknown[] = [];
    terminated = false;
    private listeners = new Map<string, Listener[]>();

    constructor() {
      FakeWorker.instances.push(this);
    }
    addEventListener(type: string, fn: Listener): void {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    postMessage(msg: unknown): void {
      this.posted.push(msg);
      const m = msg as { type: string; loadId?: number; requestId?: number };
      if (m.type === 'unload') {
        queueMicrotask(() => this.emit('message', { data: { type: 'unloaded', requestId: m.requestId } }));
      }
    }
    terminate(): void {
      this.terminated = true;
    }
    emit(type: string, ev: { data?: unknown; message?: string }): void {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
  }

  afterEach(async () => {
    await unloadBrowserLlmModel();
    FakeWorker.instances = [];
  });

  it('deduplicates concurrent loads, forwards progress, and recovers from GPU loss', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('Worker', FakeWorker as unknown as typeof Worker);

    const p1 = preloadBrowserLlmModel(DEFAULT_BROWSER_LLM_MODEL_ID);
    const p2 = preloadBrowserLlmModel(DEFAULT_BROWSER_LLM_MODEL_ID);
    await new Promise((r) => setTimeout(r, 0));
    expect(FakeWorker.instances).toHaveLength(1);
    const w = FakeWorker.instances[0]!;
    const loadMsg = w.posted[0] as { type: 'load'; loadId: number };
    expect(loadMsg.type).toBe('load');

    w.emit('message', { data: { type: 'progress', loadId: loadMsg.loadId, modelId: DEFAULT_BROWSER_LLM_MODEL_ID, progress: 0.5, text: 'half' } });
    expect(getBrowserLlmStatus()).toMatchObject({ phase: 'loading', progress: 0.5 });

    w.emit('message', { data: { type: 'loaded', loadId: loadMsg.loadId, modelId: DEFAULT_BROWSER_LLM_MODEL_ID } });
    await Promise.all([p1, p2]);
    expect(getBrowserLlmStatus()).toMatchObject({ phase: 'ready', modelId: DEFAULT_BROWSER_LLM_MODEL_ID });

    // Simulate GPU device lost during generation: invalidates holder
    const eventsPromise = collect(
      streamBrowserLlmChat(
        [{ role: 'user', content: 'test' }],
        { modelId: DEFAULT_BROWSER_LLM_MODEL_ID, temperature: 0.2, maxTokens: 256 },
        new AbortController().signal,
      ),
    );
    await new Promise((r) => setTimeout(r, 0));
    const genMsg = w.posted.find((m) => (m as { type: string }).type === 'generate') as { requestId: number };
    w.emit('message', { data: { type: 'gen_error', requestId: genMsg.requestId, message: 'WebGPU device lost' } });
    const events = await eventsPromise;
    expect(events.at(-1)).toMatchObject({ type: 'error', code: BROWSER_LLM_ERROR_CODES.GENERATION_FAILED });
    expect(getBrowserLlmStatus().phase).toBe('error');
  });
});

describe('server proxy rejects browser endpoint', () => {
  let server: http.Server;
  let port: number;
  const fetchMock = vi.fn();

  beforeAll(async () => {
    const handler = createApiHandler({ fetch: fetchMock as unknown as typeof fetch });
    server = http.createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  function post(path: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path,
          headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json' },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end('{}');
    });
  }

  it('returns 400 BROWSER_ONLY_ENDPOINT for /browser endpoints', async () => {
    for (const p of ['/api/llm/browser/chat', '/api/llm/browser/embeddings']) {
      const r = await post(p);
      expect(r.status, p).toBe(400);
      expect(JSON.parse(r.body).error.code).toBe('BROWSER_ONLY_ENDPOINT');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('streamChat routes browser requests cleanly', () => {
  it('forwards region image_url to remote OpenAI-compatible servers', async () => {
    let sentBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response('data: {"choices":[{"delta":{"content":"解説"}}]}\n\ndata: [DONE]\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }),
    );

    const req: ChatRequest = {
      endpointId: 'lmstudio',
      modelId: 'gemma-4-26b-a4b-it',
      contextLength: 8192,
      scope: {
        kind: 'region',
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        width: 200,
        height: 80,
        page: 4,
        sources: [{ page: 4, rects: [[10, 20, 210, 100]] }],
        nearbyText: 'where λ controls the privacy trade-off.',
      },
      userPrompt: 'この数式を解説して',
      history: [],
      retrieval: { modeUsed: 'bm25', citations: [] },
      explainStyle: 'concise',
      temperature: 0.2,
      maxTokens: 1024,
      isInitialSelectionExplain: true,
    };

    const events = await collect(streamChat(req, new AbortController().signal));
    expect(events.some((e) => e.type === 'content')).toBe(true);
    const messages = (sentBody as unknown as { messages: PromptMessage[] }).messages;
    const last = messages.at(-1)!;
    expect(Array.isArray(last.content)).toBe(true);
    if (Array.isArray(last.content)) {
      expect(last.content[0]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } });
      expect(last.content[1]?.type).toBe('text');
    }
  });
});
