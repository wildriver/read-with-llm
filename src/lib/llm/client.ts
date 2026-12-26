import type { ChatRequest, EndpointId, EndpointInfo, ModelInfo, RemoteEndpointId, StreamEvent } from '../../types/index';
import { applyEmbeddingPrefix } from '../rag/vector';
import { browserLlmMaxTokens, buildChatMessages, DEFAULT_CONTEXT_LENGTH, effectiveMaxTokens } from './prompts';
import { extractErrorMessage, parseChatStream, STREAM_ERROR_CODES } from './streamParser';
import {
  BROWSER_LLM_CONTEXT_LENGTH,
  DEFAULT_BROWSER_LLM_MODEL_ID,
  getCuratedBrowserLlmModels,
  isWebGpuSupported,
  streamBrowserLlmChat,
} from './browserLlm';

/** Base path of the local proxy (same origin as the app). */
export const API_BASE = '/api';

const ENDPOINT_ORDER: RemoteEndpointId[] = ['lmstudio', 'ollama', 'llamacpp', 'vllm'];
const DIRECT_PROBE_TIMEOUT_MS = 1800;
const EMBEDDING_RE = /(embed|bge-|nomic-embed|e5-|text-embedding)/i;
const IMAGE_RE = /(-t2i|image-gen|sdxl|flux|diffusion|imagen)/i;

