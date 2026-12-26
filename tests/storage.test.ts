import { beforeEach, describe, expect, it } from 'vitest';
import type { Chunk, DocumentMeta, Thread } from '../src/types/index';
import {
  __resetStorageForTests,
  deleteThread,
  loadChunks,
  loadDocumentMeta,
  loadEmbeddings,
  loadThreads,
  saveChunks,
  saveDocumentMeta,
  saveEmbeddings,
  saveThread,
} from '../src/lib/storage/db';

// Node has no indexedDB → exercises the in-memory fallback.
beforeEach(() => __resetStorageForTests());

const meta: DocumentMeta = { id: 'abc', fileName: 'a.pdf', pageCount: 3, fileSize: 10, totalChars: 100, lowTextPages: [2], createdAt: 1, updatedAt: 2 };

describe('storage (memory fallback)', () => {
  it('round-trips document meta and returns copies', async () => {
    expect(await loadDocumentMeta('abc')).toBeNull();
    await saveDocumentMeta(meta);
    const loaded = await loadDocumentMeta('abc');
    expect(loaded).toEqual(meta);
    loaded!.fileName = 'mutated';
    expect((await loadDocumentMeta('abc'))!.fileName).toBe('a.pdf');
  });

  it('keys chunks by algo version', async () => {
    const chunk: Chunk = { id: 'abc:p1:c0', documentId: 'abc', page: 1, chunkIndex: 0, text: 't', normalizedText: 't', sources: [{ page: 1, rects: [[1, 2, 3, 4]] }] };
    await saveChunks('abc', 'v1', { chunks: [chunk], pageTexts: [[1, 't']], totalChars: 1, lowTextPages: [] });
    expect(await loadChunks('abc', 'v2')).toBeNull();
    expect(await loadChunks('abc', 'v1')).toEqual({ chunks: [chunk], pageTexts: [[1, 't']], totalChars: 1, lowTextPages: [] });
  });

  it('round-trips embeddings per model', async () => {
    const emb = new Map([
      ['a', Float32Array.from([1, 2, 3])],
      ['b', Float32Array.from([4, 5, 6])],
    ]);
    await saveEmbeddings('abc', 'nomic', 3, emb);
    expect(await loadEmbeddings('abc', 'other')).toBeNull();
    const loaded = await loadEmbeddings('abc', 'nomic');
    expect(loaded!.dims).toBe(3);
    expect([...loaded!.embeddings.get('b')!]).toEqual([4, 5, 6]);
  });

  it('stores threads per document and deletes them', async () => {
    const t = (id: string, documentId: string, updatedAt: number): Thread => ({ id, documentId, scope: { kind: 'document' }, title: id, messages: [], createdAt: 0, updatedAt });
    await saveThread(t('t1', 'abc', 1));
    await saveThread(t('t2', 'abc', 5));
    await saveThread(t('t3', 'other', 3));
    expect((await loadThreads('abc')).map((x) => x.id)).toEqual(['t2', 't1']);
    await deleteThread('abc', 't2');
    expect((await loadThreads('abc')).map((x) => x.id)).toEqual(['t1']);
    expect((await loadThreads('other')).map((x) => x.id)).toEqual(['t3']);
  });
});
