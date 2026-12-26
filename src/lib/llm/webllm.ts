/**
 * Standalone in-browser LLM (WebLLM on WebGPU).
 *
 * `@mlc-ai/web-llm` is only ever loaded through a dynamic `import()` inside
 * browser execution paths, so Node / Vitest never evaluate WebGPU code and the
 * initial app bundle stays small. WebLLM is chat-only here: a second (embedding)
 * engine would compete for VRAM, and BM25 covers standalone RAG instantly.
 */
import type { WebWorkerMLCEngine } from '@mlc-ai/web-llm';
import type { ModelInfo, StreamEvent, WebLlmStatus } from '../../types/index';
import type { PromptMessage } from './prompts';
import { ReasoningSplitter, STREAM_ERROR_CODES, type ChatDelta, type DoneEvent } from './streamParser';

/** Context window of every curated model in `@mlc-ai/web-llm@0.2.89` (`context_window_size`). */
export const WEBLLM_CONTEXT_LENGTH = 4096;
export const DEFAULT_WEBLLM_MODEL_ID = 'Qwen3-4B-q4f16_1-MLC';

/** Error codes specific to the WebLLM provider (in addition to `STREAM_ERROR_CODES`). */
export const WEBLLM_ERROR_CODES = {
  WEBGPU_UNSUPPORTED: 'WEBGPU_UNSUPPORTED',
  LOAD_FAILED: 'WEBLLM_LOAD_FAILED',
  GENERATION_FAILED: 'WEBLLM_ERROR',
  ENGINE_DISPOSED: 'WEBLLM_ENGINE_DISPOSED',
} as const;

interface CuratedModel {
  id: string;
  displayName: string;
  params: string;
  vramMb: number;
  recommended?: boolean;
}

