import {
  GlobalWorkerOptions,
  getDocument,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PageViewport,
} from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ExtractedPage, PdfRect, SourceSpan, TextRun } from '../../types';
import { clientBoxToPdfRect, normalizePdfRect as normalizeRect } from './coords';

export { clientBoxToPdfRect };

GlobalWorkerOptions.workerSrc = workerUrl;

export { TextLayer };
export type { PDFDocumentProxy, PDFPageProxy, PageViewport };

const rawBaseUrl = import.meta.env?.BASE_URL || '/';
const BASE_URL = rawBaseUrl.endsWith('/') ? rawBaseUrl : `${rawBaseUrl}/`;

export const PDF_OFFLINE_ASSETS = {
  cMapUrl: `${BASE_URL}pdfjs/cmaps/`,
  cMapPacked: true,
  standardFontDataUrl: `${BASE_URL}pdfjs/standard_fonts/`,
  wasmUrl: `${BASE_URL}pdfjs/wasm/`,
} as const;

/**
 * Computes SHA-256 hex digest of raw PDF bytes.
 * MUST be called BEFORE passing `bytes.slice()` to PDF.js `getDocument({ data })`,
 * because PDF.js transfers the TypedArray buffer to the worker thread.
 */
export async function computeFileSha256(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    // Copy into a fresh ArrayBuffer so SharedArrayBuffer / offset views never fail digest()
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const hashBuffer = await crypto.subtle.digest('SHA-256', copy.buffer);
    const hashArray = new Uint8Array(hashBuffer);
    let hex = '';
    for (let i = 0; i < hashArray.length; i++) {
      hex += hashArray[i]!.toString(16).padStart(2, '0');
    }
    return hex;
  }
  return fallbackSha256Hex(bytes);
}

/**
 * Pure-JS SHA-256 fallback in case crypto.subtle is unavailable.
 */
function fallbackSha256Hex(data: Uint8Array): string {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const temp1 = (h! + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d! + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0]! + a!) >>> 0;
    H[1] = (H[1]! + b!) >>> 0;
    H[2] = (H[2]! + c!) >>> 0;
    H[3] = (H[3]! + d!) >>> 0;
    H[4] = (H[4]! + e!) >>> 0;
    H[5] = (H[5]! + f!) >>> 0;
    H[6] = (H[6]! + g!) >>> 0;
    H[7] = (H[7]! + h!) >>> 0;
  }
  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Opens a PDF document from raw bytes using offline assets.
 * Always clones the bytes (`bytes.slice()`) before transferring to the PDF.js worker.
 */
export async function openPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const loadingTask = getDocument({
    data: bytes.slice(),
    ...PDF_OFFLINE_ASSETS,
  });
  return loadingTask.promise;
}

function isTextItem(item: unknown): item is TextItem {
  return (
    typeof item === 'object' &&
    item !== null &&
    'str' in item &&
    typeof (item as TextItem).str === 'string' &&
    'transform' in item &&
    Array.isArray((item as TextItem).transform)
  );
}

/**
 * Computes an accurate, normalized unrotated PDF user-space bounding box [xMin, yMin, xMax, yMax]
 * from a PDF.js TextItem, handling rotation, skew, vertical text, and negative/inverted scales.
 */
