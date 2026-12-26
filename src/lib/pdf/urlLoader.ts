/**
 * Browser-side loading of a PDF from a URL.
 *
 * - `normalizePdfUrl` turns landing / abstract / HTML pages of well-known
 *   providers (arXiv, ACM DL, OpenReview) into their direct PDF URL and
 *   derives a safe file name.
 * - `fetchPdfFromUrl` fetches the PDF with CORS and validates the bytes, so
 *   that HTML challenge pages, oversized bodies, CORS blocks and aborts surface
 *   as a typed `PdfUrlError` the UI can explain.
 */

export const SAMPLE_PAPER = {
  title: 'C-AAE: Privacy-Preserving Activity Recognition on Edge Devices (arXiv:2507.18072)',
  pdfUrl: 'https://arxiv.org/pdf/2507.18072',
  landingUrl: 'https://dl.acm.org/doi/10.1145/3793553',
  fileName: '2507.18072-C-AAE.pdf',
} as const;

export const MAX_PDF_URL_BYTES = 100 * 1024 * 1024; // 100 MiB

export interface NormalizedPdfUrl {
  originalUrl: string;
  resolvedUrl: string;
  suggestedFileName: string;
  providerHint?: 'arxiv' | 'acm' | 'openreview' | 'direct';
}

export type PdfUrlErrorCode =
  | 'INVALID_URL'
  | 'CORS_OR_NETWORK'
  | 'HTTP_ERROR'
  | 'NOT_PDF'
  | 'TOO_LARGE'
  | 'ABORTED';

export class PdfUrlError extends Error {
  readonly code: PdfUrlErrorCode;
  readonly resolvedUrl?: string;
  readonly status?: number;

  constructor(
    code: PdfUrlErrorCode,
    message: string,
    options?: { resolvedUrl?: string; status?: number; cause?: unknown }
  ) {
    super(message, options && 'cause' in options ? { cause: options.cause } : undefined);
    this.name = 'PdfUrlError';
    this.code = code;
    if (options?.resolvedUrl !== undefined) this.resolvedUrl = options.resolvedUrl;
    if (options?.status !== undefined) this.status = options.status;
  }
}

const ABORTED_MESSAGE = 'PDF の読み込みを中断しました。';
const CORS_MESSAGE =
  'このサイトはブラウザの CORS 制限やアクセス保護のため直接読み込めませんでした。下のリンクから PDF を保存してドラッグ＆ドロップしてください（arXiv の論文 URL はそのまま読み込めます）。';
const NOT_PDF_MESSAGE =
  'PDF ではなく Web ページ（HTML）が返されました。サイト側でアクセス保護がかかっている可能性があります。PDF を保存してからドロップしてください。';
const TOO_LARGE_MESSAGE = `PDF が大きすぎます（上限 ${MAX_PDF_URL_BYTES / 1024 / 1024} MB）。PDF を保存してからドロップしてください。`;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ARXIV_HOSTS = new Set(['arxiv.org', 'www.arxiv.org', 'export.arxiv.org']);
const ACM_HOSTS = new Set(['dl.acm.org']);
const OPENREVIEW_HOSTS = new Set(['openreview.net', 'www.openreview.net']);

/** New-style (2507.18072, optional vN) or old-style (cs/0601001, math.GT/0309136) arXiv id. */
const ARXIV_ID_RE = /^(?:\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;
/** DOI: 10.<registrant>/<suffix>; the suffix may contain dots and slashes. */
const DOI_RE = /^10\.\d{4,9}\/\S+$/;

const MAX_FILE_STEM_LENGTH = 150;

/** Makes a file name stem safe: no path separators, control or reserved characters. Keeps non-ASCII. */
function sanitizeStem(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:\.+_|[.\s])+/, '')
    .replace(/[.\s]+$/, '')
    .slice(0, MAX_FILE_STEM_LENGTH)
    .trim();
}

