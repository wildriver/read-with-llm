import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Cpu,
  Eye,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  RefreshCw,
  Scan,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { BrowserLlmStatus, EndpointId, ModelInfo, SourceSpan, Thread } from '../types';
import { MessageBubble } from './MessageBubble';
import { ThreadListBar } from './ThreadListBar';

export interface ChatPaneProps {
  hasDocument: boolean;
  exportPdf: () => void;
  exporting: boolean;
  fileName: string;
  activeThread: Thread | null;
  documentThread: Thread | null;
  selectionThreads: Thread[];
  isStreaming: boolean;
  waitingForFirstToken: boolean;
  composerDraft: string;
  lastError: string | null;
  hasChatModel: boolean;
  endpointId: EndpointId;
  browserLlmStatus: BrowserLlmStatus;
  selectedChatModel?: ModelInfo | null;
  onComposerDraftChange: (value: string) => void;
  onSendMessage: (prompt: string) => void;
  onStopGeneration: () => void;
  onSwitchThread: (threadId: string) => void;
  onSelectDocumentThread: () => void;
  onDeleteThread: (threadId: string) => void;
  onJumpToSource: (sources: SourceSpan[], label?: string) => void;
  onClearError: () => void;
  onOpenSettings: () => void;
  onPreloadBrowserLlm?: () => void;
}

const SELECTION_FOLLOWUP_CHIPS = [
  'もっと詳しく',
  '具体例で',
  '文書内の関連箇所は？',
  '前提知識を補足',
];

const REGION_FOLLOWUP_CHIPS = [
  '数式の記号を一つずつ解説',
  'もっと詳しく',
  '直感的な意味は？',
  '本文での位置づけは？',
];

const DOCUMENT_STARTER_PROMPTS = [
  'この文書の結論と根拠はどこに書いてありますか？',
  '全体の要点を3〜5点で整理してください',
  '重要な専門用語・略語をわかりやすく解説して',
];