export function textItemToPdfRect(item: TextItem): PdfRect {
  const t = item.transform as number[];
  const a = Number.isFinite(t[0]) ? t[0]! : 1;
  const b = Number.isFinite(t[1]) ? t[1]! : 0;
  const c = Number.isFinite(t[2]) ? t[2]! : 0;
  const d = Number.isFinite(t[3]) ? t[3]! : 1;
  const tx = Number.isFinite(t[4]) ? t[4]! : 0;
  const ty = Number.isFinite(t[5]) ? t[5]! : 0;

  const scaleX = Math.hypot(a, b);
  const scaleY = Math.hypot(c, d);
  const fontHeight =
    (Number.isFinite(item.height) && Math.abs(item.height) > 0.01 ? Math.abs(item.height) : 0) ||
    scaleY ||
    scaleX ||
    10;

  if (item.dir === 'ttb') {
    const colWidth =
      (Number.isFinite(item.width) && Math.abs(item.width) > 0.01 ? Math.abs(item.width) : 0) ||
      scaleX ||
      fontHeight;
    const vertSpan =
      (Number.isFinite(item.height) && Math.abs(item.height) > 0.01 ? Math.abs(item.height) : 0) ||
      fontHeight * Math.max(1, item.str.length);
    const x1 = tx;
    const x2 = tx + colWidth;
    const y1 = ty - vertSpan;
    const y2 = ty;
    return normalizeRect(x1, y1, x2, y2);
  }

  // Baseline unit vector
  let ux = 1;
  let uy = 0;
  if (scaleX > 1e-6) {
    ux = a / scaleX;
    uy = b / scaleX;
  }

  // Upward (ascent) unit vector
  let vx = -uy;
  let vy = ux;
  if (scaleY > 1e-6) {
    vx = c / scaleY;
    vy = d / scaleY;
  }

  const rawWidth = Number.isFinite(item.width) ? item.width : 0;
  const advance =
    Math.abs(rawWidth) > 0.01
      ? rawWidth
      : item.str.trim().length > 0
        ? fontHeight * Math.max(0.5, item.str.length * 0.5)
        : 1;

  // Baseline sits slightly above glyph descent and below ascent
  const descent = -0.18 * fontHeight;
  const ascent = 0.88 * fontHeight;

  const x0 = tx + descent * vx;
  const y0 = ty + descent * vy;
  const x1 = tx + advance * ux + descent * vx;
  const y1 = ty + advance * uy + descent * vy;
  const x2 = tx + ascent * vx;
  const y2 = ty + ascent * vy;
  const x3 = tx + advance * ux + ascent * vx;
  const y3 = ty + advance * uy + ascent * vy;

  return normalizeRect(
    Math.min(x0, x1, x2, x3),
    Math.min(y0, y1, y2, y3),
    Math.max(x0, x1, x2, x3),
    Math.max(y0, y1, y2, y3),
  );
}

interface PositionedRun {
  run: TextRun;
  rect: PdfRect;
  originalIndex: number;
  yCenter: number;
  lineHeight: number;
}

/**
 * Basic 2-column-aware reading order sorter.
 * Detects clear left/right column layouts (common in academic papers) while keeping
 * full-width spans (titles, abstracts, wide headers/footers) in proper vertical bands.
 * Falls back to original PDF extraction order when layout is 1-column or ambiguous.
 */