/** Builds `<safe-stem>.pdf`, stripping any existing `.pdf` extension(s); empty stems become `paper.pdf`. */
function toPdfFileName(raw: string): string {
  const stem = sanitizeStem(raw.replace(/(\.pdf)+$/i, ''));
  return stem ? `${stem}.pdf` : 'paper.pdf';
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function invalid(message: string, cause?: unknown): PdfUrlError {
  return new PdfUrlError('INVALID_URL', message, cause === undefined ? undefined : { cause });
}

function normalizeArxiv(url: URL, originalUrl: string): NormalizedPdfUrl | null {
  const m = /^\/(abs|html|pdf)\/(.+)$/.exec(url.pathname);
  if (!m) return null;
  const id = m[2]!.replace(/\/+$/, '').replace(/(\.pdf)+$/i, '');
  if (!ARXIV_ID_RE.test(id)) return null;
  return {
    originalUrl,
    resolvedUrl: `https://arxiv.org/pdf/${id}`,
    suggestedFileName: toPdfFileName(id.replace(/\//g, '_')),
    providerHint: 'arxiv',
  };
}

function normalizeAcm(url: URL, originalUrl: string): NormalizedPdfUrl | null {
  const m = /^\/doi\/(?:(?:abs|full|fullHtml|epdf|pdf)\/)?(.+)$/.exec(url.pathname);
  if (!m) return null;
  const doi = safeDecode(m[1]!.replace(/\/+$/, ''));
  if (!DOI_RE.test(doi)) return null;
  return {
    originalUrl,
    resolvedUrl: `https://dl.acm.org/doi/pdf/${doi.split('/').map(encodeURIComponent).join('/')}`,
    suggestedFileName: toPdfFileName(doi.replace(/\//g, '_')),
    providerHint: 'acm',
  };
}

function normalizeOpenReview(url: URL, originalUrl: string): NormalizedPdfUrl | null {
  const path = url.pathname.replace(/\/+$/, '');
  if (path !== '/forum' && path !== '/pdf') return null;
  const id = url.searchParams.get('id')?.trim();
  if (!id) return null;
  return {
    originalUrl,
    resolvedUrl: `https://openreview.net/pdf?id=${encodeURIComponent(id)}`,
    suggestedFileName: toPdfFileName(id),
    providerHint: 'openreview',
  };
}

function normalizeDirect(url: URL, originalUrl: string): NormalizedPdfUrl {
  const segments = url.pathname.split('/').filter(Boolean);
  const last = segments.length > 0 ? safeDecode(segments[segments.length - 1]!) : '';
  return {
    originalUrl,
    resolvedUrl: url.href,
    suggestedFileName: toPdfFileName(last),
    providerHint: 'direct',
  };
}

/**
 * Normalizes a user-supplied paper URL to a fetchable PDF URL.
 * Only `https:` is accepted, plus `http:` for loopback hosts (local dev servers).
 */
export function normalizePdfUrl(raw: string): NormalizedPdfUrl {
  const originalUrl = (raw ?? '').trim();
  if (!originalUrl) throw invalid('URL を入力してください。');

  let url: URL;
  try {
    url = new URL(originalUrl);
  } catch (err) {
    throw invalid('URL の形式が正しくありません。https:// から始まる URL を入力してください。', err);
  }

  const host = url.hostname.toLowerCase();
  if (url.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw invalid('安全のため http:// の URL は読み込めません。https:// から始まる URL を入力してください。');
    }
    return normalizeDirect(url, originalUrl);
  }
  if (url.protocol !== 'https:') {
    throw invalid('https:// から始まる URL を入力してください。');
  }

  if (ARXIV_HOSTS.has(host)) {
    const r = normalizeArxiv(url, originalUrl);
    if (r) return r;
  } else if (ACM_HOSTS.has(host)) {
    const r = normalizeAcm(url, originalUrl);
    if (r) return r;
  } else if (OPENREVIEW_HOSTS.has(host)) {
    const r = normalizeOpenReview(url, originalUrl);
    if (r) return r;
  }
  return normalizeDirect(url, originalUrl);
}

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const PDF_SIGNATURE_WINDOW = 1024;

/** True iff `%PDF-` starts within the first 1024 bytes (the full signature must fit in that window). */
export function isPdfBytes(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, PDF_SIGNATURE_WINDOW) - PDF_SIGNATURE.length;
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < PDF_SIGNATURE.length; j++) {
      if (bytes[i + j] !== PDF_SIGNATURE[j]) continue outer;
    }
    return true;
  }
  return false;
}

/** Extracts a clean `filename="....pdf"` from Content-Disposition, or null. */
function fileNameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  const m = /(?:^|;)\s*filename\s*=\s*"([^"]*)"/i.exec(header);
  if (!m) return null;
  const base = m[1]!.split(/[\\/]/).pop() ?? '';
  if (!/\.pdf$/i.test(base.trim())) return null;
  const stem = sanitizeStem(base.trim().replace(/(\.pdf)+$/i, ''));
  return stem ? `${stem}.pdf` : null;
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

