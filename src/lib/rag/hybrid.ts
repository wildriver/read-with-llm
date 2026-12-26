import type { Chunk, Citation, DocumentIndex, RetrieveOptions, RetrieveResult } from '../../types/index';
import { embedTexts } from '../llm/client';
import { getBm25Index, searchBm25 } from './bm25';
import {
  expandJapaneseQueryForLatinDoc,
  hasCjkChars,
  isEnglishOnlyEmbeddingModel,
  isLikelyNoiseChunk,
  isPredominantlyLatinDocument,
  selectOverviewChunks,
} from './queryExpansion';
import { tokenizeQuery } from './tokenizer';
import { searchVectors } from './vector';

/**
 * `Citation` only carries a short `excerpt`. Retrieval additionally attaches
 * the full chunk text so the prompt builder can show the model real context.
 * This is a structural subtype: it remains assignable to `Citation`.
 */
export interface RetrievedCitation extends Citation {
  text?: string;
}

export const RRF_K = 60;
export const BM25_WEIGHT = 1.0;
export const VECTOR_WEIGHT = 0.6;
export const DEFAULT_TOP_K = 6;
/** Used when the caller does not pass `maxContextChars`. Conservative (≈4k ctx). */
export const DEFAULT_MAX_CONTEXT_CHARS = 6000;
export const QUERY_EMBED_TIMEOUT_MS = 8000;
const CANDIDATE_POOL = 50;
const EXCERPT_CHARS = 180;

export interface RankedList {
  ids: readonly string[];
  weight: number;
}

/** Weighted Reciprocal Rank Fusion: score(d) = Σ w_i / (k + rank_i(d)), rank 1-based. */
export function weightedRrf(lists: readonly RankedList[], k: number = RRF_K): Array<{ chunkId: string; score: number }> {
  const scores = new Map<string, number>();
  const firstSeen = new Map<string, number>();
  let seq = 0;
  for (const list of lists) {
    list.ids.forEach((id, i) => {
      scores.set(id, (scores.get(id) ?? 0) + list.weight / (k + i + 1));
      if (!firstSeen.has(id)) firstSeen.set(id, seq++);
    });
  }
  return [...scores.entries()]
    .map(([chunkId, score]) => ({ chunkId, score }))
    .sort((a, b) => b.score - a.score || firstSeen.get(a.chunkId)! - firstSeen.get(b.chunkId)!);
}

/**
 * Drops a candidate when a higher-ranked selected chunk is on the same page with
 * an adjacent chunkIndex (their ~80-char overlap would only duplicate context).
 */
export function dedupeAdjacent<T extends { chunk: Chunk }>(ranked: readonly T[], topK: number): T[] {
  const selected: T[] = [];
  for (const cand of ranked) {
    if (selected.length >= topK) break;
    const c = cand.chunk;
    const overlapsSelected = selected.some((s) => s.chunk.page === c.page && Math.abs(s.chunk.chunkIndex - c.chunkIndex) === 1);
    if (!overlapsSelected) selected.push(cand);
  }
  return selected;
}

/** Short excerpt (~180 chars) centred on the first query-term hit, trimmed at word boundaries. */
export function makeExcerpt(text: string, query = '', maxChars: number = EXCERPT_CHARS): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const lower = clean.toLowerCase();
  // Longest query term that occurs in the text anchors the window.
  const terms = [...new Set(tokenizeQuery(query))].sort((a, b) => b.length - a.length);
  let pos = -1;
  for (const t of terms) {
    pos = lower.indexOf(t);
    if (pos >= 0) break;
  }
  let start = pos < 0 ? 0 : Math.max(0, pos - Math.floor(maxChars / 3));
  let end = Math.min(clean.length, start + maxChars);
  if (end === clean.length) start = Math.max(0, end - maxChars);
  // Snap to whitespace when it is close by (keeps English words intact).
  if (start > 0) {
    const sp = clean.indexOf(' ', start);
    if (sp >= 0 && sp - start < 15) start = sp + 1;
  }
  if (end < clean.length) {
    const sp = clean.lastIndexOf(' ', end);
    if (sp > start && end - sp < 15) end = sp;
  }
  return `${start > 0 ? '…' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '…' : ''}`;
}

function toCitations(selected: ReadonlyArray<{ chunk: Chunk; score?: number }>, query: string): RetrievedCitation[] {
  return selected.map(({ chunk, score }, i) => {
    const c: RetrievedCitation = {
      sourceId: `S${i + 1}`,
      chunkId: chunk.id,
      page: chunk.page,
      sources: chunk.sources,
      excerpt: makeExcerpt(chunk.text, query),
      text: chunk.text,
    };
    if (score !== undefined) c.score = score;
    return c;
  });
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

export type QueryEmbedder = (query: string, signal: AbortSignal) => Promise<Float32Array>;

export interface RetrieveDeps {
  /** Override query embedding (tests / custom clients). */
  embedQuery?: QueryEmbedder;
  queryEmbedTimeoutMs?: number;
}

/** Embeds the query with its own short timeout. Returns null on any failure except user abort. */
async function tryEmbedQuery(query: string, options: RetrieveOptions, deps: RetrieveDeps): Promise<Float32Array | null> {
  const endpointId = options.embeddingEndpointId;
  const modelId = options.embeddingModelId;
  const embed: QueryEmbedder | null =
    deps.embedQuery ??
    (endpointId && modelId ? async (q, signal) => (await embedTexts(endpointId, modelId, [q], 'query', signal))[0]! : null);
  if (!embed) return null;
  const ac = new AbortController();
  const onUserAbort = () => ac.abort();
  options.signal?.addEventListener('abort', onUserAbort, { once: true });
  const timer = setTimeout(() => ac.abort(), deps.queryEmbedTimeoutMs ?? QUERY_EMBED_TIMEOUT_MS);
  try {
    const v = await Promise.race([
      embed(query, ac.signal),
      new Promise<never>((_, reject) => ac.signal.addEventListener('abort', () => reject(abortError()), { once: true })),
    ]);
    return v instanceof Float32Array && v.length > 0 ? v : null;
  } catch {
    if (options.signal?.aborted) throw abortError();
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onUserAbort);
  }
}

