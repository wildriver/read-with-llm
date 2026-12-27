import type { Mark } from '../lib/pdf/discussions';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileText,
  FileUp,
  Link2,
  Loader2,
  Maximize2,
  MousePointer2,
  RotateCw,
  Scan,
  Search,
  ShieldCheck,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  cropPdfRegion,
  getSelectionPdfSpans,
  pdfRectToViewportBox,
  type PDFDocumentProxy,
  type PageRegistryEntry,
} from '../lib/pdf/pdfLoader';
import { SAMPLE_PAPER } from '../lib/pdf/urlLoader';
import type {
  ActiveHighlight,
  JumpTarget,
  RotationDegrees,
  ZoomMode,
} from '../hooks/usePdfDocument';
import type { RegionSelectionPayload, SelectionPayload } from '../hooks/useLlmChat';
import type { PdfRect } from '../types';
import { PdfPageView } from './PdfPageView';
import { SelectionPopover } from './SelectionPopover';

export interface PdfPaneProps {
  marks: Map<number, Mark[]>;
  openDiscussion: (ids: string[]) => void;
  pdfDoc: PDFDocumentProxy | null;
  pageCount: number;
  isLoading: boolean;
  error: string | null;
  currentPage: number;
  zoom: number;
  zoomMode: ZoomMode;
  rotation: RotationDegrees;
  searchOpen: boolean;
  searchQuery: string;
  pageTexts: Map<number, string> | null;
  activeHighlight: ActiveHighlight | null;
  jumpTarget: JumpTarget | null;
  autoExplain: boolean;
  onSelectFile: (file: File) => void;
  onCurrentPageChange: (page: number) => void;
  onGoToPage: (page: number) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onSetFitWidth: () => void;
  onSetFittedZoom: (zoom: number) => void;
  onRotateClockwise: () => void;
  onSearchOpenChange: (open: boolean) => void;
  onSearchQueryChange: (query: string) => void;
  onExplainSelection: (selection: SelectionPayload) => void;
  onExplainRegion?: (region: RegionSelectionPayload) => void;
  onQuoteToDocumentChat: (selection: SelectionPayload) => void;
  onClearError: () => void;
  onLoadUrl?: (url: string) => void;
  isLoadingUrl?: boolean;
  urlError?: { message: string; resolvedUrl?: string } | null;
  onClearUrlError?: () => void;
}

interface PageDimensions {
  width: number;
  height: number;
  inherentRotate: number;
}

interface PendingPopover {
  x: number;
  y: number;
  selection: SelectionPayload;
}

interface PendingRegionPopover {
  x: number;
  y: number;
  region: RegionSelectionPayload;
}

const DEFAULT_PAGE_DIMS: PageDimensions = {
  width: 595,
  height: 842,
  inherentRotate: 0,
};

