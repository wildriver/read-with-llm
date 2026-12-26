import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../server/api';
import { discoverEndpoints, embedTexts, parseParamsBillions, pickDefaultModels, streamChat } from '../src/lib/llm/client';
import { webLlmMaxTokens } from '../src/lib/llm/prompts';
import { isReasoningIncomplete } from '../src/lib/llm/streamParser';
import {
  DEFAULT_WEBLLM_MODEL_ID,
  getCuratedWebLlmModels,
  getWebLlmStatus,
  isWebGpuSupported,
  preloadWebLlmModel,
  streamWebLlmChat,
  subscribeWebLlmStatus,
  unloadWebLlmModel,
  type WebLlmChatRequest,
  type WebLlmChunk,
  type WebLlmEngineLike,
} from '../src/lib/llm/webllm';
import type { ChatRequest, EndpointInfo, ModelInfo, StreamEvent, WebLlmStatus } from '../src/types/index';

/* The real package needs WebGPU: replace its engine factory for lifecycle tests. */
const webllmMock = vi.hoisted(() => ({
  calls: [] as Array<{
    worker: unknown;
    modelId: string;
    config: { initProgressCallback?: (r: { progress: number; text: string; timeElapsed: number }) => void };
    resolve: (engine: unknown) => void;
    reject: (err: unknown) => void;
  }>,
}));
vi.mock('@mlc-ai/web-llm', () => ({
  CreateWebWorkerMLCEngine: (worker: unknown, modelId: string, config: (typeof webllmMock.calls)[number]['config']) =>
    new Promise((resolve, reject) => webllmMock.calls.push({ worker, modelId, config, resolve, reject })),
  WebWorkerMLCEngineHandler: class {},
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function webllmEndpoint(reachable: boolean): EndpointInfo {
  return { id: 'webllm', label: 'ブラウザ内蔵 (WebLLM)', baseUrl: 'browser://webgpu', reachable, models: getCuratedWebLlmModels() };
}

function remoteModel(id: string, params: string | undefined, loaded: boolean | null): ModelInfo {
  const m: ModelInfo = { endpointId: 'lmstudio', id, displayName: id, kind: 'chat', vision: 'unknown', loaded };
  if (params) m.params = params;
  return m;
}

function lmstudio(models: ModelInfo[]): EndpointInfo {
  return { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234', reachable: true, models };
}

describe('curated WebLLM models', () => {
  it('lists the 10 chat-only models with Qwen3 4B recommended', () => {
    const models = getCuratedWebLlmModels();
    expect(models).toHaveLength(10);
    expect(models.every((m) => m.endpointId === 'webllm' && m.kind === 'chat' && m.vision === 'no' && m.contextLength === 4096)).toBe(true);
    expect(models.every((m) => m.loaded === false)).toBe(true);
    expect(models.filter((m) => m.recommended).map((m) => m.id)).toEqual([DEFAULT_WEBLLM_MODEL_ID]);
    expect(models.find((m) => m.id === 'Qwen3.5-9B-q4f16_1-MLC')).toMatchObject({ displayName: 'Qwen3.5 9B (高精度)', params: '9B', vramMb: 6433 });
  });

  it('does not report WebGPU in Node', () => {
    expect(isWebGpuSupported()).toBe(false);
    expect(getWebLlmStatus()).toMatchObject({ supported: false, phase: 'idle', modelId: null });
  });
});

describe('pickDefaultModels with WebLLM', () => {
  const huge = remoteModel('qwen3.8-flash-next', '512x56B', false);
  const gemma = remoteModel('gemma-4-26b-a4b-it', '26B-A4B', false);
  const qwen = remoteModel('qwen3.6-35b-a3b', '35B-A3B', false);

  it('defaults to webllm + Qwen3 4B when WebGPU is reachable, without embeddings', () => {
    const picked = pickDefaultModels([webllmEndpoint(true), lmstudio([remoteModel('muse-glimmer', undefined, true)])]);
    expect(picked).toEqual({ endpointId: 'webllm', chatModelId: 'Qwen3-4B-q4f16_1-MLC', embeddingEndpointId: null, embeddingModelId: null });
  });

  it('falls back to a remote server when webllm is unreachable', () => {
    const picked = pickDefaultModels([
      webllmEndpoint(false),
      lmstudio([gemma, { ...remoteModel('nomic-embed-text', undefined, null), kind: 'embedding' }]),
    ]);
    expect(picked).toEqual({ endpointId: 'lmstudio', chatModelId: 'gemma-4-26b-a4b-it', embeddingEndpointId: 'lmstudio', embeddingModelId: 'nomic-embed-text' });
  });

  it('deprioritises huge unloaded models (512x56B) below compact/medium ones', () => {
    const picked = pickDefaultModels([webllmEndpoint(false), lmstudio([huge, gemma, qwen])]);
    expect(['gemma-4-26b-a4b-it', 'qwen3.6-35b-a3b']).toContain(picked.chatModelId);
    expect(picked.chatModelId).not.toBe('qwen3.8-flash-next');

    const onlyGemma = pickDefaultModels([webllmEndpoint(false), lmstudio([huge, gemma])]);
    expect(onlyGemma.chatModelId).toBe('gemma-4-26b-a4b-it');
  });

  it('prefers a loaded model, even a huge one', () => {
    expect(pickDefaultModels([webllmEndpoint(false), lmstudio([gemma, { ...qwen, loaded: true }])]).chatModelId).toBe('qwen3.6-35b-a3b');
    expect(pickDefaultModels([webllmEndpoint(false), lmstudio([gemma, { ...huge, loaded: true }])]).chatModelId).toBe('qwen3.8-flash-next');
  });

  it('parses parameter sizes', () => {
    expect(parseParamsBillions('1T')).toBe(1000);
    expect(parseParamsBillions('512x56B')).toBe(512 * 56);
    expect(parseParamsBillions('90B')).toBe(90);
    expect(parseParamsBillions('35B-A3B')).toBe(35);
    expect(parseParamsBillions('26B-A4B')).toBe(26);
    expect(parseParamsBillions('E2B')).toBe(2);
    expect(parseParamsBillions('1.7B')).toBe(1.7);
    expect(parseParamsBillions(undefined, 'gemma-4-26b-a4b-it')).toBe(26);
    expect(parseParamsBillions(undefined, 'qwen3.6-35b-a3b')).toBe(35);
    expect(parseParamsBillions(undefined, 'muse-glimmer')).toBeNull();
  });
});

describe('discoverEndpoints resilience', () => {
  it('returns webllm + unreachable stubs when /api/llm/discover rejects (static hosting)', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    const eps = await discoverEndpoints();
    expect(eps.map((e) => e.id)).toEqual(['webllm', 'lmstudio', 'ollama', 'llamacpp', 'vllm']);
    expect(eps[0]).toMatchObject({ id: 'webllm', label: 'ブラウザ内蔵 (WebLLM)', baseUrl: 'browser://webgpu', reachable: true });
    expect(eps[0]!.models).toHaveLength(10);
    expect(eps.slice(1).every((e) => !e.reachable && e.models.length === 0 && typeof e.error === 'string')).toBe(true);
    expect(pickDefaultModels(eps)).toMatchObject({ endpointId: 'webllm', chatModelId: DEFAULT_WEBLLM_MODEL_ID });
  });

  it('survives a static host answering index.html with 200', async () => {
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
    const eps = await discoverEndpoints();
    expect(eps[0]!.reachable).toBe(true);
    expect(eps.filter((e) => e.reachable)).toHaveLength(1);
  });

  it('merges proxy results after webllm, filling missing remote ids', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ endpoints: [lmstudio([remoteModel('gemma-4-26b-a4b-it', '26B-A4B', true)])] })));
    const eps = await discoverEndpoints();
    expect(eps.map((e) => e.id)).toEqual(['webllm', 'lmstudio', 'ollama', 'llamacpp', 'vllm']);
    expect(eps[0]!.reachable).toBe(false); // no WebGPU in Node
    expect(eps[1]!.reachable).toBe(true);
    expect(pickDefaultModels(eps)).toMatchObject({ endpointId: 'lmstudio', chatModelId: 'gemma-4-26b-a4b-it' });
  });

  it('rethrows when the caller aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    await expect(discoverEndpoints(ac.signal)).rejects.toThrow('aborted');
  });
});