function leadingChunks(chunks: readonly Chunk[], topK: number): Array<{ chunk: Chunk }> {
  return dedupeAdjacent(
    chunks.map((chunk) => ({ chunk })),
    topK,
  );
}

export async function retrieve(index: DocumentIndex, query: string, options: RetrieveOptions = {}, deps: RetrieveDeps = {}): Promise<RetrieveResult> {
  if (options.signal?.aborted) throw abortError();
  const topK = Math.max(1, options.topK ?? DEFAULT_TOP_K);
  const mode = options.mode ?? 'auto';
  const maxContextChars = options.maxContextChars ?? DEFAULT_MAX_CONTEXT_CHARS;
  const chunks = index.chunks;
  const byId = new Map(chunks.map((c) => [c.id, c] as const));
  const crossLingual = chunks.length > 0 && isPredominantlyLatinDocument(chunks) && hasCjkChars(query);
  const expansion = crossLingual ? expandJapaneseQueryForLatinDoc(query) : null;
  const bm25Query = expansion ? expansion.bm25Query : query;

  const bm25Ranked = () => {
    if (chunks.length === 0) return [];
    const bm = getBm25Index(chunks);
    return searchBm25(bm, bm25Query, CANDIDATE_POOL).map((h) => ({ chunk: chunks[h.ordinal]!, score: h.score }));
  };

  const useFulltext = mode === 'fulltext' || (mode === 'auto' && index.totalChars > 0 && index.totalChars <= maxContextChars);
  if (useFulltext) {
    const fullTextPages = [...index.pageTexts.entries()]
      .filter(([, text]) => text.trim().length > 0)
      .sort((a, b) => a[0] - b[0])
      .map(([page, text]) => ({ page, text }));
    // Ranked excerpts give the model [S#] anchors and allow a later downgrade.
    let ranked: Array<{ chunk: Chunk; score?: number }> = dedupeAdjacent(bm25Ranked(), topK);
    if (ranked.length === 0) ranked = crossLingual ? selectOverviewChunks(chunks, topK) : leadingChunks(chunks, topK);
    return { modeUsed: 'fulltext', citations: toCitations(ranked, bm25Query), fullTextPages };
  }

  const wantVector = (mode === 'auto' || mode === 'hybrid') && index.embeddings.size > 0;
  if (wantVector) {
    const activeEmbedModel = options.embeddingModelId ?? index.embeddingModel;
    const modelMatches = !options.embeddingModelId || !index.embeddingModel || options.embeddingModelId === index.embeddingModel;
    const englishOnlyEmbedder = isEnglishOnlyEmbeddingModel(activeEmbedModel);
    let embedInput: string | null = query;
    if (crossLingual && englishOnlyEmbedder) {
      embedInput = expansion && expansion.englishOnlyQuery.length > 0 ? expansion.englishOnlyQuery : null;
    } else if (crossLingual && expansion && expansion.addedTerms.length > 0) {
      embedInput = expansion.bm25Query;
    }
    const qVec = modelMatches && embedInput !== null ? await tryEmbedQuery(embedInput, options, deps) : null;
    if (qVec && (index.embeddingDims == null || qVec.length === index.embeddingDims)) {
      const bm = bm25Ranked();
      const rawVec = searchVectors(
        qVec,
        index.embeddings,
        CANDIDATE_POOL,
        chunks.map((c) => c.id),
      );
      const vec =
        bm.length === 0
          ? [
              ...rawVec.filter((h) => !isLikelyNoiseChunk(byId.get(h.chunkId)?.text ?? '')),
              ...rawVec.filter((h) => isLikelyNoiseChunk(byId.get(h.chunkId)?.text ?? '')),
            ]
          : rawVec;
      const fused = weightedRrf([
        { ids: bm.map((h) => h.chunk.id), weight: BM25_WEIGHT },
        { ids: vec.map((h) => h.chunkId), weight: VECTOR_WEIGHT },
      ]);
      const ranked = fused.flatMap((f) => {
        const chunk = byId.get(f.chunkId);
        return chunk ? [{ chunk, score: f.score }] : [];
      });
      return { modeUsed: 'hybrid', citations: toCitations(dedupeAdjacent(ranked, topK), bm25Query) };
    }
  }

  if (options.signal?.aborted) throw abortError();
  let bm: Array<{ chunk: Chunk; score?: number }> = dedupeAdjacent(bm25Ranked(), topK);
  if (bm.length === 0 && chunks.length > 0 && crossLingual) {
    bm = selectOverviewChunks(chunks, topK);
  }
  return { modeUsed: 'bm25', citations: toCitations(bm, bm25Query) };
}