/** Mirrors `server/endpoints.ts`; used for direct loopback fallback when the proxy is absent (static hosting). */
const REMOTE_ENDPOINT_STUBS: Readonly<Record<RemoteEndpointId, { label: string; baseUrl: string }>> = {
  lmstudio: { label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234' },
  ollama: { label: 'Ollama', baseUrl: 'http://127.0.0.1:11434' },
  llamacpp: { label: 'llama-server', baseUrl: 'http://127.0.0.1:8080' },
  vllm: { label: 'vLLM / Muse', baseUrl: 'http://127.0.0.1:8000' },
};

const remoteTransport = new Map<RemoteEndpointId, 'proxy' | 'direct'>();

export function resetRemoteTransports(): void {
  remoteTransport.clear();
}

export function getRemoteTransport(endpointId: RemoteEndpointId): 'proxy' | 'direct' {
  return remoteTransport.get(endpointId) ?? 'proxy';
}

function resolveRemoteUrl(endpointId: RemoteEndpointId, kind: 'chat' | 'embeddings'): string {
  if (remoteTransport.get(endpointId) === 'direct') {
    return `${REMOTE_ENDPOINT_STUBS[endpointId].baseUrl}${kind === 'chat' ? '/v1/chat/completions' : '/v1/embeddings'}`;
  }
  return `${API_BASE}/llm/${encodeURIComponent(endpointId)}/${kind}`;
}

function isRemoteEndpointId(id: unknown): id is RemoteEndpointId {
  return typeof id === 'string' && (ENDPOINT_ORDER as string[]).includes(id);
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asPositiveInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
}

function classifyModelKind(id: string, type?: string): ModelInfo['kind'] {
  const t = typeof type === 'string' ? type.toLowerCase() : '';
  if (t === 'embedding' || t === 'embeddings' || EMBEDDING_RE.test(id)) return 'embedding';
  if (IMAGE_RE.test(id)) return 'image';
  if (t === 'llm' || t === 'vlm' || t === 'chat' || t === '') return 'chat';
  return 'unknown';
}

function parseLmStudioNativeModels(json: unknown): ModelInfo[] | null {
  const root = asRecord(json);
  if (!root || !Array.isArray(root.models)) return null;
  const models: ModelInfo[] = [];
  for (const raw of root.models) {
    const m = asRecord(raw);
    if (!m) continue;
    const key = typeof m.key === 'string' ? m.key : typeof m.id === 'string' ? m.id : null;
    if (!key) continue;
    const type = typeof m.type === 'string' ? m.type : undefined;
    const loadedInstances = Array.isArray(m.loaded_instances) ? m.loaded_instances : null;
    const firstInstance = loadedInstances && loadedInstances.length > 0 ? asRecord(loadedInstances[0]) : null;
    const config = firstInstance ? asRecord(firstInstance.config) : null;
    const capabilities = asRecord(m.capabilities);
    const vision = capabilities && typeof capabilities.vision === 'boolean' ? (capabilities.vision ? 'yes' : 'no') : 'unknown';
    const info: ModelInfo = {
      endpointId: 'lmstudio',
      id: key,
      displayName: typeof m.display_name === 'string' && m.display_name ? m.display_name : key,
      kind: classifyModelKind(key, type),
      vision,
      loaded: loadedInstances ? loadedInstances.length > 0 : null,
    };
    const ctx = config ? asPositiveInt(config.context_length) : undefined;
    if (ctx !== undefined) info.contextLength = ctx;
    const maxCtx = asPositiveInt(m.max_context_length);
    if (maxCtx !== undefined) info.maxContextLength = maxCtx;
    if (typeof m.params_string === 'string' && m.params_string) info.params = m.params_string;
    models.push(info);
  }
  return models;
}

function parseOpenAiModels(endpointId: RemoteEndpointId, json: unknown): ModelInfo[] | null {
  const root = asRecord(json);
  if (!root) return null;
  const list = Array.isArray(root.data) ? root.data : Array.isArray(root.models) ? root.models : null;
  if (!list) return null;
  const models: ModelInfo[] = [];
  for (const raw of list) {
    const m = asRecord(raw);
    if (!m) continue;
    const id = typeof m.id === 'string' ? m.id : typeof m.name === 'string' ? m.name : null;
    if (!id) continue;
    const type = typeof m.type === 'string' ? m.type : undefined;
    const info: ModelInfo = {
      endpointId,
      id,
      displayName: id,
      kind: classifyModelKind(id, type),
      vision: 'unknown',
      loaded: null,
    };
    const maxLen = asPositiveInt(m.max_model_len);
    if (maxLen !== undefined) info.maxContextLength = maxLen;
    models.push(info);
  }
  return models;
}

function makeAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error('Discovery aborted');
  err.name = 'AbortError';
  return err;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  if (parentSignal?.aborted) throw makeAbortError(parentSignal);
  const ac = new AbortController();
  const onParentAbort = () => ac.abort(parentSignal?.reason);
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: ac.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const text = await res.text();
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, error: 'invalid JSON' };
    }
  } catch (err) {
    if (parentSignal?.aborted) throw err instanceof Error ? err : makeAbortError(parentSignal);
    if (ac.signal.aborted) return { ok: false, error: `timeout after ${timeoutMs}ms` };
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

async function probeDirectEndpoint(id: RemoteEndpointId, parentSignal?: AbortSignal): Promise<EndpointInfo> {
  const stub = REMOTE_ENDPOINT_STUBS[id];
  const base: Omit<EndpointInfo, 'reachable' | 'models'> = {
    id,
    label: stub.label,
    baseUrl: stub.baseUrl,
    transport: 'direct',
  };
  let nativeError: string | null = null;
  if (id === 'lmstudio') {
    const native = await fetchJsonWithTimeout(`${stub.baseUrl}/api/v1/models`, DIRECT_PROBE_TIMEOUT_MS, parentSignal);
    if (native.ok) {
      const models = parseLmStudioNativeModels(native.json);
      if (models) return { ...base, reachable: true, models };
      nativeError = 'unexpected JSON from /api/v1/models';
    } else {
      nativeError = native.error;
    }
  }
  const res = await fetchJsonWithTimeout(`${stub.baseUrl}/v1/models`, DIRECT_PROBE_TIMEOUT_MS, parentSignal);
  if (!res.ok) {
    const error = nativeError && nativeError !== res.error ? `${res.error} (native: ${nativeError})` : res.error;
    return { ...base, reachable: false, models: [], error };
  }
  const models = parseOpenAiModels(id, res.json);
  if (!models) return { ...base, reachable: true, models: [], error: 'unexpected JSON from /v1/models' };
  return { ...base, reachable: true, models };
}

async function readErrorMessage(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  if (!text) return `HTTP ${res.status}`;
  try {
    return extractErrorMessage(JSON.parse(text)) ?? text;
  } catch {
    return text.slice(0, 2000);
  }
}

/** The in-browser Transformers.js VLM/LLM pseudo-endpoint (no server involved). */
export function getBrowserLlmEndpoint(): EndpointInfo {
  const reachable = isWebGpuSupported();
  const info: EndpointInfo = {
    id: 'browser',
    label: 'ブラウザ内蔵 (Transformers.js)',
    baseUrl: 'browser://webgpu',
    reachable,
    models: getCuratedBrowserLlmModels(),
  };
  if (!reachable) info.error = 'このブラウザは WebGPU に対応していません';
  return info;
}

/**
 * Lists the in-browser Transformers.js endpoint followed by the local servers
 * found by the proxy. When the Node proxy is absent (static hosting such as
 * GitHub Pages), probes the 4 fixed loopback URLs directly from the browser
 * (requires CORS enabled on the local LLM server and browser permission).
 */
export async function discoverEndpoints(signal?: AbortSignal): Promise<EndpointInfo[]> {
  const browser = getBrowserLlmEndpoint();
  try {
    if (signal?.aborted) throw makeAbortError(signal);
    const res = await fetch(`${API_BASE}/llm/discover`, { method: 'GET', signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`モデル一覧の取得に失敗しました: ${await readErrorMessage(res)}`);
    // Static hosts often answer unknown paths with index.html (200): res.json() throws then.
    const json = (await res.json()) as { endpoints?: unknown } | null;
    if (!json || !Array.isArray(json.endpoints)) {
      throw new Error('ローカルサーバー (/api) の応答形式が不正です');
    }
    const discovered = (json.endpoints as EndpointInfo[]).filter(
      (e) => e && typeof e === 'object' && isRemoteEndpointId(e.id) && Array.isArray(e.models),
    );
    const remote = ENDPOINT_ORDER.map((id): EndpointInfo => {
      remoteTransport.set(id, 'proxy');
      const found = discovered.find((e) => e.id === id);
      if (found) return { ...found, transport: 'proxy' };
      return { id, ...REMOTE_ENDPOINT_STUBS[id], reachable: false, models: [], error: '未検出', transport: 'proxy' };
    });
    return [browser, ...remote];
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  const directRemotes = await Promise.all(ENDPOINT_ORDER.map((id) => probeDirectEndpoint(id, signal)));
  if (signal?.aborted) throw makeAbortError(signal);
  for (const id of ENDPOINT_ORDER) {
    remoteTransport.set(id, 'direct');
  }
  return [browser, ...directRemotes];
}

/**
 * Parameter count in billions from a size label (`7B`, `E2B`, `35B-A3B` → 35,
 * `512x56B` → 28672, `500M` → 0.5, `1T` → 1000) or, failing that, from a model id
 * (`gemma-4-26b-a4b-it` → 26). Returns null when unknown.
 */
export function parseParamsBillions(params?: string, modelId?: string): number | null {
  const fromMatch = (m: RegExpExecArray | null): number | null => {
    if (!m) return null;
    const experts = m[1] ? Number(m[1]) : 1;
    const unit = m[3]!.toLowerCase();
    const n = Number(m[2]) * (unit === 'm' ? 0.001 : unit === 't' ? 1000 : 1) * experts;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  if (params) {
    const v = fromMatch(/(?:(\d+(?:\.\d+)?)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*([bmt])(?![a-z])/i.exec(params));
    if (v !== null) return v;
  }
  if (modelId) {
    // Strict boundaries so `a3b` (active params) or version numbers never match.
    return fromMatch(/(?<![a-z0-9.])(?:(\d+)x)?(\d+(?:\.\d+)?)([bmt])(?![a-z0-9])/i.exec(modelId));
  }
  return null;
}

/** Unloaded models above this size would need a slow (or impossible) cold load. */
const HUGE_MODEL_BILLIONS = 50;

function chatPreference(m: ModelInfo): number {
  const id = `${m.id} ${m.displayName}`.toLowerCase();
  let s = 0;
  if (m.loaded === true) s += 1000;
  if (id.includes('muse-glimmer')) s += 300;
  else if (id.includes('qwen')) s += 200;
  else if (id.includes('gemma')) s += 100;
  if (m.kind === 'chat') s += 10;
  if (m.loaded !== true) {
    // Larger than any family bonus, smaller than the loaded bonus.
    const size = parseParamsBillions(m.params, m.id);
    if (size !== null && size > HUGE_MODEL_BILLIONS) s -= 500;
  }
  return s;
}

export function pickDefaultModels(endpoints: EndpointInfo[]): {
  endpointId: EndpointId;
  chatModelId: string;
  embeddingEndpointId: EndpointId | null;
  embeddingModelId: string | null;
} {
  // Standalone default: the in-browser VLM/LLM model, no GPU embeddings (BM25 only).
  const browser = endpoints.find((e) => e.id === 'browser');
  if (browser?.reachable) {
    const chats = browser.models.filter((m) => m.kind === 'chat');
    const chosen = chats.find((m) => m.id === DEFAULT_BROWSER_LLM_MODEL_ID) ?? chats.find((m) => m.recommended) ?? chats[0];
    if (chosen) return { endpointId: 'browser', chatModelId: chosen.id, embeddingEndpointId: null, embeddingModelId: null };
  }

  const rank = (id: EndpointId) => {
    const i = (ENDPOINT_ORDER as EndpointId[]).indexOf(id);
    return i < 0 ? ENDPOINT_ORDER.length : i;
  };
  const reachable = endpoints.filter((e) => e.reachable && e.id !== 'browser').sort((a, b) => rank(a.id) - rank(b.id));

  let best: { endpointId: EndpointId; model: ModelInfo; score: number; order: number } | null = null;
  let order = 0;
  for (const ep of reachable) {
    for (const m of ep.models) {
      order++;
      if (m.kind === 'embedding' || m.kind === 'image') continue;
      const score = chatPreference(m);
      if (!best || score > best.score) best = { endpointId: ep.id, model: m, score, order };
    }
  }
  const endpointId: EndpointId = best?.endpointId ?? reachable[0]?.id ?? 'lmstudio';
  const chatModelId = best?.model.id ?? '';

  let embeddingEndpointId: EndpointId | null = null;
  let embeddingModelId: string | null = null;
  const embedSearch = [...reachable].sort((a, b) => (a.id === endpointId ? -1 : b.id === endpointId ? 1 : 0));
  outer: for (const ep of embedSearch) {
    // Prefer an already-loaded embedding model on the endpoint.
    const embeds = ep.models.filter((m) => m.kind === 'embedding').sort((a, b) => Number(b.loaded === true) - Number(a.loaded === true));
    for (const m of embeds) {
      embeddingEndpointId = ep.id;
      embeddingModelId = m.id;
      break outer;
    }
  }
  return { endpointId, chatModelId, embeddingEndpointId, embeddingModelId };
}

export async function embedTexts(
  endpointId: EndpointId,
  modelId: string,
  texts: string[],
  kind: 'document' | 'query',
  signal?: AbortSignal,
): Promise<Float32Array[]> {
  if (endpointId === 'browser') {
    throw new Error('ブラウザ内蔵（Transformers.js）モードは GPU 埋め込みを実行しません。検索は BM25 のみで行います。埋め込みにはローカルサーバー（LM Studio / Ollama など）のモデルを選択してください。');
  }
  if (texts.length === 0) return [];
  const input = texts.map((t) => applyEmbeddingPrefix(modelId, t, kind));
  const isDirect = remoteTransport.get(endpointId) === 'direct';
  let res: Response;
  try {
    res = await fetch(resolveRemoteUrl(endpointId, 'embeddings'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model: modelId, input }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    const hint = isDirect ? '（LM Studio 側の CORS 有効化・ブラウザのローカルネットワーク許可、または npm run dev 起動を確認してください）' : '';
    throw new Error(`埋め込みの取得に失敗しました: ${msg}${hint}`);
  }
  if (!res.ok) throw new Error(`埋め込みの取得に失敗しました: ${await readErrorMessage(res)}`);
  const json = (await res.json()) as { data?: Array<{ embedding?: unknown; index?: number }> };
  const data = Array.isArray(json.data) ? json.data : null;
  if (!data || data.length !== texts.length) {
    throw new Error(`埋め込みの件数が一致しません (${data?.length ?? 0} != ${texts.length})`);
  }
  const ordered = data.every((d) => typeof d.index === 'number') ? [...data].sort((a, b) => a.index! - b.index!) : data;
  let dims: number | null = null;
  return ordered.map((d) => {
    if (!Array.isArray(d.embedding) || d.embedding.length === 0) throw new Error('埋め込みベクトルが不正です');
    const v = Float32Array.from(d.embedding as number[]);
    if (dims === null) dims = v.length;
    if (v.length !== dims) throw new Error('埋め込みの次元が一致しません');
    if (!v.every(Number.isFinite)) throw new Error('埋め込みに不正な数値が含まれています');
    return v;
  });
}

const CONTEXT_ERROR_RE =
  /(context[\s_-]*(length|window|size|overflow)|n_ctx|maximum context|too many tokens|exceeds? (the )?(available |maximum )?(context|token)|prompt is too long|input is too long|token limit|max_model_len|longer than the model)/i;

export function isContextLengthError(message: string): boolean {
  return CONTEXT_ERROR_RE.test(message);
}

/** Context length to retry with after a context overflow error. */
export function reducedContextLength(current: number | undefined, message: string): number {
  const cur = current && current > 0 ? current : DEFAULT_CONTEXT_LENGTH;
  let next = Math.floor(cur * 0.6);
  const m = /(?:n_ctx|context(?:[\s_-]*(?:length|window|size))?|max_model_len)\D{0,24}(\d{3,7})/i.exec(message);
  const parsed = m ? Number(m[1]) : NaN;
  if (Number.isFinite(parsed) && parsed >= 512 && parsed < cur) next = Math.min(next, Math.floor(parsed * 0.8));
  return Math.max(1024, next);
}

function abortEvent(): StreamEvent {
  return { type: 'error', code: STREAM_ERROR_CODES.ABORTED, message: '生成を中断しました' };
}

/**
 * Streams a chat completion through the local proxy.
 * If the upstream rejects the prompt with a clear context-length error before
 * any token was produced, retries once with a reduced context budget.
 */
export async function* streamChat(request: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  if (request.endpointId === 'browser') {
    yield* streamBrowserLlm(request, signal);
    return;
  }
  let current = request;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) {
      yield abortEvent();
      return;
    }
    const { messages } = buildChatMessages(current);
    const remoteId = current.endpointId as RemoteEndpointId;
    const isDirect = remoteTransport.get(remoteId) === 'direct';
    let res: Response;
    try {
      res = await fetch(resolveRemoteUrl(remoteId, 'chat'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          model: current.modelId,
          messages,
          stream: true,
          temperature: current.temperature,
          max_tokens: effectiveMaxTokens(current.contextLength, current.maxTokens),
        }),
        signal,
      });
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) yield abortEvent();
      else {
        const msg = err instanceof Error ? err.message : String(err);
        const hint = isDirect ? '（LM Studio 側の CORS 有効化・ブラウザのローカルネットワーク許可、または npm run dev 起動を確認してください）' : '';
        yield { type: 'error', code: STREAM_ERROR_CODES.NETWORK_ERROR, message: `${msg}${hint}` };
      }
      return;
    }

    if (!res.ok) {
      const message = await readErrorMessage(res);
      if (attempt === 0 && isContextLengthError(message)) {
        current = { ...current, contextLength: reducedContextLength(current.contextLength, message) };
        continue;
      }
      yield {
        type: 'error',
        code: isContextLengthError(message) ? STREAM_ERROR_CODES.CONTEXT_LENGTH : STREAM_ERROR_CODES.HTTP_ERROR,
        message: `HTTP ${res.status}: ${message}`,
      };
      return;
    }
    if (!res.body) {
      yield { type: 'error', code: STREAM_ERROR_CODES.NETWORK_ERROR, message: '応答本文がありません' };
      return;
    }

    let produced = false;
    let retryMessage: string | null = null;
    for await (const ev of parseChatStream(res.body, signal)) {
      if (
        ev.type === 'error' &&
        !produced &&
        attempt === 0 &&
        ev.code === STREAM_ERROR_CODES.UPSTREAM_ERROR &&
        isContextLengthError(ev.message)
      ) {
        retryMessage = ev.message;
        break;
      }
      if (ev.type === 'reasoning' || ev.type === 'content') produced = true;
      yield ev;
    }
    if (retryMessage !== null) {
      current = { ...current, contextLength: reducedContextLength(current.contextLength, retryMessage) };
      continue;
    }
    return;
  }
}

/** In-browser Transformers.js path (text + vision). */
async function* streamBrowserLlm(request: ChatRequest, signal: AbortSignal): AsyncGenerator<StreamEvent> {
  const requested = request.contextLength;
  let contextLength =
    typeof requested === 'number' && Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), BROWSER_LLM_CONTEXT_LENGTH)
      : BROWSER_LLM_CONTEXT_LENGTH;
  for (let attempt = 0; attempt < 2; attempt++) {
    const maxTokens = browserLlmMaxTokens(contextLength, request.maxTokens);
    const { messages } = buildChatMessages({ ...request, contextLength, maxTokens });
    let produced = false;
    let retryMessage: string | null = null;
    const enableThinking = !(request.isInitialSelectionExplain && request.explainStyle === 'concise');
    for await (const ev of streamBrowserLlmChat(
      messages,
      { modelId: request.modelId, temperature: request.temperature, maxTokens, enableThinking },
      signal,
    )) {
      if (ev.type === 'error' && !produced && attempt === 0 && ev.code !== STREAM_ERROR_CODES.ABORTED && isContextLengthError(ev.message)) {
        retryMessage = ev.message;
        break;
      }
      if (ev.type === 'reasoning' || ev.type === 'content') produced = true;
      yield ev;
    }
    if (retryMessage === null) return;
    contextLength = reducedContextLength(contextLength, retryMessage);
  }
}