function orderRunsWithColumnAwareness(
  runs: TextRun[],
  viewBox: readonly number[],
): TextRun[] {
  if (runs.length < 10) return runs;

  const pageX = viewBox[0] ?? 0;
  const pageY = viewBox[1] ?? 0;
  const pageWidth = (viewBox[2] ?? 612) - pageX;
  const pageHeight = (viewBox[3] ?? 792) - pageY;
  if (pageWidth <= 0 || pageHeight <= 0) return runs;

  const midX = pageX + pageWidth / 2;
  const gutterMargin = pageWidth * 0.025;
  const crossMargin = pageWidth * 0.05;

  const positioned: PositionedRun[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    const rect = run.rects[0];
    if (!rect) continue;
    positioned.push({
      run,
      rect,
      originalIndex: i,
      yCenter: (rect[1] + rect[3]) / 2,
      lineHeight: Math.max(4, rect[3] - rect[1]),
    });
  }

  const nonEmpty = positioned.filter((p) => p.run.text.trim().length > 0);
  if (nonEmpty.length < 10) return runs;

  const leftCandidates: PositionedRun[] = [];
  const rightCandidates: PositionedRun[] = [];
  const crossingCandidates: PositionedRun[] = [];

  for (const p of nonEmpty) {
    const [xMin, , xMax] = p.rect;
    if (xMax <= midX + gutterMargin) {
      leftCandidates.push(p);
    } else if (xMin >= midX - gutterMargin) {
      rightCandidates.push(p);
    } else if (xMin < midX - crossMargin && xMax > midX + crossMargin) {
      crossingCandidates.push(p);
    }
  }

  // Require clear 2-column evidence: enough runs on both sides, few wide crossings,
  // and substantial vertical overlap between left and right columns.
  if (leftCandidates.length < 5 || rightCandidates.length < 5) {
    return runs;
  }

  const crossingRatio = crossingCandidates.length / nonEmpty.length;
  if (crossingRatio > 0.35) {
    return runs;
  }

  const leftMinY = Math.min(...leftCandidates.map((p) => p.rect[1]));
  const leftMaxY = Math.max(...leftCandidates.map((p) => p.rect[3]));
  const rightMinY = Math.min(...rightCandidates.map((p) => p.rect[1]));
  const rightMaxY = Math.max(...rightCandidates.map((p) => p.rect[3]));
  const overlapY = Math.min(leftMaxY, rightMaxY) - Math.max(leftMinY, rightMinY);

  if (overlapY < pageHeight * 0.25) {
    return runs;
  }

  // Check if there is a genuine horizontal gap between left-column right edges and right-column left edges
  const leftP90XMax = percentile(
    leftCandidates.map((p) => p.rect[2]),
    0.85,
  );
  const rightP10XMin = percentile(
    rightCandidates.map((p) => p.rect[0]),
    0.15,
  );
  if (rightP10XMin - leftP90XMax < pageWidth * 0.005) {
    return runs;
  }

  // Classify every positioned run into full-width vs left vs right
  type TaggedRun = PositionedRun & { kind: 'full' | 'left' | 'right' };
  const tagged: TaggedRun[] = positioned.map((p) => {
    const [xMin, , xMax] = p.rect;
    if (xMax <= midX + gutterMargin) return { ...p, kind: 'left' };
    if (xMin >= midX - gutterMargin) return { ...p, kind: 'right' };
    return { ...p, kind: 'full' };
  });

  // Sort full-width items top-to-bottom (PDF Y descends from top to bottom)
  const fullItems = tagged
    .filter((t) => t.kind === 'full')
    .sort((a, b) => sortTopToBottomLeftToRight(a, b));

  // Cluster full-width spans into horizontal bands so multi-span titles stay grouped
  const fullBands: Array<{ minY: number; maxY: number; items: TaggedRun[] }> = [];
  for (const item of fullItems) {
    const prev = fullBands[fullBands.length - 1];
    if (prev && prev.minY - item.rect[3] < item.lineHeight * 1.4) {
      prev.items.push(item);
      prev.minY = Math.min(prev.minY, item.rect[1]);
      prev.maxY = Math.max(prev.maxY, item.rect[3]);
    } else {
      fullBands.push({ minY: item.rect[1], maxY: item.rect[3], items: [item] });
    }
  }

  const colItems = tagged.filter((t) => t.kind !== 'full');
  const result: TaggedRun[] = [];

  // Emit column items above each full-width band, then the band, then remaining below
  let upperBoundY = Infinity;
  for (const band of fullBands) {
    const lowerBoundY = band.maxY;
    const slice = colItems.filter(
      (item) => item.yCenter <= upperBoundY && item.yCenter > lowerBoundY,
    );
    emitColumnSlice(slice, result);
    band.items.sort(sortTopToBottomLeftToRight);
    result.push(...band.items);
    upperBoundY = band.minY;
  }

  const bottomSlice = colItems.filter((item) => item.yCenter <= upperBoundY);
  emitColumnSlice(bottomSlice, result);

  // Include any column items whose center fell inside a full-width band's Y range
  if (result.length < tagged.length) {
    const seen = new Set(result.map((r) => r.originalIndex));
    const missing = tagged
      .filter((t) => !seen.has(t.originalIndex))
      .sort(sortTopToBottomLeftToRight);
    result.push(...missing);
  }

  return result.map((r) => r.run);
}

function emitColumnSlice(
  slice: Array<PositionedRun & { kind: 'full' | 'left' | 'right' }>,
  out: Array<PositionedRun & { kind: 'full' | 'left' | 'right' }>,
): void {
  const left = slice
    .filter((item) => item.kind === 'left')
    .sort(sortTopToBottomLeftToRight);
  const right = slice
    .filter((item) => item.kind === 'right')
    .sort(sortTopToBottomLeftToRight);
  out.push(...left, ...right);
}

function sortTopToBottomLeftToRight(a: PositionedRun, b: PositionedRun): number {
  const tol = Math.min(a.lineHeight, b.lineHeight) * 0.45;
  if (Math.abs(a.yCenter - b.yCenter) > tol) {
    // Higher PDF Y is closer to top of page
    return b.yCenter - a.yCenter;
  }
  const dx = a.rect[0] - b.rect[0];
  if (Math.abs(dx) > 1) return dx;
  return a.originalIndex - b.originalIndex;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx]!;
}

