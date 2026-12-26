import type { Chunk, DocumentIndex, ExtractedPage, IndexOptions, IndexProgress } from '../../types/index';
import { embedTexts } from '../llm/client';
import { getBm25Index } from './bm25';
import { CHUNK_ALGO_VERSION, chunkPage } from './chunker';
import { retrieve } from './hybrid';

export { CHUNK_ALGO_VERSION, retrieve };
export type { RetrievedCitation, RetrieveDeps, QueryEmbedder } from './hybrid';
export { weightedRrf, dedupeAdjacent, makeExcerpt, RRF_K, BM25_WEIGHT, VECTOR_WEIGHT, DEFAULT_TOP_K, DEFAULT_MAX_CONTEXT_CHARS } from './hybrid';
export { tokenize, tokenizeQuery, normalizeForSearch } from './tokenizer';
export {
  hasCjkChars,
  isPredominantlyLatinDocument,
  isEnglishOnlyEmbeddingModel,
  isLikelyNoiseChunk,
  expandJapaneseQueryForLatinDoc,
  selectOverviewChunks,
} from './queryExpansion';
export type { ExpandedQuery } from './queryExpansion';
export { chunkPage, chunkPages, mergeRects, buildPageText, cleanText, computeChunkRanges } from './chunker';
export { buildBm25Index, searchBm25, getBm25Index } from './bm25';
export { cosineSimilarity, embeddingPrefix, applyEmbeddingPrefix, searchVectors } from './vector';

export const EMBEDDING_BATCH_SIZE = 8;
const PAUSE_POLL_MS = 300;

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function sortChunks(chunks: Chunk[]): Chunk[] {
  return [...chunks].sort((a, b) => a.page - b.page || a.chunkIndex - b.chunkIndex);
}

export function buildIndexFromChunks(
  documentId: string,
  chunks: Chunk[],
  pageTexts: Map<number, string>,
  lowTextPages: number[],
  cachedEmbeddings?: Map<string, Float32Array>,
  embeddingModel?: string | null,
  embeddingDims?: number | null,
): DocumentIndex {
  const sorted = sortChunks(chunks);
  let totalChars = 0;
  for (const t of pageTexts.values()) totalChars += t.length;
  const embeddings = new Map<string, Float32Array>();
  let dims: number | null = null;
  if (cachedEmbeddings && embeddingModel) {
    const valid = new Set(sorted.map((c) => c.id));
    for (const [id, v] of cachedEmbeddings) {
      if (!valid.has(id) || !(v instanceof Float32Array) || v.length === 0) continue;
      if (embeddingDims != null && v.length !== embeddingDims) continue;
      if (dims == null) dims = v.length;
      if (v.length !== dims) continue;
      embeddings.set(id, v);
    }
  }
  return {
    documentId,
    algoVersion: CHUNK_ALGO_VERSION,
    chunks: sorted,
    pageTexts: new Map(pageTexts),
    totalChars,
    lowTextPages: [...new Set(lowTextPages)].sort((a, b) => a - b),
    bm25Ready: true,
    embeddingModel: embeddings.size > 0 ? (embeddingModel ?? null) : null,
    embeddingDims: embeddings.size > 0 ? dims : null,
    embeddings,
  };
}

type Reporter = (patch: Partial<IndexProgress>) => void;

function makeReporter(options: IndexOptions, initial: IndexProgress): { report: Reporter; state: () => IndexProgress } {
  let current = initial;
  return {
    report(patch) {
      current = { ...current, ...patch };
      options.onProgress?.({ ...current, lowTextPages: [...current.lowTextPages] });
    },
    state: () => current,
  };
}

function embeddingsEnabled(options: IndexOptions): options is IndexOptions & { embeddingModelId: string; embeddingEndpointId: NonNullable<IndexOptions['embeddingEndpointId']> } {
  return Boolean(options.enableEmbeddings && options.embeddingModelId && options.embeddingEndpointId);
}

/**
 * Computes missing embeddings. Never throws for embedding failures or aborts:
 * the BM25-ready index is returned (with any embeddings computed so far).
 */
