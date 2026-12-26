import type { Chunk, ExtractedPage, PdfRect, SourceSpan } from '../../types/index';
import { normalizeForSearch } from './tokenizer';

/** Bump whenever chunk boundaries / ids / text cleaning change (invalidates caches). */
export const CHUNK_ALGO_VERSION = 'v1';

export interface ChunkerOptions {
  targetChars?: number;
  minChars?: number;
  maxChars?: number;
  overlapChars?: number;
}

const DEFAULTS = { targetChars: 500, minChars: 300, maxChars: 650, overlapChars: 80 } as const;

/** Raw page text plus, for every UTF-16 code unit, the index of the run it came from (-1 = synthetic). */
export interface PageText {
  raw: string;
  runIndexAt: Int32Array;
}

const WS = /\s/;
const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '．']);
const CLOSERS = new Set(['」', '』', '）', ')', '"', '\u201D', '\u2019', '】', '］', ']']);
const CJK_LIKE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF\u30FC]/u;

function rectHeight(r: PdfRect): number {
  return Math.abs(r[3] - r[1]);
}

function verticalOverlap(a: PdfRect, b: PdfRect): number {
  return Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
}

function horizontalGap(a: PdfRect, b: PdfRect): number {
  return Math.max(a[0], b[0]) - Math.min(a[2], b[2]);
}

function sameLine(a: PdfRect, b: PdfRect): boolean {
  const ha = rectHeight(a);
  const hb = rectHeight(b);
  const minH = Math.min(ha, hb);
  if (minH <= 0) return false;
  return verticalOverlap(a, b) >= 0.5 * minH && horizontalGap(a, b) <= Math.max(ha, hb) * 1.0;
}

function union(a: PdfRect, b: PdfRect): PdfRect {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] as const;
}

function normalizeRect(r: PdfRect): PdfRect {
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] as const;
}

/**
 * Merges run rectangles (in reading order) into line-level rectangles.
 * Only rects on the same line with a small horizontal gap are merged, so
 * text in different columns never gets fused into one huge box.
 * Every output coordinate is taken verbatim from an input rect.
 */
export function mergeRects(rects: readonly PdfRect[]): PdfRect[] {
  const out: PdfRect[] = [];
  for (const raw of rects) {
    const r = normalizeRect(raw);
    if (!r.every(Number.isFinite)) continue;
    const last = out[out.length - 1];
    if (last && sameLine(last, r)) out[out.length - 1] = union(last, r);
    else out.push(r);
  }
  return out;
}

/** Concatenates runs, inserting '\n' at EOLs and a space at visible word gaps. */
export function buildPageText(page: ExtractedPage): PageText {
  const parts: string[] = [];
  const owners: number[] = [];
  const push = (text: string, owner: number) => {
    parts.push(text);
    for (let i = 0; i < text.length; i++) owners.push(owner);
  };
  page.runs.forEach((run, i) => {
    const text = run.text ?? '';
    if (text) push(text, i);
    if (run.hasEOL) {
      push('\n', -1);
      return;
    }
    const next = page.runs[i + 1];
    if (!next || !text || !next.text) return;
    const lastCh = text[text.length - 1]!;
    const firstCh = next.text[0]!;
    if (WS.test(lastCh) || WS.test(firstCh) || CJK_LIKE.test(lastCh) || CJK_LIKE.test(firstCh)) return;
    const a = run.rects[run.rects.length - 1];
    const b = next.rects[0];
    if (!a || !b) return;
    const na = normalizeRect(a);
    const nb = normalizeRect(b);
    const h = Math.max(rectHeight(na), rectHeight(nb));
    if (h > 0 && verticalOverlap(na, nb) > 0.3 * h && horizontalGap(na, nb) > 0.15 * h) push(' ', -1);
    else if (h > 0 && verticalOverlap(na, nb) <= 0) push('\n', -1); // line change without EOL flag
  });
  return { raw: parts.join(''), runIndexAt: Int32Array.from(owners) };
}

/** Cleans a raw slice for display/LLM use: joins hyphenation & CJK line breaks, collapses whitespace. */
export function cleanText(raw: string): string {
  return raw
    .replace(/([A-Za-z])-\n(?=[a-z])/g, '$1')
    .replace(/(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF\u30FC])\s+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF\u30FC])/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function boundaryScore(raw: string, p: number): number {
  if (p <= 0 || p >= raw.length) return 5;
  const prev = raw[p - 1]!;
  const prev2 = p >= 2 ? raw[p - 2]! : '';
  const next = raw[p]!;
  const sentenceEndAt = (ch: string, after: string) =>
    SENTENCE_END.has(ch) || (ch === '.' && (WS.test(after) || after === '' || CJK_LIKE.test(after)));
  if (prev === '\n' && (prev2 === '\n' || (prev2 && sentenceEndAt(prev2, '\n')))) return 4; // paragraph
  if (sentenceEndAt(prev, next)) return 3;
  if (CLOSERS.has(prev) && prev2 && SENTENCE_END.has(prev2)) return 3;
  if (prev === '\n') return 2;
  if (WS.test(prev) || WS.test(next)) return 1;
  if (CJK_LIKE.test(prev) && CJK_LIKE.test(next)) return 0.5;
  return 0;
}

