/**
 * Shared contract between Backend/RAG/LLM/Storage (Worker A)
 * and PDF Reader/Hooks/UI (Worker B).
 *
 * Keep this file free of React, DOM, and PDF.js imports so both browser
 * and Node server bundles share the exact same types.
 */

/** Unrotated PDF user-space bounding box: [xMin, yMin, xMax, yMax]. */
export type PdfRect = readonly [
  xMin: number,
  yMin: number,
  xMax: number,
  yMax: number,
];

/** Location inside a PDF page (1-based page number, unrotated PDF coords). */
export interface SourceSpan {
  page: number;
  rects: PdfRect[];
}

/** Extracted text run with line/word bounding boxes from a PDF page. */
export interface TextRun {
  page: number;
  text: string;
  rects: PdfRect[];
  hasEOL: boolean;
}

export interface ExtractedPage {
  page: number;
  width: number;
  height: number;
  runs: TextRun[];
  textQuality: 'ok' | 'empty' | 'low';
}

export interface Chunk {
  id: string;
  documentId: string;
  page: number;
  chunkIndex: number;
  text: string;
  normalizedText: string;
  sources: SourceSpan[];
}

export interface Citation {
  sourceId: string; // e.g. "S1"
  chunkId: string;
  page: number; // 1-based
  sources: SourceSpan[];
  excerpt: string;
  score?: number;
}

export type RagMode = 'auto' | 'hybrid' | 'bm25' | 'fulltext';

export type ExplainStyle = 'concise' | 'standard' | 'detailed';

export type RemoteEndpointId = 'lmstudio' | 'ollama' | 'llamacpp' | 'vllm';

export type EndpointId = 'browser' | RemoteEndpointId;

export interface ModelInfo {
  endpointId: EndpointId;
  id: string;
  displayName: string;
  kind: 'chat' | 'embedding' | 'image' | 'unknown';
  vision: 'yes' | 'no' | 'unknown';
  loaded: boolean | null;
  contextLength?: number;
  maxContextLength?: number;
  params?: string;
  vramMb?: number;
  recommended?: boolean;
}

export interface BrowserLlmStatus {
  supported: boolean;
  phase: 'idle' | 'loading' | 'ready' | 'error';
  modelId: string | null;
  progress: number; // 0..1
  text: string;
  error?: string;
}

export interface EndpointInfo {
  id: EndpointId;
  label: string;
  baseUrl: string;
  reachable: boolean;
  models: ModelInfo[];
  error?: string;
  transport?: 'proxy' | 'direct';
}

export type ThreadScope =
  | { kind: 'document' }
  | { kind: 'selection'; text: string; page: number; sources: SourceSpan[] }
  | {
      kind: 'region';
      imageDataUrl: string;
      width: number;
      height: number;
      page: number;
      sources: SourceSpan[];
      nearbyText?: string;
    };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  reasoningIncomplete?: boolean;
  citations?: Citation[];
  createdAt: number;
  status: 'streaming' | 'done' | 'aborted' | 'error';
  errorMessage?: string;
}

export interface Thread {
  id: string;
  documentId: string;
  scope: ThreadScope;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface DocumentMeta {
  id: string; // SHA-256 hex digest of original PDF bytes
  fileName: string;
  pageCount: number;
  fileSize: number;
  totalChars: number;
  lowTextPages: number[];
  createdAt: number;
  updatedAt: number;
}

export interface IndexProgress {
  phase: 'idle' | 'extracting' | 'chunking' | 'embedding' | 'ready' | 'error';
  extractedPages: number;
  totalPages: number;
  chunkCount: number;
  embeddedChunks: number;
  embeddingModel: string | null;
  embeddingPaused: boolean;
  mode: 'bm25' | 'hybrid';
  lowTextPages: number[];
  message?: string;
}

export interface DocumentIndex {
  documentId: string;
  algoVersion: string;
  chunks: Chunk[];
  pageTexts: Map<number, string>;
  totalChars: number;
  lowTextPages: number[];
  bm25Ready: boolean;
  embeddingModel: string | null;
  embeddingDims: number | null;
  embeddings: Map<string, Float32Array>;
}

export interface IndexOptions {
  embeddingEndpointId?: EndpointId | null;
  embeddingModelId?: string | null;
  enableEmbeddings?: boolean;
  totalPages?: number;
  signal: AbortSignal;
  isPaused?: () => boolean;
  onProgress?: (progress: IndexProgress) => void;
  onPartialIndex?: (index: DocumentIndex) => void;
}

export interface RetrieveOptions {
  topK?: number;
  mode?: RagMode;
  embeddingEndpointId?: EndpointId | null;
  embeddingModelId?: string | null;
  signal?: AbortSignal;
  maxContextChars?: number;
}

export interface RetrieveResult {
  modeUsed: 'fulltext' | 'hybrid' | 'bm25';
  citations: Citation[];
  fullTextPages?: Array<{ page: number; text: string }>;
}

export interface LlmSettings {
  endpointId: EndpointId;
  chatModelId: string;
  embeddingEndpointId: EndpointId | null;
  embeddingModelId: string | null;
  enableEmbeddings: boolean;
  ragMode: RagMode;
  explainStyle: ExplainStyle;
  autoExplain: boolean;
  temperature: number;
  maxTokens: number;
}

export interface ChatRequest {
  purpose?: 'share-summary';
  endpointId: EndpointId;
  modelId: string;
  contextLength?: number;
  scope: ThreadScope;
  userPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  retrieval: RetrieveResult;
  explainStyle: ExplainStyle;
  temperature: number;
  maxTokens: number;
  isInitialSelectionExplain?: boolean;
}

export type StreamEvent =
  | { type: 'reasoning'; text: string }
  | { type: 'content'; text: string }
  | { type: 'done'; finishReason?: string }
  | { type: 'error'; code: string; message: string };
