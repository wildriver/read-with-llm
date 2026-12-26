import React, { useMemo, useState } from 'react';
import type { Citation, SourceSpan } from '../types';

export interface CitationBadgeProps {
  label: string;
  citations: Citation[];
  onJumpToSource: (sources: SourceSpan[], label?: string) => void;
}

export const CitationBadge: React.FC<CitationBadgeProps> = ({
  label,
  citations,
  onJumpToSource,
}) => {
  const [hovered, setHovered] = useState(false);

  const displayText = useMemo(() => {
    const uniquePages = Array.from(new Set(citations.map((c) => c.page))).sort(
      (a, b) => a - b,
    );
    if (uniquePages.length === 0) return label;
    if (uniquePages.length === 1) return `p.${uniquePages[0]}`;
    if (uniquePages.length <= 3) return `p.${uniquePages.join(',')}`;
    return `p.${uniquePages[0]}–${uniquePages[uniquePages.length - 1]}`;
  }, [citations, label]);

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const allSources = citations.flatMap((c) => c.sources);
    if (allSources.length > 0) {
      onJumpToSource(allSources, displayText);
    } else if (citations[0]) {
      onJumpToSource([{ page: citations[0].page, rects: [] }], displayText);
    }
  };

  const previewCitation = citations[0];

  return (
    <span
      className="relative inline-block align-baseline"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={handleClick}
        className="mx-0.5 inline-flex items-center rounded-md border border-indigo-200/90 bg-indigo-50/90 px-1.5 py-0.25 align-baseline font-sans text-[11px] font-semibold leading-tight text-indigo-700 transition-colors hover:border-indigo-400 hover:bg-indigo-100 active:bg-indigo-200"
        title={
          previewCitation
            ? `p.${previewCitation.page}: ${previewCitation.excerpt}`
            : label
        }
      >
        [{displayText}]
      </button>

      {hovered && previewCitation && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 w-64 -translate-x-1/2 rounded-lg border border-stone-200 bg-white p-2.5 text-left font-sans text-[11px] font-normal leading-relaxed text-stone-700 shadow-lg"
        >
          <span className="mb-1 flex items-center justify-between gap-2 text-[10px] font-semibold text-indigo-700">
            <span>
              {citations.map((c) => `${c.sourceId} (p.${c.page})`).join(' / ')}
            </span>
            <span className="font-normal text-stone-400">クリックで移動</span>
          </span>
          <span className="line-clamp-4 block text-stone-600">
            {previewCitation.excerpt}
          </span>
        </span>
      )}
    </span>
  );
};
