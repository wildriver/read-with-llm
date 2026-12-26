/**
 * Pure URL helpers for the Read with LLM launcher extension.
 *
 * Zero dependencies so the same module can be loaded by the MV3 service
 * worker, the popup and Vitest. Paper URL rules mirror
 * `src/lib/pdf/urlLoader.ts` (normalizePdfUrl) in the web app.
 */

export const DEFAULT_TARGETS = Object.freeze([
  Object.freeze({
    id: 'github-pages',
    label: 'Web版 (GitHub Pages)',
    shortLabel: 'Web版',
    baseUrl: 'https://wildriver.github.io/read-with-llm/',
    description: 'インストール不要・ブラウザ単体 (WebLLM)',
  }),
  Object.freeze({
    id: 'local-dev',
    label: 'ローカル開発 (:5173)',
    shortLabel: 'ローカル :5173',
    baseUrl: 'http://127.0.0.1:5173/',
    description: 'LM Studio / Ollama 連携 (npm run dev)',
  }),
  Object.freeze({
    id: 'local-prod',
    label: 'ローカル本番 (:4173)',
    shortLabel: 'ローカル :4173',
    baseUrl: 'http://127.0.0.1:4173/',
    description: 'LM Studio / Ollama 連携 (npm start)',
  }),
]);

export const SAMPLE_PAPER_URL = 'https://arxiv.org/pdf/2507.18072';
export const SAMPLE_PAPER_LABEL = 'C-AAE (arXiv:2507.18072)';
export const STORAGE_KEY = 'readWithLlmLauncherSettings';
export const DEFAULT_SETTINGS = Object.freeze({ targetId: 'github-pages', customBaseUrl: '' });

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ARXIV_HOSTS = new Set(['arxiv.org', 'www.arxiv.org', 'export.arxiv.org']);
const OPENREVIEW_HOSTS = new Set(['openreview.net', 'www.openreview.net']);

/** New-style (2507.18072, optional vN) or old-style (cs/0601001, math.GT/0309136) arXiv id. */
const ARXIV_ID_RE = /^(?:\d{4}\.\d{4,5}|[a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;
/** DOI: 10.<registrant>/<suffix>; the suffix may contain dots and slashes. */
const DOI_RE = /^10\.\d{4,9}\/\S+$/;

/** Publishers whose pages usually block cross-origin PDF fetches. Hostnames are exact (lowercase). */
const PROTECTED_PUBLISHERS = [
  { hosts: new Set(['dl.acm.org']), provider: 'acm', providerLabel: 'ACM DL' },
  { hosts: new Set(['ieeexplore.ieee.org']), provider: 'ieee', providerLabel: 'IEEE Xplore' },
  { hosts: new Set(['link.springer.com']), provider: 'springer', providerLabel: 'Springer' },
  {
    hosts: new Set(['sciencedirect.com', 'www.sciencedirect.com']),
    provider: 'sciencedirect',
    providerLabel: 'ScienceDirect',
  },
  { hosts: new Set(['nature.com', 'www.nature.com']), provider: 'nature', providerLabel: 'Nature' },
];

const READY_BADGE = 'そのまま開けます';

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function tryParseUrl(raw) {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** True for https:, or http: on a loopback host. */
function isAllowedWebUrl(url) {
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}

/**
 * Validates the base URL of a Read with LLM deployment.
 * @param {unknown} rawUrl
 * @returns {{ ok: true, normalizedUrl: string } | { ok: false, error: string }}
 */
export function validateAppBaseUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return { ok: false, error: 'アプリの URL を入力してください。' };

  const url = tryParseUrl(trimmed);
  if (!url) {
    return { ok: false, error: 'URL の形式が正しくありません。https:// から始まる URL を入力してください。' };
  }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    return {
      ok: false,
      error: '安全のため http:// は localhost / 127.0.0.1 / [::1] のみ利用できます。https:// の URL を入力してください。',
    };
  }
  if (!isAllowedWebUrl(url)) {
    return { ok: false, error: 'https:// (またはローカルの http://) から始まる URL を入力してください。' };
  }

  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/') && !/\.html$/i.test(url.pathname)) {
    url.pathname = `${url.pathname}/`;
  }
  return { ok: true, normalizedUrl: url.toString() };
}

/**
 * Resolves the app base URL from (possibly partial) stored settings.
 * @param {{ targetId?: string, customBaseUrl?: string } | null | undefined} settings
 * @returns {string}
 */
export function resolveTargetBaseUrl(settings) {
  const fallback = DEFAULT_TARGETS[0].baseUrl;
  const targetId = settings?.targetId;
  if (targetId === 'custom') {
    const v = validateAppBaseUrl(settings?.customBaseUrl ?? '');
    return v.ok ? v.normalizedUrl : fallback;
  }
  const preset = DEFAULT_TARGETS.find((t) => t.id === targetId);
  return preset ? preset.baseUrl : fallback;
}

function result(originalUrl, fields) {
  return { originalUrl, ...fields };
}

function unsupported(originalUrl, message) {
  return result(originalUrl, {
    status: 'unsupported',
    resolvedPdfUrl: null,
    provider: 'none',
    providerLabel: '非対応',
    badgeText: '開けません',
    message,
    canOpenWithUrlParam: false,
  });
}