const CURATED_MODELS: readonly CuratedModel[] = [
  { id: 'Qwen3-4B-q4f16_1-MLC', displayName: 'Qwen3 4B', params: '4B', vramMb: 3432, recommended: true },
  { id: 'Qwen3.5-4B-q4f16_1-MLC', displayName: 'Qwen3.5 4B', params: '4B', vramMb: 3868 },
  { id: 'Qwen3.5-2B-q4f16_1-MLC', displayName: 'Qwen3.5 2B (軽量)', params: '2B', vramMb: 2245 },
  { id: 'Qwen3.5-9B-q4f16_1-MLC', displayName: 'Qwen3.5 9B (高精度)', params: '9B', vramMb: 6433 },
  { id: 'gemma-4-E2B-it-q4f16_1-MLC', displayName: 'Gemma 4 E2B', params: 'E2B', vramMb: 3387 },
  { id: 'gemma-2-2b-jpn-it-q4f16_1-MLC', displayName: 'Gemma 2 2B 日本語特化', params: '2B', vramMb: 1895 },
  { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', displayName: 'Qwen2.5 3B (思考なし・高速)', params: '3B', vramMb: 2505 },
  { id: 'Qwen2.5-3B-Instruct-q4f32_1-MLC', displayName: 'Qwen2.5 3B (f32互換・旧GPU向け)', params: '3B', vramMb: 2894 },
  { id: 'Qwen3-1.7B-q4f16_1-MLC', displayName: 'Qwen3 1.7B (超軽量)', params: '1.7B', vramMb: 2037 },
  { id: 'Qwen3-8B-q4f16_1-MLC', displayName: 'Qwen3 8B', params: '8B', vramMb: 5696 },
];

export function isWebGpuSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

/* ------------------------------------------------------------------------- */
/* Engine abstraction (lets tests inject a fake engine without WebGPU)        */
/* ------------------------------------------------------------------------- */

export interface WebLlmChunk {
  choices: Array<{ delta?: ChatDelta | null; finish_reason?: string | null }>;
}

export interface WebLlmChatRequest {
  messages: PromptMessage[];
  stream: true;
  temperature: number;
  max_tokens: number;
  extra_body?: { enable_thinking?: boolean };
}

export interface WebLlmEngineLike {
  chat: { completions: { create(request: WebLlmChatRequest): Promise<AsyncIterable<WebLlmChunk>> } };
  interruptGenerate(): void | Promise<void>;
}

/* ------------------------------------------------------------------------- */
/* Status store (useSyncExternalStore-friendly: stable reference until change) */
/* ------------------------------------------------------------------------- */

let currentLoadedModelId: string | null = null;
let status: WebLlmStatus = { supported: isWebGpuSupported(), phase: 'idle', modelId: null, progress: 0, text: '' };
const listeners = new Set<(s: WebLlmStatus) => void>();

function setStatus(next: Omit<WebLlmStatus, 'supported'>): void {
  const s: WebLlmStatus = { supported: isWebGpuSupported(), ...next };
  if (s.error === undefined) delete s.error;
  status = s;
  for (const fn of [...listeners]) {
    try {
      fn(status);
    } catch {
      /* a broken listener must not break the others */
    }
  }
}

export function getWebLlmStatus(): WebLlmStatus {
  return status;
}

export function subscribeWebLlmStatus(fn: (s: WebLlmStatus) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getCuratedWebLlmModels(): ModelInfo[] {
  return CURATED_MODELS.map((m) => {
    const info: ModelInfo = {
      endpointId: 'webllm',
      id: m.id,
      displayName: m.displayName,
      kind: 'chat',
      vision: 'no',
      loaded: currentLoadedModelId === m.id,
      contextLength: WEBLLM_CONTEXT_LENGTH,
      params: m.params,
      vramMb: m.vramMb,
    };
    if (m.recommended) info.recommended = true;
    return info;
  });
}

/* ------------------------------------------------------------------------- */
/* Engine lifecycle                                                            */
/* ------------------------------------------------------------------------- */

interface EngineHolder {
  modelId: string;
  /** Aborted when this engine is superseded, unloaded or its worker crashed. */
  lifetime: AbortController;
  worker: Worker | null;
  engine: WebWorkerMLCEngine | null;
  ready: Promise<WebWorkerMLCEngine>;
}

let current: EngineHolder | null = null;
/** Serialises teardown so a new model never starts loading while the old one still holds VRAM. */
let teardown: Promise<void> = Promise.resolve();

type Outcome<T> = { ok: true; value: T } | { ok: false; reason: 'aborted' | 'disposed' };

/**
 * Waits for `p`, but settles early when `signal` (user abort) or `lifetime`
 * (engine disposal) fires. A terminated worker never answers, so every await
 * on the engine must be raced against its lifetime.
 */
function settle<T>(p: Promise<T>, signal?: AbortSignal, lifetime?: AbortSignal): Promise<Outcome<T>> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      lifetime?.removeEventListener('abort', onDispose);
    };
    const onAbort = () => {
      cleanup();
      resolve({ ok: false, reason: 'aborted' });
    };
    const onDispose = () => {
      cleanup();
      resolve({ ok: false, reason: 'disposed' });
    };
    p.then(
      (value) => {
        cleanup();
        resolve({ ok: true, value });
      },
      (err: unknown) => {
        cleanup();
        reject(err);
      },
    );
    if (signal?.aborted) return onAbort();
    if (lifetime?.aborted) return onDispose();
    signal?.addEventListener('abort', onAbort, { once: true });
    lifetime?.addEventListener('abort', onDispose, { once: true });
  });
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function withTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    p.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

/** Disposes an engine: graceful `unload()` when ready, then terminates its worker. */
function disposeHolder(h: EngineHolder): Promise<void> {
  h.lifetime.abort();
  const run = async () => {
    // Mid-load there is no usable engine: terminating the worker frees everything.
    if (h.engine) await withTimeout(h.engine.unload(), 5000);
    h.worker?.terminate();
    h.worker = null;
    h.engine = null;
  };
  const t = teardown.then(run, run);
  teardown = t.catch(() => undefined);
  return t;
}

