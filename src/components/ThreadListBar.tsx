import { downloadThreads } from '../lib/exportThread';
import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  FileText,
  Highlighter,
  Scan,
  Trash2,
} from 'lucide-react';
import type { Thread } from '../types';

export interface ThreadListBarProps {
  exportPdf: () => void;
  exporting: boolean;
  fileName: string;
  activeThread: Thread | null;
  documentThread: Thread | null;
  selectionThreads: Thread[];
  onSelectDocumentThread: () => void;
  onSwitchThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
}

export const ThreadListBar: React.FC<ThreadListBarProps> = ({
  exportPdf, exporting, fileName,
  activeThread,
  documentThread,
  selectionThreads,
  onSelectDocumentThread,
  onSwitchThread,
  onDeleteThread,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  const isDocumentActive = activeThread?.scope.kind === 'document';
  const isSelectionActive =
    activeThread?.scope.kind === 'selection' || activeThread?.scope.kind === 'region';
  const isRegionActive = activeThread?.scope.kind === 'region';
  const conversations = (documentThread ? [documentThread, ...selectionThreads] : selectionThreads)
    .filter(t => t.messages.length > 0);
  const streaming = (t: Thread) => t.messages.some(m => m.status === 'streaming');
  const exportRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => {
      const menu = exportRef.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, []);

  const save = (threads: Thread[], title: string) => {
    if (exportRef.current) exportRef.current.open = false;
    downloadThreads(threads, fileName, title);
  };
  const docMsgCount = documentThread?.messages.length ?? 0;

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-stone-200/90 bg-white/95 px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        {/* Always 1-click return to Document-wide Chat */}
        <button
          type="button"
          onClick={onSelectDocumentThread}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
            isDocumentActive
              ? 'bg-stone-900 text-white shadow-2xs'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>文書全体に質問</span>
          {docMsgCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.25 text-[10px] font-semibold ${
                isDocumentActive
                  ? 'bg-white/20 text-white'
                  : 'bg-stone-200/80 text-stone-600'
              }`}
            >
              {docMsgCount}
            </span>
          )}
        </button>

        {/* Selection Deep-dive Threads Dropdown */}
        <div ref={dropdownRef} className="relative min-w-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            disabled={selectionThreads.length === 0}
            className={`inline-flex max-w-[230px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-default disabled:opacity-45 ${
              isSelectionActive
                ? 'bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200/90'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            {isRegionActive ? (
              <Scan className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            ) : (
              <Highlighter className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            )}
            <span className="truncate">
              {isSelectionActive && activeThread
                ? activeThread.title
                : `選択・図解説 (${selectionThreads.length})`}
            </span>
            {selectionThreads.length > 0 && (
              <>
                {isSelectionActive && (
                  <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-0.25 text-[10px] font-semibold text-indigo-700">
                    {selectionThreads.length}
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
              </>
            )}
          </button>

          {menuOpen && selectionThreads.length > 0 && (
            <div className="absolute left-0 top-full z-40 mt-1.5 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
              <div className="border-b border-stone-100 bg-stone-50/80 px-3 py-2 text-[11px] font-semibold text-stone-500">
                選択箇所の解説スレッド ({selectionThreads.length})
              </div>
              <div className="max-h-72 overflow-y-auto py-1">
                {selectionThreads.map((t) => {
                  const isCurrent = t.id === activeThread?.id;
                  const page =
                    t.scope.kind === 'selection' || t.scope.kind === 'region'
                      ? t.scope.page
                      : null;
                  const isRegion = t.scope.kind === 'region';
                  return (
                    <div
                      key={t.id}
                      className={`group flex items-center gap-1 px-2 py-1 ${
                        isCurrent ? 'bg-indigo-50/70' : 'hover:bg-stone-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSwitchThread(t.id);
                          setMenuOpen(false);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left"
                      >
                        {isRegion ? (
                          <Scan className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                        ) : (
                          <Highlighter className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                        )}
                        {page !== null && (
                          <span className="shrink-0 rounded bg-stone-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-stone-700">
                            p.{page}
                          </span>
                        )}
                        <span
                          className={`truncate text-xs ${
                            isCurrent
                              ? 'font-semibold text-indigo-900'
                              : 'font-medium text-stone-700'
                          }`}
                        >
                          {t.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(t.id);
                        }}
                        className="shrink-0 rounded-md p-1.5 text-stone-400 opacity-0 transition-opacity hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                        title="この解説スレッドを削除"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
      <details
        ref={exportRef}
        className="relative shrink-0"
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.currentTarget.open = false;
            e.currentTarget.querySelector('summary')?.focus();
          }
        }}
      >
        <summary
          title="会話と注釈付きPDFを保存"
          aria-label="会話と注釈付きPDFを保存"
          className="cursor-pointer list-none rounded-lg p-2 text-stone-600 hover:bg-stone-100 [&::-webkit-details-marker]:hidden"
        >
          <Download className="h-4 w-4" />
        </summary>
        <div className="absolute right-0 top-full z-50 mt-1 w-60 rounded-xl border border-stone-200 bg-white p-1 text-xs shadow-lg">
          <p className="px-3 py-2 text-stone-500">Markdown形式で保存</p>
          <button
            type="button"
            className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-100 disabled:opacity-40"
            disabled={!conversations.length || conversations.some(streaming)}
            onClick={() => save(conversations, 'すべての会話')}
          >
            このPDFのすべての会話（{conversations.length}件）
          </button>
          <button
            type="button"
            className="w-full rounded-lg px-3 py-2 text-left hover:bg-stone-100 disabled:opacity-40"
            disabled={!activeThread?.messages.length || streaming(activeThread)}
            onClick={() => activeThread && save([activeThread], activeThread.title)}
          >
            今の会話のみ
          </button>
          <button type="button"
            className="mt-1 w-full border-t border-stone-200 px-3 py-2 text-left hover:bg-stone-100 disabled:opacity-40"
            disabled={exporting || !conversations.length || conversations.some(streaming)}
            onClick={() => {
              if (exportRef.current) exportRef.current.open = false;
              exportPdf();
            }}>
            {exporting ? 'PDFを作成中…' : '注釈付きPDFを保存（全会話）'}
          </button>
        </div>
      </details>
    </div>
  );
};
