import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Cpu,
  ExternalLink,
  FileUp,
  Link2,
  Loader2,
  PauseCircle,
  Sparkles,
  X,
} from 'lucide-react';
import { SAMPLE_PAPER } from '../lib/pdf/urlLoader';
import type {
  BrowserLlmStatus,
  EndpointInfo,
  IndexProgress,
  LlmSettings,
  ModelInfo,
} from '../types';

export interface HeaderBarProps {
  share: React.ReactNode;
  fileName: string;
  pageCount: number;
  progress: IndexProgress;
  settings: LlmSettings;
  activeEndpoint: EndpointInfo | null;
  selectedChatModel: ModelInfo | null;
  isDiscovering: boolean;
  browserLlmStatus: BrowserLlmStatus;
  onSelectFile: (file: File) => void;
  onToggleAutoExplain: (enabled: boolean) => void;
  onOpenSettings: () => void;
  onJumpToPage?: (page: number) => void;
  onLoadUrl?: (url: string) => void;
  isLoadingUrl?: boolean;
  urlError?: { message: string; resolvedUrl?: string } | null;
  onClearUrlError?: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  share,
  fileName,
  pageCount,
  progress,
  settings,
  activeEndpoint,
  selectedChatModel,
  isDiscovering,
  browserLlmStatus,
  onSelectFile,
  onToggleAutoExplain,
  onOpenSettings,
  onJumpToPage,
  onLoadUrl,
  isLoadingUrl = false,
  urlError = null,
  onClearUrlError,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlPopoverRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUrlLoadRef = useRef(false);
  const prevLoadingUrlRef = useRef(false);
  const prevFileNameRef = useRef(fileName);

  const [lowTextPopoverOpen, setLowTextPopoverOpen] = useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');

  // Focus URL input when popover opens
  useEffect(() => {
    if (urlPopoverOpen) {
      window.setTimeout(() => urlInputRef.current?.focus(), 0);
    }
  }, [urlPopoverOpen]);

  // Close URL popover on Escape or outside click
  useEffect(() => {
    if (!urlPopoverOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUrlPopoverOpen(false);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (
        urlPopoverRef.current &&
        !urlPopoverRef.current.contains(e.target as Node)
      ) {
        setUrlPopoverOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleMouseDown);
    };
  }, [urlPopoverOpen]);