function mapTransportError(err: unknown, resolvedUrl: string, signal?: AbortSignal): PdfUrlError {
  if (err instanceof PdfUrlError) return err;
  if (signal?.aborted || isAbortError(err)) {
    return new PdfUrlError('ABORTED', ABORTED_MESSAGE, { resolvedUrl, cause: err });
  }
  // TypeError is what fetch() throws for CORS blocks and network failures; anything else
  // at this layer is treated the same way so the user gets an actionable fallback.
  return new PdfUrlError('CORS_OR_NETWORK', CORS_MESSAGE, { resolvedUrl, cause: err });
}

/**
 * Fetches a PDF from a (normalized) URL in the browser and validates its bytes.
 * Throws `PdfUrlError` for every expected failure mode.
 */
export async function fetchPdfFromUrl(
  rawUrl: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<{ bytes: Uint8Array; fileName: string; originalUrl: string; resolvedUrl: string }> {
  const { originalUrl, resolvedUrl, suggestedFileName } = normalizePdfUrl(rawUrl);

  if (signal?.aborted) {
    throw new PdfUrlError('ABORTED', ABORTED_MESSAGE, { resolvedUrl, cause: signal.reason });
  }

  let res: Response;
  try {
    res = await fetchImpl(resolvedUrl, {
      mode: 'cors',
      signal,
      headers: { Accept: 'application/pdf,*/*;q=0.8' },
    });
  } catch (err) {
    throw mapTransportError(err, resolvedUrl, signal);
  }

  if (!res.ok) {
    throw new PdfUrlError(
      'HTTP_ERROR',
      `PDF を取得できませんでした（HTTP ${res.status}）。サイト側でアクセス保護がかかっている可能性があります。`,
      { resolvedUrl, status: res.status }
    );
  }

  const contentLength = res.headers.get('content-length');
  if (contentLength !== null) {
    const n = Number(contentLength.trim());
    if (Number.isFinite(n) && n > MAX_PDF_URL_BYTES) {
      throw new PdfUrlError('TOO_LARGE', TOO_LARGE_MESSAGE, { resolvedUrl });
    }
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    throw mapTransportError(err, resolvedUrl, signal);
  }

  if (signal?.aborted) {
    throw new PdfUrlError('ABORTED', ABORTED_MESSAGE, { resolvedUrl, cause: signal.reason });
  }
  if (bytes.byteLength > MAX_PDF_URL_BYTES) {
    throw new PdfUrlError('TOO_LARGE', TOO_LARGE_MESSAGE, { resolvedUrl });
  }
  if (!isPdfBytes(bytes)) {
    throw new PdfUrlError('NOT_PDF', NOT_PDF_MESSAGE, { resolvedUrl });
  }

  const fileName = fileNameFromContentDisposition(res.headers.get('content-disposition')) ?? suggestedFileName;
  return { bytes, fileName, originalUrl, resolvedUrl };
}