function evaluateTextQuality(runs: TextRun[]): 'ok' | 'empty' | 'low' {
  let nonWhitespace = 0;
  let garbled = 0;
  for (const run of runs) {
    for (let i = 0; i < run.text.length; i++) {
      const code = run.text.charCodeAt(i);
      if (code <= 0x20 || code === 0x3000 || code === 0x00a0) continue;
      nonWhitespace++;
      if (
        code === 0xfffd ||
        (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
        (code >= 0xe000 && code <= 0xf8ff)
      ) {
        garbled++;
      }
    }
  }
  if (nonWhitespace === 0) return 'empty';
  if (nonWhitespace < 20) return 'low';
  if (garbled / nonWhitespace > 0.25) return 'low';
  return 'ok';
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Extracts text runs and unrotated PDF coordinates page-by-page.
 * Respects AbortSignal and yields cleanly to the event loop between pages
 * so initial rendering and UI interactions stay smooth on large (300+ page) PDFs.
 */
export async function* extractPages(
  pdfDoc: PDFDocumentProxy,
  signal: AbortSignal,
): AsyncGenerator<ExtractedPage> {
  const numPages = pdfDoc.numPages;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    if (signal.aborted) return;

    const page = await pdfDoc.getPage(pageNum);
    if (signal.aborted) return;

    const unrotatedViewport = page.getViewport({ scale: 1, rotation: 0 });
    const textContent = await page.getTextContent();
    if (signal.aborted) return;

    const rawRuns: TextRun[] = [];
    for (const item of textContent.items) {
      if (!isTextItem(item)) continue;
      if (item.str.length === 0 && !item.hasEOL) continue;
      const rect = textItemToPdfRect(item);
      rawRuns.push({
        page: pageNum,
        text: item.str,
        rects: [rect],
        hasEOL: Boolean(item.hasEOL),
      });
    }

    const orderedRuns = orderRunsWithColumnAwareness(rawRuns, page.view);
    const textQuality = evaluateTextQuality(orderedRuns);

    yield {
      page: pageNum,
      width: unrotatedViewport.width,
      height: unrotatedViewport.height,
      runs: orderedRuns,
      textQuality,
    };

    // Yield to browser paint & input events between pages
    await yieldToEventLoop();
  }
}

export interface PageRegistryEntry {
  element: HTMLElement;
  viewport: PageViewport;
}

/**
 * Converts a browser DOM Selection inside rendered PDF text layers into
 * unrotated PDF coordinate SourceSpans. Never stores DOM Range objects.
 */
export function getSelectionPdfSpans(
  selection: Selection,
  pageMap: Map<number, PageRegistryEntry>,
): { text: string; page: number; sources: SourceSpan[] } | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }

  const rawText = selection.toString();
  const text = rawText.replace(/\r\n/g, '\n').trim();
  if (!text) return null;

  const pageEntries: Array<{
    page: number;
    bounds: DOMRect;
    viewport: PageViewport;
  }> = [];

  for (const [page, entry] of pageMap.entries()) {
    const bounds = entry.element.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) {
      pageEntries.push({ page, bounds, viewport: entry.viewport });
    }
  }

  if (pageEntries.length === 0) return null;

  const rectsByPage = new Map<number, PdfRect[]>();

  for (let r = 0; r < selection.rangeCount; r++) {
    const range = selection.getRangeAt(r);
    const clientRects = range.getClientRects();

    for (let i = 0; i < clientRects.length; i++) {
      const cr = clientRects[i]!;
      if (cr.width < 0.5 || cr.height < 0.5) continue;

      const centerX = (cr.left + cr.right) / 2;
      const centerY = (cr.top + cr.bottom) / 2;

      const target = pageEntries.find(
        (entry) =>
          centerX >= entry.bounds.left - 4 &&
          centerX <= entry.bounds.right + 4 &&
          centerY >= entry.bounds.top - 4 &&
          centerY <= entry.bounds.bottom + 4,
      );
      if (!target) continue;

      const relLeft = Math.max(0, cr.left - target.bounds.left);
      const relTop = Math.max(0, cr.top - target.bounds.top);
      const relRight = Math.min(target.bounds.width, cr.right - target.bounds.left);
      const relBottom = Math.min(target.bounds.height, cr.bottom - target.bounds.top);

      if (relRight - relLeft < 0.5 || relBottom - relTop < 0.5) continue;

      const p1 = target.viewport.convertToPdfPoint(relLeft, relTop) as [number, number];
      const p2 = target.viewport.convertToPdfPoint(relRight, relBottom) as [number, number];

      if (
        !Number.isFinite(p1[0]) ||
        !Number.isFinite(p1[1]) ||
        !Number.isFinite(p2[0]) ||
        !Number.isFinite(p2[1])
      ) {
        continue;
      }

      const pdfRect = normalizeRect(p1[0], p1[1], p2[0], p2[1]);
      const list = rectsByPage.get(target.page) ?? [];
      list.push(pdfRect);
      rectsByPage.set(target.page, list);
    }
  }

  if (rectsByPage.size === 0) return null;

  const sources: SourceSpan[] = Array.from(rectsByPage.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([page, rects]) => ({
      page,
      rects: mergeLinePdfRects(rects),
    }));

  const firstPage = sources[0]!.page;
  return {
    text,
    page: firstPage,
    sources,
  };
}

/**
 * Merges adjacent or overlapping rectangles on the same horizontal text line
 * so highlight overlays stay clean and lightweight.
 */