function bestBoundary(raw: string, lo: number, hi: number, target: number): number {
  let best = -1;
  let bestScore = -1;
  let bestDist = Infinity;
  for (let p = lo; p <= hi; p++) {
    const s = boundaryScore(raw, p);
    const d = Math.abs(p - target);
    if (s > bestScore || (s === bestScore && d < bestDist)) {
      best = p;
      bestScore = s;
      bestDist = d;
    }
  }
  return best;
}

/** Computes [start, end) raw offsets of chunks within one page. */
export function computeChunkRanges(raw: string, options: ChunkerOptions = {}): Array<[number, number]> {
  const target = options.targetChars ?? DEFAULTS.targetChars;
  const min = options.minChars ?? DEFAULTS.minChars;
  const max = Math.max(options.maxChars ?? DEFAULTS.maxChars, min + 1);
  const overlap = options.overlapChars ?? DEFAULTS.overlapChars;
  const L = raw.length;
  const ranges: Array<[number, number]> = [];
  let s = 0;
  while (s < L && WS.test(raw[s]!)) s++;
  while (s < L) {
    let end: number;
    if (L - s <= max) {
      end = L;
    } else {
      const lo = s + min;
      const hi = Math.max(lo, Math.min(s + max, L - Math.floor(min / 2)));
      end = bestBoundary(raw, lo, hi, s + target);
    }
    if (raw.slice(s, end).trim().length > 0) ranges.push([s, end]);
    if (end >= L) break;
    // Overlapping start: prefer a sentence/whitespace boundary near end - overlap.
    const lo = Math.max(s + 1, end - overlap - 50);
    const hi = Math.max(lo, end - Math.floor(overlap / 3));
    let next = overlap > 0 ? bestBoundary(raw, lo, hi, end - overlap) : end;
    if (next <= s) next = end;
    while (next < L && WS.test(raw[next]!)) next++;
    s = next;
  }
  return ranges;
}

export function sourcesForRange(page: ExtractedPage, text: PageText, start: number, end: number): SourceSpan[] {
  const seen = new Set<number>();
  const rects: PdfRect[] = [];
  for (let i = start; i < end; i++) {
    const owner = text.runIndexAt[i]!;
    if (owner < 0 || seen.has(owner)) continue;
    seen.add(owner);
    const run = page.runs[owner];
    if (run) rects.push(...run.rects);
  }
  const merged = mergeRects(rects);
  return merged.length > 0 ? [{ page: page.page, rects: merged }] : [];
}

export interface PageChunkResult {
  chunks: Chunk[];
  pageText: string;
  lowText: boolean;
}

export function chunkPage(
  documentId: string,
  page: ExtractedPage,
  startChunkIndex: number,
  options: ChunkerOptions = {},
): PageChunkResult {
  const text = buildPageText(page);
  const pageText = cleanText(text.raw);
  const lowText = page.textQuality !== 'ok' || pageText.length === 0;
  const chunks: Chunk[] = [];
  if (pageText.length === 0) return { chunks, pageText, lowText };
  let chunkIndex = startChunkIndex;
  for (const [start, end] of computeChunkRanges(text.raw, options)) {
    const chunkText = cleanText(text.raw.slice(start, end));
    if (!chunkText) continue;
    chunks.push({
      id: `${documentId}:p${page.page}:c${chunkIndex}`,
      documentId,
      page: page.page,
      chunkIndex,
      text: chunkText,
      normalizedText: normalizeForSearch(chunkText),
      sources: sourcesForRange(page, text, start, end),
    });
    chunkIndex++;
  }
  return { chunks, pageText, lowText };
}

export interface ChunkPagesResult {
  chunks: Chunk[];
  pageTexts: Map<number, string>;
  lowTextPages: number[];
  totalChars: number;
}

export function chunkPages(documentId: string, pages: readonly ExtractedPage[], options: ChunkerOptions = {}): ChunkPagesResult {
  const chunks: Chunk[] = [];
  const pageTexts = new Map<number, string>();
  const lowTextPages: number[] = [];
  let totalChars = 0;
  for (const page of [...pages].sort((a, b) => a.page - b.page)) {
    const r = chunkPage(documentId, page, chunks.length, options);
    chunks.push(...r.chunks);
    pageTexts.set(page.page, r.pageText);
    totalChars += r.pageText.length;
    if (r.lowText) lowTextPages.push(page.page);
  }
  return { chunks, pageTexts, lowTextPages, totalChars };
}
