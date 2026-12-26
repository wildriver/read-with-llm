import type { EndpointInfo, ModelInfo, RemoteEndpointId } from '../src/types/index.js';

/**
 * Registered loopback-only endpoints. `browser` (and legacy `webllm`) is
 * intentionally absent: it runs strictly in the browser (WebGPU) and is never
 * proxied by this server.
 * The proxy NEVER forwards to arbitrary URLs: only these fixed base URLs can be
 * reached through `/api/llm/*`.
 */
export interface EndpointDef {
  id: RemoteEndpointId;
  label: string;
  baseUrl: string;
}

export const ENDPOINTS: Readonly<Record<RemoteEndpointId, EndpointDef>> = Object.freeze({
  lmstudio: { id: 'lmstudio', label: 'LM Studio', baseUrl: 'http://127.0.0.1:1234' },
  ollama: { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434' },
  llamacpp: { id: 'llamacpp', label: 'llama-server', baseUrl: 'http://127.0.0.1:8080' },
  vllm: { id: 'vllm', label: 'vLLM / Muse', baseUrl: 'http://127.0.0.1:8000' },
});

export const ENDPOINT_IDS = Object.keys(ENDPOINTS) as RemoteEndpointId[];

/** Returns the endpoint definition for a known id, or `undefined` (prototype-safe). */
export function getEndpoint(id: string): EndpointDef | undefined {
  if (typeof id !== 'string' || !Object.hasOwn(ENDPOINTS, id)) return undefined;
  return ENDPOINTS[id as RemoteEndpointId];
}

export const DEFAULT_PROBE_TIMEOUT_MS = 1500;

type FetchLike = typeof fetch;

const EMBEDDING_RE = /(embed|bge-|nomic-embed|e5-|text-embedding)/i;
const IMAGE_RE = /(-t2i|image-gen|sdxl|flux|diffusion|imagen)/i;

export function classifyModelKind(id: string, type?: string): ModelInfo['kind'] {
  const t = typeof type === 'string' ? type.toLowerCase() : '';
  if (t === 'embedding' || t === 'embeddings' || EMBEDDING_RE.test(id)) return 'embedding';
  if (IMAGE_RE.test(id)) return 'image';
  if (t === 'llm' || t === 'vlm' || t === 'chat' || t === '') return 'chat';
  return 'unknown';
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asPositiveInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined;
}

async function fetchJson(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<{ ok: true; json: unknown } | { ok: false; error: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: ac.signal,
      headers: { Accept: 'application/json' },
    });
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, error: `redirect (${res.status}) refused` };
    }
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const text = await res.text();
    try {
      return { ok: true, json: JSON.parse(text) as unknown };
    } catch {
      return { ok: false, error: 'invalid JSON' };
    }
  } catch (err) {
    if (ac.signal.aborted) return { ok: false, error: `timeout after ${timeoutMs}ms` };
    const cause = err instanceof Error && 'cause' in err ? asRecord((err as { cause?: unknown }).cause) : null;
    const code = cause && typeof cause.code === 'string' ? cause.code : null;
    return { ok: false, error: code ?? (err instanceof Error ? err.message : String(err)) };
  } finally {
    clearTimeout(timer);
  }
}

/** Parses LM Studio native `/api/v1/models`. Returns null when the shape is unexpected. */
export function parseLmStudioNativeModels(json: unknown): ModelInfo[] | null {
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

/** Parses an OpenAI-compatible `/v1/models` listing. Returns null on unexpected shape. */
export function parseOpenAiModels(endpointId: RemoteEndpointId, json: unknown): ModelInfo[] | null {
  const root = asRecord(json);
  if (!root) return null;
  // Ollama's OpenAI-compatible API uses `data`; tolerate `models` too.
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
    // vLLM reports `max_model_len`.
    const maxLen = asPositiveInt(m.max_model_len);
    if (maxLen !== undefined) info.maxContextLength = maxLen;
    models.push(info);
  }
  return models;
}

export async function discoverEndpoint(
  def: EndpointDef,
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
  fetchImpl: FetchLike = fetch,
): Promise<EndpointInfo> {
  const base: Omit<EndpointInfo, 'reachable' | 'models'> = { id: def.id, label: def.label, baseUrl: def.baseUrl };
  let nativeError: string | null = null;
  if (def.id === 'lmstudio') {
    const native = await fetchJson(fetchImpl, `${def.baseUrl}/api/v1/models`, timeoutMs);
    if (native.ok) {
      const models = parseLmStudioNativeModels(native.json);
      if (models) return { ...base, reachable: true, models };
      nativeError = 'unexpected JSON from /api/v1/models';
    } else {
      nativeError = native.error;
    }
  }
  const res = await fetchJson(fetchImpl, `${def.baseUrl}/v1/models`, timeoutMs);
  if (!res.ok) {
    return { ...base, reachable: false, models: [], error: nativeError && nativeError !== res.error ? `${res.error} (native: ${nativeError})` : res.error };
  }
  const models = parseOpenAiModels(def.id, res.json);
  if (!models) return { ...base, reachable: true, models: [], error: 'unexpected JSON from /v1/models' };
  return { ...base, reachable: true, models };
}

export async function discoverAllEndpoints(
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
  fetchImpl: FetchLike = fetch,
): Promise<EndpointInfo[]> {
  return Promise.all(ENDPOINT_IDS.map((id) => discoverEndpoint(ENDPOINTS[id], timeoutMs, fetchImpl)));
}