describe('webllm request limits', () => {
  it('clamps max tokens to a quarter of the window (≥ 256)', () => {
    expect(webLlmMaxTokens(4096, 4000)).toBe(1024);
    expect(webLlmMaxTokens(4096, 512)).toBe(512);
    expect(webLlmMaxTokens(512, 4000)).toBe(256);
  });

  it('embedTexts refuses webllm (BM25 only)', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(embedTexts('webllm', 'x', ['a'], 'document')).rejects.toThrow(/BM25/);
    await expect(embedTexts('webllm', 'x', [], 'query')).rejects.toThrow(/BM25/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------------- */
/* streamWebLlmChat with a fake engine                                        */
/* ------------------------------------------------------------------------- */

function chunk(content: string, finish?: string): WebLlmChunk {
  return { choices: [{ delta: { content }, finish_reason: finish ?? null }] };
}

interface FakeEngine extends WebLlmEngineLike {
  requests: WebLlmChatRequest[];
  interrupts: number;
  closed: boolean;
}

/** Fake engine; with `hang`, it blocks after the given chunks until interrupted. */
function fakeEngine(chunks: WebLlmChunk[], opts: { hang?: boolean } = {}): FakeEngine {
  let interrupted = false;
  let wake: (() => void) | null = null;
  const engine: FakeEngine = {
    requests: [],
    interrupts: 0,
    closed: false,
    interruptGenerate() {
      engine.interrupts++;
      interrupted = true;
      wake?.();
    },
    chat: {
      completions: {
        async create(request) {
          engine.requests.push(request);
          return (async function* () {
            try {
              for (const c of chunks) {
                if (interrupted) return;
                yield c;
              }
              if (opts.hang && !interrupted) await new Promise<void>((r) => (wake = r));
            } finally {
              engine.closed = true;
            }
          })();
        },
      },
    },
  };
  return engine;
}

async function collect(it: AsyncIterable<StreamEvent>, onEvent?: (ev: StreamEvent) => void): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of it) {
    out.push(ev);
    onEvent?.(ev);
  }
  return out;
}

const OPTS = { modelId: DEFAULT_WEBLLM_MODEL_ID, temperature: 0.3, maxTokens: 1024 };
const MSGS = [{ role: 'user' as const, content: 'hi' }];

describe('streamWebLlmChat', () => {
  it('splits <think> across chunks into reasoning and content', async () => {
    const engine = fakeEngine([chunk('<th'), chunk('ink>考え'), chunk('中</thi'), chunk('nk>\n\n答え'), chunk('です', 'stop')]);
    const events = await collect(streamWebLlmChat(MSGS, OPTS, new AbortController().signal, engine));
    const reasoning = events.filter((e) => e.type === 'reasoning').map((e) => (e as { text: string }).text).join('');
    const content = events.filter((e) => e.type === 'content').map((e) => (e as { text: string }).text).join('');
    expect(reasoning).toBe('考え中');
    expect(content).toBe('答えです');
    const done = events.at(-1)!;
    expect(done).toMatchObject({ type: 'done', finishReason: 'stop' });
    expect(isReasoningIncomplete(done)).toBe(false);
    expect(engine.requests[0]).toEqual({ messages: MSGS, stream: true, temperature: 0.3, max_tokens: 1024 });
  });

  it('passes extra_body.enable_thinking=false only when enableThinking is false', async () => {
    const engineOff = fakeEngine([chunk('簡潔な解説です', 'stop')]);
    await collect(streamWebLlmChat(MSGS, { ...OPTS, enableThinking: false }, new AbortController().signal, engineOff));
    expect(engineOff.requests[0]).toEqual({
      messages: MSGS,
      stream: true,
      temperature: 0.3,
      max_tokens: 1024,
      extra_body: { enable_thinking: false },
    });

    const engineOn = fakeEngine([chunk('詳細な解説です', 'stop')]);
    await collect(streamWebLlmChat(MSGS, { ...OPTS, enableThinking: true }, new AbortController().signal, engineOn));
    expect(engineOn.requests[0]).not.toHaveProperty('extra_body');
  });

  it('flags an unclosed <think> as reasoningIncomplete', async () => {
    const engine = fakeEngine([chunk('<think>長い推論'), chunk('が続く', 'length')]);
    const events = await collect(streamWebLlmChat(MSGS, OPTS, new AbortController().signal, engine));
    expect(events.filter((e) => e.type === 'content')).toHaveLength(0);
    const done = events.at(-1)!;
    expect(done.type).toBe('done');
    expect(isReasoningIncomplete(done)).toBe(true);
  });

  it('abort interrupts generation, yields ABORTED and closes the stream', async () => {
    const engine = fakeEngine([chunk('こんにちは')], { hang: true });
    const ac = new AbortController();
    const events = await collect(streamWebLlmChat(MSGS, OPTS, ac.signal, engine), (ev) => {
      // Abort while the next chunk is still pending inside the engine.
      if (ev.type === 'content') setTimeout(() => ac.abort(), 10);
    });
    expect(events.map((e) => e.type)).toEqual(['content', 'error']);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'ABORTED' });
    expect(engine.interrupts).toBeGreaterThanOrEqual(1);
    await vi.waitFor(() => expect(engine.closed).toBe(true));
  });

  it('yields ABORTED without touching the engine when already aborted', async () => {
    const engine = fakeEngine([chunk('x', 'stop')]);
    const ac = new AbortController();
    ac.abort();
    const events = await collect(streamWebLlmChat(MSGS, OPTS, ac.signal, engine));
    expect(events).toEqual([{ type: 'error', code: 'ABORTED', message: expect.any(String) }]);
    expect(engine.requests).toHaveLength(0);
  });

  it('reports engine errors as an error event', async () => {
    const engine = fakeEngine([]);
    engine.chat.completions.create = () => Promise.reject(new Error('ContextWindowSizeExceededError'));
    const events = await collect(streamWebLlmChat(MSGS, OPTS, new AbortController().signal, engine));
    expect(events).toEqual([{ type: 'error', code: 'WEBLLM_ERROR', message: expect.stringContaining('ContextWindowSizeExceededError') }]);
  });

  it('reports missing WebGPU instead of loading', async () => {
    const events = await collect(streamWebLlmChat(MSGS, OPTS, new AbortController().signal));
    expect(events).toEqual([{ type: 'error', code: 'WEBGPU_UNSUPPORTED', message: expect.any(String) }]);
  });
});

