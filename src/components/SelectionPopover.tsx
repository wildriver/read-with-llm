import React, { useEffect, useState } from 'react';
import { Check, Copy, MessageSquareQuote, Sparkles } from 'lucide-react';

export interface SelectionPopoverProps {
  x: number;
  y: number;
  text: string;
  onExplain: () => void;
  onQuoteToDocumentChat: () => void;
  onDismiss: () => void;
}

export const SelectionPopover: React.FC<SelectionPopoverProps> = ({
  x,
  y,
  text,
  onExplain,
  onQuoteToDocumentChat,
  onDismiss,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onDismiss]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
        onDismiss();
      }, 900);
    } catch {
      // Clipboard API fallback ignored
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="選択テキストの操作"
      onMouseDown={(e) => {
        // Keep browser text selection intact while clicking buttons
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        left: `${x}px`,
        top: `${y}px`,
      }}
      className="fixed z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-stone-200/90 bg-white/98 p-1 shadow-lg shadow-stone-900/10 ring-1 ring-stone-950/5 backdrop-blur-sm"
    >
      <button
        type="button"
        onClick={onExplain}
        className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-indigo-700 active:bg-indigo-800"
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>解説する</span>
      </button>

      <button
        type="button"
        onClick={onQuoteToDocumentChat}
        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-100 active:bg-stone-200"
      >
        <MessageSquareQuote className="h-3.5 w-3.5 text-stone-500" />
        <span>文書チャットに引用</span>
      </button>

      <div className="h-4 w-px bg-stone-200" />

      <button
        type="button"
        onClick={() => void handleCopy()}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 active:bg-stone-200"
        title="選択テキストをコピー"
      >
        {copied ? (
          <>
            <Check className="h-3.5 w-3.5 text-emerald-600" />
            <span className="text-emerald-700">コピー済</span>
          </>
        ) : (
          <>
            <Copy className="h-3.5 w-3.5 text-stone-500" />
            <span>コピー</span>
          </>
        )}
      </button>
    </div>
  );
};
