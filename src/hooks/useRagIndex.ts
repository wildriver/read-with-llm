import { useCallback, useEffect, useRef, useState } from 'react';
import { extractPages, type PDFDocumentProxy } from '../lib/pdf/pdfLoader';
import {
  CHUNK_ALGO_VERSION,
  buildIndex,
  buildIndexFromChunks,
  resumeEmbeddings,
} from '../lib/rag';
import {
  loadChunks,
  loadDocumentMeta,
  loadEmbeddings,
  saveChunks,
  saveDocumentMeta,
  saveEmbeddings,
} from '../lib/storage/db';
import type { DocumentIndex, IndexProgress, LlmSettings } from '../types';

export interface UseRagIndexParams {
  documentId: string | null;
  fileName: string;
  fileSize: number;
  pageCount: number;
  pdfDoc: PDFDocumentProxy | null;
  settings: LlmSettings;
  isPausedRef: React.RefObject<boolean>;
}

export interface UseRagIndexResult {
  index: DocumentIndex | null;
  progress: IndexProgress;
  retryEmbeddings: () => void;
}

function makeIdleProgress(): IndexProgress {
  return {
    phase: 'idle',
    extractedPages: 0,
    totalPages: 0,
    chunkCount: 0,
    embeddedChunks: 0,
    embeddingModel: null,
    embeddingPaused: false,
    mode: 'bm25',
    lowTextPages: [],
  };
}

