import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildLauncherUrl,
  classifyPaperUrl,
  DEFAULT_SETTINGS,
  DEFAULT_TARGETS,
  resolveTargetBaseUrl,
  SAMPLE_PAPER_LABEL,
  SAMPLE_PAPER_URL,
  STORAGE_KEY,
  validateAppBaseUrl,
  type PaperUrlClassification,
} from '../extension/url-utils.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = resolve(ROOT, 'extension');
const GH = 'https://wildriver.github.io/read-with-llm/';

function normalized(raw: string): string {
  const r = validateAppBaseUrl(raw);
  if (!r.ok) throw new Error(`expected ok for ${raw}: ${r.error}`);
  return r.normalizedUrl;
}

function expectRejected(raw: unknown): void {
  const r = validateAppBaseUrl(raw);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toMatch(/\S/);
}

function expectUnsupported(c: PaperUrlClassification): void {
  expect(c.status).toBe('unsupported');
  expect(c.provider).toBe('none');
  expect(c.resolvedPdfUrl).toBeNull();
  expect(c.canOpenWithUrlParam).toBe(false);
  expect(c.message).toMatch(/\S/);
}

describe('constants', () => {
  it('exposes presets, sample paper and storage defaults', () => {
    expect(DEFAULT_TARGETS.map((t) => t.id)).toEqual(['github-pages', 'local-dev', 'local-prod']);
    expect(DEFAULT_TARGETS.map((t) => t.baseUrl)).toEqual([GH, 'http://127.0.0.1:5173/', 'http://127.0.0.1:4173/']);
    for (const t of DEFAULT_TARGETS) {
      expect(t.label).toMatch(/\S/);
      expect(t.shortLabel).toMatch(/\S/);
      expect(t.description).toMatch(/\S/);
      expect(validateAppBaseUrl(t.baseUrl)).toEqual({ ok: true, normalizedUrl: t.baseUrl });
    }
    expect(SAMPLE_PAPER_URL).toBe('https://arxiv.org/pdf/2507.18072');
    expect(SAMPLE_PAPER_LABEL).toBe('C-AAE (arXiv:2507.18072)');
    expect(STORAGE_KEY).toBe('readWithLlmLauncherSettings');
    expect(DEFAULT_SETTINGS).toEqual({ targetId: 'github-pages', customBaseUrl: '' });
    expect(classifyPaperUrl(SAMPLE_PAPER_URL).status).toBe('ready');
  });
});

