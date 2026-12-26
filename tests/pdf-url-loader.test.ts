import { describe, expect, it, vi } from 'vitest';
import {
  fetchPdfFromUrl,
  isPdfBytes,
  MAX_PDF_URL_BYTES,
  normalizePdfUrl,
  PdfUrlError,
  SAMPLE_PAPER,
  type PdfUrlErrorCode,
} from '../src/lib/pdf/urlLoader';

const enc = new TextEncoder();

function pdfBytes(prefix = '') {
  return enc.encode(`${prefix}%PDF-1.7\n1 0 obj\n<< >>\nendobj\n%%EOF\n`);
}

function expectPdfUrlError(fn: () => unknown, code: PdfUrlErrorCode): PdfUrlError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PdfUrlError);
    expect((err as PdfUrlError).code).toBe(code);
    return err as PdfUrlError;
  }
  throw new Error(`expected PdfUrlError(${code})`);
}

async function expectRejectCode(p: Promise<unknown>, code: PdfUrlErrorCode): Promise<PdfUrlError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(PdfUrlError);
    expect((err as PdfUrlError).code).toBe(code);
    return err as PdfUrlError;
  }
  throw new Error(`expected rejection with PdfUrlError(${code})`);
}

function abortError(): Error {
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

describe('normalizePdfUrl: arXiv', () => {
  it.each([
    ['https://arxiv.org/abs/2507.18072', 'https://arxiv.org/pdf/2507.18072', '2507.18072.pdf'],
    ['https://arxiv.org/html/2507.18072', 'https://arxiv.org/pdf/2507.18072', '2507.18072.pdf'],
    ['https://arxiv.org/html/2507.18072v1/', 'https://arxiv.org/pdf/2507.18072v1', '2507.18072v1.pdf'],
    ['https://arxiv.org/pdf/2507.18072', 'https://arxiv.org/pdf/2507.18072', '2507.18072.pdf'],
    ['https://arxiv.org/pdf/2507.18072.pdf', 'https://arxiv.org/pdf/2507.18072', '2507.18072.pdf'],
    ['https://arxiv.org/pdf/2507.18072v2.PDF', 'https://arxiv.org/pdf/2507.18072v2', '2507.18072v2.pdf'],
    ['https://arxiv.org/abs/2507.18072v1', 'https://arxiv.org/pdf/2507.18072v1', '2507.18072v1.pdf'],
    ['https://arxiv.org/abs/cs/0601001', 'https://arxiv.org/pdf/cs/0601001', 'cs_0601001.pdf'],
    ['https://arxiv.org/pdf/cs/0601001v2.pdf', 'https://arxiv.org/pdf/cs/0601001v2', 'cs_0601001v2.pdf'],
    ['https://arxiv.org/abs/math.GT/0309136', 'https://arxiv.org/pdf/math.GT/0309136', 'math.GT_0309136.pdf'],
    ['https://export.arxiv.org/abs/2507.18072', 'https://arxiv.org/pdf/2507.18072', '2507.18072.pdf'],
    ['https://www.arxiv.org/abs/1706.03762?context=cs#top', 'https://arxiv.org/pdf/1706.03762', '1706.03762.pdf'],
  ])('%s', (input, resolvedUrl, suggestedFileName) => {
    expect(normalizePdfUrl(input)).toEqual({
      originalUrl: input,
      resolvedUrl,
      suggestedFileName,
      providerHint: 'arxiv',
    });
  });

  it('trims surrounding whitespace and keeps the trimmed original', () => {
    const r = normalizePdfUrl('  https://arxiv.org/abs/2507.18072 \n');
    expect(r.originalUrl).toBe('https://arxiv.org/abs/2507.18072');
    expect(r.resolvedUrl).toBe('https://arxiv.org/pdf/2507.18072');
  });

  it('normalizes the bundled sample paper', () => {
    expect(normalizePdfUrl(SAMPLE_PAPER.pdfUrl).resolvedUrl).toBe(SAMPLE_PAPER.pdfUrl);
    expect(normalizePdfUrl(SAMPLE_PAPER.landingUrl).resolvedUrl).toBe('https://dl.acm.org/doi/pdf/10.1145/3793553');
  });

  it('falls back to direct for non-paper arXiv paths and look-alike hosts', () => {
    expect(normalizePdfUrl('https://arxiv.org/list/cs.HC/recent').providerHint).toBe('direct');
    const evil = normalizePdfUrl('https://arxiv.org.evil.com/abs/2507.18072');
    expect(evil.providerHint).toBe('direct');
    expect(evil.resolvedUrl).toBe('https://arxiv.org.evil.com/abs/2507.18072');
    expect(evil.suggestedFileName).toBe('2507.18072.pdf');
  });
});

describe('normalizePdfUrl: ACM DL', () => {
  it.each([
    ['https://dl.acm.org/doi/10.1145/3793553', '10.1145/3793553'],
    ['https://dl.acm.org/doi/abs/10.1145/3793553', '10.1145/3793553'],
    ['https://dl.acm.org/doi/fullHtml/10.1145/3793553', '10.1145/3793553'],
    ['https://dl.acm.org/doi/epdf/10.1145/3793553', '10.1145/3793553'],
    ['https://dl.acm.org/doi/pdf/10.1145/3793553', '10.1145/3793553'],
    ['https://dl.acm.org/doi/10.1145/3586183.3606763?casa_token=abc', '10.1145/3586183.3606763'],
  ])('%s', (input, doi) => {
    expect(normalizePdfUrl(input)).toEqual({
      originalUrl: input,
      resolvedUrl: `https://dl.acm.org/doi/pdf/${doi}`,
      suggestedFileName: `${doi.replace('/', '_')}.pdf`,
      providerHint: 'acm',
    });
  });

  it('falls back to direct for non-DOI ACM pages', () => {
    expect(normalizePdfUrl('https://dl.acm.org/profile/123').providerHint).toBe('direct');
  });
});

describe('normalizePdfUrl: OpenReview', () => {
  it.each([
    ['https://openreview.net/forum?id=AbC-12_x', 'AbC-12_x'],
    ['https://openreview.net/pdf?id=AbC-12_x', 'AbC-12_x'],
    ['https://openreview.net/forum?id=XyZ123&noteId=foo', 'XyZ123'],
    ['https://openreview.net/forum?id=_AbC123', '_AbC123'],
  ])('%s', (input, id) => {
    expect(normalizePdfUrl(input)).toEqual({
      originalUrl: input,
      resolvedUrl: `https://openreview.net/pdf?id=${id}`,
      suggestedFileName: `${id}.pdf`,
      providerHint: 'openreview',
    });
  });

  it('falls back to direct when the id is missing', () => {
    expect(normalizePdfUrl('https://openreview.net/forum').providerHint).toBe('direct');
  });
});

describe('normalizePdfUrl: direct URLs and file names', () => {
  it('keeps a direct HTTPS URL and derives the file name from the last segment', () => {
    expect(normalizePdfUrl('https://example.com/papers/my-paper.pdf?dl=1')).toEqual({
      originalUrl: 'https://example.com/papers/my-paper.pdf?dl=1',
      resolvedUrl: 'https://example.com/papers/my-paper.pdf?dl=1',
      suggestedFileName: 'my-paper.pdf',
      providerHint: 'direct',
    });
  });

  it.each([
    ['https://example.com/', 'paper.pdf'],
    ['https://example.com', 'paper.pdf'],
    ['https://example.com/download', 'download.pdf'],
    ['https://example.com/a/Paper.PDF', 'Paper.pdf'],
    ['https://example.com/a/x.pdf.pdf', 'x.pdf'],
    ['https://example.com/a/%E8%AB%96%E6%96%87%201.pdf', '論文 1.pdf'],
    ['https://example.com/a/..%2F..%2Fetc%2Fpasswd', 'etc_passwd.pdf'],
    ['https://example.com/a/bad%3Cname%3E%7C%3F.pdf', 'bad_name_.pdf'],
    ['https://example.com/a/%E0%A4%A.pdf', '%E0%A4%A.pdf'],
    ['https://example.com/a/.hidden.pdf', 'hidden.pdf'],
    ['https://example.com/a/....pdf', 'paper.pdf'],
  ])('%s -> %s', (input, name) => {
    const r = normalizePdfUrl(input);
    expect(r.providerHint).toBe('direct');
    expect(r.suggestedFileName).toBe(name);
  });

  it('caps very long file names', () => {
    const r = normalizePdfUrl(`https://example.com/${'a'.repeat(400)}.pdf`);
    expect(r.suggestedFileName.length).toBeLessThanOrEqual(160);
    expect(r.suggestedFileName.endsWith('.pdf')).toBe(true);
  });
});

describe('normalizePdfUrl: rejected and loopback URLs', () => {
  it.each([
    '',
    '   ',
    'not a url',
    'arxiv.org/abs/2507.18072',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:application/pdf;base64,JVBERi0=',
    'ftp://example.com/paper.pdf',
    'http://example.com/paper.pdf',
    'http://arxiv.org/abs/2507.18072',
    'http://dl.acm.org/doi/10.1145/3793553',
    'http://openreview.net/forum?id=abc',
    'http://192.168.0.10/paper.pdf',
  ])('rejects %j', (input) => {
    const err = expectPdfUrlError(() => normalizePdfUrl(input), 'INVALID_URL');
    expect(err.message.length).toBeGreaterThan(0);
  });

  it('asks for https:// on plain http', () => {
    expect(expectPdfUrlError(() => normalizePdfUrl('http://arxiv.org/abs/2507.18072'), 'INVALID_URL').message).toContain('https://');
  });

  it.each([
    ['http://127.0.0.1:5173/sample.pdf', 'sample.pdf'],
    ['http://localhost/files/test.pdf', 'test.pdf'],
    ['http://[::1]:8080/doc', 'doc.pdf'],
  ])('accepts loopback %s', (input, name) => {
    const r = normalizePdfUrl(input);
    expect(r.resolvedUrl).toBe(new URL(input).href);
    expect(r.suggestedFileName).toBe(name);
    expect(r.providerHint).toBe('direct');
  });
});

describe('isPdfBytes', () => {
  it('detects the signature at offset 0', () => {
    expect(isPdfBytes(pdfBytes())).toBe(true);
  });

  it('detects the signature after leading garbage within 1024 bytes', () => {
    expect(isPdfBytes(pdfBytes('\n\r garbage '))).toBe(true);
    const b = new Uint8Array(2048);
    b.set(enc.encode('%PDF-'), 1019); // last offset where all 5 bytes fit in the window
    expect(isPdfBytes(b)).toBe(true);
  });

  it('ignores a signature beyond the first 1024 bytes', () => {
    const b = new Uint8Array(2048);
    b.set(enc.encode('%PDF-'), 1020);
    expect(isPdfBytes(b)).toBe(false);
    const c = new Uint8Array(4096);
    c.set(enc.encode('%PDF-1.4'), 2000);
    expect(isPdfBytes(c)).toBe(false);
  });

  it('rejects HTML, short and empty arrays', () => {
    expect(isPdfBytes(enc.encode('<!DOCTYPE html><html><body>Just a moment...</body></html>'))).toBe(false);
    expect(isPdfBytes(enc.encode('%PDF'))).toBe(false);
    expect(isPdfBytes(new Uint8Array(0))).toBe(false);
    expect(isPdfBytes(enc.encode('%PDF-'))).toBe(true);
  });
});

describe('fetchPdfFromUrl', () => {
  it('fetches the normalized URL with CORS and returns the bytes', async () => {
    const body = pdfBytes();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(body, { status: 200, headers: { 'content-type': 'application/pdf' } }));
    const controller = new AbortController();

    const r = await fetchPdfFromUrl('https://arxiv.org/abs/2507.18072v1', controller.signal, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith('https://arxiv.org/pdf/2507.18072v1', {
      mode: 'cors',
      signal: controller.signal,
      headers: { Accept: 'application/pdf,*/*;q=0.8' },
    });
    expect(r.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(r.bytes)).toEqual(Array.from(body));
    expect(r.fileName).toBe('2507.18072v1.pdf');
    expect(r.originalUrl).toBe('https://arxiv.org/abs/2507.18072v1');
    expect(r.resolvedUrl).toBe('https://arxiv.org/pdf/2507.18072v1');
  });

  it('prefers a clean Content-Disposition filename', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(pdfBytes(), { headers: { 'content-disposition': 'attachment; filename="C-AAE paper.pdf"' } })
    );
    const r = await fetchPdfFromUrl('https://example.com/download?id=1', undefined, fetchImpl);
    expect(r.fileName).toBe('C-AAE paper.pdf');
  });

  it('sanitizes path components in Content-Disposition', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(pdfBytes(), { headers: { 'content-disposition': 'attachment; filename="../../evil\\name.pdf"' } })
    );
    const r = await fetchPdfFromUrl('https://example.com/x.pdf', undefined, fetchImpl);
    expect(r.fileName).toBe('name.pdf');
  });

  it.each([
    'attachment; filename="report.html"',
    'attachment; filename*=UTF-8\'\'%E8%AB%96%E6%96%87.pdf',
    'inline',
    'attachment; filename=".pdf"',
  ])('ignores unusable Content-Disposition %j', async (cd) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(pdfBytes(), { headers: { 'content-disposition': cd } }));
    const r = await fetchPdfFromUrl('https://example.com/files/original.pdf', undefined, fetchImpl);
    expect(r.fileName).toBe('original.pdf');
  });

  it('maps a CORS / network TypeError to CORS_OR_NETWORK with resolvedUrl', async () => {
    const cause = new TypeError('Failed to fetch');
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw cause;
    });
    const err = await expectRejectCode(fetchPdfFromUrl('https://dl.acm.org/doi/10.1145/3793553', undefined, fetchImpl), 'CORS_OR_NETWORK');
    expect(err.resolvedUrl).toBe('https://dl.acm.org/doi/pdf/10.1145/3793553');
    expect(err.cause).toBe(cause);
    expect(err.message).toContain('CORS');
  });

  it('maps a TypeError while reading the body to CORS_OR_NETWORK', async () => {
    const res = new Response(pdfBytes());
    vi.spyOn(res, 'arrayBuffer').mockRejectedValue(new TypeError('network error'));
    const fetchImpl = vi.fn<typeof fetch>(async () => res);
    await expectRejectCode(fetchPdfFromUrl('https://example.com/a.pdf', undefined, fetchImpl), 'CORS_OR_NETWORK');
  });

  it('maps HTTP 403 to HTTP_ERROR with status', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('Forbidden', { status: 403 }));
    const err = await expectRejectCode(fetchPdfFromUrl('https://example.com/a.pdf', undefined, fetchImpl), 'HTTP_ERROR');
    expect(err.status).toBe(403);
    expect(err.resolvedUrl).toBe('https://example.com/a.pdf');
    expect(err.message).toContain('HTTP 403');
  });

  it('maps an HTML 200 challenge page to NOT_PDF', async () => {
    const html = '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>challenge</body></html>';
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }));
    const err = await expectRejectCode(fetchPdfFromUrl('https://dl.acm.org/doi/pdf/10.1145/3793553', undefined, fetchImpl), 'NOT_PDF');
    expect(err.resolvedUrl).toBe('https://dl.acm.org/doi/pdf/10.1145/3793553');
  });

  it('rejects an oversized Content-Length before reading the body', async () => {
    const res = new Response(pdfBytes(), { headers: { 'content-length': String(MAX_PDF_URL_BYTES + 1) } });
    const spy = vi.spyOn(res, 'arrayBuffer');
    const fetchImpl = vi.fn<typeof fetch>(async () => res);
    const err = await expectRejectCode(fetchPdfFromUrl('https://example.com/big.pdf', undefined, fetchImpl), 'TOO_LARGE');
    expect(err.resolvedUrl).toBe('https://example.com/big.pdf');
    expect(spy).not.toHaveBeenCalled();
  });

  it('accepts a Content-Length exactly at the limit header-wise', async () => {
    const res = new Response(pdfBytes(), { headers: { 'content-length': String(MAX_PDF_URL_BYTES) } });
    const fetchImpl = vi.fn<typeof fetch>(async () => res);
    const r = await fetchPdfFromUrl('https://example.com/ok.pdf', undefined, fetchImpl);
    expect(r.fileName).toBe('ok.pdf');
  });

  it('rejects an oversized body without Content-Length', async () => {
    const res = new Response(null, { status: 200 });
    vi.spyOn(res, 'arrayBuffer').mockResolvedValue(new ArrayBuffer(MAX_PDF_URL_BYTES + 1));
    const fetchImpl = vi.fn<typeof fetch>(async () => res);
    await expectRejectCode(fetchPdfFromUrl('https://example.com/big.pdf', undefined, fetchImpl), 'TOO_LARGE');
  });

  it('maps AbortError from fetch to ABORTED', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw abortError();
    });
    const err = await expectRejectCode(fetchPdfFromUrl('https://arxiv.org/abs/2507.18072', undefined, fetchImpl), 'ABORTED');
    expect(err.resolvedUrl).toBe('https://arxiv.org/pdf/2507.18072');
    expect(err.message).toBe('PDF の読み込みを中断しました。');
  });

  it('maps an abort with a custom reason to ABORTED', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      controller.abort(new Error('user cancelled'));
      throw controller.signal.reason;
    });
    await expectRejectCode(fetchPdfFromUrl('https://example.com/a.pdf', controller.signal, fetchImpl), 'ABORTED');
  });

  it('maps an abort during the body read to ABORTED', async () => {
    const res = new Response(pdfBytes());
    vi.spyOn(res, 'arrayBuffer').mockRejectedValue(abortError());
    const fetchImpl = vi.fn<typeof fetch>(async () => res);
    await expectRejectCode(fetchPdfFromUrl('https://example.com/a.pdf', undefined, fetchImpl), 'ABORTED');
  });

  it('does not call fetch when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(pdfBytes()));
    await expectRejectCode(fetchPdfFromUrl('https://example.com/a.pdf', controller.signal, fetchImpl), 'ABORTED');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('throws INVALID_URL without fetching for rejected URLs', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(pdfBytes()));
    await expect(fetchPdfFromUrl('javascript:alert(1)', undefined, fetchImpl)).rejects.toMatchObject({ code: 'INVALID_URL' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('PdfUrlError', () => {
  it('carries code, resolvedUrl, status and cause', () => {
    const cause = new Error('x');
    const e = new PdfUrlError('HTTP_ERROR', 'msg', { resolvedUrl: 'https://a/b.pdf', status: 404, cause });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('PdfUrlError');
    expect(e.code).toBe('HTTP_ERROR');
    expect(e.resolvedUrl).toBe('https://a/b.pdf');
    expect(e.status).toBe(404);
    expect(e.cause).toBe(cause);
    expect(e.message).toBe('msg');
  });
});