export function useRagIndex({
  documentId,
  fileName,
  fileSize,
  pageCount,
  pdfDoc,
  settings,
  isPausedRef,
}: UseRagIndexParams): UseRagIndexResult {
  const [index, setIndex] = useState<DocumentIndex | null>(null);
  const [progress, setProgress] = useState<IndexProgress>(makeIdleProgress);
  const [retryNonce, setRetryNonce] = useState(0);

  const indexRef = useRef<DocumentIndex | null>(null);
  const embedAbortRef = useRef<AbortController | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updateIndex = useCallback((next: DocumentIndex | null) => {
    indexRef.current = next;
    setIndex(next);
  }, []);

  const persistDocumentStats = useCallback(
    async (docId: string, idx: DocumentIndex) => {
      try {
        const existing = await loadDocumentMeta(docId);
        const now = Date.now();
        await saveDocumentMeta({
          id: docId,
          fileName: fileName || existing?.fileName || 'document.pdf',
          pageCount: pageCount || existing?.pageCount || idx.pageTexts.size,
          fileSize: fileSize || existing?.fileSize || 0,
          totalChars: idx.totalChars,
          lowTextPages: idx.lowTextPages,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        });
      } catch {
        // Non-fatal storage error
      }
    },
    [fileName, fileSize, pageCount],
  );

  // Primary indexing effect: runs when a new PDF document is opened
  useEffect(() => {
    embedAbortRef.current?.abort();
    embedAbortRef.current = null;

    if (!documentId || !pdfDoc) {
      updateIndex(null);
      setProgress(makeIdleProgress());
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    let chunksPersisted = false;

    const curSettings = settingsRef.current;
    const embEnabled = curSettings.enableEmbeddings && Boolean(curSettings.embeddingModelId);
    const embEndpointId = embEnabled ? curSettings.embeddingEndpointId : null;
    const embModelId = embEnabled ? curSettings.embeddingModelId : null;

    updateIndex(null);
    setProgress({
      phase: 'extracting',
      extractedPages: 0,
      totalPages: pageCount,
      chunkCount: 0,
      embeddedChunks: 0,
      embeddingModel: embModelId,
      embeddingPaused: false,
      mode: 'bm25',
      lowTextPages: [],
    });

    const persistChunksOnce = async (idx: DocumentIndex) => {
      if (chunksPersisted || signal.aborted) return;
      chunksPersisted = true;
      try {
        await saveChunks(documentId, CHUNK_ALGO_VERSION, {
          chunks: idx.chunks,
          pageTexts: Array.from(idx.pageTexts.entries()),
          totalChars: idx.totalChars,
          lowTextPages: idx.lowTextPages,
        });
        await persistDocumentStats(documentId, idx);
      } catch {
        chunksPersisted = false;
      }
    };

    const run = async () => {
      try {
        // 1. Try restoring cached chunks from IndexedDB first
        const cachedChunks = await loadChunks(documentId, CHUNK_ALGO_VERSION).catch(() => null);
        if (signal.aborted) return;

        if (cachedChunks) {
          let cachedEmb: { dims: number; embeddings: Map<string, Float32Array> } | null = null;
          if (embEnabled && embModelId) {
            cachedEmb = await loadEmbeddings(documentId, embModelId).catch(() => null);
            if (signal.aborted) return;
          }

          const pageTexts = new Map<number, string>(cachedChunks.pageTexts);
          const restored = buildIndexFromChunks(
            documentId,
            cachedChunks.chunks,
            pageTexts,
            cachedChunks.lowTextPages,
            cachedEmb?.embeddings,
            cachedEmb ? embModelId : null,
            cachedEmb ? cachedEmb.dims : null,
          );
          updateIndex(restored);

          const isFullyEmbedded =
            restored.chunks.length > 0 &&
            restored.embeddings.size >= restored.chunks.length &&
            Boolean(restored.embeddingModel);

          if (!embEnabled || !embEndpointId || !embModelId || isFullyEmbedded || restored.chunks.length === 0) {
            setProgress({
              phase: 'ready',
              extractedPages: pageCount,
              totalPages: pageCount,
              chunkCount: restored.chunks.length,
              embeddedChunks: restored.embeddings.size,
              embeddingModel: restored.embeddingModel,
              embeddingPaused: false,
              mode: isFullyEmbedded ? 'hybrid' : 'bm25',
              lowTextPages: restored.lowTextPages,
            });
            return;
          }

          // Resume missing embeddings in the background
          const resumed = await resumeEmbeddings(restored, {
            embeddingEndpointId: embEndpointId,
            embeddingModelId: embModelId,
            enableEmbeddings: true,
            totalPages: pageCount,
            signal,
            isPaused: () => Boolean(isPausedRef.current),
            onProgress: (p) => {
              if (!signal.aborted) setProgress(p);
            },
            onPartialIndex: (partial) => {
              if (!signal.aborted) updateIndex(partial);
            },
          });

          if (signal.aborted) return;
          updateIndex(resumed);

          if (resumed.embeddings.size > 0 && resumed.embeddingModel && resumed.embeddingDims) {
            await saveEmbeddings(
              documentId,
              resumed.embeddingModel,
              resumed.embeddingDims,
              resumed.embeddings,
            ).catch(() => {});
          }
          return;
        }

        // 2. Fresh extraction + chunking + optional embeddings
        const built = await buildIndex(documentId, extractPages(pdfDoc, signal), {
          embeddingEndpointId: embEndpointId,
          embeddingModelId: embModelId,
          enableEmbeddings: embEnabled,
          totalPages: pageCount,
          signal,
          isPaused: () => Boolean(isPausedRef.current),
          onProgress: (p) => {
            if (!signal.aborted) setProgress(p);
          },
          onPartialIndex: (partial) => {
            if (signal.aborted) return;
            updateIndex(partial);
            if (partial.bm25Ready && partial.chunks.length > 0) {
              void persistChunksOnce(partial);
            }
          },
        });

        if (signal.aborted) return;
        updateIndex(built);
        await persistChunksOnce(built);

        if (built.embeddings.size > 0 && built.embeddingModel && built.embeddingDims) {
          await saveEmbeddings(
            documentId,
            built.embeddingModel,
            built.embeddingDims,
            built.embeddings,
          ).catch(() => {});
        }
      } catch (err) {
        if (signal.aborted) return;
        setProgress((prev) => ({
          ...prev,
          phase: 'error',
          message:
            err instanceof Error ? err.message : 'PDFインデックスの作成中にエラーが発生しました。',
        }));
      }
    };

    void run();

    return () => {
      controller.abort();
    };
  }, [documentId, pdfDoc, pageCount, isPausedRef, persistDocumentStats, updateIndex]);

  // Secondary effect: if user changes embedding settings or clicks retry while document is already indexed
  const embKey = `${settings.enableEmbeddings}:${settings.embeddingEndpointId ?? ''}:${settings.embeddingModelId ?? ''}:${retryNonce}`;
  const prevEmbKeyRef = useRef(embKey);

  useEffect(() => {
    if (prevEmbKeyRef.current === embKey) return;
    prevEmbKeyRef.current = embKey;

    const current = indexRef.current;
    if (!documentId || !current || !current.bm25Ready || current.chunks.length === 0) return;

    embedAbortRef.current?.abort();
    const controller = new AbortController();
    embedAbortRef.current = controller;
    const { signal } = controller;

    if (!settings.enableEmbeddings || !settings.embeddingEndpointId || !settings.embeddingModelId) {
      setProgress((prev) => ({
        ...prev,
        phase: 'ready',
        embeddingPaused: false,
        mode: current.embeddings.size >= current.chunks.length && current.embeddingModel ? 'hybrid' : 'bm25',
      }));
      return;
    }

    const targetModelId = settings.embeddingModelId;
    const targetEndpointId = settings.embeddingEndpointId;

    const runEmbedUpdate = async () => {
      try {
        let baseIndex = current;
        if (current.embeddingModel !== targetModelId) {
          const cached = await loadEmbeddings(documentId, targetModelId).catch(() => null);
          if (signal.aborted) return;
          baseIndex = buildIndexFromChunks(
            documentId,
            current.chunks,
            current.pageTexts,
            current.lowTextPages,
            cached?.embeddings,
            cached ? targetModelId : null,
            cached ? cached.dims : null,
          );
          updateIndex(baseIndex);
        }

        if (baseIndex.embeddings.size >= baseIndex.chunks.length && baseIndex.embeddingModel === targetModelId) {
          setProgress({
            phase: 'ready',
            extractedPages: pageCount,
            totalPages: pageCount,
            chunkCount: baseIndex.chunks.length,
            embeddedChunks: baseIndex.embeddings.size,
            embeddingModel: targetModelId,
            embeddingPaused: false,
            mode: 'hybrid',
            lowTextPages: baseIndex.lowTextPages,
          });
          return;
        }

        const resumed = await resumeEmbeddings(baseIndex, {
          embeddingEndpointId: targetEndpointId,
          embeddingModelId: targetModelId,
          enableEmbeddings: true,
          totalPages: pageCount,
          signal,
          isPaused: () => Boolean(isPausedRef.current),
          onProgress: (p) => {
            if (!signal.aborted) setProgress(p);
          },
          onPartialIndex: (partial) => {
            if (!signal.aborted) updateIndex(partial);
          },
        });

        if (signal.aborted) return;
        updateIndex(resumed);

        if (resumed.embeddings.size > 0 && resumed.embeddingModel && resumed.embeddingDims) {
          await saveEmbeddings(
            documentId,
            resumed.embeddingModel,
            resumed.embeddingDims,
            resumed.embeddings,
          ).catch(() => {});
        }
      } catch (err) {
        if (signal.aborted) return;
        setProgress((prev) => ({
          ...prev,
          phase: 'ready',
          embeddingPaused: false,
          mode: 'bm25',
          message:
            err instanceof Error
              ? `Embedding取得をスキップしました (BM25検索で動作): ${err.message}`
              : 'Embedding取得をスキップしました (BM25検索で動作)',
        }));
      }
    };

    void runEmbedUpdate();

    return () => {
      controller.abort();
    };
  }, [
    embKey,
    documentId,
    pageCount,
    settings.enableEmbeddings,
    settings.embeddingEndpointId,
    settings.embeddingModelId,
    isPausedRef,
    updateIndex,
  ]);

  const retryEmbeddings = useCallback(() => {
    setRetryNonce((n) => n + 1);
  }, []);

  return {
    index,
    progress,
    retryEmbeddings,
  };
}
