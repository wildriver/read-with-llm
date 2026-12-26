import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  Info,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BrowserLlmStatus,
  EndpointId,
  EndpointInfo,
  ExplainStyle,
  LlmSettings,
  ModelInfo,
  RagMode,
} from '../types';

export interface SettingsModalProps {
  open: boolean;
  settings: LlmSettings;
  endpoints: EndpointInfo[];
  isDiscovering: boolean;
  discoveryError: string | null;
  hasDocument: boolean;
  browserLlmStatus: BrowserLlmStatus;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<LlmSettings>) => void;
  onRefreshModels: () => void;
  onRetryEmbeddings: () => void;
  onPreloadBrowserLlm: () => void;
  onUnloadBrowserLlm: () => void;
}

const MAX_TOKEN_OPTIONS = [512, 1024, 2048, 4096, 8192];

function formatContextLength(ctx?: number): string {
  if (!ctx || ctx <= 0) return '';
  if (ctx >= 1024) {
    return `${Math.round(ctx / 1024)}k ctx`;
  }
  return `${ctx} ctx`;
}

function formatVramMb(vramMb?: number): string {
  if (!vramMb || vramMb <= 0) return '';
  if (vramMb >= 1000) {
    return `約 ${(vramMb / 1024).toFixed(1)} GB`;
  }
  return `約 ${Math.round(vramMb)} MB`;
}

