/**
 * Standalone in-browser VLM/LLM powered by Transformers.js v4 on WebGPU.
 *
 * `@huggingface/transformers` is loaded strictly inside `browserLlm.worker.ts`,
 * keeping Node / Vitest free of WebGPU imports and keeping the initial main
 * bundle small.
 */
import type { BrowserLlmStatus, ModelInfo, StreamEvent } from '../../types/index';
import type { PromptMessage } from './prompts';
import { ReasoningSplitter, STREAM_ERROR_CODES, type DoneEvent } from './streamParser';

export const BROWSER_LLM_CONTEXT_LENGTH = 8192;
export const DEFAULT_BROWSER_LLM_MODEL_ID = 'onnx-community/Qwen3.5-4B-ONNX-OPT';

export const BROWSER_LLM_ERROR_CODES = {
  WEBGPU_UNSUPPORTED: 'WEBGPU_UNSUPPORTED',
  LOAD_FAILED: 'BROWSER_LLM_LOAD_FAILED',
  GENERATION_FAILED: 'BROWSER_LLM_ERROR',
  ENGINE_DISPOSED: 'BROWSER_LLM_ENGINE_DISPOSED',
} as const;

interface CuratedModel {
  id: string;
  displayName: string;
  params: string;
  vramMb: number;
  recommended?: boolean;
}

const CURATED_MODELS: readonly CuratedModel[] = [
  { id: 'onnx-community/Qwen3.5-4B-ONNX-OPT', displayName: 'Qwen3.5 4B (VLM)', params: '4B', vramMb: 2930, recommended: true },
  { id: 'onnx-community/Qwen3.5-2B-ONNX-OPT', displayName: 'Qwen3.5 2B (軽量 VLM)', params: '2B', vramMb: 1545 },
  { id: 'onnx-community/Qwen3.5-0.8B-ONNX-OPT', displayName: 'Qwen3.5 0.8B (超軽量 VLM)', params: '0.8B', vramMb: 630 },
  { id: 'onnx-community/gemma-4-E2B-it-ONNX', displayName: 'Gemma 4 E2B (VLM)', params: 'E2B', vramMb: 3300 },
  { id: 'onnx-community/gemma-4-E4B-it-ONNX', displayName: 'Gemma 4 E4B (高精度 VLM)', params: 'E4B', vramMb: 5020 },
];

export function isWebGpuSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

/* ------------------------------------------------------------------------- */
/* Engine abstraction (lets tests inject a fake engine without WebGPU)        */
/* ------------------------------------------------------------------------- */

export interface BrowserLlmGenerateOptions {
  modelId: string;
  temperature: number;
  maxTokens: number;
  enableThinking?: boolean;
}

export type BrowserLlmRawEvent =
  | { type: 'start'; initialInThinking?: boolean }
  | { type: 'chunk'; text: string }
  | { type: 'done'; finishReason?: string }
  | { type: 'aborted' }
  | { type: 'error'; message: string };

export interface BrowserLlmEngineLike {
  generate(
    messages: PromptMessage[],
    options: BrowserLlmGenerateOptions,
    signal: AbortSignal,
  ): AsyncIterable<BrowserLlmRawEvent>;
}

/* ------------------------------------------------------------------------- */
/* Status store (useSyncExternalStore-friendly: stable reference until change) */
/* ------------------------------------------------------------------------- */

let currentLoadedModelId: string | null = null;
let status: BrowserLlmStatus = { supported: isWebGpuSupported(), phase: 'idle', modelId: null, progress: 0, text: '' };
const listeners = new Set<(s: BrowserLlmStatus) => void>();