  // Close URL popover automatically after a successful load
  useEffect(() => {
    const finishedLoading = prevLoadingUrlRef.current && !isLoadingUrl;
    const fileChanged = prevFileNameRef.current !== fileName && Boolean(fileName);

    if (urlPopoverOpen && pendingUrlLoadRef.current) {
      if (urlError) {
        pendingUrlLoadRef.current = false;
      } else if (finishedLoading || (!isLoadingUrl && fileChanged)) {
        pendingUrlLoadRef.current = false;
        setUrlPopoverOpen(false);
        setUrlInput('');
      }
    }

    prevLoadingUrlRef.current = isLoadingUrl;
    prevFileNameRef.current = fileName;
  }, [isLoadingUrl, urlError, fileName, urlPopoverOpen]);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || isLoadingUrl || !onLoadUrl) return;
    pendingUrlLoadRef.current = true;
    onLoadUrl(trimmed);
  };

  const handleLoadSample = () => {
    if (isLoadingUrl || !onLoadUrl) return;
    pendingUrlLoadRef.current = true;
    onLoadUrl(SAMPLE_PAPER.pdfUrl);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = '';
  };

  const renderRagPill = () => {
    if (!fileName || progress.phase === 'idle') return null;

    if (progress.phase === 'extracting' || progress.phase === 'chunking') {
      const pct =
        progress.totalPages > 0
          ? Math.min(100, Math.round((progress.extractedPages / progress.totalPages) * 100))
          : 0;
      return (
        <div
          className="hidden items-center gap-2 rounded-full border border-stone-200 bg-stone-100/90 px-2.5 py-1 text-xs text-stone-700 sm:flex"
          title={`テキスト抽出中 (${progress.extractedPages}/${progress.totalPages}ページ)`}
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
          <span className="whitespace-nowrap">
            抽出中 {progress.extractedPages}/{progress.totalPages}p
          </span>
          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-stone-200">
            <div
              className="h-full rounded-full bg-indigo-500 transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      );
    }

    if (progress.phase === 'embedding') {
      const pct =
        progress.chunkCount > 0
          ? Math.min(100, Math.round((progress.embeddedChunks / progress.chunkCount) * 100))
          : 0;
      return (
        <div
          className="hidden items-center gap-2 rounded-full border border-indigo-200/80 bg-indigo-50/70 px-2.5 py-1 text-xs text-indigo-800 sm:flex"
          title={
            progress.embeddingPaused
              ? 'チャット応答中はEmbedding生成を一時停止しています（BM25検索は利用可能）'
              : `Embedding生成中 (${progress.embeddedChunks}/${progress.chunkCount})`
          }
        >
          {progress.embeddingPaused ? (
            <PauseCircle className="h-3.5 w-3.5 text-amber-600" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
          )}
          <span className="whitespace-nowrap">
            {progress.embeddingPaused
              ? '一時停止中'
              : `Embedding ${progress.embeddedChunks}/${progress.chunkCount}`}
          </span>
          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-indigo-200/70">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all duration-200"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      );
    }

    if (progress.phase === 'error') {
      return (
        <span
          className="hidden items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs text-rose-700 sm:inline-flex"
          title={progress.message}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          インデックスエラー
        </span>
      );
    }

    // phase === 'ready'
    const isHybrid = progress.mode === 'hybrid';
    return (
      <span
        className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex ${
          isHybrid
            ? 'border-emerald-200/90 bg-emerald-50/80 text-emerald-800'
            : 'border-stone-200 bg-stone-100/90 text-stone-700'
        }`}
        title={
          isHybrid
            ? `ハイブリッドRAG準備完了 (${progress.chunkCount}チャンク / ${progress.embeddingModel ?? ''})`
            : `BM25全文検索準備完了 (${progress.chunkCount}チャンク)`
        }
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            isHybrid ? 'bg-emerald-500' : 'bg-slate-400'
          }`}
        />
        {isHybrid ? 'ハイブリッドRAG' : 'BM25検索'}
      </span>
    );
  };

  const isBrowserLlm = settings.endpointId === 'browser';
  const browserLlmPct = Math.min(100, Math.max(0, Math.round(browserLlmStatus.progress * 100)));
  const isModelConnected = isBrowserLlm
    ? browserLlmStatus.supported && browserLlmStatus.phase !== 'error' && Boolean(settings.chatModelId)
    : Boolean(activeEndpoint?.reachable && settings.chatModelId);
  const modelLabel =
    !isBrowserLlm && isDiscovering && !settings.chatModelId
      ? 'モデル検出中...'
      : selectedChatModel?.displayName || settings.chatModelId || 'モデル未選択';
  const endpointBadgeLabel = isBrowserLlm
    ? 'ブラウザ内蔵'
    : activeEndpoint?.label || settings.endpointId;

  const statusDotClass = isBrowserLlm
    ? !browserLlmStatus.supported || browserLlmStatus.phase === 'error'
      ? 'bg-rose-400'
      : browserLlmStatus.phase === 'loading'
        ? 'animate-pulse bg-amber-400'
        : browserLlmStatus.phase === 'ready'
          ? 'bg-emerald-500'
          : 'bg-sky-500'
    : isDiscovering
      ? 'animate-pulse bg-amber-400'
      : isModelConnected
        ? 'bg-emerald-500'
        : 'bg-rose-400';

  return (
    <header className="relative z-30 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-stone-200/90 bg-white/95 px-3.5 backdrop-blur-sm">
      {/* Left: brand + open PDF + filename */}
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex shrink-0 items-center gap-2">
          <img
            src={`${import.meta.env.BASE_URL}favicon.png`}
            alt=""
            className="h-7 w-7 rounded-lg shadow-xs"
          />
          <span className="hidden text-sm font-semibold tracking-tight text-stone-900 lg:inline">
            Read with LLM
          </span>
        </div>

        <div className="h-4 w-px bg-stone-200" />

        <input
          ref={fileInputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 shadow-2xs transition-colors hover:border-stone-300 hover:bg-stone-50 active:bg-stone-100"
        >
          <FileUp className="h-3.5 w-3.5 text-stone-500" />
          <span>PDFを開く</span>
        </button>

        {onLoadUrl && (
          <div ref={urlPopoverRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setUrlPopoverOpen((v) => !v)}
              aria-expanded={urlPopoverOpen}
              aria-haspopup="dialog"
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium shadow-2xs transition-colors ${
                urlPopoverOpen
                  ? 'border-indigo-300 bg-indigo-50/70 text-indigo-800'
                  : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50 active:bg-stone-100'
              }`}
              title="URLからPDFを読み込む"
            >
              {isLoadingUrl ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              ) : (
                <Link2 className="h-3.5 w-3.5 text-stone-500" />
              )}
              <span>URLから開く</span>
            </button>

            {urlPopoverOpen && (
              <div
                role="dialog"
                aria-label="URLからPDFを読み込む"
                className="absolute left-0 top-full z-50 mt-1.5 w-80 rounded-xl border border-stone-200 bg-white p-3.5 shadow-lg sm:w-96"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-800">
                    URLからPDFを読み込む
                  </span>
                  <button
                    type="button"
                    onClick={() => setUrlPopoverOpen(false)}
                    className="rounded p-0.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600"
                    aria-label="閉じる"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <form onSubmit={handleUrlSubmit} className="flex items-center gap-1.5">
                  <input
                    ref={urlInputRef}
                    type="text"
                    inputMode="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    disabled={isLoadingUrl}
                    placeholder="https://arxiv.org/abs/... または PDF URL"
                    aria-label="PDF URL"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-1.5 text-xs text-stone-800 placeholder:text-stone-400 transition-colors focus:border-indigo-400 focus:bg-white focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={isLoadingUrl || !urlInput.trim()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-stone-800 active:bg-stone-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isLoadingUrl ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : null}
                    <span>開く</span>
                  </button>
                </form>

                <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-stone-400">サンプル論文:</span>
                  <button
                    type="button"
                    disabled={isLoadingUrl}
                    onClick={handleLoadSample}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-indigo-700 transition-colors hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <BookOpen className="h-3 w-3" />
                    <span>C-AAE (arXiv:2507.18072)</span>
                  </button>
                </div>

                {urlError && (
                  <div
                    role="alert"
                    className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50/90 px-2.5 py-2 text-xs text-rose-800"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-1.5">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                        <div className="min-w-0 space-y-1">
                          <p className="leading-relaxed">{urlError.message}</p>
                          {urlError.resolvedUrl && (
                            <a
                              href={urlError.resolvedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-rose-700 underline decoration-rose-300 underline-offset-2 hover:text-rose-900"
                            >
                              <span>新しいタブで開く</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                      {onClearUrlError && (
                        <button
                          type="button"
                          onClick={onClearUrlError}
                          className="shrink-0 rounded p-0.5 text-rose-400 transition-colors hover:bg-rose-100 hover:text-rose-600"
                          aria-label="エラーを閉じる"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {fileName && (
          <div
            className="flex min-w-0 items-center gap-1.5 rounded-md bg-stone-100/80 px-2.5 py-1 text-xs text-stone-700"
            title={fileName}
          >
            <span className="max-w-[140px] truncate font-medium sm:max-w-[220px] xl:max-w-[300px]">
              {fileName}
            </span>
            {pageCount > 0 && (
              <span className="shrink-0 text-[11px] text-stone-400">{pageCount}p</span>
            )}
          </div>
        )}
      </div>

      {/* Right: RAG status + Browser LLM live loading pill + low-text warning + auto-explain toggle + model button */}
      <div className="flex shrink-0 items-center gap-2">
        {renderRagPill()}

        {browserLlmStatus.phase === 'loading' && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50/90 px-2.5 py-1 text-xs font-medium text-indigo-800 transition-colors hover:bg-indigo-100"
            title={browserLlmStatus.text || 'ブラウザ内蔵モデルを読み込み中...'}
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
            <span className="whitespace-nowrap">モデル読込 {browserLlmPct}%</span>
          </button>
        )}

        {progress.lowTextPages.length > 0 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setLowTextPopoverOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
              title="テキストが少ない・画像のみのページがあります"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              <span className="hidden md:inline">
                テキスト少 {progress.lowTextPages.length}p
              </span>
            </button>
            {lowTextPopoverOpen && (
              <div className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-xl border border-stone-200 bg-white p-3 shadow-lg">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-800">
                    テキスト抽出が少ないページ
                  </span>
                  <button
                    type="button"
                    onClick={() => setLowTextPopoverOpen(false)}
                    className="text-xs text-stone-400 hover:text-stone-600"
                  >
                    閉じる
                  </button>
                </div>
                <p className="mb-2 text-[11px] leading-relaxed text-stone-500">
                  スキャン画像や図表中心のページではテキスト選択・検索精度が低下する場合があります。
                </p>
                <div className="flex flex-wrap gap-1">
                  {progress.lowTextPages.slice(0, 24).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        onJumpToPage?.(p);
                        setLowTextPopoverOpen(false);
                      }}
                      className="rounded border border-amber-200 bg-amber-50/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      p.{p}
                    </button>
                  ))}
                  {progress.lowTextPages.length > 24 && (
                    <span className="px-1 text-[11px] text-stone-400">
                      ほか {progress.lowTextPages.length - 24} ページ
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Auto-explain switch */}
        <label
          className="hidden cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200/80 bg-stone-50/70 px-2.5 py-1 text-xs text-stone-700 transition-colors hover:bg-stone-100/80 sm:inline-flex"
          title="オンにすると、PDFでテキストを選択した直後に自動で簡潔な解説を開始します"
        >
          <Sparkles
            className={`h-3.5 w-3.5 ${
              settings.autoExplain ? 'text-indigo-600' : 'text-stone-400'
            }`}
          />
          <span className="select-none font-medium">自動解説</span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoExplain}
            onClick={() => onToggleAutoExplain(!settings.autoExplain)}
            className={`relative ml-0.5 inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
              settings.autoExplain ? 'bg-indigo-600' : 'bg-stone-300'
            }`}
          >
            <span
              className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                settings.autoExplain ? 'translate-x-3.5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </label>

        {share}
        {/* Local LLM Model & Settings Button */}
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex max-w-[290px] items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50/30"
          title="モデル・接続先・RAG設定を開く"
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`} />
          <Cpu className="h-3.5 w-3.5 shrink-0 text-stone-500" />
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
              isBrowserLlm
                ? 'bg-indigo-50 text-indigo-700'
                : 'hidden bg-stone-100 text-stone-600 md:inline'
            }`}
          >
            {endpointBadgeLabel}
          </span>
          <span className="truncate">{modelLabel}</span>
        </button>
      </div>
    </header>
  );
};
