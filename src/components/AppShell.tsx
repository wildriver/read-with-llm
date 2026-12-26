import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, MessageSquareText } from 'lucide-react';

const RATIO_STORAGE_KEY = 'read-with-llm:pane-ratio:v1';
const DEFAULT_RATIO = 52;
const MIN_RATIO = 28;
const MAX_RATIO = 72;

function loadSavedRatio(): number {
  try {
    const raw = localStorage.getItem(RATIO_STORAGE_KEY);
    if (!raw) return DEFAULT_RATIO;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= MIN_RATIO && n <= MAX_RATIO) {
      return n;
    }
  } catch {
    // Ignore
  }
  return DEFAULT_RATIO;
}

export interface AppShellProps {
  header: React.ReactNode;
  leftPane: React.ReactNode;
  rightPane: React.ReactNode;
  mobileActiveTab?: 'pdf' | 'chat';
  onMobileTabChange?: (tab: 'pdf' | 'chat') => void;
  chatBadgeCount?: number;
}

export const AppShell: React.FC<AppShellProps> = ({
  header,
  leftPane,
  rightPane,
  mobileActiveTab = 'pdf',
  onMobileTabChange,
  chatBadgeCount = 0,
}) => {
  const [ratio, setRatio] = useState<number>(() => loadSavedRatio());
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(RATIO_STORAGE_KEY, String(Math.round(ratio * 10) / 10));
    } catch {
      // Ignore
    }
  }, [ratio]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDoubleClick = useCallback(() => {
    setRatio(DEFAULT_RATIO);
  }, []);

  useEffect(() => {
    if (!isDragging) return;

    const handleMove = (e: PointerEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(MAX_RATIO, Math.max(MIN_RATIO, pct));
      setRatio(clamped);
    };

    const handleUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-stone-50 text-stone-900">
      {header}

      {/* Mobile tab switcher (< md) */}
      <div className="flex shrink-0 border-b border-stone-200 bg-white md:hidden">
        <button
          type="button"
          onClick={() => onMobileTabChange?.('pdf')}
          className={`flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors ${
            mobileActiveTab === 'pdf'
              ? 'border-b-2 border-indigo-600 text-indigo-700'
              : 'text-stone-500 hover:text-stone-800'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          PDFビューア
        </button>
        <button
          type="button"
          onClick={() => onMobileTabChange?.('chat')}
          className={`flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors ${
            mobileActiveTab === 'chat'
              ? 'border-b-2 border-indigo-600 text-indigo-700'
              : 'text-stone-500 hover:text-stone-800'
          }`}
        >
          <MessageSquareText className="h-3.5 w-3.5" />
          解説・チャット
          {chatBadgeCount > 0 && (
            <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
              {chatBadgeCount}
            </span>
          )}
        </button>
      </div>

      {/* Main 2-pane split container */}
      <div
        ref={containerRef}
        className="relative flex min-h-0 flex-1 overflow-hidden"
      >
        {/* Left: PDF Pane */}
        <section
          aria-label="PDFビューア"
          style={{ flexBasis: `${ratio}%` }}
          className={`min-h-0 min-w-0 flex-col md:flex md:shrink-0 md:grow-0 ${
            mobileActiveTab === 'pdf' ? 'flex flex-1' : 'hidden'
          }`}
        >
          {leftPane}
        </section>

        {/* Draggable split handle (desktop only) */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="ペイン幅を調整（ダブルクリックでリセット）"
          title="ドラッグで幅を調整・ダブルクリックで52:48に戻す"
          onPointerDown={handlePointerDown}
          onDoubleClick={handleDoubleClick}
          className={`group relative z-20 hidden w-1.5 shrink-0 cursor-col-resize select-none items-center justify-center bg-stone-200/80 transition-colors hover:bg-indigo-300 md:flex ${
            isDragging ? 'bg-indigo-400' : ''
          }`}
        >
          <div className="h-8 w-0.5 rounded-full bg-stone-400/60 transition-colors group-hover:bg-indigo-700" />
        </div>

        {/* Right: Chat & Explain Pane */}
        <section
          aria-label="解説・チャット"
          className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${
            mobileActiveTab === 'chat' ? 'flex' : 'hidden'
          }`}
        >
          {rightPane}
        </section>
      </div>
    </div>
  );
};
