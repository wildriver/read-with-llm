/** Type declarations for `extension/url-utils.js` (plain ES module used by the MV3 extension). */

export type LauncherTargetId = 'github-pages' | 'local-dev' | 'local-prod';

export interface LauncherTarget {
  readonly id: LauncherTargetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly baseUrl: string;
  readonly description: string;
}

export interface LauncherSettings {
  targetId: LauncherTargetId | 'custom' | (string & {});
  customBaseUrl: string;
}

export type AppBaseUrlValidation = { ok: true; normalizedUrl: string } | { ok: false; error: string };

export type PaperUrlStatus = 'ready' | 'protected' | 'direct-candidate' | 'unsupported' | 'empty';

export type PaperUrlProvider =
  | 'arxiv'
  | 'openreview'
  | 'acm'
  | 'ieee'
  | 'springer'
  | 'sciencedirect'
  | 'nature'
  | 'pdf'
  | 'web'
  | 'none';

export interface PaperUrlClassification {
  status: PaperUrlStatus;
  /** Trimmed input. */
  originalUrl: string;
  resolvedPdfUrl: string | null;
  provider: PaperUrlProvider;
  providerLabel: string;
  badgeText: string;
  message: string;
  canOpenWithUrlParam: boolean;
}

export declare const DEFAULT_TARGETS: readonly LauncherTarget[];
export declare const SAMPLE_PAPER_URL: 'https://arxiv.org/pdf/2507.18072';
export declare const SAMPLE_PAPER_LABEL: 'C-AAE (arXiv:2507.18072)';
export declare const STORAGE_KEY: 'readWithLlmLauncherSettings';
export declare const DEFAULT_SETTINGS: Readonly<LauncherSettings>;

export declare function validateAppBaseUrl(rawUrl: unknown): AppBaseUrlValidation;
export declare function resolveTargetBaseUrl(settings?: Partial<LauncherSettings> | null): string;
export declare function classifyPaperUrl(rawUrl: unknown): PaperUrlClassification;
/** @throws {Error} when `appBaseUrl` is not a valid app base URL. */
export declare function buildLauncherUrl(appBaseUrl: string, rawPaperUrl?: string | null): string;
