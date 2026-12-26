import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_BROWSER_LLM_MODEL_ID,
  discoverEndpoints,
  getBrowserLlmStatus,
  getCuratedBrowserLlmModels,
  isWebGpuSupported,
  pickDefaultModels,
  preloadBrowserLlmModel,
  subscribeBrowserLlmStatus,
  unloadBrowserLlmModel,
} from '../lib/llm';
import type {
  BrowserLlmStatus,
  EndpointId,
  EndpointInfo,
  LlmSettings,
  ModelInfo,
  RemoteEndpointId,
} from '../types';

const STORAGE_KEY = 'read-with-llm:settings:v1';

export const DEFAULT_LLM_SETTINGS: LlmSettings = {
  endpointId: 'browser',
  chatModelId: '',
  embeddingEndpointId: null,
  embeddingModelId: null,
  enableEmbeddings: true,
  ragMode: 'auto',
  explainStyle: 'concise',
  autoExplain: true,
  temperature: 0.3,
  maxTokens: 2048,
};

const VALID_REMOTE_ENDPOINTS = new Set<RemoteEndpointId>([
  'lmstudio',
  'ollama',
  'llamacpp',
  'vllm',
]);
const VALID_ENDPOINTS = new Set<EndpointId>([
  'browser',
  'lmstudio',
  'ollama',
  'llamacpp',
  'vllm',
]);
const VALID_RAG_MODES = new Set(['auto', 'hybrid', 'bm25', 'fulltext']);
const VALID_EXPLAIN_STYLES = new Set(['concise', 'standard', 'detailed']);

function isRemoteEndpointId(id: EndpointId): id is RemoteEndpointId {
  return VALID_REMOTE_ENDPOINTS.has(id as RemoteEndpointId);
}

function isChatCandidate(m: ModelInfo): boolean {
  return m.kind !== 'embedding' && m.kind !== 'image' && !/-t2i\b/i.test(m.id);
}

function pickRecommendedBrowserLlmModel(models: ModelInfo[]): ModelInfo | null {
  return models.find((m) => m.id === DEFAULT_BROWSER_LLM_MODEL_ID) ?? models.find((m) => m.recommended) ?? models[0] ?? null;
}

function parseParamBillions(m: ModelInfo): number | null {
  const sources = [m.params, m.id, m.displayName];
  for (const src of sources) {
    if (!src) continue;
    const match = /(?:^|[^a-z0-9])(\d+(?:\.\d+)?)\s*b(?:[^a-z0-9]|$)/i.exec(src);
    if (match) {
      const val = Number.parseFloat(match[1]!);
      if (Number.isFinite(val) && val > 0) return val;
    }
  }
  return null;
}

function remoteChatScore(m: ModelInfo): number {
  const text = `${m.id} ${m.displayName}`.toLowerCase();
  let score = 0;
  if (m.loaded === true) score += 1000;
  if (text.includes('muse-glimmer')) score += 300;
  else if (text.includes('qwen')) score += 200;
  else if (text.includes('gemma')) score += 100;
  if (m.kind === 'chat') score += 10;
  return score;
}

/**
 * Picks a sensible chat model for a remote endpoint:
 * 1. Prefer already-loaded chat models.
 * 2. Otherwise avoid >50B unloaded models if any smaller (<=50B or unknown size) model exists.
 */
function pickSensibleRemoteChatModel(models: ModelInfo[]): ModelInfo | null {
  const candidates = models.filter(isChatCandidate);
  if (candidates.length === 0) return null;

  const loaded = candidates.filter((m) => m.loaded === true);
  if (loaded.length > 0) {
    return [...loaded].sort((a, b) => remoteChatScore(b) - remoteChatScore(a))[0] ?? null;
  }

  const manageable = candidates.filter((m) => {
    const billions = parseParamBillions(m);
    return billions === null || billions <= 50;
  });
  const pool = manageable.length > 0 ? manageable : candidates;
  return [...pool].sort((a, b) => remoteChatScore(b) - remoteChatScore(a))[0] ?? null;
}