export const PdfPane: React.FC<PdfPaneProps> = ({
  marks, openDiscussion, pdfDoc,
  pageCount,
  isLoading,
  error,
  currentPage,
  zoom,
  zoomMode,
  rotation,
  searchOpen,
  searchQuery,
  pageTexts,
  activeHighlight,
  jumpTarget,
  autoExplain,
  onSelectFile,
  onCurrentPageChange,
  onGoToPage,
  onZoomIn,
  onZoomOut,
  onSetFitWidth,
  onSetFittedZoom,
  onRotateClockwise,
  onSearchOpenChange,
  onSearchQueryChange,
  onExplainSelection,
  onExplainRegion,
  onQuoteToDocumentChat,
  onClearError,
  onLoadUrl,
  isLoadingUrl = false,
  urlError = null,
  onClearUrlError,
}) => {
  const paneRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const pageMapRef = useRef<Map<number, PageRegistryEntry>>(new Map());
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const visibleRatiosRef = useRef<Map<number, number>>(new Map());
  const isProgrammaticScrollRef = useRef(false);

  const [isDragOver, setIsDragOver] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [pageInput, setPageInput] = useState(String(currentPage));
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3]));
  const [pageDims, setPageDims] = useState<Map<number, PageDimensions>>(() => new Map());
  const [defaultDims, setDefaultDims] = useState<PageDimensions>(DEFAULT_PAGE_DIMS);

  const [selectionMode, setSelectionMode] = useState<'text' | 'region'>('text');
  const [popover, setPopover] = useState<PendingPopover | null>(null);
  const [regionPopover, setRegionPopover] = useState<PendingRegionPopover | null>(null);
  const [isCroppingRegion, setIsCroppingRegion] = useState(false);
  const [activeSelectionPage, setActiveSelectionPage] = useState<number | null>(null);
  const selectionDebounceRef = useRef<number | null>(null);
  const lastSelectionKeyRef = useRef<string>('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);

  // Sync page input field when currentPage changes
  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Reset per-document caches when a new PDF opens
  useEffect(() => {
    pageMapRef.current.clear();
    pageElementsRef.current.clear();
    visibleRatiosRef.current.clear();
    setPageDims(new Map());
    setDefaultDims(DEFAULT_PAGE_DIMS);
    setVisiblePages(new Set([1, 2, 3]));
    setPopover(null);
    setRegionPopover(null);
    setActiveSelectionPage(null);
    setSelectionMode('text');
    lastSelectionKeyRef.current = '';

    if (!pdfDoc) return;
    let cancelled = false;
    pdfDoc
      .getPage(1)
      .then((p1) => {
        if (cancelled) return;
        const vp = p1.getViewport({ scale: 1, rotation: 0 });
        const dims: PageDimensions = {
          width: vp.width,
          height: vp.height,
          inherentRotate: p1.rotate,
        };
        setDefaultDims(dims);
        setPageDims((prev) => {
          const next = new Map(prev);
          next.set(1, dims);
          return next;
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  // Fit-width ResizeObserver
  useEffect(() => {
    if (!pdfDoc || zoomMode !== 'fit-width') return;
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl) return;

    const recomputeFit = () => {
      const availableWidth = scrollEl.clientWidth - 48;
      if (availableWidth <= 120) return;
      const effectiveRot = (defaultDims.inherentRotate + rotation) % 360;
      const pageBaseWidth = effectiveRot % 180 === 0 ? defaultDims.width : defaultDims.height;
      if (pageBaseWidth > 0) {
        onSetFittedZoom(availableWidth / pageBaseWidth);
      }
    };

    recomputeFit();
    const ro = new ResizeObserver(recomputeFit);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [pdfDoc, zoomMode, defaultDims, rotation, onSetFittedZoom]);

  // IntersectionObserver for virtualization and active page tracking
  useEffect(() => {
    const scrollEl = scrollContainerRef.current;
    if (!scrollEl || !pdfDoc) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = (entry.target as HTMLElement).dataset.pageNumber;
          const p = pageAttr ? Number(pageAttr) : NaN;
          if (!Number.isFinite(p)) continue;
          if (entry.isIntersecting) {
            visibleRatiosRef.current.set(p, entry.intersectionRatio);
          } else {
            visibleRatiosRef.current.delete(p);
          }
        }

        const nextVisible = new Set<number>(visibleRatiosRef.current.keys());
        if (nextVisible.size > 0) {
          setVisiblePages(nextVisible);
        }

        if (!isProgrammaticScrollRef.current && visibleRatiosRef.current.size > 0) {
          let bestPage = currentPage;
          let bestRatio = -1;
          for (const [p, ratio] of visibleRatiosRef.current.entries()) {
            if (ratio > bestRatio) {
              bestRatio = ratio;
              bestPage = p;
            }
          }
          if (bestRatio > 0) {
            onCurrentPageChange(bestPage);
          }
        }
      },
      {
        root: scrollEl,
        rootMargin: '420px 0px',
        threshold: [0, 0.15, 0.4, 0.7],
      },
    );

    observerRef.current = observer;
    for (const el of pageElementsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [pdfDoc, pageCount, onCurrentPageChange]);

  const pageRefCallback = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const prev = pageElementsRef.current.get(pageNumber);
    if (prev && observerRef.current) {
      observerRef.current.unobserve(prev);
    }
    if (el) {
      pageElementsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    } else {
      pageElementsRef.current.delete(pageNumber);
    }
  }, []);

  const onRegisterPage = useCallback((pageNumber: number, entry: PageRegistryEntry | null) => {
    if (entry) {
      pageMapRef.current.set(pageNumber, entry);
    } else {
      pageMapRef.current.delete(pageNumber);
    }
  }, []);

  const onPageMeasured = useCallback(
    (
      pageNumber: number,
      unrotatedWidth: number,
      unrotatedHeight: number,
      inherentRotate: number,
    ) => {
      setPageDims((prev) => {
        const existing = prev.get(pageNumber);
        if (
          existing &&
          Math.abs(existing.width - unrotatedWidth) < 0.5 &&
          Math.abs(existing.height - unrotatedHeight) < 0.5 &&
          existing.inherentRotate === inherentRotate
        ) {
          return prev;
        }
        const next = new Map(prev);
        next.set(pageNumber, {
          width: unrotatedWidth,
          height: unrotatedHeight,
          inherentRotate,
        });
        return next;
      });
    },
    [],
  );

  // Programmatic scroll on page jump / citation jump
  useEffect(() => {
    if (!jumpTarget || !pdfDoc) return;
    const scrollEl = scrollContainerRef.current;
    const pageEl = pageElementsRef.current.get(jumpTarget.page);
    if (!scrollEl || !pageEl) return;

    isProgrammaticScrollRef.current = true;
    const scrollRect = scrollEl.getBoundingClientRect();
    const pageRect = pageEl.getBoundingClientRect();
    let targetTop = scrollEl.scrollTop + (pageRect.top - scrollRect.top) - 20;

    // If we have a specific PDF highlight rect and registered viewport, center it vertically
    const entry = pageMapRef.current.get(jumpTarget.page);
    if (jumpTarget.rect && entry) {
      const box = pdfRectToViewportBox(jumpTarget.rect, entry.viewport);
      targetTop =
        scrollEl.scrollTop +
        (pageRect.top - scrollRect.top) +
        box.top -
        Math.max(40, scrollEl.clientHeight * 0.35);
    }

    scrollEl.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });

    const timer = window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, 550);
    return () => window.clearTimeout(timer);
  }, [jumpTarget, pdfDoc]);

  // Scoped Cmd/Ctrl+F and Escape handler inside PDF pane
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if (!pdfDoc) return;
        const pane = paneRef.current;
        const active = document.activeElement;
        if (pane && (pane.contains(active) || active === document.body)) {
          e.preventDefault();
          onSearchOpenChange(true);
          window.setTimeout(() => searchInputRef.current?.focus(), 0);
        }
      } else if (e.key === 'Escape') {
        setRegionPopover(null);
        if (selectionMode === 'region') {
          setSelectionMode('text');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pdfDoc, onSearchOpenChange, selectionMode]);

  // Compute in-PDF search matches across extracted pageTexts
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !pageTexts || pageTexts.size === 0) return [];
    const results: Array<{ page: number; count: number }> = [];
    const pages = Array.from(pageTexts.keys()).sort((a, b) => a - b);
    for (const p of pages) {
      const text = (pageTexts.get(p) ?? '').toLowerCase();
      if (!text) continue;
      let count = 0;
      let pos = 0;
      while ((pos = text.indexOf(q, pos)) !== -1) {
        count++;
        pos += q.length;
      }
      if (count > 0) {
        results.push({ page: p, count });
      }
    }
    return results;
  }, [searchQuery, pageTexts]);

  useEffect(() => {
    setActiveMatchIndex(0);
    if (searchMatches.length > 0) {
      onGoToPage(searchMatches[0]!.page);
    }
  }, [searchQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  const jumpSearchMatch = useCallback(
    (delta: number) => {
      if (searchMatches.length === 0) return;
      const nextIdx = (activeMatchIndex + delta + searchMatches.length) % searchMatches.length;
      setActiveMatchIndex(nextIdx);
      onGoToPage(searchMatches[nextIdx]!.page);
    },
    [activeMatchIndex, searchMatches, onGoToPage],
  );

  // Selection detection (pointerup + Shift/arrow keyup + 400ms debounce + duplicate suppression)
  const scheduleSelectionCheck = useCallback(() => {
    if (selectionDebounceRef.current !== null) {
      window.clearTimeout(selectionDebounceRef.current);
    }

    selectionDebounceRef.current = window.setTimeout(() => {
      selectionDebounceRef.current = null;
      const sel = window.getSelection();
      const scrollEl = scrollContainerRef.current;

      if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !scrollEl) {
        setPopover(null);
        setActiveSelectionPage(null);
        lastSelectionKeyRef.current = '';
        return;
      }

      // Ensure selection originates inside the PDF scroll container
      const anchorNode = sel.anchorNode;
      if (!anchorNode || !scrollEl.contains(anchorNode)) {
        return;
      }

      const parsed = getSelectionPdfSpans(sel, pageMapRef.current);
      if (!parsed) {
        setPopover(null);
        setActiveSelectionPage(null);
        return;
      }

      setActiveSelectionPage(parsed.page);

      const dedupeKey = `${parsed.page}:${parsed.text}`;
      if (dedupeKey === lastSelectionKeyRef.current) {
        return;
      }
      lastSelectionKeyRef.current = dedupeKey;

      if (autoExplain) {
        setPopover(null);
        onExplainSelection(parsed);
        return;
      }

      // Position floating popover near the end of the selected text
      const range = sel.getRangeAt(sel.rangeCount - 1);
      const rects = range.getClientRects();
      const anchorRect =
        rects.length > 0 ? rects[rects.length - 1]! : range.getBoundingClientRect();

      const popoverHalfWidth = 175;
      const rawX = anchorRect.left + anchorRect.width / 2;
      const clampedX = Math.min(
        window.innerWidth - popoverHalfWidth - 12,
        Math.max(popoverHalfWidth + 12, rawX),
      );
      const preferBelow = anchorRect.bottom + 52 < window.innerHeight;
      const clampedY = preferBelow
        ? Math.min(window.innerHeight - 48, anchorRect.bottom + 8)
        : Math.max(56, anchorRect.top - 46);

      setPopover({
        x: clampedX,
        y: clampedY,
        selection: parsed,
      });
    }, 400);
  }, [autoExplain, onExplainSelection]);

  useEffect(() => {
    return () => {
      if (selectionDebounceRef.current !== null) {
        window.clearTimeout(selectionDebounceRef.current);
      }
    };
  }, []);

  const handleContainerPointerUp = useCallback(() => {
    scheduleSelectionCheck();
  }, [scheduleSelectionCheck]);

  const handleContainerKeyUp = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (
        e.shiftKey ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        scheduleSelectionCheck();
      }
    },
    [scheduleSelectionCheck],
  );

  const handleContainerScroll = useCallback(() => {
    if (popover) {
      setPopover(null);
    }
    if (regionPopover) {
      setRegionPopover(null);
    }
  }, [popover, regionPopover]);

  const handleRegionSelected = useCallback(
    async (
      pageNumber: number,
      pdfRect: PdfRect,
      anchorClientPos: { x: number; y: number },
    ) => {
      if (!pdfDoc || !onExplainRegion) return;
      setPopover(null);
      setRegionPopover(null);
      setIsCroppingRegion(true);
      try {
        const cropped = await cropPdfRegion(pdfDoc, pageNumber, pdfRect, rotation);
        const nearbyText = pageTexts?.get(pageNumber)?.slice(0, 1500);
        const payload: RegionSelectionPayload = {
          imageDataUrl: cropped.imageDataUrl,
          width: cropped.width,
          height: cropped.height,
          page: pageNumber,
          sources: [{ page: pageNumber, rects: [pdfRect] }],
          ...(nearbyText ? { nearbyText } : {}),
        };
        if (autoExplain) {
          onExplainRegion(payload);
        } else {
          setRegionPopover({
            x: anchorClientPos.x,
            y: anchorClientPos.y,
            region: payload,
          });
        }
      } catch {
        // Non-fatal crop error
      } finally {
        setIsCroppingRegion(false);
      }
    },
    [pdfDoc, rotation, pageTexts, autoExplain, onExplainRegion],
  );

  // Dismiss popover when clicking outside
  useEffect(() => {
    if (!popover && !regionPopover) return;
    const handleMouseDown = () => {
      setPopover(null);
      setRegionPopover(null);
    };
    window.addEventListener('mousedown', handleMouseDown);
    return () => window.removeEventListener('mousedown', handleMouseDown);
  }, [popover, regionPopover]);

  // Drag & Drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onSelectFile(file);
    }
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const trimmed = urlInput.trim();
    if (!trimmed || isLoadingUrl) return;
    onLoadUrl?.(trimmed);
  };

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= pageCount) {
      onGoToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  // Compute render window: visible pages ± 2, plus highlighted or actively selected page
  const renderSet = useMemo(() => {
    const set = new Set<number>();
    const base = visiblePages.size > 0 ? visiblePages : new Set([currentPage]);
    for (const p of base) {
      for (let d = -2; d <= 2; d++) {
        const candidate = p + d;
        if (candidate >= 1 && candidate <= pageCount) {
          set.add(candidate);
        }
      }
    }
    if (activeHighlight && activeHighlight.page >= 1 && activeHighlight.page <= pageCount) {
      set.add(activeHighlight.page);
    }
    if (activeSelectionPage && activeSelectionPage >= 1 && activeSelectionPage <= pageCount) {
      set.add(activeSelectionPage);
    }
    return set;
  }, [visiblePages, currentPage, pageCount, activeHighlight, activeSelectionPage]);

  const searchMatchPageSet = useMemo(
    () => new Set(searchMatches.map((m) => m.page)),
    [searchMatches],
  );

  const pageNumbers = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => i + 1),
    [pageCount],
  );

  return (
    <div
      ref={paneRef}
      tabIndex={-1}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex h-full min-h-0 flex-col bg-stone-100/90 outline-none"
    >
      {/* Hidden file picker for empty state */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onSelectFile(f);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* PDF Toolbar */}
      {pdfDoc && (
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-stone-200/90 bg-white/95 px-3 text-xs text-stone-700">
          {/* Page navigation */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onGoToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className="rounded-md p-1.5 text-stone-600 transition-colors hover:bg-stone-100 disabled:opacity-35"
              title="前のページ"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <form onSubmit={handlePageSubmit} className="flex items-center gap-1">
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => setPageInput(String(currentPage))}
                aria-label="ページ番号"
                className="w-11 rounded-md border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-center text-xs font-medium text-stone-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              <span className="text-stone-400">/ {pageCount}</span>
            </form>
            <button
              type="button"
              onClick={() => onGoToPage(currentPage + 1)}
              disabled={currentPage >= pageCount}
              className="rounded-md p-1.5 text-stone-600 transition-colors hover:bg-stone-100 disabled:opacity-35"
              title="次のページ"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* Zoom controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onZoomOut}
              className="rounded-md p-1.5 text-stone-600 transition-colors hover:bg-stone-100"
              title="縮小"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[44px] text-center font-medium tabular-nums text-stone-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={onZoomIn}
              className="rounded-md p-1.5 text-stone-600 transition-colors hover:bg-stone-100"
              title="拡大"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onSetFitWidth}
              className={`ml-0.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                zoomMode === 'fit-width'
                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                  : 'text-stone-600 hover:bg-stone-100'
              }`}
              title="ペイン幅に合わせる"
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">幅に合わせる</span>
            </button>
          </div>

          {/* Text vs Region (math/figure VLM) mode toggle + Rotate & Search */}
          <div className="flex items-center gap-1.5">
            {onExplainRegion && (
              <div
                className="flex items-center rounded-lg border border-stone-200 bg-stone-50 p-0.5"
                role="group"
                aria-label="選択モード"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode('text');
                    setRegionPopover(null);
                  }}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    selectionMode === 'text'
                      ? 'bg-white text-stone-900 shadow-2xs ring-1 ring-stone-200/80'
                      : 'text-stone-500 hover:text-stone-800'
                  }`}
                  title="テキスト選択モード（Option/Alt+ドラッグで範囲選択も可）"
                >
                  <MousePointer2 className="h-3 w-3" />
                  <span className="hidden lg:inline">テキスト</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode('region');
                    setPopover(null);
                    window.getSelection()?.removeAllRanges();
                  }}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    selectionMode === 'region'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-stone-600 hover:text-indigo-700'
                  }`}
                  title="数式・図・表を矩形で囲んで画像として VLM に解説させます (Escで解除)"
                >
                  {isCroppingRegion ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Scan className="h-3 w-3" />
                  )}
                  <span className="hidden sm:inline">数式・図を囲む</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onRotateClockwise}
              className="rounded-md p-1.5 text-stone-600 transition-colors hover:bg-stone-100"
              title={`右に90°回転 (現在 ${rotation}°)`}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = !searchOpen;
                onSearchOpenChange(next);
                if (next) {
                  window.setTimeout(() => searchInputRef.current?.focus(), 0);
                }
              }}
              className={`rounded-md p-1.5 transition-colors ${
                searchOpen
                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                  : 'text-stone-600 hover:bg-stone-100'
              }`}
              title="PDF内テキスト検索 (Cmd/Ctrl+F)"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Toggleable in-PDF Search Bar */}
      {pdfDoc && searchOpen && (
        <div className="flex shrink-0 items-center gap-2 border-b border-stone-200 bg-stone-50 px-3 py-1.5 text-xs">
          <Search className="h-3.5 w-3.5 shrink-0 text-stone-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                jumpSearchMatch(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape') {
                onSearchOpenChange(false);
              }
            }}
            placeholder="PDF内を検索..."
            className="min-w-0 flex-1 bg-transparent text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none"
          />
          {searchQuery.trim() && (
            <span className="shrink-0 tabular-nums text-[11px] text-stone-500">
              {!pageTexts
                ? '抽出中...'
                : searchMatches.length > 0
                  ? `${activeMatchIndex + 1} / ${searchMatches.length}ページ`
                  : '一致なし'}
            </span>
          )}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => jumpSearchMatch(-1)}
              disabled={searchMatches.length === 0}
              className="rounded p-1 text-stone-500 hover:bg-stone-200/70 disabled:opacity-35"
              title="前の一致ページ"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => jumpSearchMatch(1)}
              disabled={searchMatches.length === 0}
              className="rounded p-1 text-stone-500 hover:bg-stone-200/70 disabled:opacity-35"
              title="次の一致ページ"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onSearchOpenChange(false);
                onSearchQueryChange('');
              }}
              className="rounded p-1 text-stone-500 hover:bg-stone-200/70"
              title="検索を閉じる"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={onClearError}
            className="rounded p-0.5 text-rose-500 hover:bg-rose-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area: Loading / Empty State / Scrollable PDF Pages */}
      {isLoading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-stone-500">
          <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
          <p className="text-sm font-medium text-stone-600">PDFを読み込んでいます...</p>
        </div>
      ) : !pdfDoc ? (
        <div className="flex flex-1 flex-col items-center overflow-y-auto p-6">
          <div className="my-auto w-full max-w-md rounded-2xl border border-stone-200/90 bg-white p-8 text-center shadow-xs">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100 text-stone-700">
              <FileText className="h-6 w-6" />
            </div>
            <h1 className="text-base font-semibold tracking-tight text-stone-900">
              PDFを開いて読み始める
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-500">
              ファイルをドラッグ＆ドロップするか、下のボタンから選択してください。
            </p>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-stone-800 active:bg-stone-950"
            >
              <FileUp className="h-4 w-4" />
              <span>PDFファイルを選択</span>
            </button>

            {onLoadUrl && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="mt-5 border-t border-stone-200/80 pt-5 text-left"
              >
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-stone-500">
                  <Link2 className="h-3.5 w-3.5 text-stone-400" />
                  <span>URLから読み込む</span>
                </div>

                <form onSubmit={handleUrlSubmit} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    disabled={isLoadingUrl}
                    placeholder="https://arxiv.org/abs/... または PDF の URL"
                    aria-label="PDFのURL"
                    autoComplete="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-stone-50/70 px-2.5 py-2 text-xs text-stone-800 placeholder:text-stone-400 transition-colors focus:border-indigo-400 focus:bg-white focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={isLoadingUrl || !urlInput.trim()}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs font-medium text-stone-800 shadow-2xs transition-colors hover:border-stone-300 hover:bg-stone-50 active:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isLoadingUrl ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                    ) : null}
                    <span>開く</span>
                  </button>
                </form>

                <p className="mt-2 text-[11px] leading-relaxed text-stone-400">
                  arXiv の abs / pdf URL はそのまま読み込めます（ACM DL 等は CORS
                  制限により保存後にドロップ）。
                </p>

                <div className="mt-3 flex justify-center">
                  <button
                    type="button"
                    disabled={isLoadingUrl}
                    onClick={(e) => {
                      e.stopPropagation();
                      onLoadUrl(SAMPLE_PAPER.pdfUrl);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/90 bg-indigo-50/70 px-3 py-1.5 text-[11px] font-medium text-indigo-700 transition-colors hover:border-indigo-300 hover:bg-indigo-100/70 active:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {isLoadingUrl ? (
                      <Loader2 className="h-3 w-3 animate-spin text-indigo-600" />
                    ) : (
                      <BookOpen className="h-3 w-3 text-indigo-600" />
                    )}
                    <span>サンプル論文で試す（C-AAE / arXiv:2507.18072）</span>
                  </button>
                </div>

                {urlError && (
                  <div
                    role="alert"
                    onClick={(e) => e.stopPropagation()}
                    className="mt-3 rounded-lg border border-rose-200 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-800"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />
                        <div className="min-w-0 space-y-1.5">
                          <p className="leading-relaxed">{urlError.message}</p>
                          {urlError.resolvedUrl && (
                            <a
                              href={urlError.resolvedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 font-medium text-rose-700 underline decoration-rose-300 underline-offset-2 hover:text-rose-900"
                            >
                              <span>PDF を新しいタブで開く</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                      {onClearUrlError && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onClearUrlError();
                          }}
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

            <ol className="mt-7 space-y-2.5 rounded-xl bg-stone-50/90 p-4 text-left text-xs text-stone-600 ring-1 ring-stone-200/70">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-indigo-700 ring-1 ring-stone-200">
                  1
                </span>
                <span className="pt-0.5">
                  <strong className="font-medium text-stone-800">PDFを開く</strong> —
                  論文・技術書・資料をそのまま読み込み
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-indigo-700 ring-1 ring-stone-200">
                  2
                </span>
                <span className="pt-0.5">
                  <strong className="font-medium text-stone-800">テキストを選択</strong> —
                  気になる一文や専門用語をドラッグ選択
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-indigo-700 ring-1 ring-stone-200">
                  3
                </span>
                <span className="pt-0.5">
                  <strong className="font-medium text-stone-800">
                    簡潔な解説・チャットで深掘り
                  </strong>{' '}
                  — 根拠ページへワンクリックでジャンプ
                </span>
              </li>
            </ol>

            <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] text-stone-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>すべての処理はローカル (127.0.0.1) で完結します</span>
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onPointerUp={handleContainerPointerUp}
          onKeyUp={handleContainerKeyUp}
          onScroll={handleContainerScroll}
          className="flex-1 overflow-auto px-5 py-6"
        >
          <div className="flex flex-col items-center gap-5">
            {pageNumbers.map((pageNum) => {
              const dims = pageDims.get(pageNum) ?? defaultDims;
              const effectiveRot = (dims.inherentRotate + rotation) % 360;
              const estW = (effectiveRot % 180 === 0 ? dims.width : dims.height) * zoom;
              const estH = (effectiveRot % 180 === 0 ? dims.height : dims.width) * zoom;
              const pageHighlight =
                activeHighlight && activeHighlight.page === pageNum ? activeHighlight : null;

              return (
                <PdfPageView
                  marks={marks.get(pageNum)}
                  openDiscussion={openDiscussion}
                  key={pageNum}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={zoom}
                  rotation={rotation}
                  shouldRender={renderSet.has(pageNum)}
                  estimatedWidth={estW}
                  estimatedHeight={estH}
                  highlight={pageHighlight}
                  isSearchMatchPage={
                    searchOpen &&
                    searchQuery.trim().length > 0 &&
                    searchMatchPageSet.has(pageNum)
                  }
                  regionMode={selectionMode === 'region'}
                  onRegionSelected={onExplainRegion ? (p, rect, pos) => void handleRegionSelected(p, rect, pos) : undefined}
                  onRegisterPage={onRegisterPage}
                  onPageMeasured={onPageMeasured}
                  pageRefCallback={pageRefCallback}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Floating Selection Action Popover */}
      {popover && (
        <SelectionPopover
          x={popover.x}
          y={popover.y}
          text={popover.selection.text}
          onExplain={() => {
            const sel = popover.selection;
            setPopover(null);
            onExplainSelection(sel);
          }}
          onQuoteToDocumentChat={() => {
            const sel = popover.selection;
            setPopover(null);
            onQuoteToDocumentChat(sel);
          }}
          onDismiss={() => setPopover(null)}
        />
      )}

      {/* Floating Region VLM Action Popover */}
      {regionPopover && onExplainRegion && (
        <div
          role="toolbar"
          aria-label="囲んだ領域の操作"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          style={{
            left: `${regionPopover.x}px`,
            top: `${regionPopover.y}px`,
          }}
          className="fixed z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-stone-200/90 bg-white/98 p-1 shadow-lg shadow-stone-900/10 ring-1 ring-stone-950/5 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => {
              const reg = regionPopover.region;
              setRegionPopover(null);
              onExplainRegion(reg);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition-colors hover:bg-indigo-700"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>この範囲をVLMで解説</span>
          </button>
          <button
            type="button"
            onClick={() => setRegionPopover(null)}
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100"
          >
            <span>キャンセル</span>
          </button>
        </div>
      )}

      {/* Drag & drop overlay */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-indigo-400 bg-indigo-50/85 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-2 text-indigo-800">
            <FileUp className="h-8 w-8" />
            <p className="text-sm font-semibold">ここにPDFをドロップして開く</p>
          </div>
        </div>
      )}
    </div>
  );
};