export const ChatPane: React.FC<ChatPaneProps> = ({
  hasDocument,
  exportPdf, exporting, fileName,
  activeThread,
  documentThread,
  selectionThreads,
  isStreaming,
  waitingForFirstToken,
  composerDraft,
  lastError,
  hasChatModel,
  endpointId,
  browserLlmStatus,
  selectedChatModel,
  onComposerDraftChange,
  onSendMessage,
  onStopGeneration,
  onSwitchThread,
  onSelectDocumentThread,
  onDeleteThread,
  onJumpToSource,
  onClearError,
  onOpenSettings,
  onPreloadBrowserLlm,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const stickToBottomRef = useRef(true);
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const [regionExpanded, setRegionExpanded] = useState(false);

  // Reset quote expand when switching threads
  useEffect(() => {
    setQuoteExpanded(false);
    setRegionExpanded(false);
    stickToBottomRef.current = true;
  }, [activeThread?.id]);

  // Smart auto-scroll while streaming/updating messages
  const messageCount = activeThread?.messages.length ?? 0;
  const lastMsg = activeThread?.messages[messageCount - 1];
  const scrollSignature = `${activeThread?.id ?? ''}:${messageCount}:${lastMsg?.content.length ?? 0}:${lastMsg?.reasoning?.length ?? 0}`;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollSignature]);

  // Auto-resize composer textarea smoothly
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(180, Math.max(44, ta.scrollHeight))}px`;
  }, [composerDraft]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  const handleSubmit = () => {
    const trimmed = composerDraft.trim();
    if (!trimmed || isStreaming || !hasDocument) return;
    onComposerDraftChange('');
    stickToBottomRef.current = true;
    onSendMessage(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // CRITICAL Japanese IME guard: never submit while composing kanji conversion
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const isBrowserLlm = endpointId === 'browser';
  const browserLlmPct = Math.min(100, Math.max(0, Math.round(browserLlmStatus.progress * 100)));

  const renderBrowserLlmNotice = () => {
    if (!isBrowserLlm) return null;

    if (!browserLlmStatus.supported) {
      return (
        <div className="mx-4 mt-3 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-950 shadow-2xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="font-semibold">
                このブラウザ環境では WebGPU（ブラウザ内蔵 VLM/LLM）を利用できません
              </div>
              <p className="leading-relaxed text-amber-900/90">
                古いブラウザや WebGPU 無効環境では単体動作に対応していません。Chrome / Edge / Safari の最新版を利用するか、ローカルの LM Studio / Ollama サーバへ切り替えてください。
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-900 px-3 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-amber-800"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>設定を開いて LM Studio / Ollama に切替</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (browserLlmStatus.phase === 'loading') {
      return (
        <div className="mx-4 mt-3 rounded-xl border border-indigo-200/80 bg-white p-3.5 text-xs shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-stone-800">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
              <span>ブラウザにモデルを読込中 (Transformers.js / WebGPU)...</span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-indigo-700">
              {browserLlmPct}%
            </span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-stone-500">
            初回のみダウンロードされ、2回目以降はブラウザキャッシュから即起動します
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-indigo-100">
            <div
              className="h-full rounded-full bg-indigo-600 transition-all duration-200"
              style={{ width: `${browserLlmPct}%` }}
            />
          </div>
          {browserLlmStatus.text && (
            <p
              className="mt-1.5 truncate font-mono text-[10.5px] text-stone-400"
              title={browserLlmStatus.text}
            >
              {browserLlmStatus.text}
            </p>
          )}
        </div>
      );
    }

    if (browserLlmStatus.phase === 'error') {
      return (
        <div className="mx-4 mt-3 rounded-xl border border-rose-200 bg-rose-50/90 p-3.5 text-xs text-rose-950 shadow-2xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="font-semibold">
                ブラウザ内蔵モデルの読み込みに失敗しました
              </div>
              <p className="break-words leading-relaxed text-rose-800">
                {browserLlmStatus.error || 'WebGPUメモリの不足またはネットワークエラーが発生しました。'}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {onPreloadBrowserLlm && (
                  <button
                    type="button"
                    onClick={onPreloadBrowserLlm}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-800"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>再試行</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-900 transition-colors hover:bg-rose-100"
                >
                  <Settings className="h-3 w-3" />
                  <span>モデル・接続先を変更</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  if (!hasDocument) {
    return (
      <div className="flex h-full flex-col bg-stone-50">
        <div className="flex h-11 shrink-0 items-center border-b border-stone-200/90 bg-white/95 px-4 text-xs font-medium text-stone-400">
          解説・チャット
        </div>
        {renderBrowserLlmNotice()}
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-stone-400 shadow-2xs ring-1 ring-stone-200">
            <Sparkles className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-stone-700">
            左のペインでPDFを開くと質問・解説できます
          </p>
          <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-stone-500">
            気になる箇所を選択するか、数式・図を矩形で囲むと簡潔な解説スレッドが開き、文書全体への質問と分けて整理できます。
          </p>
        </div>
      </div>
    );
  }

  const selectionScope =
    activeThread?.scope.kind === 'selection' ? activeThread.scope : null;
  const regionScope =
    activeThread?.scope.kind === 'region' ? activeThread.scope : null;

  const hasBrowserLlmBanner =
    isBrowserLlm && (!browserLlmStatus.supported || browserLlmStatus.phase === 'error');

  return (
    <div className="flex h-full min-h-0 flex-col bg-stone-50/95">
      <ThreadListBar
        exporting={exporting}
        exportPdf={exportPdf}
        fileName={fileName}
        activeThread={activeThread}
        documentThread={documentThread}
        selectionThreads={selectionThreads}
        onSelectDocumentThread={onSelectDocumentThread}
        onSwitchThread={onSwitchThread}
        onDeleteThread={onDeleteThread}
      />

      {/* Browser LLM inline loading / unsupported / error status card */}
      {renderBrowserLlmNotice()}

      {/* Pinned Region Card when viewing a cropped math/figure VLM thread */}
      {regionScope && (
        <div className="shrink-0 border-b border-stone-200/80 bg-white/90 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onJumpToSource(
                    regionScope.sources.length > 0
                      ? regionScope.sources
                      : [{ page: regionScope.page, rects: [] }],
                    `数式・図 (p.${regionScope.page})`,
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
                title="PDFの該当領域へジャンプしてハイライト"
              >
                <MapPin className="h-3 w-3" />
                <span>p.{regionScope.page}</span>
              </button>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500">
                <Scan className="h-3 w-3 text-indigo-500" />
                数式・図の VLM 解説
              </span>
              {selectedChatModel?.vision === 'yes' && (
                <span className="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                  <Eye className="h-2.5 w-2.5" />
                  Vision
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setRegionExpanded((v) => !v)}
              className="inline-flex items-center gap-0.5 text-[11px] text-stone-400 hover:text-stone-700"
            >
              {regionExpanded ? (
                <>
                  <Minimize2 className="h-3 w-3" />
                  <span>縮小</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3 w-3" />
                  <span>拡大表示</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setRegionExpanded((v) => !v)}
            className="mt-2 flex w-full justify-center overflow-hidden rounded-lg border border-stone-200 bg-white p-1.5 shadow-2xs transition-colors hover:border-indigo-300"
            title={regionExpanded ? 'クリックで縮小' : 'クリックで拡大'}
          >
            <img
              src={regionScope.imageDataUrl}
              alt={`p.${regionScope.page} 選択領域`}
              className={`w-auto rounded object-contain ${
                regionExpanded ? 'max-h-72' : 'max-h-28'
              }`}
            />
          </button>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {REGION_FOLLOWUP_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isStreaming}
                onClick={() => {
                  stickToBottomRef.current = true;
                  onSendMessage(chip);
                }}
                className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-800 disabled:opacity-45"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Pinned Selection Card when viewing a selection deep-dive thread */}
      {selectionScope && (
        <div className="shrink-0 border-b border-stone-200/80 bg-white/90 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onJumpToSource(
                    selectionScope.sources.length > 0
                      ? selectionScope.sources
                      : [{ page: selectionScope.page, rects: [] }],
                    `選択箇所 (p.${selectionScope.page})`,
                  )
                }
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-100"
                title="PDFの選択箇所へジャンプしてハイライト"
              >
                <MapPin className="h-3 w-3" />
                <span>p.{selectionScope.page}</span>
              </button>
              <span className="text-[11px] font-medium text-stone-400">
                選択箇所の解説
              </span>
            </div>

            {selectionScope.text.length > 140 && (
              <button
                type="button"
                onClick={() => setQuoteExpanded((v) => !v)}
                className="inline-flex items-center gap-0.5 text-[11px] text-stone-400 hover:text-stone-700"
              >
                {quoteExpanded ? (
                  <>
                    <span>折りたたむ</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    <span>全文表示</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            )}
          </div>

          <blockquote
            className={`mt-2 border-l-2 border-indigo-300 pl-2.5 text-xs leading-relaxed text-stone-600 ${
              quoteExpanded ? '' : 'line-clamp-3'
            }`}
          >
            {selectionScope.text}
          </blockquote>

          {/* Quick follow-up chips */}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {SELECTION_FOLLOWUP_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={isStreaming}
                onClick={() => {
                  stickToBottomRef.current = true;
                  onSendMessage(chip);
                }}
                className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/70 hover:text-indigo-800 disabled:opacity-45"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Scrollable Messages Container */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {activeThread && activeThread.messages.length > 0 ? (
          <div className="mx-auto flex max-w-3xl flex-col gap-3.5">
            {activeThread.messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                onJumpToSource={onJumpToSource}
              />
            ))}

            {/* Explicit JIT model load / waiting indicator before first token */}
            {isStreaming && waitingForFirstToken && !(isBrowserLlm && browserLlmStatus.phase === 'loading') && (
              <div className="flex items-center gap-2 rounded-xl border border-indigo-200/70 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-800">
                {isBrowserLlm ? (
                  <Cpu className="h-3.5 w-3.5 animate-pulse text-indigo-600" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                )}
                <span>
                  {isBrowserLlm
                    ? 'ブラウザ内蔵モデルで応答を生成中...'
                    : 'ローカルモデルを読み込み中・応答待ち...'}
                </span>
              </div>
            )}
          </div>
        ) : (
          /* Empty Document Thread: NotebookLM-style starter prompts */
          <div className="mx-auto flex h-full max-w-lg flex-col items-center justify-center py-6 text-center">
            <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-2xs ring-1 ring-stone-200">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="text-sm font-semibold text-stone-900">
              この文書について質問する
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-stone-500">
              回答には根拠ページの参照バッジ <span className="font-semibold text-indigo-700">[p.N]</span> が付き、クリックすると該当箇所へジャンプします。
            </p>

            <div className="mt-5 flex w-full flex-col gap-2">
              {DOCUMENT_STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => {
                    stickToBottomRef.current = true;
                    onSendMessage(prompt);
                  }}
                  className="rounded-xl border border-stone-200/90 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-stone-700 shadow-2xs transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-900 disabled:opacity-45"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Model / Error Banner */}
      {(lastError || (!hasChatModel && !hasBrowserLlmBanner)) && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
            <span className="truncate">
              {lastError ||
                'モデルが未選択です。設定からブラウザ内蔵モデルまたはローカルLLMサーバを選択してください。'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100"
            >
              <Settings className="h-3 w-3" />
              <span>設定</span>
            </button>
            {lastError && (
              <button
                type="button"
                onClick={onClearError}
                className="rounded p-1 text-amber-600 hover:bg-amber-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="shrink-0 border-t border-stone-200/90 bg-white p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-stone-200 bg-stone-50/70 p-2 focus-within:border-indigo-400 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-100">
          <textarea
            ref={textareaRef}
            rows={1}
            value={composerDraft}
            onChange={(e) => onComposerDraftChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              regionScope
                ? 'この数式・図について追加で質問... (Enterで送信 / Shift+Enterで改行)'
                : selectionScope
                  ? 'この選択箇所について追加で質問... (Enterで送信 / Shift+Enterで改行)'
                  : 'この文書について質問... (Enterで送信 / Shift+Enterで改行)'
            }
            className="max-h-44 min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[13.5px] leading-relaxed text-stone-800 placeholder:text-stone-400 focus:outline-none"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStopGeneration}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-rose-700"
              title="生成を停止"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!composerDraft.trim() || !hasDocument}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-stone-900 text-white shadow-2xs transition-colors hover:bg-indigo-600 disabled:bg-stone-300 disabled:text-stone-50"
              title="送信 (Enter)"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