function setStatus(next: Omit<BrowserLlmStatus, 'supported'>): void {
  const s: BrowserLlmStatus = { supported: isWebGpuSupported(), ...next };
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

export function getBrowserLlmStatus(): BrowserLlmStatus {
  return status;
}

export function subscribeBrowserLlmStatus(fn: (s: BrowserLlmStatus) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function getCuratedBrowserLlmModels(): ModelInfo[] {
  return CURATED_MODELS.map((m) => {
    const info: ModelInfo = {
      endpointId: 'browser',
      id: m.id,
      displayName: m.displayName,
      kind: 'chat',
      vision: 'yes',
      loaded: currentLoadedModelId === m.id,
      contextLength: BROWSER_LLM_CONTEXT_LENGTH,
      params: m.params,
      vramMb: m.vramMb,
    };
    if (m.recommended) info.recommended = true;
    return info;
  });
}

/* ------------------------------------------------------------------------- */
/* Worker lifecycle                                                            */
/* ------------------------------------------------------------------------- */

type WorkerOutMsg =
  | { type: 'progress'; loadId: number; modelId: string; progress: number; text: string }
  | { type: 'loaded'; loadId: number; modelId: string }
  | { type: 'load_error'; loadId: number; modelId: string; message: string }
  | { type: 'gen_start'; requestId: number; initialInThinking?: boolean }
  | { type: 'gen_chunk'; requestId: number; text: string }
  | { type: 'gen_done'; requestId: number; finishReason?: string }
  | { type: 'gen_aborted'; requestId: number }
  | { type: 'gen_error'; requestId: number; message: string }
  | { type: 'unloaded'; requestId: number };

interface PendingStream {
  queue: BrowserLlmRawEvent[];
  ended: boolean;
  wake: (() => void) | null;
}

interface EngineHolder {
  loadId: number;
  modelId: string;
  lifetime: AbortController;
  worker: Worker;
  ready: Promise<void>;
  isReady: boolean;
  streams: Map<number, PendingStream>;
  unloadWaiters: Map<number, () => void>;
}

let nextId = 1;
let current: EngineHolder | null = null;
let teardown: Promise<void> = Promise.resolve();

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isFatalGpuError(message: string): boolean {
  return /(model not loaded|device[\s_-]*lost|gpu.*lost|out of memory|oom|allocation failed)/i.test(message);
}

function pushStreamEvent(stream: PendingStream, ev: BrowserLlmRawEvent, close: boolean): void {
  stream.queue.push(ev);
  if (close) stream.ended = true;
  const w = stream.wake;
  stream.wake = null;
  w?.();
}

function disposeHolder(h: EngineHolder, graceful = true): Promise<void> {
  h.lifetime.abort();
  for (const [, s] of h.streams) {
    if (!s.ended) pushStreamEvent(s, { type: 'error', message: 'Engine disposed' }, true);
  }
  h.streams.clear();

  const run = async () => {
    if (graceful && h.isReady) {
      await new Promise<void>((resolve) => {
        const reqId = nextId++;
        const timer = setTimeout(() => {
          h.unloadWaiters.delete(reqId);
          resolve();
        }, 3000);
        h.unloadWaiters.set(reqId, () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          h.worker.postMessage({ type: 'unload', requestId: reqId });
        } catch {
          clearTimeout(timer);
          h.unloadWaiters.delete(reqId);
          resolve();
        }
      });
    }
    h.worker.terminate();
    h.isReady = false;
  };
  const t = teardown.then(run, run);
  teardown = t.catch(() => undefined);
  return t;
}

function invalidateHolder(h: EngineHolder, message: string): void {
  if (current !== h) return;
  current = null;
  currentLoadedModelId = null;
  setStatus({ phase: 'error', modelId: h.modelId, progress: 0, text: 'モデルをリセットしました', error: message });
  void disposeHolder(h, false);
}

function startLoad(modelId: string): EngineHolder {
  const previous = current;
  const loadId = nextId++;
  const worker = new Worker(new URL('./browserLlm.worker.ts', import.meta.url), { type: 'module' });

  const h: EngineHolder = {
    loadId,
    modelId,
    lifetime: new AbortController(),
    worker,
    ready: Promise.resolve(),
    isReady: false,
    streams: new Map(),
    unloadWaiters: new Map(),
  };
  current = h;
  currentLoadedModelId = null;
  setStatus({ phase: 'loading', modelId, progress: 0, text: 'Transformers.js を準備しています…' });

  h.ready = (async () => {
    if (previous) await disposeHolder(previous, true);
    await teardown;
    if (h.lifetime.signal.aborted) throw new Error('Browser model load was superseded');

    await new Promise<void>((resolve, reject) => {
      let loadSettled = false;
      const failLoad = (msg: string) => {
        if (loadSettled) return;
        loadSettled = true;
        reject(new Error(msg));
      };
      const succeedLoad = () => {
        if (loadSettled) return;
        loadSettled = true;
        h.isReady = true;
        if (current === h) {
          currentLoadedModelId = modelId;
          setStatus({ phase: 'ready', modelId, progress: 1, text: '準備完了' });
        }
        resolve();
      };

      h.lifetime.signal.addEventListener(
        'abort',
        () => failLoad('Browser model load was superseded'),
        { once: true },
      );

      worker.addEventListener('error', (ev) => {
        const raw = (ev as { message?: unknown }).message;
        const message = typeof raw === 'string' && raw ? raw : 'Browser LLM worker crashed';
        if (!loadSettled) {
          failLoad(message);
        } else {
          invalidateHolder(h, message);
        }
      });

      worker.addEventListener('message', (ev: MessageEvent<WorkerOutMsg>) => {
        const msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'progress') {
          if (current !== h || msg.loadId !== h.loadId || h.lifetime.signal.aborted) return;
          const progress = Number.isFinite(msg.progress) ? Math.min(1, Math.max(0, msg.progress)) : 0;
          setStatus({ phase: 'loading', modelId, progress, text: msg.text ?? '' });
        } else if (msg.type === 'loaded') {
          if (msg.loadId !== h.loadId) return;
          succeedLoad();
        } else if (msg.type === 'load_error') {
          if (msg.loadId !== h.loadId) return;
          failLoad(msg.message || 'モデルの読み込みに失敗しました');
        } else if (msg.type === 'unloaded') {
          const waiter = h.unloadWaiters.get(msg.requestId);
          if (waiter) {
            h.unloadWaiters.delete(msg.requestId);
            waiter();
          }
        } else if (
          msg.type === 'gen_start' ||
          msg.type === 'gen_chunk' ||
          msg.type === 'gen_done' ||
          msg.type === 'gen_aborted' ||
          msg.type === 'gen_error'
        ) {
          const stream = h.streams.get(msg.requestId);
          if (!stream || stream.ended) return;
          if (msg.type === 'gen_start') {
            pushStreamEvent(stream, { type: 'start', initialInThinking: msg.initialInThinking }, false);
          } else if (msg.type === 'gen_chunk') {
            pushStreamEvent(stream, { type: 'chunk', text: msg.text }, false);
          } else if (msg.type === 'gen_done') {
            h.streams.delete(msg.requestId);
            pushStreamEvent(stream, { type: 'done', finishReason: msg.finishReason }, true);
          } else if (msg.type === 'gen_aborted') {
            h.streams.delete(msg.requestId);
            pushStreamEvent(stream, { type: 'aborted' }, true);
          } else if (msg.type === 'gen_error') {
            h.streams.delete(msg.requestId);
            pushStreamEvent(stream, { type: 'error', message: msg.message }, true);
          }
        }
      });

      worker.postMessage({ type: 'load', loadId: h.loadId, modelId });
    });
  })();

  h.ready.catch((err: unknown) => {
    if (current !== h) return;
    current = null;
    currentLoadedModelId = null;
    setStatus({ phase: 'error', modelId, progress: 0, text: '読み込みに失敗しました', error: errorMessage(err) });
    void disposeHolder(h, false);
  });

  return h;
}

function getOrLoad(modelId: string): EngineHolder {
  if (current && current.modelId === modelId) return current;
  return startLoad(modelId);
}

export async function preloadBrowserLlmModel(modelId: string): Promise<void> {
  if (!isWebGpuSupported()) {
    const message = 'このブラウザは WebGPU に対応していません';
    setStatus({ phase: 'error', modelId, progress: 0, text: message, error: message });
    throw new Error(message);
  }
  await getOrLoad(modelId).ready;
}

export async function unloadBrowserLlmModel(): Promise<void> {
  const prev = current;
  current = null;
  currentLoadedModelId = null;
  if (prev) await disposeHolder(prev, true);
  else await teardown;
  setStatus({ phase: 'idle', modelId: null, progress: 0, text: '' });
}

function createWorkerEngineAdapter(holder: EngineHolder): BrowserLlmEngineLike {
  return {
    async *generate(messages, options, signal): AsyncGenerator<BrowserLlmRawEvent> {
      const requestId = nextId++;
      const stream: PendingStream = { queue: [], ended: false, wake: null };
      holder.streams.set(requestId, stream);

      const onAbort = () => {
        try {
          holder.worker.postMessage({ type: 'abort', requestId });
        } catch {
          /* worker already gone */
        }
      };
      if (signal.aborted) {
        holder.streams.delete(requestId);
        yield { type: 'aborted' };
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });

      try {
        holder.worker.postMessage({
          type: 'generate',
          requestId,
          modelId: options.modelId,
          messages,
          temperature: options.temperature,
          maxTokens: options.maxTokens,
          ...(options.enableThinking !== undefined ? { enableThinking: options.enableThinking } : {}),
        });

        while (true) {
          if (stream.queue.length === 0 && !stream.ended) {
            await new Promise<void>((resolve) => {
              stream.wake = resolve;
            });
          }
          while (stream.queue.length > 0) {
            const ev = stream.queue.shift()!;
            yield ev;
            if (ev.type === 'done' || ev.type === 'aborted' || ev.type === 'error') {
              return;
            }
          }
          if (stream.ended) return;
        }
      } finally {
        signal.removeEventListener('abort', onAbort);
        holder.streams.delete(requestId);
      }
    },
  };
}