async function computeEmbeddings(index: DocumentIndex, options: IndexOptions, report: Reporter): Promise<DocumentIndex> {
  if (!embeddingsEnabled(options) || index.chunks.length === 0) {
    report({ phase: 'ready', mode: index.embeddings.size > 0 ? 'hybrid' : 'bm25', embeddingPaused: false });
    return index;
  }
  const modelId = options.embeddingModelId;
  const endpointId = options.embeddingEndpointId;
  const sameModel = index.embeddingModel === modelId;
  const embeddings = sameModel ? new Map(index.embeddings) : new Map<string, Float32Array>();
  let dims: number | null = sameModel ? index.embeddingDims : null;
  const missing = index.chunks.filter((c) => !embeddings.has(c.id));
  const total = index.chunks.length;

  const result = (): DocumentIndex => ({
    ...index,
    embeddings,
    embeddingModel: embeddings.size > 0 ? modelId : null,
    embeddingDims: embeddings.size > 0 ? dims : null,
  });

  report({ phase: 'embedding', embeddingModel: modelId, embeddedChunks: total - missing.length, embeddingPaused: false, mode: 'bm25', message: undefined });

  try {
    for (let i = 0; i < missing.length; i += EMBEDDING_BATCH_SIZE) {
      if (options.signal.aborted) throw abortError();
      if (options.isPaused?.()) {
        report({ embeddingPaused: true });
        while (options.isPaused?.() && !options.signal.aborted) await sleep(PAUSE_POLL_MS, options.signal);
        if (options.signal.aborted) throw abortError();
        report({ embeddingPaused: false });
      }
      const batch = missing.slice(i, i + EMBEDDING_BATCH_SIZE);
      const vectors = await embedTexts(
        endpointId,
        modelId,
        batch.map((c) => c.text),
        'document',
        options.signal,
      );
      if (vectors.length !== batch.length) throw new Error(`embedding count mismatch: ${vectors.length} != ${batch.length}`);
      for (let j = 0; j < batch.length; j++) {
        const v = vectors[j]!;
        if (dims == null) dims = v.length;
        if (v.length !== dims) throw new Error(`embedding dims changed: ${v.length} != ${dims}`);
        embeddings.set(batch[j]!.id, v);
      }
      report({ embeddedChunks: total - missing.length + Math.min(i + batch.length, missing.length) });
    }
  } catch (err) {
    const aborted = options.signal.aborted || (err instanceof Error && err.name === 'AbortError');
    report({
      phase: 'ready',
      mode: 'bm25',
      embeddingPaused: false,
      embeddedChunks: embeddings.size,
      message: aborted
        ? '埋め込み計算を中断しました（BM25 検索は利用できます）'
        : `埋め込み計算に失敗しました（BM25 検索で続行します）: ${err instanceof Error ? err.message : String(err)}`,
    });
    return result();
  }

  report({ phase: 'ready', mode: 'hybrid', embeddingPaused: false, embeddedChunks: embeddings.size });
  return result();
}

export async function buildIndex(documentId: string, pages: AsyncIterable<ExtractedPage>, options: IndexOptions): Promise<DocumentIndex> {
  const { report } = makeReporter(options, {
    phase: 'extracting',
    extractedPages: 0,
    totalPages: options.totalPages ?? 0,
    chunkCount: 0,
    embeddedChunks: 0,
    embeddingModel: null,
    embeddingPaused: false,
    mode: 'bm25',
    lowTextPages: [],
  });
  report({});

  const chunks: Chunk[] = [];
  const pageTexts = new Map<number, string>();
  const lowTextPages: number[] = [];
  let extracted = 0;
  try {
    for await (const page of pages) {
      if (options.signal.aborted) throw abortError();
      const r = chunkPage(documentId, page, chunks.length);
      chunks.push(...r.chunks);
      pageTexts.set(page.page, r.pageText);
      if (r.lowText) lowTextPages.push(page.page);
      extracted++;
      report({
        extractedPages: extracted,
        totalPages: Math.max(options.totalPages ?? 0, extracted),
        chunkCount: chunks.length,
        lowTextPages: [...lowTextPages],
      });
    }
    if (options.signal.aborted) throw abortError();
  } catch (err) {
    const aborted = options.signal.aborted || (err instanceof Error && err.name === 'AbortError');
    report({ phase: aborted ? 'idle' : 'error', message: aborted ? 'インデックス作成を中断しました' : `テキスト抽出に失敗しました: ${err instanceof Error ? err.message : String(err)}` });
    throw aborted ? abortError() : err;
  }

  report({ phase: 'chunking', chunkCount: chunks.length });
  const index = buildIndexFromChunks(documentId, chunks, pageTexts, lowTextPages);
  getBm25Index(index.chunks); // build eagerly so the first query is instant
  options.onPartialIndex?.(index);

  if (!embeddingsEnabled(options) || index.chunks.length === 0) {
    report({ phase: 'ready', mode: 'bm25' });
    return index;
  }
  return computeEmbeddings(index, options, report);
}

export async function resumeEmbeddings(index: DocumentIndex, options: IndexOptions): Promise<DocumentIndex> {
  const { report } = makeReporter(options, {
    phase: 'embedding',
    extractedPages: index.pageTexts.size,
    totalPages: Math.max(options.totalPages ?? 0, index.pageTexts.size),
    chunkCount: index.chunks.length,
    embeddedChunks: index.embeddingModel === options.embeddingModelId ? index.embeddings.size : 0,
    embeddingModel: options.embeddingModelId ?? null,
    embeddingPaused: false,
    mode: index.embeddings.size > 0 ? 'hybrid' : 'bm25',
    lowTextPages: [...index.lowTextPages],
  });
  return computeEmbeddings(index, options, report);
}