function startLoad(modelId: string): EngineHolder {
  const previous = current;
  const h: EngineHolder = {
    modelId,
    lifetime: new AbortController(),
    worker: null,
    engine: null,
    ready: Promise.resolve(null as unknown as WebWorkerMLCEngine),
  };
  current = h;
  currentLoadedModelId = null;
  setStatus({ phase: 'loading', modelId, progress: 0, text: 'WebLLM を準備しています…' });

  h.ready = (async () => {
    if (previous) await disposeHolder(previous);
    await teardown;
    if (h.lifetime.signal.aborted) throw new Error('WebLLM model load was superseded');
    const webllm = await import('@mlc-ai/web-llm');
    if (h.lifetime.signal.aborted) throw new Error('WebLLM model load was superseded');

    const worker = new Worker(new URL('./webllm.worker.ts', import.meta.url), { type: 'module' });
    h.worker = worker;
    const workerFailed = new Promise<never>((_, reject) => {
      worker.addEventListener('error', (ev) => {
        const raw = (ev as { message?: unknown }).message;
        const message = typeof raw === 'string' && raw ? raw : 'WebLLM worker crashed';
        reject(new Error(message));
        // Crash after the model became ready.
        if (h.engine) invalidateHolder(h, message);
      });
    });
    workerFailed.catch(() => undefined);

    const initProgressCallback = (report: { progress: number; text: string }) => {
      if (current !== h || h.lifetime.signal.aborted) return; // stale engine
      const progress = Number.isFinite(report.progress) ? Math.min(1, Math.max(0, report.progress)) : 0;
      setStatus({ phase: 'loading', modelId, progress, text: report.text ?? '' });
    };
    const outcome = await settle(
      Promise.race([webllm.CreateWebWorkerMLCEngine(worker, modelId, { initProgressCallback }), workerFailed]),
      undefined,
      h.lifetime.signal,
    );
    if (!outcome.ok) throw new Error('WebLLM model load was superseded');
    h.engine = outcome.value;
    if (current === h) {
      currentLoadedModelId = modelId;
      setStatus({ phase: 'ready', modelId, progress: 1, text: '準備完了' });
    }
    return outcome.value;
  })();

  h.ready.catch((err: unknown) => {
    if (current === h) {
      current = null;
      currentLoadedModelId = null;
      setStatus({ phase: 'error', modelId, progress: 0, text: '', error: errorMessage(err) });
    }
    if (!h.lifetime.signal.aborted) void disposeHolder(h);
  });
  return h;
}

/** Drops a ready engine that can no longer generate, so the next request reloads it. */
function invalidateHolder(h: EngineHolder, message: string): void {
  if (current === h) {
    current = null;
    currentLoadedModelId = null;
    setStatus({ phase: 'error', modelId: h.modelId, progress: 0, text: '', error: message });
  }
  if (!h.lifetime.signal.aborted) void disposeHolder(h);
}

/**
 * On GPU device loss (usually OOM) WebLLM unloads the model inside the worker
 * without telling the client; every later request then fails with "Model not loaded".
 */
const ENGINE_LOST_RE = /(device (was )?lost|DeviceLost|model not loaded|ModelNotLoaded)/i;

/** Returns the holder for `modelId`, sharing an in-flight or finished load. */
function acquireEngine(modelId: string): EngineHolder {
  if (current && current.modelId === modelId && !current.lifetime.signal.aborted) return current;
  return startLoad(modelId);
}

export async function preloadWebLlmModel(modelId: string): Promise<void> {
  if (!isWebGpuSupported()) {
    const message = 'このブラウザは WebGPU に対応していないため、WebLLM を利用できません';
    setStatus({ phase: 'error', modelId, progress: 0, text: '', error: message });
    throw new Error(message);
  }
  await acquireEngine(modelId).ready;
}

export async function unloadWebLlmModel(): Promise<void> {
  const h = current;
  current = null;
  currentLoadedModelId = null;
  setStatus({ phase: 'idle', modelId: null, progress: 0, text: '' });
  if (h) await disposeHolder(h);
}

/* ------------------------------------------------------------------------- */
/* Streaming chat                                                              */
/* ------------------------------------------------------------------------- */

function abortEvent(): StreamEvent {
  return { type: 'error', code: STREAM_ERROR_CODES.ABORTED, message: '生成を中断しました' };
}

