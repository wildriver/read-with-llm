import { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeFileSha256,
  openPdfDocument,
  type PDFDocumentProxy,
} from '../lib/pdf/pdfLoader';
import { loadDocumentMeta, saveDocumentMeta } from '../lib/storage/db';
import type { PdfRect, SourceSpan } from '../types';

export type RotationDegrees = 0 | 90 | 180 | 270;
export type ZoomMode = 'fit-width' | 'custom';

export interface ActiveHighlight {
  page: number;
  rects: PdfRect[];
  nonce: number;
  label?: string;
}

export interface JumpTarget {
  page: number;
  rect?: PdfRect;
  nonce: number;
}

export interface UsePdfDocumentResult {
  documentId: string | null;
  fileName: string;
  fileSize: number;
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
  activeHighlight: ActiveHighlight | null;
  jumpTarget: JumpTarget | null;
  loadPdfFile: (file: File) => Promise<void>;
  setCurrentPage: (page: number) => void;
  goToPage: (page: number) => void;
  setZoom: (zoom: number) => void;
  setFittedZoom: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setFitWidth: () => void;
  rotateClockwise: () => void;
  setSearchOpen: (open: boolean) => void;
  setSearchQuery: (query: string) => void;
  jumpToSource: (sources: SourceSpan[], label?: string) => void;
  clearHighlight: () => void;
  clearError: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3.0;
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

export function usePdfDocument(): UsePdfDocumentResult {
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPageState] = useState(1);
  const [zoom, setZoomState] = useState(1.1);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [rotation, setRotation] = useState<RotationDegrees>(0);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [activeHighlight, setActiveHighlight] = useState<ActiveHighlight | null>(null);
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const loadGenRef = useRef(0);
  const nonceRef = useRef(0);

  useEffect(() => {
    return () => {
      const doc = pdfDocRef.current;
      pdfDocRef.current = null;
      if (doc) {
        void doc.destroy().catch(() => {});
      }
    };
  }, []);

  const loadPdfFile = useCallback(async (file: File) => {
    const looksLikePdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!looksLikePdf) {
      setError('PDFファイル（.pdf）を選択してください。');
      return;
    }

    const gen = ++loadGenRef.current;
    setIsLoading(true);
    setError(null);

    try {
      const arrayBuffer = await file.arrayBuffer();
      if (gen !== loadGenRef.current) return;

      const bytes = new Uint8Array(arrayBuffer);
      // MUST compute SHA-256 BEFORE opening with PDF.js so worker transfer cannot detach bytes
      const sha256 = await computeFileSha256(bytes);
      if (gen !== loadGenRef.current) return;

      const nextDoc = await openPdfDocument(bytes.slice());
      if (gen !== loadGenRef.current) {
        void nextDoc.destroy().catch(() => {});
        return;
      }

      const prevDoc = pdfDocRef.current;
      pdfDocRef.current = nextDoc;
      if (prevDoc && prevDoc !== nextDoc) {
        void prevDoc.destroy().catch(() => {});
      }

      setDocumentId(sha256);
      setFileName(file.name);
      setFileSize(file.size);
      setPdfDoc(nextDoc);
      setPageCount(nextDoc.numPages);
      setCurrentPageState(1);
      setRotation(0);
      setZoomMode('fit-width');
      setActiveHighlight(null);
      setJumpTarget({ page: 1, nonce: ++nonceRef.current });
      setSearchQuery('');

      // Persist basic metadata immediately (preserving createdAt if previously opened)
      const now = Date.now();
      loadDocumentMeta(sha256)
        .then((existing) =>
          saveDocumentMeta({
            id: sha256,
            fileName: file.name,
            pageCount: nextDoc.numPages,
            fileSize: file.size,
            totalChars: existing?.totalChars ?? 0,
            lowTextPages: existing?.lowTextPages ?? [],
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          }),
        )
        .catch(() => {
          // Non-fatal IndexedDB error
        });
    } catch (err) {
      if (gen !== loadGenRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('password')) {
        setError('パスワード保護されたPDFは現在サポートされていません。');
      } else {
        setError(`PDFの読み込みに失敗しました: ${msg}`);
      }
    } finally {
      if (gen === loadGenRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const setCurrentPage = useCallback(
    (page: number) => {
      if (pageCount <= 0) return;
      const clamped = Math.min(pageCount, Math.max(1, Math.floor(page)));
      setCurrentPageState(clamped);
    },
    [pageCount],
  );

  const goToPage = useCallback(
    (page: number) => {
      if (pageCount <= 0) return;
      const clamped = Math.min(pageCount, Math.max(1, Math.floor(page)));
      setCurrentPageState(clamped);
      setJumpTarget({ page: clamped, nonce: ++nonceRef.current });
    },
    [pageCount],
  );

  const setZoom = useCallback((next: number) => {
    setZoomMode('custom');
    setZoomState(clampZoom(next));
  }, []);

  const setFittedZoom = useCallback((next: number) => {
    setZoomState((prev) => {
      const clamped = clampZoom(next);
      return Math.abs(prev - clamped) < 0.01 ? prev : clamped;
    });
  }, []);

  const zoomIn = useCallback(() => {
    setZoomMode('custom');
    setZoomState((prev) => {
      const nextStep = ZOOM_STEPS.find((s) => s > prev + 0.02);
      return nextStep ?? MAX_ZOOM;
    });
  }, []);

  const zoomOut = useCallback(() => {
    setZoomMode('custom');
    setZoomState((prev) => {
      const reversed = [...ZOOM_STEPS].reverse();
      const nextStep = reversed.find((s) => s < prev - 0.02);
      return nextStep ?? MIN_ZOOM;
    });
  }, []);

  const setFitWidth = useCallback(() => {
    setZoomMode('fit-width');
  }, []);

  const rotateClockwise = useCallback(() => {
    setRotation((prev) => (((prev + 90) % 360) as RotationDegrees));
  }, []);

  const jumpToSource = useCallback(
    (sources: SourceSpan[], label?: string) => {
      if (!sources || sources.length === 0 || pageCount <= 0) return;
      const first = sources[0]!;
      const page = Math.min(pageCount, Math.max(1, first.page));
      const samePageRects = sources
        .filter((s) => s.page === page)
        .flatMap((s) => s.rects);

      const nonce = ++nonceRef.current;
      setCurrentPageState(page);
      setActiveHighlight({
        page,
        rects: samePageRects,
        nonce,
        label,
      });
      setJumpTarget({
        page,
        rect: samePageRects[0],
        nonce,
      });
    },
    [pageCount],
  );

  const clearHighlight = useCallback(() => {
    setActiveHighlight(null);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  return {
    documentId,
    fileName,
    fileSize,
    pdfDoc,
    pageCount,
    isLoading,
    error,
    currentPage,
    zoom,
    zoomMode,
    rotation,
    searchOpen,
    searchQuery,
    activeHighlight,
    jumpTarget,
    loadPdfFile,
    setCurrentPage,
    goToPage,
    setZoom,
    setFittedZoom,
    zoomIn,
    zoomOut,
    setFitWidth,
    rotateClockwise,
    setSearchOpen,
    setSearchQuery,
    jumpToSource,
    clearHighlight,
    clearError,
  };
}