function pickBestEmbeddingModel(models: ModelInfo[]): ModelInfo | null {
  const embeds = models.filter((m) => m.kind === 'embedding');
  if (embeds.length === 0) return null;
  return (
    [...embeds].sort((a, b) => Number(b.loaded === true) - Number(a.loaded === true))[0] ??
    null
  );
}

function getDefaultBrowserLlmModelId(): string {
  try {
    return pickRecommendedBrowserLlmModel(getCuratedBrowserLlmModels())?.id ?? DEFAULT_BROWSER_LLM_MODEL_ID;
  } catch {
    return DEFAULT_BROWSER_LLM_MODEL_ID;
  }
}

function loadSavedSettings(): LlmSettings {
  const defaultBrowserId = getDefaultBrowserLlmModelId();
  const curatedIds = new Set(getCuratedBrowserLlmModels().map((m) => m.id));
  const initialDefaults: LlmSettings = {
    ...DEFAULT_LLM_SETTINGS,
    chatModelId: defaultBrowserId,
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialDefaults;
    const parsed = JSON.parse(raw) as Omit<Partial<LlmSettings>, 'endpointId'> & { endpointId?: string };

    // Backward compatibility: migrate legacy 'webllm' endpoint & -MLC model IDs to 'browser' (Transformers.js)
    const rawEndpoint = parsed.endpointId === 'webllm' ? 'browser' : parsed.endpointId;
    const endpointId: EndpointId =
      rawEndpoint && VALID_ENDPOINTS.has(rawEndpoint as EndpointId)
        ? (rawEndpoint as EndpointId)
        : initialDefaults.endpointId;

    let chatModelId = typeof parsed.chatModelId === 'string' ? parsed.chatModelId : '';
    if (endpointId === 'browser' && (!chatModelId || !curatedIds.has(chatModelId))) {
      chatModelId = defaultBrowserId;
    }

    const embeddingEndpointId: EndpointId | null =
      parsed.embeddingEndpointId && isRemoteEndpointId(parsed.embeddingEndpointId)
        ? parsed.embeddingEndpointId
        : null;

    const embeddingModelId =
      embeddingEndpointId &&
      typeof parsed.embeddingModelId === 'string' &&
      parsed.embeddingModelId.length > 0
        ? parsed.embeddingModelId
        : null;

    return {
      endpointId,
      chatModelId,
      embeddingEndpointId,
      embeddingModelId,
      enableEmbeddings:
        typeof parsed.enableEmbeddings === 'boolean'
          ? parsed.enableEmbeddings
          : initialDefaults.enableEmbeddings,
      ragMode:
        parsed.ragMode && VALID_RAG_MODES.has(parsed.ragMode)
          ? parsed.ragMode
          : initialDefaults.ragMode,
      explainStyle:
        parsed.explainStyle && VALID_EXPLAIN_STYLES.has(parsed.explainStyle)
          ? parsed.explainStyle
          : initialDefaults.explainStyle,
      autoExplain:
        typeof parsed.autoExplain === 'boolean'
          ? parsed.autoExplain
          : initialDefaults.autoExplain,
      temperature:
        typeof parsed.temperature === 'number' &&
        Number.isFinite(parsed.temperature) &&
        parsed.temperature >= 0 &&
        parsed.temperature <= 2
          ? parsed.temperature
          : initialDefaults.temperature,
      maxTokens:
        typeof parsed.maxTokens === 'number' &&
        Number.isFinite(parsed.maxTokens) &&
        parsed.maxTokens >= 128 &&
        parsed.maxTokens <= 32768
          ? Math.round(parsed.maxTokens)
          : initialDefaults.maxTokens,
    };
  } catch {
    return initialDefaults;
  }
}

export interface UseLlmSettingsResult {
  settings: LlmSettings;
  updateSettings: (patch: Partial<LlmSettings>) => void;
  endpoints: EndpointInfo[];
  isDiscovering: boolean;
  discoveryError: string | null;
  refreshModels: () => Promise<void>;
  activeEndpoint: EndpointInfo | null;
  selectedChatModel: ModelInfo | null;
  selectedEmbeddingModel: ModelInfo | null;
  anyReachable: boolean;
  browserLlmStatus: BrowserLlmStatus;
  preloadBrowserLlm: () => Promise<void>;
  unloadBrowserLlm: () => Promise<void>;
}