function interrupt(engine: WebLlmEngineLike): void {
  try {
    void Promise.resolve(engine.interruptGenerate()).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/** Stops a stream we no longer read so the engine releases its per-model lock. */
function closeIterator(engine: WebLlmEngineLike, it: AsyncIterator<WebLlmChunk>): void {
  interrupt(engine);
  if (typeof it.return === 'function') {
    void Promise.resolve()
      .then(() => it.return!())
      .catch(() => undefined);
    return;
  }
  void (async () => {
    for (let i = 0; i < 100_000; i++) {
      const r = await it.next();
      if (r.done) return;
    }
  })().catch(() => undefined);
}

/**
 * Streams a chat completion from WebLLM, loading the model first if needed.
 * Inline `<think>` blocks are split with the same `ReasoningSplitter` the
 * HTTP providers use, so the final `done` event carries `reasoningIncomplete`.
 */
export async function* streamWebLlmChat(
  messages: PromptMessage[],
  options: { modelId: string; temperature: number; maxTokens: number; enableThinking?: boolean },
  signal: AbortSignal,
  engineOverride?: WebLlmEngineLike,
): AsyncGenerator<StreamEvent> {
  if (signal.aborted) {
    yield abortEvent();
    return;
  }

  let engine: WebLlmEngineLike;
  let lifetime: AbortSignal | undefined;
  let holder: EngineHolder | null = null;
  if (engineOverride) {
    engine = engineOverride;
  } else {
    if (!isWebGpuSupported()) {
      yield { type: 'error', code: WEBLLM_ERROR_CODES.WEBGPU_UNSUPPORTED, message: 'このブラウザは WebGPU に対応していないため、WebLLM を利用できません' };
      return;
    }
    holder = acquireEngine(options.modelId);
    try {
      // Abort only stops waiting: the shared load keeps going for the next request.
      const loaded = await settle(holder.ready, signal);
      if (!loaded.ok) {
        yield abortEvent();
        return;
      }
      engine = loaded.value as unknown as WebLlmEngineLike;
      lifetime = holder.lifetime.signal;
    } catch (err) {
      if (signal.aborted) {
        yield abortEvent();
        return;
      }
      yield { type: 'error', code: WEBLLM_ERROR_CODES.LOAD_FAILED, message: `WebLLM モデルの読み込みに失敗しました: ${errorMessage(err)}` };
      return;
    }
  }

  const splitter = new ReasoningSplitter();
  let iterator: AsyncIterator<WebLlmChunk> | null = null;
  let completed = false;
  const onAbort = () => interrupt(engine);
  signal.addEventListener('abort', onAbort, { once: true });

  const disposedEvent = (): StreamEvent => ({
    type: 'error',
    code: WEBLLM_ERROR_CODES.ENGINE_DISPOSED,
    message: 'WebLLM エンジンが解放されたため生成を中断しました',
  });

  try {
    const chatRequest: WebLlmChatRequest = {
      messages,
      stream: true,
      temperature: options.temperature,
      max_tokens: options.maxTokens,
    };
    if (options.enableThinking === false) {
      chatRequest.extra_body = { enable_thinking: false };
    }
    const createPromise = engine.chat.completions.create(chatRequest);
    const created = await settle(createPromise, signal, lifetime);
    if (!created.ok) {
      // The stream may still materialise later: close it so it never runs.
      createPromise.then((s) => closeIterator(engine, s[Symbol.asyncIterator]()), () => undefined);
      yield created.reason === 'aborted' ? abortEvent() : disposedEvent();
      return;
    }
    iterator = created.value[Symbol.asyncIterator]();
    let finishReason: string | undefined;
    while (true) {
      // An interrupt sent before generation starts is reset by the engine, so re-check here.
      if (signal.aborted) {
        for (const ev of splitter.finish(finishReason).events) yield ev;
        yield abortEvent();
        return;
      }
      const next = iterator.next();
      next.catch(() => undefined);
      const r = await settle(next, signal, lifetime);
      if (!r.ok) {
        for (const ev of splitter.finish(finishReason).events) yield ev;
        yield r.reason === 'aborted' ? abortEvent() : disposedEvent();
        return;
      }
      if (r.value.done) break;
      const choice = r.value.value?.choices?.[0];
      if (!choice) continue;
      for (const ev of splitter.push(choice.delta)) yield ev;
      if (typeof choice.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason;
    }
    completed = true;
    const tail = splitter.finish(finishReason);
    for (const ev of tail.events) yield ev;
    if (signal.aborted) {
      yield abortEvent();
      return;
    }
    const done: DoneEvent = { type: 'done', reasoningIncomplete: tail.reasoningIncomplete };
    if (finishReason) done.finishReason = finishReason;
    yield done;
  } catch (err) {
    const message = errorMessage(err);
    if (holder && !signal.aborted && ENGINE_LOST_RE.test(message)) invalidateHolder(holder, message);
    for (const ev of splitter.finish().events) yield ev;
    if (signal.aborted) yield abortEvent();
    else yield { type: 'error', code: WEBLLM_ERROR_CODES.GENERATION_FAILED, message: `WebLLM の生成に失敗しました: ${message}` };
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (!completed && iterator) closeIterator(engine, iterator);
  }
}