export function mergeLinePdfRects(rects: PdfRect[]): PdfRect[] {
  if (rects.length <= 1) return rects;

  // Sort top-to-bottom (descending Y), then left-to-right (ascending X)
  const sorted = [...rects].sort((a, b) => {
    const aMidY = (a[1] + a[3]) / 2;
    const bMidY = (b[1] + b[3]) / 2;
    const minH = Math.min(a[3] - a[1], b[3] - b[1]);
    if (Math.abs(aMidY - bMidY) > Math.max(2, minH * 0.45)) {
      return bMidY - aMidY;
    }
    return a[0] - b[0];
  });

  const merged: PdfRect[] = [];
  for (const rect of sorted) {
    const prev = merged[merged.length - 1];
    if (!prev) {
      merged.push(rect);
      continue;
    }
    const prevMidY = (prev[1] + prev[3]) / 2;
    const curMidY = (rect[1] + rect[3]) / 2;
    const prevH = prev[3] - prev[1];
    const curH = rect[3] - rect[1];
    const sameLine = Math.abs(prevMidY - curMidY) <= Math.max(2, Math.min(prevH, curH) * 0.5);
    const horizontalGap = rect[0] - prev[2];
    const maxGap = Math.max(prevH, curH) * 0.8;

    if (sameLine && horizontalGap <= maxGap && rect[2] >= prev[0] - 2) {
      merged[merged.length - 1] = [
        Math.min(prev[0], rect[0]),
        Math.min(prev[1], rect[1]),
        Math.max(prev[2], rect[2]),
        Math.max(prev[3], rect[3]),
      ] as const;
    } else {
      merged.push(rect);
    }
  }
  return merged;
}

/**
 * Converts an unrotated PDF user-space PdfRect to CSS viewport coordinates
 * for any scale and 0/90/180/270 degree rotation.
 */
export function pdfRectToViewportBox(
  rect: PdfRect,
  viewport: PageViewport,
): { left: number; top: number; width: number; height: number } {
  const [vx1, vy1, vx2, vy2] = viewport.convertToViewportRectangle([
    rect[0],
    rect[1],
    rect[2],
    rect[3],
  ]) as [number, number, number, number];
  const left = Math.min(vx1, vx2);
  const top = Math.min(vy1, vy2);
  const width = Math.max(2, Math.abs(vx2 - vx1));
  const height = Math.max(2, Math.abs(vy2 - vy1));
  return { left, top, width, height };
}

/**
 * Renders a cropped high-resolution image of an unrotated `PdfRect` directly
 * from the PDF page (crisp for math equations, figures, and tables).
 * PNG is preferred; falls back to JPEG (q=0.90) when exceeding ~260 KB.
 */
export async function cropPdfRegion(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  pdfRect: PdfRect,
  rotation: number,
  options?: { maxEdgePx?: number; targetScale?: number; minScale?: number },
): Promise<{ imageDataUrl: string; width: number; height: number }> {
  const maxEdgePx = options?.maxEdgePx ?? 1024;
  const targetScale = options?.targetScale ?? 2.5;
  const minScale = options?.minScale ?? 1.0;

  const page = await pdfDoc.getPage(pageNumber);
  const effectiveRotation = (page.rotate + rotation) % 360;

  const unitViewport = page.getViewport({ scale: 1, rotation: effectiveRotation });
  const unitBox = pdfRectToViewportBox(pdfRect, unitViewport);
  const unitMaxEdge = Math.max(unitBox.width, unitBox.height, 1);

  const maxAllowedScale = maxEdgePx / unitMaxEdge;
  const scale =
    maxAllowedScale < minScale
      ? Math.max(0.25, maxAllowedScale)
      : Math.min(targetScale, maxAllowedScale);

  const viewport = page.getViewport({ scale, rotation: effectiveRotation });
  const box = pdfRectToViewportBox(pdfRect, viewport);

  const width = Math.max(1, Math.min(maxEdgePx, Math.round(box.width)));
  const height = Math.max(1, Math.min(maxEdgePx, Math.round(box.height)));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('画像の切り出し用キャンバスを作成できませんでした');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  await page.render({
    canvas,
    viewport,
    transform: [1, 0, 0, 1, -box.left, -box.top],
  }).promise;

  let imageDataUrl = canvas.toDataURL('image/png');
  if (imageDataUrl.length > 350_000) {
    imageDataUrl = canvas.toDataURL('image/jpeg', 0.9);
  }
  canvas.width = 0;
  canvas.height = 0;

  return { imageDataUrl, width, height };
}