function formatModelOptionLabel(m: ModelInfo): string {
  const tags: string[] = [];
  if (m.params) tags.push(m.params);
  if (m.loaded === true) tags.push('ロード済み');
  const ctx = formatContextLength(m.contextLength);
  if (ctx) tags.push(ctx);
  if (m.vision === 'yes') tags.push('Vision');
  return tags.length > 0 ? `${m.displayName} (${tags.join(' · ')})` : m.displayName;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  endpoints,
  isDiscovering,
  discoveryError,
  hasDocument,
  browserLlmStatus,
  onClose,
  onUpdateSettings,
  onRefreshModels,
  onRetryEmbeddings,
  onPreloadBrowserLlm,
  onUnloadBrowserLlm,
}) => {
  const [showImageModels, setShowImageModels] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const browserLlmEndpoint = useMemo(
    () => endpoints.find((ep) => ep.id === 'browser') ?? null,
    [endpoints],
  );

  const remoteEndpoints = useMemo(
    () => endpoints.filter((ep) => ep.id !== 'browser'),
    [endpoints],
  );

  const activeEndpoint = useMemo(
    () => endpoints.find((ep) => ep.id === settings.endpointId) ?? null,
    [endpoints, settings.endpointId],
  );

  const isBrowserLlmSelected = settings.endpointId === 'browser';

  const remoteChatModelOptions = useMemo(() => {
    if (!activeEndpoint || activeEndpoint.id === 'browser') return [];
    return activeEndpoint.models.filter((m) => {
      if (m.kind === 'embedding') return false;
      if (!showImageModels && (m.kind === 'image' || /-t2i\b/i.test(m.id))) {
        return false;
      }
      return true;
    });
  }, [activeEndpoint, showImageModels]);

  const embeddingModelOptions = useMemo(() => {
    const list: Array<{ endpoint: EndpointInfo; model: ModelInfo }> = [];
    for (const ep of remoteEndpoints) {
      if (!ep.reachable) continue;
      for (const m of ep.models) {
        if (m.kind === 'embedding') {
          list.push({ endpoint: ep, model: m });
        }
      }
    }
    return list;
  }, [remoteEndpoints]);

  if (!open) return null;

  const browserLlmModels = browserLlmEndpoint?.models ?? [];
  const browserLlmPct = Math.min(100, Math.max(0, Math.round(browserLlmStatus.progress * 100)));
  const isSelectedBrowserLlmLoaded =
    isBrowserLlmSelected &&
    browserLlmStatus.phase === 'ready' &&
    browserLlmStatus.modelId === settings.chatModelId;
  const hasLoadedBrowserLlm =
    browserLlmStatus.phase === 'ready' ||
    browserLlmStatus.phase === 'loading' ||
    Boolean(browserLlmStatus.modelId);

  const selectedEmbeddingValue = !settings.enableEmbeddings
    ? '__disabled__'
    : settings.embeddingEndpointId && settings.embeddingModelId
      ? `${settings.embeddingEndpointId}::${settings.embeddingModelId}`
      : '__auto__';

  const handleEndpointSelect = (epId: EndpointId) => {
    onUpdateSettings({ endpointId: epId });
  };

  const handleBrowserLlmModelSelect = (modelId: string) => {
    onUpdateSettings({ endpointId: 'browser', chatModelId: modelId });
  };

  const handleEmbeddingSelect = (val: string) => {
    if (val === '__disabled__') {
      onUpdateSettings({
        enableEmbeddings: false,
        embeddingEndpointId: null,
        embeddingModelId: null,
      });
      return;
    }
    if (val === '__auto__') {
      const first = embeddingModelOptions[0];
      onUpdateSettings({
        enableEmbeddings: true,
        embeddingEndpointId: first?.endpoint.id ?? null,
        embeddingModelId: first?.model.id ?? null,
      });
      return;
    }
    const [epId, ...rest] = val.split('::');
    const modelId = rest.join('::');
    onUpdateSettings({
      enableEmbeddings: true,
      embeddingEndpointId: epId as EndpointId,
      embeddingModelId: modelId,
    });
  };

  const selectedRemoteChatInfo =
    !isBrowserLlmSelected && activeEndpoint
      ? activeEndpoint.models.find((m) => m.id === settings.chatModelId)
      : undefined;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4 backdrop-blur-[2px]"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-stone-200 px-5 py-3.5">
          <div>
            <h2
              id="settings-modal-title"
              className="text-sm font-semibold text-stone-900"
            >
              モデル・ローカルLLM・RAG設定
            </h2>
            <p className="text-[11px] text-stone-500">
              ブラウザ内蔵モデル（単体動作）とローカル推論サーバを切り替えて利用できます
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
            aria-label="設定を閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          {/* Section 1: Standalone Transformers.js VLM/LLM (No external software needed) */}
          <section
            className={`rounded-2xl border p-4 transition-colors ${
              isBrowserLlmSelected
                ? 'border-indigo-300 bg-indigo-50/35 ring-1 ring-indigo-100'
                : 'border-stone-200 bg-stone-50/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <Sparkles className="h-3 w-3" />
                  単体動作（テキスト＋数式・図 VLM 対応）
                </span>
                {browserLlmStatus.supported ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700">
                    <CheckCircle2 className="h-3 w-3" />
                    WebGPU対応
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-rose-700">
                    <XCircle className="h-3 w-3" />
                    WebGPU非対応
                  </span>
                )}
              </div>

              {!isBrowserLlmSelected ? (
                <button
                  type="button"
                  onClick={() => handleEndpointSelect('browser')}
                  className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-50"
                >
                  ブラウザ内蔵に切替
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  使用中
                </span>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-stone-900">
                  <Cpu className="h-4 w-4 text-indigo-600" />
                  <span>ブラウザ内蔵 (Transformers.js / WebGPU)</span>
                </h3>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  外部アプリなしでテキスト解説も数式・図の矩形 VLM 解説も完結します。初回のみモデルをダウンロードし、2回目以降はキャッシュから起動します。
                </p>
              </div>
            </div>

            {/* Curated Transformers.js VLM/LLM models */}
            <div className="mt-3 space-y-1.5">
              {browserLlmModels.map((m) => {
                const isSelected = isBrowserLlmSelected && settings.chatModelId === m.id;
                const isLoaded =
                  m.loaded === true ||
                  (browserLlmStatus.phase === 'ready' && browserLlmStatus.modelId === m.id);
                const vramLabel = formatVramMb(m.vramMb);
                const ctxLabel = formatContextLength(m.contextLength);

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleBrowserLlmModelSelect(m.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'border-indigo-400 bg-white shadow-2xs ring-1 ring-indigo-200'
                        : 'border-stone-200/80 bg-white/75 hover:border-stone-300 hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-stone-900">
                          {m.displayName}
                        </span>
                        {m.recommended && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                            推奨
                          </span>
                        )}
                        {m.vision === 'yes' && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200/80">
                            <Eye className="h-2.5 w-2.5" />
                            Vision対応
                          </span>
                        )}
                        {isLoaded && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                            ロード済み
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-stone-500">
                        {vramLabel && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 font-medium text-stone-700">
                            DL {vramLabel}
                          </span>
                        )}
                        {m.params && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                            {m.params}
                          </span>
                        )}
                        {ctxLabel && (
                          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                            {ctxLabel}
                          </span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`h-4 w-4 shrink-0 rounded-full border-2 ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 shadow-[inset_0_0_0_3px_white]'
                          : 'border-stone-300 bg-white'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {/* Preload / Unload controls & Live Progress */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  !browserLlmStatus.supported ||
                  !isBrowserLlmSelected ||
                  browserLlmStatus.phase === 'loading' ||
                  isSelectedBrowserLlmLoaded ||
                  !settings.chatModelId
                }
                onClick={onPreloadBrowserLlm}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-stone-300"
              >
                {browserLlmStatus.phase === 'loading' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {isSelectedBrowserLlmLoaded
                    ? 'プリロード済み'
                    : browserLlmStatus.phase === 'loading'
                      ? `読込中 ${browserLlmPct}%`
                      : '今すぐプリロード'}
                </span>
              </button>

              <button
                type="button"
                disabled={!hasLoadedBrowserLlm}
                onClick={onUnloadBrowserLlm}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-[11px] font-medium text-stone-700 transition-colors hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>メモリ解放</span>
              </button>
            </div>

            {browserLlmStatus.phase === 'loading' && (
              <div className="mt-3 rounded-xl border border-indigo-200/80 bg-white p-3">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-stone-700">
                    モデルをダウンロード・初期化中...
                  </span>
                  <span className="font-mono font-semibold text-indigo-700">
                    {browserLlmPct}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                    style={{ width: `${browserLlmPct}%` }}
                  />
                </div>
                {browserLlmStatus.text && (
                  <p
                    className="mt-1 truncate font-mono text-[10.5px] text-stone-400"
                    title={browserLlmStatus.text}
                  >
                    {browserLlmStatus.text}
                  </p>
                )}
              </div>
            )}

            {browserLlmStatus.phase === 'error' && browserLlmStatus.error && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                {browserLlmStatus.error}
              </div>
            )}
          </section>

          {/* Section 2: Local LLM Server Integration */}
          <section
            className={`rounded-2xl border p-4 transition-colors ${
              !isBrowserLlmSelected
                ? 'border-indigo-300 bg-indigo-50/25 ring-1 ring-indigo-100'
                : 'border-stone-200 bg-stone-50/40'
            }`}
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-stone-900">
                  <Server className="h-4 w-4 text-stone-600" />
                  <span>
                    ローカル LLM サーバ連携（Muse Glimmer 1.5 / Qwen 35B 等の大型モデル用）
                  </span>
                </h3>
                <p className="mt-0.5 text-[11px] text-stone-500">
                  LM Studio / Ollama / llama-server / vLLM が起動していれば自動で検出します
                </p>
              </div>
              <button
                type="button"
                onClick={onRefreshModels}
                disabled={isDiscovering}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-700 transition-colors hover:bg-stone-50 disabled:opacity-50"
              >
                {isDiscovering ? (
                  <Loader2 className="h-3 w-3 animate-spin text-indigo-600" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>再検出</span>
              </button>
            </div>

            {discoveryError && (
              <div className="mb-2.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                {discoveryError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {remoteEndpoints.map((ep) => {
                const isSelected = ep.id === settings.endpointId;
                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => handleEndpointSelect(ep.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-indigo-400 bg-white ring-1 ring-indigo-200'
                        : 'border-stone-200 bg-white/75 hover:border-stone-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="font-semibold text-stone-900">{ep.label}</span>
                      {ep.reachable ? (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          接続可 ({ep.models.length})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10.5px] text-stone-400">
                          <XCircle className="h-3.5 w-3.5" />
                          未起動
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex w-full flex-wrap items-center gap-1.5">
                      <span className="truncate text-[10.5px] text-stone-400">
                        {ep.baseUrl}
                      </span>
                      {ep.reachable && ep.transport === 'direct' && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200/80">
                          直接接続 (CORS)
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              {remoteEndpoints.length === 0 && (
                <div className="col-span-2 rounded-xl border border-stone-200 bg-white p-3 text-center text-stone-500">
                  {isDiscovering
                    ? 'ローカルサーバーを探索中...'
                    : 'ローカルサーバー情報を取得できませんでした。「再検出」をお試しください。'}
                </div>
              )}
            </div>

            {remoteEndpoints.length > 0 &&
              remoteEndpoints.every((ep) => !ep.reachable && ep.transport === 'direct') && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] leading-relaxed text-amber-900">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <div className="space-y-1">
                    <p>
                      GitHub Pages などの静的サイトから手元の LM Studio へ直接つなぐには、LM Studio の{' '}
                      <strong>Server Settings → Enable CORS</strong>{' '}
                      を有効にし、ブラウザのローカルネットワークアクセス許可を承認したうえで「再検出」を押してください。
                    </p>
                    <p className="text-[10.5px] text-amber-800/90">
                      ※ LM Studio に 192.168.x.x 等が表示されていても、同一 PC なら 127.0.0.1:1234 でそのまま接続されます（Safari 等でブロックされる場合は npm run dev でローカル起動してください）。
                    </p>
                  </div>
                </div>
              )}

            {/* Remote Server Chat Model Selector */}
            {!isBrowserLlmSelected && (
              <div className="mt-3.5 space-y-2 border-t border-stone-200/70 pt-3">
                <div className="flex items-center justify-between">
                  <label htmlFor="chat-model-select" className="font-semibold text-stone-800">
                    チャットモデル ({activeEndpoint?.label})
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-stone-500">
                    <input
                      type="checkbox"
                      checked={showImageModels}
                      onChange={(e) => setShowImageModels(e.target.checked)}
                      className="rounded border-stone-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>画像生成モデルも表示</span>
                  </label>
                </div>

                <select
                  id="chat-model-select"
                  value={settings.chatModelId}
                  onChange={(e) => onUpdateSettings({ chatModelId: e.target.value })}
                  className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs text-stone-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
                >
                  {remoteChatModelOptions.length === 0 && (
                    <option value="">
                      {activeEndpoint?.reachable
                        ? '利用可能なチャットモデルがありません'
                        : '選択中のエンドポイントが未起動です'}
                    </option>
                  )}
                  {remoteChatModelOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m)}
                    </option>
                  ))}
                </select>

                {selectedRemoteChatInfo && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                    {selectedRemoteChatInfo.loaded === true && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200/80">
                        ロード済み
                      </span>
                    )}
                    {selectedRemoteChatInfo.params && (
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                        {selectedRemoteChatInfo.params}
                      </span>
                    )}
                    {selectedRemoteChatInfo.contextLength && (
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600">
                        コンテキスト長: {selectedRemoteChatInfo.contextLength.toLocaleString()}
                      </span>
                    )}
                    {selectedRemoteChatInfo.vision === 'yes' && (
                      <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 text-indigo-700">
                        <Eye className="h-3 w-3" />
                        Vision対応
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Embedding & RAG Settings */}
          <section className="space-y-3 border-t border-stone-100 pt-4">
            <div className="flex items-start gap-2 rounded-xl border border-stone-200/80 bg-stone-50/80 px-3 py-2 text-[11px] leading-relaxed text-stone-600">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span>
                ブラウザ内蔵モード単体時は追加設定不要で <strong>BM25（日本語バイグラム対応）RAG</strong>{' '}
                が即座に動作します。LM Studio 等で Embedding モデルを有効にするとハイブリッド RAG にアップグレードされます。
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="emb-model-select" className="font-semibold text-stone-800">
                    Embeddingモデル
                  </label>
                  {hasDocument &&
                    settings.enableEmbeddings &&
                    Boolean(settings.embeddingModelId) && (
                      <button
                        type="button"
                        onClick={onRetryEmbeddings}
                        className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        再実行
                      </button>
                    )}
                </div>
                <select
                  id="emb-model-select"
                  value={selectedEmbeddingValue}
                  onChange={(e) => handleEmbeddingSelect(e.target.value)}
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-indigo-400 focus:outline-none"
                >
                  <option value="__auto__">
                    自動{' '}
                    {isBrowserLlmSelected
                      ? '(ブラウザ内蔵時はBM25のみ)'
                      : embeddingModelOptions.length === 0
                        ? '(未検出時はBM25のみ)'
                        : ''}
                  </option>
                  {embeddingModelOptions.map(({ endpoint, model }) => (
                    <option
                      key={`${endpoint.id}::${model.id}`}
                      value={`${endpoint.id}::${model.id}`}
                    >
                      {model.displayName} ({endpoint.label})
                    </option>
                  ))}
                  <option value="__disabled__">無効 (BM25検索のみ)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="rag-mode-select" className="block font-semibold text-stone-800">
                  RAG検索モード
                </label>
                <select
                  id="rag-mode-select"
                  value={settings.ragMode}
                  onChange={(e) =>
                    onUpdateSettings({ ragMode: e.target.value as RagMode })
                  }
                  className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-indigo-400 focus:outline-none"
                >
                  <option value="auto">自動 (推奨・短い文書は全文投入)</option>
                  <option value="hybrid">ハイブリッド (BM25 + Embedding)</option>
                  <option value="bm25">BM25のみ (軽量・高速)</option>
                  <option value="fulltext">全文投入 (コンテキスト上限内)</option>
                </select>
              </div>
            </div>
          </section>

          {/* Explain Style & Auto-Explain */}
          <section className="space-y-3 border-t border-stone-100 pt-4">
            <div className="space-y-1.5">
              <span className="block font-semibold text-stone-800">選択解説のスタイル</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'concise', label: '簡潔 (おすすめ)', desc: '要点を手早く把握' },
                    { id: 'standard', label: '標準', desc: '背景と意味を整理' },
                    { id: 'detailed', label: '詳細', desc: '根拠や例を含め丁寧に' },
                  ] as const
                ).map((opt) => {
                  const active = settings.explainStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ explainStyle: opt.id as ExplainStyle })
                      }
                      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-indigo-400 bg-indigo-50/70 text-indigo-900'
                          : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                      }`}
                    >
                      <div className="font-semibold">{opt.label}</div>
                      <div className="mt-0.5 text-[10.5px] text-stone-500">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-stone-200/80 bg-stone-50/70 px-3.5 py-2.5">
              <div>
                <div className="font-semibold text-stone-800">
                  テキスト選択時に自動で解説する
                </div>
                <div className="text-[11px] text-stone-500">
                  オフの場合は選択箇所の近くにポップオーバーを表示します
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.autoExplain}
                onClick={() => onUpdateSettings({ autoExplain: !settings.autoExplain })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  settings.autoExplain ? 'bg-indigo-600' : 'bg-stone-300'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                    settings.autoExplain ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Generation parameters */}
          <section className="grid grid-cols-1 gap-4 border-t border-stone-100 pt-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="temp-slider" className="font-semibold text-stone-800">
                  Temperature
                </label>
                <span className="font-mono text-[11px] text-stone-600">
                  {settings.temperature.toFixed(2)}
                </span>
              </div>
              <input
                id="temp-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={settings.temperature}
                onChange={(e) =>
                  onUpdateSettings({ temperature: Number.parseFloat(e.target.value) })
                }
                className="w-full accent-indigo-600"
              />
              <div className="flex justify-between text-[10px] text-stone-400">
                <span>正確・一貫 (0.0)</span>
                <span>柔軟 (1.0)</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="max-tokens-select" className="block font-semibold text-stone-800">
                最大出力トークン数
              </label>
              <select
                id="max-tokens-select"
                value={settings.maxTokens}
                onChange={(e) =>
                  onUpdateSettings({ maxTokens: Number.parseInt(e.target.value, 10) })
                }
                className="w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs text-stone-800 focus:border-indigo-400 focus:outline-none"
              >
                {MAX_TOKEN_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()} tokens
                  </option>
                ))}
              </select>
            </div>
          </section>
        </div>

        {/* Footer with Privacy Guarantee */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-stone-200 bg-stone-50/90 px-5 py-3">
          <div className="flex items-start gap-1.5 text-[11px] leading-snug text-stone-500">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              PDF本文と会話はブラウザ内 / 127.0.0.1 のみで処理され外部へ送信されません（初回モデルダウンロードのみ Hugging Face / CDN から取得）
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg bg-stone-900 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-800"
          >
            完了
          </button>
        </div>
      </div>
    </div>
  );
};