export function useLlmSettings(): UseLlmSettingsResult {
  const [settings, setSettings] = useState<LlmSettings>(() => loadSavedSettings());
  const [browserLlmStatus, setBrowserLlmStatus] = useState<BrowserLlmStatus>(() => getBrowserLlmStatus());
  const [discoveredBrowserLlm, setDiscoveredBrowserLlm] = useState<EndpointInfo | null>(null);
  const [remoteEndpoints, setRemoteEndpoints] = useState<EndpointInfo[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Subscribe to live Transformers.js browser engine status updates
  useEffect(() => {
    setBrowserLlmStatus(getBrowserLlmStatus());
    return subscribeBrowserLlmStatus(setBrowserLlmStatus);
  }, []);

  // Build always-available browser endpoint merged with discovered remote endpoints
  const endpoints = useMemo<EndpointInfo[]>(() => {
    const baseModels: ModelInfo[] =
      discoveredBrowserLlm && discoveredBrowserLlm.models.length > 0
        ? discoveredBrowserLlm.models
        : getCuratedBrowserLlmModels();

    const browserModels: ModelInfo[] = baseModels.map((m) => ({
      ...m,
      loaded: browserLlmStatus.phase === 'ready' && browserLlmStatus.modelId === m.id,
    }));

    const supported = browserLlmStatus.supported && isWebGpuSupported();
    const browserEndpoint: EndpointInfo = {
      id: 'browser',
      label: discoveredBrowserLlm?.label || 'ブラウザ内蔵 (Transformers.js / WebGPU)',
      baseUrl: discoveredBrowserLlm?.baseUrl || 'browser://webgpu',
      reachable: supported,
      models: browserModels,
      error: !supported
        ? 'このブラウザは WebGPU に非対応です'
        : browserLlmStatus.phase === 'error'
          ? browserLlmStatus.error
          : undefined,
    };

    return [browserEndpoint, ...remoteEndpoints];
  }, [discoveredBrowserLlm, remoteEndpoints, browserLlmStatus]);

  const endpointsRef = useRef<EndpointInfo[]>(endpoints);
  endpointsRef.current = endpoints;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<LlmSettings>) => {
    setSettings((prev) => {
      const nextEndpointId = patch.endpointId ?? prev.endpointId;
      const endpointChanged =
        patch.endpointId !== undefined && patch.endpointId !== prev.endpointId;

      if (!endpointChanged) {
        return { ...prev, ...patch };
      }

      const allEndpoints = endpointsRef.current;

      if (nextEndpointId === 'browser') {
        const browserEp = allEndpoints.find((ep) => ep.id === 'browser');
        const browserModels: ModelInfo[] = browserEp?.models.length
          ? browserEp.models
          : getCuratedBrowserLlmModels();
        const candidateChat =
          patch.chatModelId !== undefined ? patch.chatModelId : prev.chatModelId;
        const isBrowserModel =
          Boolean(candidateChat) && browserModels.some((m) => m.id === candidateChat);
        const nextChatModelId = isBrowserModel
          ? candidateChat
          : (pickRecommendedBrowserLlmModel(browserModels)?.id ?? '');

        return {
          ...prev,
          ...patch,
          endpointId: 'browser',
          chatModelId: nextChatModelId,
          // Standalone browser mode runs cleanly on instant BM25 with zero external server dependency
          embeddingEndpointId:
            patch.embeddingEndpointId !== undefined ? patch.embeddingEndpointId : null,
          embeddingModelId:
            patch.embeddingModelId !== undefined ? patch.embeddingModelId : null,
        };
      }

      // Switching to a remote local LLM server (lmstudio / ollama / llamacpp / vllm)
      const targetEp = allEndpoints.find((ep) => ep.id === nextEndpointId) ?? null;
      const targetModels = targetEp?.models ?? [];

      const candidateChat =
        patch.chatModelId !== undefined ? patch.chatModelId : prev.chatModelId;
      const chatBelongsToTarget =
        Boolean(candidateChat) &&
        targetModels.some((m) => m.id === candidateChat && m.kind !== 'embedding');
      const nextChatModelId = chatBelongsToTarget
        ? candidateChat
        : (pickSensibleRemoteChatModel(targetModels)?.id ?? '');

      let nextEmbEndpointId =
        patch.embeddingEndpointId !== undefined
          ? patch.embeddingEndpointId
          : prev.embeddingEndpointId;
      let nextEmbModelId =
        patch.embeddingModelId !== undefined
          ? patch.embeddingModelId
          : prev.embeddingModelId;

      const enableEmbeddings =
        patch.enableEmbeddings !== undefined
          ? patch.enableEmbeddings
          : prev.enableEmbeddings;

      if (
        enableEmbeddings &&
        patch.embeddingEndpointId === undefined &&
        patch.embeddingModelId === undefined
      ) {
        const embBelongsToTarget =
          nextEmbEndpointId === nextEndpointId &&
          Boolean(nextEmbModelId) &&
          targetModels.some((m) => m.kind === 'embedding' && m.id === nextEmbModelId);

        if (!embBelongsToTarget) {
          const targetEmb = pickBestEmbeddingModel(targetModels);
          if (targetEmb) {
            nextEmbEndpointId = nextEndpointId;
            nextEmbModelId = targetEmb.id;
          }
        }
      }

      return {
        ...prev,
        ...patch,
        endpointId: nextEndpointId,
        chatModelId: nextChatModelId,
        embeddingEndpointId: nextEmbEndpointId,
        embeddingModelId: nextEmbModelId,
      };
    });
  }, []);

  const refreshModels = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsDiscovering(true);
    setDiscoveryError(null);
    try {
      const discovered = await discoverEndpoints(controller.signal);
      if (controller.signal.aborted) return;

      const browserEp = discovered.find((ep) => ep.id === 'browser') ?? null;
      const remotes = discovered.filter((ep) => ep.id !== 'browser');

      setDiscoveredBrowserLlm(browserEp);
      setRemoteEndpoints(remotes);

      const remotePicked = pickDefaultModels(remotes);
      const browserModels: ModelInfo[] = browserEp?.models.length
        ? browserEp.models
        : getCuratedBrowserLlmModels();

      setSettings((prev) => {
        if (prev.endpointId === 'browser') {
          const hasValidBrowserModel =
            Boolean(prev.chatModelId) &&
            browserModels.some((m) => m.id === prev.chatModelId);
          const nextChatModelId = hasValidBrowserModel
            ? prev.chatModelId
            : (pickRecommendedBrowserLlmModel(browserModels)?.id ?? '');

          if (nextChatModelId === prev.chatModelId) {
            return prev;
          }
          return {
            ...prev,
            chatModelId: nextChatModelId,
          };
        }

        // User is currently targeting a remote local LLM server
        const currentEndpoint = remotes.find((ep) => ep.id === prev.endpointId);
        const hasValidChatModel =
          Boolean(prev.chatModelId) &&
          Boolean(currentEndpoint?.reachable) &&
          Boolean(
            currentEndpoint?.models.some(
              (m) => m.id === prev.chatModelId && m.kind !== 'embedding',
            ),
          );

        let nextEndpointId = prev.endpointId;
        let nextChatModelId = prev.chatModelId;
        if (!hasValidChatModel) {
          if (currentEndpoint?.reachable) {
            const sensible = pickSensibleRemoteChatModel(currentEndpoint.models);
            if (sensible) {
              nextChatModelId = sensible.id;
            }
          } else if (remotePicked.chatModelId && isRemoteEndpointId(remotePicked.endpointId)) {
            const pickedEp = remotes.find((ep) => ep.id === remotePicked.endpointId);
            if (pickedEp?.reachable) {
              nextEndpointId = remotePicked.endpointId;
              nextChatModelId =
                pickSensibleRemoteChatModel(pickedEp.models)?.id ??
                remotePicked.chatModelId;
            }
          }
        }

        const currentEmbEndpoint = prev.embeddingEndpointId
          ? remotes.find((ep) => ep.id === prev.embeddingEndpointId)
          : null;
        const hasValidEmbModel =
          Boolean(prev.embeddingModelId) &&
          Boolean(currentEmbEndpoint?.reachable) &&
          Boolean(
            currentEmbEndpoint?.models.some(
              (m) => m.kind === 'embedding' && m.id === prev.embeddingModelId,
            ),
          );

        let nextEmbEndpointId = prev.embeddingEndpointId;
        let nextEmbModelId = prev.embeddingModelId;
        if (prev.enableEmbeddings && !hasValidEmbModel) {
          const targetEp = remotes.find((ep) => ep.id === nextEndpointId);
          const targetEmb = targetEp?.reachable
            ? pickBestEmbeddingModel(targetEp.models)
            : null;
          if (targetEmb) {
            nextEmbEndpointId = nextEndpointId;
            nextEmbModelId = targetEmb.id;
          } else if (
            remotePicked.embeddingEndpointId &&
            isRemoteEndpointId(remotePicked.embeddingEndpointId) &&
            remotePicked.embeddingModelId
          ) {
            nextEmbEndpointId = remotePicked.embeddingEndpointId;
            nextEmbModelId = remotePicked.embeddingModelId;
          }
        }

        if (
          nextEndpointId === prev.endpointId &&
          nextChatModelId === prev.chatModelId &&
          nextEmbEndpointId === prev.embeddingEndpointId &&
          nextEmbModelId === prev.embeddingModelId
        ) {
          return prev;
        }
        return {
          ...prev,
          endpointId: nextEndpointId,
          chatModelId: nextChatModelId,
          embeddingEndpointId: nextEmbEndpointId,
          embeddingModelId: nextEmbModelId,
        };
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setDiscoveryError(
        err instanceof Error
          ? err.message
          : 'ローカルLLMエンドポイントの検出に失敗しました。',
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsDiscovering(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshModels();
    return () => {
      abortRef.current?.abort();
    };
  }, [refreshModels]);

  const preloadBrowserLlm = useCallback(async () => {
    const cur = settingsRef.current;
    if (cur.endpointId !== 'browser') return;
    const modelId = cur.chatModelId || getDefaultBrowserLlmModelId();
    if (!modelId) return;
    await preloadBrowserLlmModel(modelId);
  }, []);

  const unloadBrowserLlm = useCallback(async () => {
    await unloadBrowserLlmModel();
  }, []);

  const activeEndpoint = useMemo(
    () => endpoints.find((ep) => ep.id === settings.endpointId) ?? null,
    [endpoints, settings.endpointId],
  );

  const selectedChatModel = useMemo(() => {
    if (!activeEndpoint || !settings.chatModelId) return null;
    return activeEndpoint.models.find((m) => m.id === settings.chatModelId) ?? null;
  }, [activeEndpoint, settings.chatModelId]);

  const selectedEmbeddingModel = useMemo(() => {
    if (
      !settings.enableEmbeddings ||
      !settings.embeddingEndpointId ||
      !settings.embeddingModelId
    ) {
      return null;
    }
    const ep = endpoints.find((e) => e.id === settings.embeddingEndpointId);
    return ep?.models.find((m) => m.id === settings.embeddingModelId) ?? null;
  }, [
    endpoints,
    settings.enableEmbeddings,
    settings.embeddingEndpointId,
    settings.embeddingModelId,
  ]);

  const anyReachable = useMemo(
    () => endpoints.some((ep) => ep.reachable),
    [endpoints],
  );

  return {
    settings,
    updateSettings,
    endpoints,
    isDiscovering,
    discoveryError,
    refreshModels,
    activeEndpoint,
    selectedChatModel,
    selectedEmbeddingModel,
    anyReachable,
    browserLlmStatus,
    preloadBrowserLlm,
    unloadBrowserLlm,
  };
}