/* ------------------------------------------------------------------------- */
/* Server: webllm is never proxied                                            */
/* ------------------------------------------------------------------------- */

describe('server rejects webllm proxy routes', () => {
  let server: http.Server;
  let port: number;
  const upstream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

  beforeAll(async () => {
    const handler = createApiHandler({ fetch: upstream as unknown as typeof fetch });
    server = http.createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  function post(path: string, body: unknown): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const payload = JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path, headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('error', reject);
      req.end(payload);
    });
  }

  it.each(['/api/llm/webllm/chat', '/api/llm/webllm/embeddings'])('POST %s → 400', async (path) => {
    const res = await post(path, { model: DEFAULT_WEBLLM_MODEL_ID, messages: [], input: ['a'] });
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body)).toMatchObject({ error: { code: expect.any(String) } });
    expect(upstream).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------------- */
/* Engine lifecycle (mocked @mlc-ai/web-llm, fake Worker, stubbed WebGPU)     */
/* ------------------------------------------------------------------------- */

class FakeWorker {
  static instances: FakeWorker[] = [];
  terminated = false;
  listeners: Array<(ev: unknown) => void> = [];
  constructor(
    readonly url: URL,
    readonly options: unknown,
  ) {
    FakeWorker.instances.push(this);
  }
  addEventListener(_type: string, fn: (ev: unknown) => void) {
    this.listeners.push(fn);
  }
  terminate() {
    this.terminated = true;
  }
}

function realEngineFake(chunks: WebLlmChunk[] = [chunk('ok', 'stop')]) {
  const fake = fakeEngine(chunks);
  return Object.assign(fake, { unload: vi.fn(async () => undefined) });
}

describe('WebLLM engine lifecycle', () => {
  beforeEach(() => {
    webllmMock.calls.length = 0;
    FakeWorker.instances = [];
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(async () => {
    await unloadWebLlmModel();
  });

  const nthCall = async (n: number) => {
    await vi.waitFor(() => expect(webllmMock.calls.length).toBeGreaterThanOrEqual(n + 1));
    return webllmMock.calls[n]!;
  };

  it('deduplicates concurrent loads of the same model and reports progress', async () => {
    const seen: WebLlmStatus[] = [];
    const unsubscribe = subscribeWebLlmStatus((st) => seen.push(st));
    const p1 = preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC');
    const p2 = preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC');
    const call = await nthCall(0);
    expect(call.modelId).toBe('Qwen3-4B-q4f16_1-MLC');
    expect((FakeWorker.instances[0]!.options as { type: string }).type).toBe('module');
    expect(FakeWorker.instances[0]!.url.pathname).toMatch(/webllm\.worker\.ts$/);
    call.config.initProgressCallback!({ progress: 0.5, text: 'Fetching', timeElapsed: 1 });
    expect(getWebLlmStatus()).toMatchObject({ phase: 'loading', progress: 0.5, text: 'Fetching' });
    const before = getWebLlmStatus();
    expect(getWebLlmStatus()).toBe(before); // stable reference between changes
    call.resolve(realEngineFake());
    await Promise.all([p1, p2]);
    expect(webllmMock.calls).toHaveLength(1);
    expect(getWebLlmStatus()).toMatchObject({ supported: true, phase: 'ready', modelId: 'Qwen3-4B-q4f16_1-MLC', progress: 1 });
    expect(getCuratedWebLlmModels().find((m) => m.loaded)?.id).toBe('Qwen3-4B-q4f16_1-MLC');
    expect(seen.map((st) => st.phase)).toEqual(['loading', 'loading', 'ready']);
    unsubscribe();
    await preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC'); // already loaded: no new engine
    expect(webllmMock.calls).toHaveLength(1);
  });

  it('switches models by unloading and terminating the previous worker', async () => {
    const pa = preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC');
    const engineA = realEngineFake();
    (await nthCall(0)).resolve(engineA);
    await pa;
    const pb = preloadWebLlmModel('gemma-2-2b-jpn-it-q4f16_1-MLC');
    const callB = await nthCall(1);
    expect(engineA.unload).toHaveBeenCalledTimes(1);
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
    callB.resolve(realEngineFake());
    await pb;
    expect(getWebLlmStatus()).toMatchObject({ phase: 'ready', modelId: 'gemma-2-2b-jpn-it-q4f16_1-MLC' });
    expect(getCuratedWebLlmModels().filter((m) => m.loaded).map((m) => m.id)).toEqual(['gemma-2-2b-jpn-it-q4f16_1-MLC']);
  });

  it('unload during a load rejects it, goes idle and ignores late progress', async () => {
    const p = preloadWebLlmModel('Qwen3-8B-q4f16_1-MLC');
    const call = await nthCall(0);
    await unloadWebLlmModel();
    await expect(p).rejects.toThrow();
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
    expect(getWebLlmStatus()).toMatchObject({ phase: 'idle', modelId: null, progress: 0 });
    call.config.initProgressCallback!({ progress: 0.9, text: 'late', timeElapsed: 1 });
    call.resolve(realEngineFake());
    await new Promise((r) => setTimeout(r, 0));
    expect(getWebLlmStatus()).toMatchObject({ phase: 'idle', modelId: null });
    expect(getCuratedWebLlmModels().some((m) => m.loaded)).toBe(false);
  });

  it('a failed load sets error and the next call retries', async () => {
    const p = preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC');
    (await nthCall(0)).reject(new Error('ShaderF16SupportError'));
    await expect(p).rejects.toThrow('ShaderF16SupportError');
    expect(getWebLlmStatus()).toMatchObject({ phase: 'error', error: 'ShaderF16SupportError' });
    expect(FakeWorker.instances[0]!.terminated).toBe(true);
    const retry = preloadWebLlmModel('Qwen3-4B-q4f16_1-MLC');
    (await nthCall(1)).resolve(realEngineFake());
    await retry;
    expect(getWebLlmStatus().phase).toBe('ready');
  });

  it('streamChat(webllm) loads the model, clamps max_tokens to 1024 and never calls fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const engine = realEngineFake([chunk('<think>x</think>'), chunk('答え', 'stop')]);
    const request: ChatRequest = {
      endpointId: 'webllm',
      modelId: 'Qwen3-4B-q4f16_1-MLC',
      scope: { kind: 'document' },
      userPrompt: '要約して',
      history: [],
      retrieval: { modeUsed: 'bm25', citations: [] },
      explainStyle: 'concise',
      temperature: 0.2,
      maxTokens: 4000,
    };
    const streaming = collect(streamChat(request, new AbortController().signal));
    (await nthCall(0)).resolve(engine);
    const events = await streaming;
    expect(events.filter((e) => e.type === 'content')).toEqual([{ type: 'content', text: '答え' }]);
    expect(events.at(-1)).toMatchObject({ type: 'done', finishReason: 'stop' });
    expect(engine.requests[0]).toMatchObject({ stream: true, temperature: 0.2, max_tokens: 1024 });
    expect(engine.requests[0]!.messages.at(-1)!.content).toContain('要約して');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getWebLlmStatus().phase).toBe('ready');
  });

  it('invalidates the engine after GPU device loss so the next request reloads', async () => {
    const engine = realEngineFake();
    engine.chat.completions.create = () => Promise.reject(new Error('Model not loaded before trying to complete ChatCompletionRequest.'));
    const streaming = collect(streamWebLlmChat(MSGS, OPTS, new AbortController().signal));
    (await nthCall(0)).resolve(engine);
    const events = await streaming;
    expect(events).toEqual([{ type: 'error', code: 'WEBLLM_ERROR', message: expect.stringContaining('Model not loaded') }]);
    expect(getWebLlmStatus()).toMatchObject({ phase: 'error', modelId: OPTS.modelId });
    expect(getCuratedWebLlmModels().some((m) => m.loaded)).toBe(false);
    const again = preloadWebLlmModel(OPTS.modelId);
    (await nthCall(1)).resolve(realEngineFake());
    await again;
    expect(getWebLlmStatus().phase).toBe('ready');
  });
});
