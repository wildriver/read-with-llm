export type EmbeddingKind = 'document' | 'query';

/** Cosine similarity. Returns 0 for zero vectors or mismatched dims. */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Model-specific instruction prefix (nomic: search_document/search_query, e5: passage/query). */
export function embeddingPrefix(modelId: string, kind: EmbeddingKind): string {
  const id = modelId.toLowerCase();
  if (id.includes('nomic-embed')) return kind === 'document' ? 'search_document: ' : 'search_query: ';
  if (/(^|[^a-z0-9])e5([^a-z0-9]|$)/.test(id) || id.includes('e5-')) return kind === 'document' ? 'passage: ' : 'query: ';
  return '';
}

export function applyEmbeddingPrefix(modelId: string, text: string, kind: EmbeddingKind): string {
  const prefix = embeddingPrefix(modelId, kind);
  if (!prefix || text.startsWith(prefix)) return text;
  return prefix + text;
}

export interface VectorHit {
  chunkId: string;
  score: number;
}

/** Brute-force cosine search over all stored embeddings. Only positive similarities are kept. */
export function searchVectors(query: Float32Array, embeddings: Map<string, Float32Array>, topK = Infinity, order?: readonly string[]): VectorHit[] {
  const hits: VectorHit[] = [];
  const ids = order ?? [...embeddings.keys()];
  for (const id of ids) {
    const v = embeddings.get(id);
    if (!v || v.length !== query.length) continue;
    const score = cosineSimilarity(query, v);
    if (score > 0 && Number.isFinite(score)) hits.push({ chunkId: id, score });
  }
  // Stable sort keeps document order on ties.
  hits.sort((a, b) => b.score - a.score);
  return Number.isFinite(topK) ? hits.slice(0, topK) : hits;
}
