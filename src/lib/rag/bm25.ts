import type { Chunk } from '../../types/index';
import { tokenize, tokenizeQuery } from './tokenizer';

export const BM25_K1 = 1.5;
export const BM25_B = 0.75;

export interface Bm25Index {
  docCount: number;
  avgDocLength: number;
  docLengths: Float64Array;
  /** term → postings (doc ordinal → term frequency). */
  postings: Map<string, Map<number, number>>;
  chunkIds: string[];
}

export interface ScoredChunk {
  chunkId: string;
  ordinal: number;
  score: number;
}

export function buildBm25Index(chunks: readonly Chunk[]): Bm25Index {
  const postings = new Map<string, Map<number, number>>();
  const docLengths = new Float64Array(chunks.length);
  let total = 0;
  chunks.forEach((chunk, ordinal) => {
    const tokens = tokenize(chunk.normalizedText || chunk.text, 'document');
    docLengths[ordinal] = tokens.length;
    total += tokens.length;
    for (const t of tokens) {
      let p = postings.get(t);
      if (!p) postings.set(t, (p = new Map()));
      p.set(ordinal, (p.get(ordinal) ?? 0) + 1);
    }
  });
  return {
    docCount: chunks.length,
    avgDocLength: chunks.length > 0 ? total / chunks.length : 0,
    docLengths,
    postings,
    chunkIds: chunks.map((c) => c.id),
  };
}

/** Lucene-style IDF: always > 0, so a matching term never yields a non-positive score. */
export function idf(docCount: number, docFreq: number): number {
  return Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5));
}

/**
 * Okapi BM25 search. Candidates with score <= 0 are excluded.
 * Results are sorted by score desc, then document order (stable/deterministic).
 */
export function searchBm25(index: Bm25Index, query: string | string[], topK = Infinity): ScoredChunk[] {
  if (index.docCount === 0) return [];
  const qTokens = Array.isArray(query) ? query : tokenizeQuery(query);
  if (qTokens.length === 0) return [];
  const qtf = new Map<string, number>();
  for (const t of qTokens) qtf.set(t, (qtf.get(t) ?? 0) + 1);
  const scores = new Map<number, number>();
  const avgdl = index.avgDocLength || 1;
  for (const [term, qCount] of qtf) {
    const p = index.postings.get(term);
    if (!p) continue;
    const w = idf(index.docCount, p.size);
    for (const [ordinal, tf] of p) {
      const dl = index.docLengths[ordinal] ?? 0;
      const s = (w * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgdl));
      scores.set(ordinal, (scores.get(ordinal) ?? 0) + s * qCount);
    }
  }
  const out: ScoredChunk[] = [];
  for (const [ordinal, score] of scores) {
    if (score > 0 && Number.isFinite(score)) out.push({ chunkId: index.chunkIds[ordinal]!, ordinal, score });
  }
  out.sort((a, b) => b.score - a.score || a.ordinal - b.ordinal);
  return Number.isFinite(topK) ? out.slice(0, topK) : out;
}

// Lazy cache keyed on the chunks array so it survives `{ ...index }` spreads.
const cache = new WeakMap<readonly Chunk[], Bm25Index>();

export function getBm25Index(chunks: readonly Chunk[]): Bm25Index {
  let idx = cache.get(chunks);
  if (!idx) {
    idx = buildBm25Index(chunks);
    cache.set(chunks, idx);
  }
  return idx;
}