describe('validateAppBaseUrl', () => {
  it('accepts GitHub Pages and custom https URLs', () => {
    expect(normalized(GH)).toBe(GH);
    expect(normalized('https://wildriver.github.io/read-with-llm')).toBe(GH);
    expect(normalized('  https://example.com  ')).toBe('https://example.com/');
    expect(normalized('https://reader.example.org/app')).toBe('https://reader.example.org/app/');
  });

  it('accepts http only for loopback hosts', () => {
    expect(normalized('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173/');
    expect(normalized('http://localhost:4173')).toBe('http://localhost:4173/');
    expect(normalized('http://[::1]:3000')).toBe('http://[::1]:3000/');
    expect(normalized('http://LOCALHOST:4173/app')).toBe('http://localhost:4173/app/');
  });

  it('adds a trailing slash unless the path is an .html file', () => {
    expect(normalized('https://example.com/read-with-llm')).toBe('https://example.com/read-with-llm/');
    expect(normalized('https://example.com/read-with-llm/')).toBe('https://example.com/read-with-llm/');
    expect(normalized('https://example.com/app/index.html')).toBe('https://example.com/app/index.html');
    expect(normalized('https://example.com/app/Index.HTML')).toBe('https://example.com/app/Index.HTML');
  });

  it('strips query and hash', () => {
    expect(normalized('https://example.com/app?url=https://x.test/a.pdf#frag')).toBe('https://example.com/app/');
    expect(normalized('http://127.0.0.1:5173/?foo=1#bar')).toBe('http://127.0.0.1:5173/');
    expect(normalized('https://example.com/index.html?x=1#y')).toBe('https://example.com/index.html');
  });

  it('rejects remote http, dangerous schemes, malformed and empty input', () => {
    expectRejected('http://example.com/');
    expectRejected('http://192.168.1.10:5173/');
    expectRejected('http://127.0.0.1.evil.com/');
    expectRejected('javascript:alert(1)');
    expectRejected('file:///Users/me/index.html');
    expectRejected('data:text/html,<script>alert(1)</script>');
    expectRejected('chrome://extensions');
    expectRejected('chrome-extension://abcdefghijklmnop/popup.html');
    expectRejected('ftp://example.com/');
    expectRejected('not a url');
    expectRejected('example.com');
    expectRejected('');
    expectRejected('   ');
    expectRejected(undefined);
    expectRejected(null);
  });
});

describe('resolveTargetBaseUrl', () => {
  it('returns the preset base URL for each preset', () => {
    expect(resolveTargetBaseUrl({ targetId: 'github-pages' })).toBe(GH);
    expect(resolveTargetBaseUrl({ targetId: 'local-dev' })).toBe('http://127.0.0.1:5173/');
    expect(resolveTargetBaseUrl({ targetId: 'local-prod' })).toBe('http://127.0.0.1:4173/');
    expect(resolveTargetBaseUrl({ targetId: 'local-dev', customBaseUrl: 'https://ignored.example/' })).toBe(
      'http://127.0.0.1:5173/'
    );
  });

  it('returns a normalized custom URL when valid', () => {
    expect(resolveTargetBaseUrl({ targetId: 'custom', customBaseUrl: 'https://my.example.com/rwl?x=1' })).toBe(
      'https://my.example.com/rwl/'
    );
    expect(resolveTargetBaseUrl({ targetId: 'custom', customBaseUrl: 'http://localhost:8080' })).toBe(
      'http://localhost:8080/'
    );
  });

  it('falls back to GitHub Pages for invalid custom, unknown id and missing settings', () => {
    expect(resolveTargetBaseUrl({ targetId: 'custom', customBaseUrl: 'http://evil.example.com/' })).toBe(GH);
    expect(resolveTargetBaseUrl({ targetId: 'custom', customBaseUrl: 'javascript:alert(1)' })).toBe(GH);
    expect(resolveTargetBaseUrl({ targetId: 'custom', customBaseUrl: '' })).toBe(GH);
    expect(resolveTargetBaseUrl({ targetId: 'custom' })).toBe(GH);
    expect(resolveTargetBaseUrl({ targetId: 'nope' })).toBe(GH);
    expect(resolveTargetBaseUrl({})).toBe(GH);
    expect(resolveTargetBaseUrl(undefined)).toBe(GH);
    expect(resolveTargetBaseUrl(null)).toBe(GH);
    expect(resolveTargetBaseUrl()).toBe(GH);
  });
});

describe('classifyPaperUrl', () => {
  describe('arXiv', () => {
    it.each([
      ['https://arxiv.org/abs/2507.18072', 'https://arxiv.org/pdf/2507.18072'],
      ['https://arxiv.org/html/2507.18072v1', 'https://arxiv.org/pdf/2507.18072v1'],
      ['https://arxiv.org/pdf/2507.18072', 'https://arxiv.org/pdf/2507.18072'],
      ['https://arxiv.org/pdf/2507.18072.pdf', 'https://arxiv.org/pdf/2507.18072'],
      ['https://arxiv.org/abs/2507.18072/', 'https://arxiv.org/pdf/2507.18072'],
      ['https://export.arxiv.org/abs/2507.18072', 'https://arxiv.org/pdf/2507.18072'],
      ['https://www.arxiv.org/abs/2507.18072', 'https://arxiv.org/pdf/2507.18072'],
      ['https://arxiv.org/abs/2507.18072v2', 'https://arxiv.org/pdf/2507.18072v2'],
      ['https://arxiv.org/abs/cs/0601001', 'https://arxiv.org/pdf/cs/0601001'],
      ['https://arxiv.org/abs/math.GT/0309136v1', 'https://arxiv.org/pdf/math.GT/0309136v1'],
      ['https://ARXIV.org/abs/2507.18072?context=cs#x', 'https://arxiv.org/pdf/2507.18072'],
    ])('%s → %s', (input, pdf) => {
      const c = classifyPaperUrl(input);
      expect(c).toMatchObject({
        status: 'ready',
        provider: 'arxiv',
        providerLabel: 'arXiv',
        badgeText: 'そのまま開けます',
        resolvedPdfUrl: pdf,
        canOpenWithUrlParam: true,
        originalUrl: input,
      });
    });

    it('does not treat look-alike hosts or non-paper arXiv pages as arXiv', () => {
      const evil = classifyPaperUrl('https://arxiv.org.evil.com/abs/2507.18072');
      expect(evil.provider).toBe('web');
      expect(evil.status).toBe('direct-candidate');
      expect(evil.resolvedPdfUrl).toBe('https://arxiv.org.evil.com/abs/2507.18072');

      expect(classifyPaperUrl('https://evilarxiv.org/abs/2507.18072').provider).toBe('web');
      expect(classifyPaperUrl('https://arxiv.org/list/cs.CL/recent').provider).toBe('web');
      expect(classifyPaperUrl('https://arxiv.org/abs/not-an-id').provider).toBe('web');
    });

    it('trims surrounding whitespace into originalUrl', () => {
      expect(classifyPaperUrl('  https://arxiv.org/abs/2507.18072 \n').originalUrl).toBe(
        'https://arxiv.org/abs/2507.18072'
      );
    });
  });

  describe('OpenReview', () => {
    it.each([
      ['https://openreview.net/forum?id=abc123XYZ', 'https://openreview.net/pdf?id=abc123XYZ'],
      ['https://openreview.net/pdf?id=abc123XYZ', 'https://openreview.net/pdf?id=abc123XYZ'],
      ['https://www.openreview.net/forum/?id=a%2Bb&noteId=zzz', 'https://openreview.net/pdf?id=a%2Bb'],
    ])('%s → %s', (input, pdf) => {
      expect(classifyPaperUrl(input)).toMatchObject({
        status: 'ready',
        provider: 'openreview',
        providerLabel: 'OpenReview',
        badgeText: 'そのまま開けます',
        resolvedPdfUrl: pdf,
        canOpenWithUrlParam: true,
      });
    });

    it('treats pages without an id as plain web pages', () => {
      const c = classifyPaperUrl('https://openreview.net/forum');
      expect(c.provider).toBe('web');
      expect(c.status).toBe('direct-candidate');
      expect(classifyPaperUrl('https://openreview.net/forum?id=%20').provider).toBe('web');
      expect(classifyPaperUrl('https://openreview.net/group?id=ICLR.cc/2025').provider).toBe('web');
    });
  });

  describe('protected publishers', () => {
    const protectedBase = { status: 'protected', badgeText: '保護サイト', canOpenWithUrlParam: true } as const;

    it.each([
      'https://dl.acm.org/doi/10.1145/3793553',
      'https://dl.acm.org/doi/abs/10.1145/3793553',
      'https://dl.acm.org/doi/pdf/10.1145/3793553',
      'https://dl.acm.org/doi/full/10.1145/3793553',
      'https://dl.acm.org/doi/epdf/10.1145/3793553',
      'https://dl.acm.org/doi/fullHtml/10.1145/3793553/',
    ])('normalizes ACM DL DOI page %s to the PDF URL', (input) => {
      const c = classifyPaperUrl(input);
      expect(c).toMatchObject({
        ...protectedBase,
        provider: 'acm',
        providerLabel: 'ACM DL',
        resolvedPdfUrl: 'https://dl.acm.org/doi/pdf/10.1145/3793553',
      });
      expect(c.message).toMatch(/CORS|アクセス保護/);
      expect(c.message).toMatch(/ドロップ/);
      expect(c.message).toMatch(/arXiv/);
    });

    it('keeps the original ACM URL for non-DOI paths', () => {
      const href = 'https://dl.acm.org/profile/81100000000';
      expect(classifyPaperUrl(href)).toMatchObject({
        ...protectedBase,
        provider: 'acm',
        resolvedPdfUrl: href,
      });
      expect(classifyPaperUrl('https://dl.acm.org/doi/abs/not-a-doi').resolvedPdfUrl).toBe(
        'https://dl.acm.org/doi/abs/not-a-doi'
      );
    });

    it.each([
      ['https://ieeexplore.ieee.org/document/1234567', 'ieee', 'IEEE Xplore'],
      ['https://link.springer.com/article/10.1007/s00000-025-00000-0', 'springer', 'Springer'],
      ['https://www.sciencedirect.com/science/article/pii/S0000000000000000', 'sciencedirect', 'ScienceDirect'],
      ['https://sciencedirect.com/science/article/pii/S0000000000000000', 'sciencedirect', 'ScienceDirect'],
      ['https://www.nature.com/articles/s41586-025-00000-0', 'nature', 'Nature'],
      ['https://nature.com/articles/s41586-025-00000-0.pdf', 'nature', 'Nature'],
    ])('%s → %s', (input, provider, providerLabel) => {
      expect(classifyPaperUrl(input)).toMatchObject({
        ...protectedBase,
        provider,
        providerLabel,
        resolvedPdfUrl: new URL(input).href,
      });
    });

    it('matches publisher hosts exactly', () => {
      expect(classifyPaperUrl('https://dl.acm.org.evil.com/doi/10.1145/3793553').provider).toBe('web');
      expect(classifyPaperUrl('https://fake-nature.com/articles/x').provider).toBe('web');
    });
  });

  describe('generic URLs', () => {
    it('treats direct .pdf links as ready', () => {
      const href = 'https://example.com/papers/Paper.PDF?download=1';
      expect(classifyPaperUrl(href)).toMatchObject({
        status: 'ready',
        provider: 'pdf',
        providerLabel: 'PDF',
        badgeText: 'そのまま開けます',
        resolvedPdfUrl: href,
        canOpenWithUrlParam: true,
      });
      expect(classifyPaperUrl('http://127.0.0.1:8000/files/a.pdf')).toMatchObject({
        status: 'ready',
        provider: 'pdf',
        resolvedPdfUrl: 'http://127.0.0.1:8000/files/a.pdf',
      });
    });

    it('treats other https pages as direct candidates', () => {
      const c = classifyPaperUrl('https://example.com/blog/post');
      expect(c).toMatchObject({
        status: 'direct-candidate',
        provider: 'web',
        providerLabel: 'Web ページ',
        badgeText: 'Web ページ',
        resolvedPdfUrl: 'https://example.com/blog/post',
        canOpenWithUrlParam: true,
      });
      expect(c.message).toMatch(/PDF/);
      expect(classifyPaperUrl('http://localhost:5173/').status).toBe('direct-candidate');
    });

    it.each([
      'chrome://extensions',
      'chrome-extension://abcdefghijklmnop/popup.html',
      'edge://settings',
      'about:blank',
      'file:///Users/me/paper.pdf',
      'javascript:alert(1)',
      'data:application/pdf;base64,JVBERi0=',
      'not a url',
      'arxiv.org/abs/2507.18072',
    ])('rejects unsupported %s', (input) => {
      const c = classifyPaperUrl(input);
      expectUnsupported(c);
      expect(c.message).not.toMatch(/http:\/\/ の URL/);
    });

    it('explains remote http:// separately', () => {
      const c = classifyPaperUrl('http://example.com/paper.pdf');
      expectUnsupported(c);
      expect(c.message).toMatch(/http:\/\//);
      expect(c.message).not.toBe(classifyPaperUrl('file:///x.pdf').message);
      expectUnsupported(classifyPaperUrl('http://arxiv.org/abs/2507.18072'));
    });

    it.each(['', '   ', '\n\t'])('reports empty input %j', (input) => {
      expect(classifyPaperUrl(input)).toMatchObject({
        status: 'empty',
        provider: 'none',
        providerLabel: '未入力',
        badgeText: 'URL を入力',
        resolvedPdfUrl: null,
        canOpenWithUrlParam: false,
        originalUrl: '',
      });
      expect(classifyPaperUrl(input).message).toMatch(/\S/);
    });
  });
});

describe('buildLauncherUrl', () => {
  it('opens GitHub Pages with the normalized arXiv PDF URL', () => {
    const out = buildLauncherUrl(GH, 'https://arxiv.org/abs/2507.18072');
    expect(out).toBe(`${GH}?url=${encodeURIComponent('https://arxiv.org/pdf/2507.18072')}`);
    expect(new URL(out).searchParams.get('url')).toBe('https://arxiv.org/pdf/2507.18072');
  });

  it('opens local :5173 with the OpenReview PDF URL', () => {
    const out = buildLauncherUrl('http://127.0.0.1:5173', 'https://openreview.net/forum?id=abc123');
    const url = new URL(out);
    expect(url.origin + url.pathname).toBe('http://127.0.0.1:5173/');
    expect(url.searchParams.get('url')).toBe('https://openreview.net/pdf?id=abc123');
  });

  it('passes protected and generic URLs through as ?url=', () => {
    expect(new URL(buildLauncherUrl(GH, 'https://dl.acm.org/doi/10.1145/3793553')).searchParams.get('url')).toBe(
      'https://dl.acm.org/doi/pdf/10.1145/3793553'
    );
    expect(new URL(buildLauncherUrl(GH, 'https://example.com/page')).searchParams.get('url')).toBe(
      'https://example.com/page'
    );
  });

  it('drops any query/hash from the app base before adding ?url=', () => {
    const out = buildLauncherUrl('https://example.com/app/index.html?url=old#x', SAMPLE_PAPER_URL);
    expect(out).toBe(`https://example.com/app/index.html?url=${encodeURIComponent(SAMPLE_PAPER_URL)}`);
  });

  it('returns the bare base URL for empty or unsupported paper URLs', () => {
    expect(buildLauncherUrl(GH)).toBe(GH);
    expect(buildLauncherUrl(GH, '')).toBe(GH);
    expect(buildLauncherUrl(GH, '   ')).toBe(GH);
    expect(buildLauncherUrl(GH, null)).toBe(GH);
    expect(buildLauncherUrl(GH, 'chrome://extensions')).toBe(GH);
    expect(buildLauncherUrl(GH, 'javascript:alert(1)')).toBe(GH);
    expect(buildLauncherUrl(GH, 'http://example.com/a.pdf')).toBe(GH);
    expect(buildLauncherUrl('http://localhost:4173', 'file:///x.pdf')).toBe('http://localhost:4173/');
  });

  it('throws for an invalid app base URL', () => {
    expect(() => buildLauncherUrl('http://example.com/', SAMPLE_PAPER_URL)).toThrow(Error);
    expect(() => buildLauncherUrl('javascript:alert(1)', SAMPLE_PAPER_URL)).toThrow(Error);
    expect(() => buildLauncherUrl('', SAMPLE_PAPER_URL)).toThrow(Error);
  });
});

interface Manifest {
  manifest_version: number;
  name: string;
  version: string;
  description: string;
  permissions?: string[];
  host_permissions?: string[];
  icons: Record<string, string>;
  action: { default_popup: string; default_title: string; default_icon: Record<string, string> };
  background: { service_worker: string; type?: string };
  commands?: Record<string, { suggested_key?: { default?: string }; description?: string }>;
}

function pngSize(path: string): { width: number; height: number } {
  const buf = readFileSync(path);
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  expect(buf.length).toBeGreaterThan(24);
  expect([...buf.subarray(0, 8)]).toEqual(sig);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('extension manifest & assets', () => {
  const manifest = JSON.parse(readFileSync(resolve(EXT_DIR, 'manifest.json'), 'utf8')) as Manifest;

  it('is a minimal-permission MV3 manifest', () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('Read with LLM Launcher');
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.description).toMatch(/\S/);
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['activeTab', 'contextMenus', 'storage']);
    expect(manifest).not.toHaveProperty('host_permissions');
    expect(JSON.stringify(manifest)).not.toContain('<all_urls>');
    expect(manifest.background).toEqual({ service_worker: 'background.js', type: 'module' });
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.action.default_title).toMatch(/\S/);
    expect(manifest.commands?._execute_action?.suggested_key?.default).toBe('Alt+Shift+R');
  });

  it('references files that exist on disk', () => {
    expect(existsSync(resolve(EXT_DIR, manifest.background.service_worker))).toBe(true);
    expect(existsSync(resolve(EXT_DIR, 'url-utils.js'))).toBe(true);
    expect(existsSync(resolve(EXT_DIR, manifest.action.default_popup))).toBe(true);
  });

  it.each([16, 32, 48, 128])('ships a %ipx PNG icon with matching IHDR dimensions', (size) => {
    const rel = `icons/icon-${size}.png`;
    expect(manifest.icons[String(size)]).toBe(rel);
    expect(manifest.action.default_icon[String(size)]).toBe(rel);
    const path = resolve(EXT_DIR, rel);
    expect(existsSync(path)).toBe(true);
    expect(pngSize(path)).toEqual({ width: size, height: size });
  });

  it('has a 128x128 PNG favicon for the web app', () => {
    const path = resolve(ROOT, 'public/favicon.png');
    expect(existsSync(path)).toBe(true);
    expect(pngSize(path)).toEqual({ width: 128, height: 128 });
  });

  it('background worker wires both context menus through url-utils', () => {
    const src = readFileSync(resolve(EXT_DIR, 'background.js'), 'utf8');
    expect(src).toContain("from './url-utils.js'");
    expect(src).toContain('open-link-in-read-with-llm');
    expect(src).toContain('open-page-in-read-with-llm');
    expect(src).toContain('chrome.tabs.create');
  });
});
