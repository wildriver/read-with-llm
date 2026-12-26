import type { Chunk } from '../../types/index';
import { isCjkChar } from './tokenizer';

const ASCII_LATIN_RE = /[A-Za-z]/;
const MULTILINGUAL_EMBED_RE = /(multilingual|bge-m3|v2-moe|jina-embeddings-v3|\bm3\b|qwen|gemma|snowflake-arctic-embed-l-v2)/i;
const ENGLISH_ONLY_EMBED_RE = /(nomic-embed|bge-(?:small|base|large)-en|e5-(?:small|base|large)(?:-v2)?$|all-minilm|gte-(?:small|base|large))/i;
const REFERENCE_HEADER_RE = /^[\s\S]{0,40}\breferences\b/i;
const REFERENCE_ENTRY_RE = /(?:^|\s)\[\d{1,3}\]\s+[A-Z]/g;
const METADATA_FOOTER_RE = /(authors['’]\s+addresses:|xxxx-xxxx\/\d{4}|https:\/\/doi\.org\/10\.1145\/n+)/i;
const STRUCTURAL_SECTION_RE = /\b(conclusion|conclusions|summary|abstract|discussion)\b|結論|まとめ|要約/i;

const JA_TO_EN_RULES: ReadonlyArray<{ pattern: RegExp; terms: readonly string[] }> = [
  { pattern: /結論|まとめ|総括|結び|最終的/, terms: ['conclusion', 'conclusions', 'summary', 'findings'] },
  { pattern: /根拠|証拠|裏付け|理由|なぜ|論拠/, terms: ['results', 'evaluation', 'experiments', 'findings', 'evidence', 'discussion'] },
  { pattern: /要点|要約|概要|あらすじ|全体|要旨|アブストラクト/, terms: ['abstract', 'overview', 'summary', 'introduction', 'contributions', 'conclusion'] },
  { pattern: /目的|背景|動機|狙い|問題意識|課題設定/, terms: ['introduction', 'motivation', 'background', 'objective', 'problem'] },
  { pattern: /提案|手法|方法|アプローチ|仕組み|構成|アーキテクチャ|フレームワーク/, terms: ['proposed', 'method', 'approach', 'framework', 'overview', 'architecture'] },
  { pattern: /結果|実験|評価|性能|精度|比較|ベンチマーク/, terms: ['evaluation', 'experiments', 'results', 'accuracy', 'performance', 'comparison', 'table'] },
  { pattern: /従来|先行|関連研究|既存|ベースライン/, terms: ['related', 'work', 'baseline', 'prior', 'conventional'] },
  { pattern: /限界|課題|問題点|制約|今後|将来|展望/, terms: ['limitation', 'limitations', 'future', 'work', 'discussion', 'challenge'] },
  { pattern: /専門用語|用語|略語|定義|概念|前提/, terms: ['definition', 'preliminaries', 'overview', 'introduction', 'framework'] },
  { pattern: /データセット|データ|被験者|収集/, terms: ['dataset', 'datasets', 'data', 'subjects'] },
  { pattern: /数式|式|アルゴリズム|計算/, terms: ['equation', 'formula', 'algorithm', 'update'] },
  { pattern: /プライバシー|匿名|個人情報|セキュリティ|攻撃|脅威/, terms: ['privacy', 'anonymization', 'anonymizing', 'threat', 'attacker', 'identity'] },
  { pattern: /圧縮|軽量|データ量|通信|帯域/, terms: ['compression', 'compressive', 'bitrate', 'volume', 'overhead', 'edge'] },
  { pattern: /図|表|グラフ/, terms: ['figure', 'table'] },
  { pattern: /貢献|新規性|強み|利点|メリット/, terms: ['contribution', 'contributions', 'advantage', 'novelty'] },
  { pattern: /実装|システム|デプロイ|エッジ/, terms: ['implementation', 'system', 'deployment', 'edge'] },
];

export function hasCjkChars(text: string): boolean {
  for (const ch of text) {
    if (isCjkChar(ch)) return true;
  }
  return false;
}

/**
 * Returns true when sampled chunks from the document are overwhelmingly
 * Latin-script (e.g., English academic papers).
 */
export function isPredominantlyLatinDocument(chunks: readonly Chunk[]): boolean {
  if (chunks.length === 0) return false;
  const sampled = new Set<Chunk>();
  for (const c of chunks.slice(0, 20)) sampled.add(c);
  for (const c of chunks.slice(-5)) sampled.add(c);

  let latin = 0;
  let cjk = 0;
  let total = 0;
  const maxSampleChars = 12_000;
  for (const chunk of sampled) {
    const text = chunk.normalizedText || chunk.text;
    for (const ch of text) {
      if (ASCII_LATIN_RE.test(ch)) latin++;
      else if (isCjkChar(ch)) cjk++;
      total++;
      if (total >= maxSampleChars) break;
    }
    if (total >= maxSampleChars) break;
  }
  return latin >= 100 && cjk / (latin + cjk) < 0.1;
}

/**
 * Identifies well-known English-only embedding models so pure Japanese queries
 * are not fed raw into them when searching an English PDF.
 */
export function isEnglishOnlyEmbeddingModel(modelId?: string | null): boolean {
  if (!modelId) return false;
  const id = modelId.toLowerCase();
  if (MULTILINGUAL_EMBED_RE.test(id)) return false;
  return ENGLISH_ONLY_EMBED_RE.test(id);
}

/**
 * Detects pure bibliography or author/copyright footer boilerplate chunks so
 * fallback selection favors actual body content.
 */
export function isLikelyNoiseChunk(text: string): boolean {
  if (METADATA_FOOTER_RE.test(text)) return true;
  if (REFERENCE_HEADER_RE.test(text)) return true;
  const entries = text.match(REFERENCE_ENTRY_RE);
  return (entries?.length ?? 0) >= 2;
}

export interface ExpandedQuery {
  bm25Query: string;
  englishOnlyQuery: string;
  addedTerms: string[];
}

export function expandJapaneseQueryForLatinDoc(query: string): ExpandedQuery {
  const norm = query.normalize('NFKC');
  const addedSet = new Set<string>();
  for (const rule of JA_TO_EN_RULES) {
    if (rule.pattern.test(norm)) {
      for (const term of rule.terms) addedSet.add(term);
    }
  }
  const addedTerms = [...addedSet];
  const existingLatin = norm.match(/[A-Za-z0-9][A-Za-z0-9._+-]*/g) ?? [];
  const englishOnlyQuery = [...new Set([...existingLatin, ...addedTerms])].join(' ');
  const bm25Query = addedTerms.length > 0 ? `${query} ${addedTerms.join(' ')}` : query;
  return { bm25Query, englishOnlyQuery, addedTerms };
}

/**
 * Picks clean, representative structural chunks from a non-empty document when
 * lexical/vector search finds no matches.
 */
export function selectOverviewChunks(chunks: readonly Chunk[], topK: number): Array<{ chunk: Chunk }> {
  if (chunks.length === 0 || topK <= 0) return [];
  const nonNoise = chunks.filter((c) => !isLikelyNoiseChunk(c.text));
  const pool = nonNoise.length >= Math.min(topK, chunks.length) ? nonNoise : [...chunks];

  const picked: Chunk[] = [];
  const pickedIds = new Set<string>();
  const add = (c: Chunk | undefined) => {
    if (!c || pickedIds.has(c.id)) return;
    if (picked.some((s) => s.page === c.page && Math.abs(s.chunkIndex - c.chunkIndex) === 1)) return;
    pickedIds.add(c.id);
    picked.push(c);
  };

  // 1. Leading chunk (Abstract / Introduction)
  add(pool[0]);

  // 2. Structural section chunks (Conclusion / Summary / Abstract / Discussion)
  for (const c of pool) {
    if (picked.length >= topK) break;
    if (STRUCTURAL_SECTION_RE.test(c.text)) add(c);
  }

  // 3. Evenly spaced remaining chunks across the document
  if (picked.length < topK && pool.length > 0) {
    const remaining = topK - picked.length;
    for (let i = 0; i < remaining; i++) {
      const idx = Math.min(pool.length - 1, Math.floor(((i + 1) * (pool.length - 1)) / (remaining + 1)));
      add(pool[idx]);
    }
  }

  // 4. Fill any remaining slots sequentially
  for (const c of pool) {
    if (picked.length >= topK) break;
    add(c);
  }
  for (const c of chunks) {
    if (picked.length >= topK) break;
    if (!pickedIds.has(c.id)) {
      pickedIds.add(c.id);
      picked.push(c);
    }
  }

  return picked.slice(0, topK).map((chunk) => ({ chunk }));
}
