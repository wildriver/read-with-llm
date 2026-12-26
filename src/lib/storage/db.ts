import type { Chunk, DocumentMeta, Thread } from '../../types/index';

export const DB_NAME = 'read-with-llm-db';
export const DB_VERSION = 1;
export const EMBEDDING_CACHE_VERSION = 'v1';

type StoreName = 'documents' | 'chunks' | 'embeddings' | 'threads';

export interface ChunksPayload {
  chunks: Chunk[];
  pageTexts: Array<[number, string]>;
  totalChars: number;
  lowTextPages: number[];
}

interface EmbeddingsRecord {
  documentId: string;
  modelId: string;
  dims: number;
  ids: string[];
  /** All vectors concatenated (ids.length × dims Float32 values). */
  buffer: ArrayBuffer;
}

export const chunksKey = (documentId: string, algoVersion: string) => `${documentId}::${algoVersion}`;
export const embeddingsKey = (documentId: string, modelId: string) => `${documentId}::${modelId}::${EMBEDDING_CACHE_VERSION}`;
export const threadKey = (documentId: string, threadId: string) => `${documentId}::${threadId}`;

/* ---------------------------- in-memory fallback --------------------------- */

const memory: Record<StoreName, Map<string, unknown>> = {
  documents: new Map(),
  chunks: new Map(),
  embeddings: new Map(),
  threads: new Map(),
};

function clone<T>(value: T): T {
  return typeof structuredClone === 'function' ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

/* -------------------------------- IndexedDB -------------------------------- */

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    let idb: IDBFactory | undefined;
    try {
      idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    } catch {
      idb = undefined;
    }
    if (!idb) return resolve(null);
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
      if (!db.objectStoreNames.contains('embeddings')) db.createObjectStore('embeddings');
      if (!db.objectStoreNames.contains('threads')) {
        const s = db.createObjectStore('threads');
        s.createIndex('documentId', 'documentId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

/** Runs one request in its own transaction; resolves on `oncomplete` (quota errors surface as abort). */
function runTx<T>(db: IDBDatabase, store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(store, mode);
    } catch (err) {
      reject(err);
      return;
    }
    let result: T;
    const req = fn(tx.objectStore(store));
    if (req) req.onsuccess = () => (result = req.result as T);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function idbPut(store: StoreName, value: unknown, key?: string): Promise<void> {
  const db = await openDb();
  if (db) {
    try {
      await runTx<void>(db, store, 'readwrite', (s) => (key === undefined ? s.put(value) : s.put(value, key)));
      // Successful durable write supersedes any fallback copy.
      memory[store].delete(key ?? (value as { id: string }).id);
      return;
    } catch {
      /* QuotaExceededError etc. → memory fallback */
    }
  }
  memory[store].set(key ?? (value as { id: string }).id, clone(value));
}

async function idbGet<T>(store: StoreName, key: string): Promise<T | null> {
  if (memory[store].has(key)) return clone(memory[store].get(key) as T);
  const db = await openDb();
  if (!db) return null;
  try {
    const v = await runTx<T | undefined>(db, store, 'readonly', (s) => s.get(key));
    return v ?? null;
  } catch {
    return null;
  }
}

async function idbDelete(store: StoreName, key: string): Promise<void> {
  memory[store].delete(key);
  const db = await openDb();
  if (!db) return;
  try {
    await runTx<void>(db, store, 'readwrite', (s) => s.delete(key));
  } catch {
    /* ignore */
  }
}

/* --------------------------------- public API ------------------------------ */

export async function saveDocumentMeta(meta: DocumentMeta): Promise<void> {
  await idbPut('documents', meta);
}

export async function loadDocumentMeta(documentId: string): Promise<DocumentMeta | null> {
  return idbGet<DocumentMeta>('documents', documentId);
}

export async function saveChunks(documentId: string, algoVersion: string, payload: ChunksPayload): Promise<void> {
  await idbPut('chunks', { ...payload, documentId, algoVersion }, chunksKey(documentId, algoVersion));
}

export async function loadChunks(documentId: string, algoVersion: string): Promise<ChunksPayload | null> {
  const rec = await idbGet<ChunksPayload & { documentId?: string; algoVersion?: string }>('chunks', chunksKey(documentId, algoVersion));
  if (!rec || !Array.isArray(rec.chunks)) return null;
  return {
    chunks: rec.chunks,
    pageTexts: Array.isArray(rec.pageTexts) ? rec.pageTexts : [],
    totalChars: typeof rec.totalChars === 'number' ? rec.totalChars : 0,
    lowTextPages: Array.isArray(rec.lowTextPages) ? rec.lowTextPages : [],
  };
}

export async function saveEmbeddings(documentId: string, modelId: string, dims: number, embeddings: Map<string, Float32Array>): Promise<void> {
  const ids: string[] = [];
  const flat = new Float32Array(embeddings.size * dims);
  let i = 0;
  for (const [id, v] of embeddings) {
    if (v.length !== dims) continue;
    flat.set(v, i * dims);
    ids.push(id);
    i++;
  }
  const record: EmbeddingsRecord = { documentId, modelId, dims, ids, buffer: flat.buffer.slice(0, i * dims * 4) };
  await idbPut('embeddings', record, embeddingsKey(documentId, modelId));
}

export async function loadEmbeddings(documentId: string, modelId: string): Promise<{ dims: number; embeddings: Map<string, Float32Array> } | null> {
  const rec = await idbGet<EmbeddingsRecord>('embeddings', embeddingsKey(documentId, modelId));
  if (!rec || !Array.isArray(rec.ids) || !(rec.buffer && typeof (rec.buffer as ArrayBuffer).byteLength === 'number') || !(rec.dims > 0)) return null;
  const flat = new Float32Array(rec.buffer);
  if (flat.length !== rec.ids.length * rec.dims) return null;
  const embeddings = new Map<string, Float32Array>();
  rec.ids.forEach((id, i) => embeddings.set(id, flat.slice(i * rec.dims, (i + 1) * rec.dims)));
  return { dims: rec.dims, embeddings };
}

export async function loadThreads(documentId: string): Promise<Thread[]> {
  const byKey = new Map<string, Thread>();
  const db = await openDb();
  if (db) {
    try {
      const list = await runTx<Thread[]>(db, 'threads', 'readonly', (s) => s.index('documentId').getAll(documentId));
      for (const t of list ?? []) byKey.set(threadKey(t.documentId, t.id), t);
    } catch {
      /* fall through to memory */
    }
  }
  for (const [key, value] of memory.threads) {
    const t = value as Thread;
    if (t.documentId === documentId) byKey.set(key, clone(t));
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveThread(thread: Thread): Promise<void> {
  await idbPut('threads', thread, threadKey(thread.documentId, thread.id));
}

export async function deleteThread(documentId: string, threadId: string): Promise<void> {
  await idbDelete('threads', threadKey(documentId, threadId));
}

/** Test helper: clears the in-memory fallback stores and forgets the DB handle. */
export function __resetStorageForTests(): void {
  for (const m of Object.values(memory)) m.clear();
  dbPromise = null;
}