function ready(originalUrl, provider, providerLabel, resolvedPdfUrl, message) {
  return result(originalUrl, {
    status: 'ready',
    resolvedPdfUrl,
    provider,
    providerLabel,
    badgeText: READY_BADGE,
    message,
    canOpenWithUrlParam: true,
  });
}

function arxivPdfUrl(url) {
  const m = /^\/(abs|html|pdf)\/(.+)$/.exec(url.pathname);
  if (!m) return null;
  const id = m[2].replace(/\/+$/, '').replace(/(\.pdf)+$/i, '');
  return ARXIV_ID_RE.test(id) ? `https://arxiv.org/pdf/${id}` : null;
}

function openReviewPdfUrl(url) {
  const path = url.pathname.replace(/\/+$/, '');
  if (path !== '/forum' && path !== '/pdf') return null;
  const id = url.searchParams.get('id')?.trim();
  return id ? `https://openreview.net/pdf?id=${encodeURIComponent(id)}` : null;
}

function acmPdfUrl(url) {
  const m = /^\/doi\/(?:(?:abs|full|fullHtml|epdf|pdf)\/)?(.+)$/.exec(url.pathname);
  if (!m) return null;
  const doi = safeDecode(m[1].replace(/\/+$/, ''));
  if (!DOI_RE.test(doi)) return null;
  return `https://dl.acm.org/doi/pdf/${doi.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Classifies a paper / page URL and resolves the PDF URL to hand to the app.
 * @param {unknown} rawUrl
 */
export function classifyPaperUrl(rawUrl) {
  const originalUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!originalUrl) {
    return result(originalUrl, {
      status: 'empty',
      resolvedPdfUrl: null,
      provider: 'none',
      providerLabel: '未入力',
      badgeText: 'URL を入力',
      message: '論文ページや PDF の URL を入力してください（例: arXiv の abs / pdf ページ）。',
      canOpenWithUrlParam: false,
    });
  }

  const url = tryParseUrl(originalUrl);
  if (!url) {
    return unsupported(originalUrl, 'URL の形式が正しくありません。https:// から始まる URL を入力してください。');
  }

  const host = url.hostname.toLowerCase();
  if (url.protocol === 'http:') {
    if (!LOOPBACK_HOSTS.has(host)) {
      return unsupported(
        originalUrl,
        '安全のため http:// の URL は読み込めません。https:// 版の URL があればそちらを使ってください。'
      );
    }
  } else if (url.protocol !== 'https:') {
    return unsupported(
      originalUrl,
      `このページ（${url.protocol}）は Read with LLM で開けません。https:// の論文ページや PDF の URL を指定してください。`
    );
  }

  if (url.protocol === 'https:') {
    if (ARXIV_HOSTS.has(host)) {
      const pdf = arxivPdfUrl(url);
      if (pdf) return ready(originalUrl, 'arxiv', 'arXiv', pdf, 'arXiv の PDF をそのまま読み込めます。');
    } else if (OPENREVIEW_HOSTS.has(host)) {
      const pdf = openReviewPdfUrl(url);
      if (pdf) return ready(originalUrl, 'openreview', 'OpenReview', pdf, 'OpenReview の PDF をそのまま読み込めます。');
    }

    const publisher = PROTECTED_PUBLISHERS.find((p) => p.hosts.has(host));
    if (publisher) {
      const resolvedPdfUrl = (publisher.provider === 'acm' ? acmPdfUrl(url) : null) ?? url.href;
      return result(originalUrl, {
        status: 'protected',
        resolvedPdfUrl,
        provider: publisher.provider,
        providerLabel: publisher.providerLabel,
        badgeText: '保護サイト',
        message: `${publisher.providerLabel} は CORS やアクセス保護のため、アプリから PDF を直接取得できない場合があります。うまく開けないときは PDF を保存して左ペインにドロップするか、arXiv 版があればそちらを使ってください。`,
        canOpenWithUrlParam: true,
      });
    }
  }

  if (/\.pdf$/i.test(url.pathname)) {
    return ready(originalUrl, 'pdf', 'PDF', url.href, 'PDF の URL です。そのまま読み込めます。');
  }

  return result(originalUrl, {
    status: 'direct-candidate',
    resolvedPdfUrl: url.href,
    provider: 'web',
    providerLabel: 'Web ページ',
    badgeText: 'Web ページ',
    message:
      'PDF への直接リンクが最も確実です。HTML ページの場合は読み込みエラーになることがあるので、そのときは PDF の URL を指定するか PDF を保存してドロップしてください。',
    canOpenWithUrlParam: true,
  });
}

/**
 * Builds the URL that opens the app, with `?url=<resolved PDF URL>` when the paper URL is usable.
 * @param {string} appBaseUrl
 * @param {string} [rawPaperUrl]
 * @returns {string}
 */
export function buildLauncherUrl(appBaseUrl, rawPaperUrl) {
  const base = validateAppBaseUrl(appBaseUrl);
  if (!base.ok) throw new Error(base.error);
  if (!rawPaperUrl || !String(rawPaperUrl).trim()) return base.normalizedUrl;

  const classified = classifyPaperUrl(rawPaperUrl);
  if (!classified.canOpenWithUrlParam || !classified.resolvedPdfUrl) return base.normalizedUrl;

  const url = new URL(base.normalizedUrl);
  url.searchParams.set('url', classified.resolvedPdfUrl);
  return url.toString();
}