function abortEvent(): StreamEvent {
  return { type: 'error', code: STREAM_ERROR_CODES.ABORTED, message: '生成を中断しました' };
}

export async function* streamBrowserLlmChat(
  messages: PromptMessage[],
  options: BrowserLlmGenerateOptions,
  signal: AbortSignal,
  engineOverride?: BrowserLlmEngineLike,
): AsyncGenerator<StreamEvent> {
  if (signal.aborted) {
    yield abortEvent();
    return;
  }

  let engine: BrowserLlmEngineLike;
  let holder: EngineHolder | null = null;
  if (engineOverride) {
    engine = engineOverride;
  } else {
    if (!isWebGpuSupported()) {
      yield { type: 'error', code: BROWSER_LLM_ERROR_CODES.WEBGPU_UNSUPPORTED, message: 'このブラウザは WebGPU に対応していません' };
      return;
    }
    holder = getOrLoad(options.modelId);
    try {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        signal.addEventListener('abort', onAbort, { once: true });
        holder!.ready.then(
          () => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          },
          (err) => {
            signal.removeEventListener('abort', onAbort);
            reject(err);
          },
        );
      });
    } catch (err) {
      if (signal.aborted) {
        yield abortEvent();
        return;
      }
      const message = errorMessage(err);
      const code = current !== holder && message.includes('superseded')
        ? BROWSER_LLM_ERROR_CODES.ENGINE_DISPOSED
        : BROWSER_LLM_ERROR_CODES.LOAD_FAILED;
      yield { type: 'error', code, message };
      return;
    }
    engine = createWorkerEngineAdapter(holder);
  }

  let splitter = new ReasoningSplitter();
  let finishReason: string | undefined;

  try {
    for await (const ev of engine.generate(messages, options, signal)) {
      if (ev.type === 'start') {
        splitter = new ReasoningSplitter({ initialInThinking: ev.initialInThinking });
      } else if (ev.type === 'chunk') {
        for (const out of splitter.push({ content: ev.text })) yield out;
      } else if (ev.type === 'done') {
        finishReason = ev.finishReason;
        const tail = splitter.finish(finishReason);
        for (const out of tail.events) yield out;
        const done: DoneEvent = {
          type: 'done',
          reasoningIncomplete: tail.reasoningIncomplete,
          receivedDoneSentinel: true,
        };
        if (finishReason) done.finishReason = finishReason;
        yield done;
        return;
      } else if (ev.type === 'aborted') {
        for (const out of splitter.finish(finishReason).events) yield out;
        yield abortEvent();
        return;
      } else if (ev.type === 'error') {
        for (const out of splitter.finish(finishReason).events) yield out;
        if (holder && isFatalGpuError(ev.message)) {
          invalidateHolder(holder, ev.message);
        }
        yield { type: 'error', code: BROWSER_LLM_ERROR_CODES.GENERATION_FAILED, message: ev.message };
        return;
      }
    }
  } catch (err) {
    for (const out of splitter.finish(finishReason).events) yield out;
    if (signal.aborted) {
      yield abortEvent();
      return;
    }
    const message = errorMessage(err);
    if (holder && isFatalGpuError(message)) {
      invalidateHolder(holder, message);
    }
    yield { type: 'error', code: BROWSER_LLM_ERROR_CODES.GENERATION_FAILED, message };
    return;
  }

  // Generator ended without explicit done/aborted/error
  for (const out of splitter.finish(finishReason).events) yield out;
  if (signal.aborted) {
    yield abortEvent();
    return;
  }
  yield { type: 'error', code: STREAM_ERROR_CODES.STREAM_INCOMPLETE, message: '応答ストリームが途中で終了しました' };
}
