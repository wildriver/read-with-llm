import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chunk, DocumentIndex, ExtractedPage, IndexProgress, PdfRect, TextRun } from '../src/types/index';
import { buildBm25Index, getBm25Index, searchBm25 } from '../src/lib/rag/bm25';
import { chunkPage, chunkPages, mergeRects } from '../src/lib/rag/chunker';
import {
  expandJapaneseQueryForLatinDoc,
  isEnglishOnlyEmbeddingModel,
  isLikelyNoiseChunk,
  isPredominantlyLatinDocument,
  selectOverviewChunks,
} from '../src/lib/rag/queryExpansion';
import { dedupeAdjacent, makeExcerpt, retrieve, weightedRrf } from '../src/lib/rag/hybrid';
import { buildIndex, buildIndexFromChunks, CHUNK_ALGO_VERSION, resumeEmbeddings } from '../src/lib/rag/index';
import { tokenize, tokenizeQuery } from '../src/lib/rag/tokenizer';
import { applyEmbeddingPrefix, cosineSimilarity, embeddingPrefix } from '../src/lib/rag/vector';
import { embedTexts } from '../src/lib/llm/client';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function makeChunk(id: string, page: number, chunkIndex: number, text: string): Chunk {
  return { id, documentId: 'doc', page, chunkIndex, text, normalizedText: text.normalize('NFKC').toLowerCase(), sources: [{ page, rects: [[0, 0, 10, 10]] }] };
}

/** One run per line; each line gets a distinct, recognisable rect. */
function linesPage(page: number, lines: string[], quality: ExtractedPage['textQuality'] = 'ok'): ExtractedPage {
  const runs: TextRun[] = lines.map((text, i) => ({
    page,
    text,
    rects: [[72 + i * 0.25, 700 - i * 14, 540 - i * 0.5, 712 - i * 14] as PdfRect],
    hasEOL: true,
  }));
  return { page, width: 612, height: 792, runs, textQuality: quality };
}

describe('tokenizer', () => {
  it('emits CJK bigrams (+unigrams for documents only)', () => {
    expect(tokenizeQuery('機械学習')).toEqual(['機械', '械学', '学習']);
    const doc = tokenize('機械学習', 'document');
    expect(doc).toEqual(expect.arrayContaining(['機械', '械学', '学習', '機', '械', '学', '習']));
  });

  it('handles English, NFKC, Greek and math symbols', () => {
    expect(tokenizeQuery('Transformer-based Models')).toEqual(['transformer', 'based', 'models']);
    expect(tokenizeQuery('ＡＢＣ１２３')).toEqual(['abc123']);
    expect(tokenizeQuery('α + β ≤ Σ')).toEqual(['α', 'β', '≤', 'σ']);
  });

  it('emits unigrams for single-character CJK queries', () => {
    expect(tokenizeQuery('式')).toEqual(['式']);
    expect(tokenizeQuery('式 とは')).toEqual(['式', 'とは']);
  });

  it('keeps katakana words with long vowel marks together', () => {
    expect(tokenizeQuery('データ')).toEqual(['デー', 'ータ']);
  });
});

describe('BM25', () => {
  const chunks = [
    makeChunk('c0', 1, 0, '本研究では深層学習を用いた画像認識の手法を提案する。'),
    makeChunk('c1', 1, 1, '機械学習のモデルは大量のデータで訓練される。機械学習は重要である。'),
    makeChunk('c2', 2, 2, 'The attention mechanism computes weighted sums of values.'),
    makeChunk('c3', 2, 3, '式 (3) は損失関数を表す。'),
  ];
  const index = buildBm25Index(chunks);

  it('ranks Japanese bigram matches', () => {
    const hits = searchBm25(index, '機械学習');
    expect(hits[0]!.chunkId).toBe('c1');
  });

  it('matches English terms', () => {
    expect(searchBm25(index, 'Attention')[0]!.chunkId).toBe('c2');
  });

  it('matches a 1-character CJK query', () => {
    expect(searchBm25(index, '式').map((h) => h.chunkId)).toEqual(['c3']);
  });

  it('excludes zero-score candidates', () => {
    expect(searchBm25(index, 'zebra')).toEqual([]);
    expect(searchBm25(index, '')).toEqual([]);
    const hits = searchBm25(index, '学習 attention');
    expect(hits.every((h) => h.score > 0)).toBe(true);
    expect(hits.map((h) => h.chunkId)).not.toContain('c3');
  });

  it('keeps positive scores even for a term present in every chunk', () => {
    const tiny = buildBm25Index([makeChunk('a', 1, 0, 'model'), makeChunk('b', 1, 1, 'model model')]);
    const hits = searchBm25(tiny, 'model');
    expect(hits).toHaveLength(2);
    expect(hits.every((h) => h.score > 0)).toBe(true);
  });

  it('caches by chunks array', () => {
    expect(getBm25Index(chunks)).toBe(getBm25Index(chunks));
  });
});

describe('vector helpers', () => {
  it('applies nomic / e5 prefixes', () => {
    expect(embeddingPrefix('text-embedding-nomic-embed-text-v1.5', 'document')).toBe('search_document: ');
    expect(embeddingPrefix('nomic-embed-text', 'query')).toBe('search_query: ');
    expect(embeddingPrefix('multilingual-e5-large', 'document')).toBe('passage: ');
    expect(embeddingPrefix('intfloat/e5-base-v2', 'query')).toBe('query: ');
    expect(embeddingPrefix('bge-m3', 'query')).toBe('');
    expect(applyEmbeddingPrefix('nomic-embed-text', 'search_query: x', 'query')).toBe('search_query: x');
  });

  it('computes cosine similarity', () => {
    expect(cosineSimilarity(Float32Array.from([1, 0]), Float32Array.from([1, 0]))).toBeCloseTo(1);
    expect(cosineSimilarity(Float32Array.from([1, 0]), Float32Array.from([0, 1]))).toBeCloseTo(0);
    expect(cosineSimilarity(Float32Array.from([0, 0]), Float32Array.from([1, 1]))).toBe(0);
    expect(cosineSimilarity(Float32Array.from([1]), Float32Array.from([1, 1]))).toBe(0);
  });

  it('embedTexts sends the nomic prefix and orders results by index', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { input: string[] };
      expect(body.input).toEqual(['search_document: 文A', 'search_document: 文B']);
      return new Response(JSON.stringify({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const out = await embedTexts('lmstudio', 'text-embedding-nomic-embed-text-v1.5', ['文A', '文B'], 'document');
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/llm/lmstudio/embeddings');
    expect([...out[0]!]).toEqual([1, 0]);
    expect([...out[1]!]).toEqual([0, 1]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init: RequestInit) => {
        expect(JSON.parse(String(init.body)).input).toEqual(['search_query: 質問']);
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 1] }] }), { status: 200 });
      }),
    );
    await embedTexts('lmstudio', 'nomic-embed-text', ['質問'], 'query');
  });
});

describe('weighted RRF', () => {
  it('fuses with bm25 weight 1.0 and vector weight 0.6 (k=60)', () => {
    const fused = weightedRrf([
      { ids: ['a', 'b', 'c'], weight: 1.0 },
      { ids: ['c', 'a', 'd'], weight: 0.6 },
    ]);
    const score = Object.fromEntries(fused.map((f) => [f.chunkId, f.score]));
    expect(score.a).toBeCloseTo(1 / 61 + 0.6 / 62);
    expect(score.b).toBeCloseTo(1 / 62);
    expect(score.c).toBeCloseTo(1 / 63 + 0.6 / 61);
    expect(score.d).toBeCloseTo(0.6 / 63);
    expect(fused.map((f) => f.chunkId)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('a bm25-only top hit outranks a vector-only top hit', () => {
    const fused = weightedRrf([
      { ids: ['bm'], weight: 1.0 },
      { ids: ['vec'], weight: 0.6 },
    ]);
    expect(fused[0]!.chunkId).toBe('bm');
  });
});

describe('chunker', () => {
  const sentence = (i: number) => `これは第${i}文であり、ＰＤＦの座標を保持するためのテスト文章です。`;
  const lines = Array.from({ length: 40 }, (_, i) => sentence(i));
  const page = linesPage(3, lines);

  it('produces ~500 char chunks with overlap and sentence boundaries', () => {
    const { chunks } = chunkPage('doc', page, 0);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.text.length).toBeLessThanOrEqual(700);
      expect(c.page).toBe(3);
      expect(c.id).toBe(`doc:p3:c${c.chunkIndex}`);
    }
    for (const c of chunks.slice(0, -1)) expect(c.text.endsWith('。')).toBe(true);
    // Overlap: the next chunk starts with text that ended the previous one.
    for (let i = 1; i < chunks.length; i++) {
      const head = chunks[i]!.text.slice(0, 20);
      expect(chunks[i - 1]!.text.includes(head)).toBe(true);
    }
  });

  it('keeps exact unrotated rects while normalizing search text (NFKC)', () => {
    const { chunks } = chunkPage('doc', page, 0);
    const inputRects = page.runs.map((r) => r.rects[0]!);
    for (const c of chunks) {
      expect(c.normalizedText).toContain('pdfの座標');
      expect(c.text).toContain('ＰＤＦ');
      expect(c.sources).toHaveLength(1);
      expect(c.sources[0]!.page).toBe(3);
      // Each line is its own run on its own line → rects must equal input rects verbatim.
      for (const r of c.sources[0]!.rects) {
        expect(inputRects).toContainEqual(r);
      }
    }
    // The first chunk covers exactly the lines whose text it contains.
    const first = chunks[0]!;
    const covered = page.runs.filter((r) => first.text.includes(r.text.slice(0, 10))).map((r) => r.rects[0]);
    expect(first.sources[0]!.rects).toEqual(covered);
  });

  it('merges same-line word runs into one line rect but never across columns', () => {
    const merged = mergeRects([
      [72, 700, 100, 712],
      [103, 700, 150, 712],
      [72, 686, 140, 698],
      [320, 686, 400, 698], // right column, same baseline but far away
    ]);
    expect(merged).toEqual([
      [72, 700, 150, 712],
      [72, 686, 140, 698],
      [320, 686, 400, 698],
    ]);
  });

  it('joins CJK line breaks and English hyphenation in chunk text', () => {
    const p = linesPage(1, ['機械学', '習の基礎。information pro-', 'cessing is fun.']);
    const { chunks } = chunkPage('doc', p, 0);
    expect(chunks[0]!.text).toBe('機械学習の基礎。information processing is fun.');
    expect(searchBm25(buildBm25Index(chunks), '機械学習')).toHaveLength(1);
  });

  it('inserts spaces between word runs separated by a visual gap', () => {
    const p: ExtractedPage = {
      page: 1,
      width: 612,
      height: 792,
      textQuality: 'ok',
      runs: [
        { page: 1, text: 'Hello', rects: [[72, 700, 100, 712]], hasEOL: false },
        { page: 1, text: 'world', rects: [[106, 700, 140, 712]], hasEOL: true },
      ],
    };
    const { chunks } = chunkPage('doc', p, 0);
    expect(chunks[0]!.text).toBe('Hello world');
    expect(chunks[0]!.sources[0]!.rects).toEqual([[72, 700, 140, 712]]);
  });

  it('handles empty / low-text pages', () => {
    const res = chunkPages('doc', [
      { page: 1, width: 612, height: 792, runs: [], textQuality: 'empty' },
      linesPage(2, ['短い。'], 'low'),
      linesPage(3, ['普通のページです。']),
    ]);
    expect(res.lowTextPages).toEqual([1, 2]);
    expect(res.chunks.map((c) => c.page)).toEqual([2, 3]);
    expect(res.chunks.map((c) => c.chunkIndex)).toEqual([0, 1]);
    expect(res.pageTexts.get(1)).toBe('');
    expect(res.totalChars).toBe('短い。'.length + '普通のページです。'.length);
  });
});

describe('retrieval', () => {
  const pages = [
    linesPage(1, Array.from({ length: 30 }, (_, i) => `第${i}節では一般的な背景を説明する。関係のない話題が続く。`)),
    linesPage(2, ['自己注意機構はトークン間の関係を学習する。', '自己注意機構の計算量は系列長の二乗に比例する。']),
  ];
  const built = chunkPages('doc', pages);
  const index = buildIndexFromChunks('doc', built.chunks, built.pageTexts, built.lowTextPages);

  it('assigns S1.. ids and short excerpts', async () => {
    const r = await retrieve(index, '自己注意機構', { mode: 'bm25' });
    expect(r.modeUsed).toBe('bm25');
    expect(r.citations[0]!.sourceId).toBe('S1');
    expect(r.citations[0]!.page).toBe(2);
    r.citations.forEach((c, i) => {
      expect(c.sourceId).toBe(`S${i + 1}`);
      expect(c.excerpt.length).toBeLessThanOrEqual(182);
      expect((c as { text?: string }).text).toBeTruthy();
    });
  });

  it('auto uses fulltext only when the document fits the budget', async () => {
    const small = await retrieve(index, '自己注意機構', { mode: 'auto', maxContextChars: index.totalChars });
    expect(small.modeUsed).toBe('fulltext');
    expect(small.fullTextPages?.map((p) => p.page)).toEqual([1, 2]);
    expect(small.citations.length).toBeGreaterThan(0);

    const big = await retrieve(index, '自己注意機構', { mode: 'auto', maxContextChars: index.totalChars - 1 });
    expect(big.modeUsed).toBe('bm25');
    expect(big.fullTextPages).toBeUndefined();
  });

  it('auto never picks fulltext for an empty document', async () => {
    const empty = buildIndexFromChunks('e', [], new Map([[1, '']]), [1]);
    const r = await retrieve(empty, 'x', { mode: 'auto', maxContextChars: 10_000 });
    expect(r.modeUsed).toBe('bm25');
    expect(r.citations).toEqual([]);
  });

  it('auto uses hybrid when embeddings exist and the query embeds', async () => {
    const embeddings = new Map<string, Float32Array>();
    for (const c of index.chunks) embeddings.set(c.id, Float32Array.from(c.page === 2 ? [1, 0] : [0, 1]));
    const withVec: DocumentIndex = { ...index, embeddings, embeddingModel: 'nomic-embed-text', embeddingDims: 2 };
    const r = await retrieve(withVec, '自己注意機構', { mode: 'auto', maxContextChars: 10, embeddingModelId: 'nomic-embed-text', embeddingEndpointId: 'lmstudio' }, { embedQuery: async () => Float32Array.from([1, 0]) });
    expect(r.modeUsed).toBe('hybrid');
    expect(r.citations[0]!.page).toBe(2);
  });

  it('falls back to bm25 when the query embedding fails or times out', async () => {
    const embeddings = new Map(index.chunks.map((c) => [c.id, Float32Array.from([1, 0])] as const));
    const withVec: DocumentIndex = { ...index, embeddings, embeddingModel: 'm', embeddingDims: 2 };
    const failed = await retrieve(withVec, '自己注意機構', { mode: 'hybrid', embeddingModelId: 'm' }, { embedQuery: async () => Promise.reject(new Error('boom')) });
    expect(failed.modeUsed).toBe('bm25');
    const hung = await retrieve(withVec, '自己注意機構', { mode: 'hybrid', embeddingModelId: 'm' }, { embedQuery: () => new Promise(() => undefined), queryEmbedTimeoutMs: 30 });
    expect(hung.modeUsed).toBe('bm25');
    // Different model than the one used for the index → no hybrid.
    const mismatch = await retrieve(withVec, '自己注意機構', { mode: 'hybrid', embeddingModelId: 'other' }, { embedQuery: async () => Float32Array.from([1, 0]) });
    expect(mismatch.modeUsed).toBe('bm25');
  });

  it('propagates a user abort instead of falling back', async () => {
    const embeddings = new Map(index.chunks.map((c) => [c.id, Float32Array.from([1, 0])] as const));
    const withVec: DocumentIndex = { ...index, embeddings, embeddingModel: 'm', embeddingDims: 2 };
    const ac = new AbortController();
    const p = retrieve(withVec, 'x', { mode: 'hybrid', embeddingModelId: 'm', signal: ac.signal }, { embedQuery: () => new Promise(() => undefined) });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('dedupes adjacent overlapping chunks on the same page', () => {
    const cs = [makeChunk('a', 1, 4, 'x'), makeChunk('b', 1, 5, 'x'), makeChunk('c', 2, 6, 'x'), makeChunk('d', 1, 7, 'x'), makeChunk('e', 1, 3, 'x')];
    const out = dedupeAdjacent(
      cs.map((chunk) => ({ chunk })),
      10,
    );
    expect(out.map((o) => o.chunk.id)).toEqual(['a', 'c', 'd']);
  });

  it('makes excerpts around the query term', () => {
    const text = 'あ'.repeat(400) + '注目語句' + 'い'.repeat(400);
    const ex = makeExcerpt(text, '注目語句');
    expect(ex).toContain('注目語句');
    expect(ex.startsWith('…')).toBe(true);
    expect(ex.length).toBeLessThanOrEqual(182);
  });
});

describe('buildIndex', () => {
  async function* pagesOf(list: ExtractedPage[]): AsyncIterable<ExtractedPage> {
    for (const p of list) {
      await Promise.resolve();
      yield p;
    }
  }
  const pages = [linesPage(1, ['最初のページです。']), linesPage(2, ['二番目のページには機械学習の説明がある。'])];

  it('reports extracting first, exposes a BM25 index, and is ready without embeddings', async () => {
    const progress: IndexProgress[] = [];
    const partial: DocumentIndex[] = [];
    const idx = await buildIndex('doc', pagesOf(pages), {
      signal: new AbortController().signal,
      totalPages: 2,
      onProgress: (p) => progress.push(p),
      onPartialIndex: (i) => partial.push(i),
    });
    expect(progress[0]!.phase).toBe('extracting');
    expect(progress[0]!.extractedPages).toBe(0);
    expect(progress.at(-1)!.phase).toBe('ready');
    expect(progress.filter((p) => p.phase === 'ready')).toHaveLength(1);
    expect(partial).toHaveLength(1);
    expect(partial[0]!.bm25Ready).toBe(true);
    expect(idx.algoVersion).toBe(CHUNK_ALGO_VERSION);
    expect(idx.chunks).toHaveLength(2);
    expect((await retrieve(idx, '機械学習', { mode: 'bm25' })).citations[0]!.page).toBe(2);
  });

  it('throws on abort during extraction and never reports ready', async () => {
    const ac = new AbortController();
    const progress: IndexProgress[] = [];
    async function* slow() {
      yield pages[0]!;
      ac.abort();
      yield pages[1]!;
    }
    await expect(buildIndex('doc', slow(), { signal: ac.signal, onProgress: (p) => progress.push(p) })).rejects.toMatchObject({ name: 'AbortError' });
    expect(progress.some((p) => p.phase === 'ready')).toBe(false);
  });

  it('computes embeddings in batches of 8 and becomes hybrid', async () => {
    const many = Array.from({ length: 10 }, (_, i) => linesPage(i + 1, [`ページ${i}の内容です。`]));
    const batches: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_u: string, init: RequestInit) => {
        const input = JSON.parse(String(init.body)).input as string[];
        batches.push(input.length);
        return new Response(JSON.stringify({ data: input.map((_, i) => ({ index: i, embedding: [1, i] })) }), { status: 200 });
      }),
    );
    const progress: IndexProgress[] = [];
    const idx = await buildIndex('doc', pagesOf(many), {
      signal: new AbortController().signal,
      enableEmbeddings: true,
      embeddingEndpointId: 'lmstudio',
      embeddingModelId: 'nomic-embed-text',
      onProgress: (p) => progress.push(p),
    });
    expect(batches).toEqual([8, 2]);
    expect(idx.embeddings.size).toBe(10);
    expect(idx.embeddingDims).toBe(2);
    expect(idx.embeddingModel).toBe('nomic-embed-text');
    expect(progress.at(-1)).toMatchObject({ phase: 'ready', mode: 'hybrid', embeddedChunks: 10 });
  });

  it('keeps BM25 ready when embeddings fail (no throw)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"model not found"}}', { status: 404 })));
    const progress: IndexProgress[] = [];
    const idx = await buildIndex('doc', pagesOf(pages), {
      signal: new AbortController().signal,
      enableEmbeddings: true,
      embeddingEndpointId: 'lmstudio',
      embeddingModelId: 'nomic-embed-text',
      onProgress: (p) => progress.push(p),
    });
    expect(idx.bm25Ready).toBe(true);
    expect(idx.embeddings.size).toBe(0);
    expect(progress.at(-1)).toMatchObject({ phase: 'ready', mode: 'bm25' });
    expect(progress.at(-1)!.message).toContain('model not found');
  });

  it('pauses embedding while isPaused() is true', async () => {
    let paused = true;
    const fetchMock = vi.fn(async (_u: string, init: RequestInit) => {
      const input = JSON.parse(String(init.body)).input as string[];
      return new Response(JSON.stringify({ data: input.map((_, i) => ({ index: i, embedding: [1, 0] })) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const progress: IndexProgress[] = [];
    const p = buildIndex('doc', pagesOf(pages), {
      signal: new AbortController().signal,
      enableEmbeddings: true,
      embeddingEndpointId: 'lmstudio',
      embeddingModelId: 'm',
      isPaused: () => paused,
      onProgress: (pr) => progress.push(pr),
    });
    await new Promise((r) => setTimeout(r, 400));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(progress.at(-1)).toMatchObject({ phase: 'embedding', embeddingPaused: true });
    paused = false;
    const idx = await p;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(idx.embeddings.size).toBe(2);
    expect(progress.at(-1)).toMatchObject({ phase: 'ready', embeddingPaused: false });
  });

  it('resumeEmbeddings only computes missing vectors', async () => {
    const built = chunkPages('doc', pages);
    const cached = new Map([[built.chunks[0]!.id, Float32Array.from([1, 0])]]);
    const idx = buildIndexFromChunks('doc', built.chunks, built.pageTexts, built.lowTextPages, cached, 'm', 2);
    expect(idx.embeddings.size).toBe(1);
    const fetchMock = vi.fn(async (_u: string, init: RequestInit) => {
      const input = JSON.parse(String(init.body)).input as string[];
      return new Response(JSON.stringify({ data: input.map((_, i) => ({ index: i, embedding: [0, 1] })) }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const resumed = await resumeEmbeddings(idx, { signal: new AbortController().signal, enableEmbeddings: true, embeddingEndpointId: 'lmstudio', embeddingModelId: 'm' });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).input).toHaveLength(1);
    expect(resumed.embeddings.size).toBe(2);
    expect(resumed.chunks).toBe(idx.chunks);
  });
});

describe('cross-lingual JA->EN retrieval and fallbacks', () => {
  const enChunks: Chunk[] = [
    makeChunk(
      'en:p1:0',
      1,
      0,
      'C-AAE: Compressively Anonymizing Autoencoders. Authors addresses: Fukuoka, Japan; Yutaka Arakawa, Kyushu University. 2025. XXXX-XXXX/2025/9-ART. https://doi.org/10.1145/nnnnnnn.nnnnnnn',
    ),
    makeChunk(
      'en:p1:1',
      1,
      1,
      'Abstract. Wearable accelerometers encode behavioural signatures. We introduce C-AAE combining AAE with ADPCM to cut re-identification while preserving activity recognition accuracy.',
    ),
    makeChunk(
      'en:p10:2',
      10,
      2,
      '5.4 Evaluation Results. Experimental results for MotionSense (Estimator: CNN) show activity Mean F1 0.874 and user Mean F1 0.0732 compared to AAE 0.259.',
    ),
    makeChunk(
      'en:p17:3',
      17,
      3,
      '7 CONCLUSION. In this study we proposed and evaluated C-AAE on MotionSense and PAMAP2. Our findings show that C-AAE maintains activity recognition accuracy while reducing user identification risks.',
    ),
    makeChunk(
      'en:p18:4',
      18,
      4,
      'REFERENCES [1] Ryusei Fujimoto, Yugo Nakamura, and Yutaka Arakawa. 2023. PerCom Workshops. [2] Jiahui Huang et al. 2020. TSE-CNN. IEEE JBHI.',
    ),
  ];
  const enPageTexts = new Map(enChunks.map((c) => [c.page, c.text]));
  const enIndex = buildIndexFromChunks('en', enChunks, enPageTexts, []);

  it('expands all three starter prompts to useful English academic terms', () => {
    const q1 = expandJapaneseQueryForLatinDoc('この文書の結論と根拠はどこに書いてありますか？');
    expect(q1.addedTerms).toEqual(expect.arrayContaining(['conclusion', 'results', 'evaluation']));
    expect(q1.englishOnlyQuery).not.toMatch(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);

    const q2 = expandJapaneseQueryForLatinDoc('全体の要点を3〜5点で整理してください');
    expect(q2.addedTerms).toEqual(expect.arrayContaining(['abstract', 'summary', 'conclusion']));

    const q3 = expandJapaneseQueryForLatinDoc('重要な専門用語・略語をわかりやすく解説して');
    expect(q3.addedTerms).toEqual(expect.arrayContaining(['definition', 'preliminaries']));
  });

  it('detects English papers, English-only embedders, and metadata/reference noise', () => {
    expect(isPredominantlyLatinDocument(enChunks)).toBe(true);
    expect(isEnglishOnlyEmbeddingModel('text-embedding-nomic-embed-text-v1.5')).toBe(true);
    expect(isEnglishOnlyEmbeddingModel('nomic-embed-text-v2-moe')).toBe(false);
    expect(isEnglishOnlyEmbeddingModel('bge-m3')).toBe(false);
    expect(isLikelyNoiseChunk(enChunks[0]!.text)).toBe(true);
    expect(isLikelyNoiseChunk(enChunks[4]!.text)).toBe(true);
    expect(isLikelyNoiseChunk(enChunks[3]!.text)).toBe(false);
    expect(selectOverviewChunks(enChunks, 2).map((x) => x.chunk.page)).toEqual([1, 17]);
  });

  it('passes clean English terms to nomic-embed-text-v1.5 and ranks Conclusion & Evaluation above metadata/references', async () => {
    const embeddings = new Map<string, Float32Array>([
      ['en:p1:0', Float32Array.from([0.9, 0.1])], // footer noise
      ['en:p1:1', Float32Array.from([0.2, 0.4])],
      ['en:p10:2', Float32Array.from([0.1, 0.9])], // evaluation
      ['en:p17:3', Float32Array.from([0.1, 0.95])], // conclusion
      ['en:p18:4', Float32Array.from([0.95, 0.05])], // references noise
    ]);
    const withVec: DocumentIndex = {
      ...enIndex,
      embeddings,
      embeddingModel: 'text-embedding-nomic-embed-text-v1.5',
      embeddingDims: 2,
    };
    const seenQueries: string[] = [];
    const r = await retrieve(
      withVec,
      'この文書の結論と根拠はどこに書いてありますか？',
      { mode: 'hybrid', topK: 4, embeddingModelId: 'text-embedding-nomic-embed-text-v1.5', embeddingEndpointId: 'lmstudio' },
      {
        embedQuery: async (q) => {
          seenQueries.push(q);
          return Float32Array.from([0, 1]);
        },
      },
    );
    expect(seenQueries).toHaveLength(1);
    expect(seenQueries[0]).toContain('conclusion');
    expect(seenQueries[0]).not.toMatch(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
    expect(r.modeUsed).toBe('hybrid');
    expect(r.citations.slice(0, 2).map((c) => c.page).sort((a, b) => a - b)).toEqual([10, 17]);
  });

  it('skips English-only embedder on pure Japanese query with no glossary matches and returns non-noise overview chunks', async () => {
    const embeddings = new Map(enChunks.map((c) => [c.id, Float32Array.from([1, 0])] as const));
    const withVec: DocumentIndex = {
      ...enIndex,
      embeddings,
      embeddingModel: 'text-embedding-nomic-embed-text-v1.5',
      embeddingDims: 2,
    };
    const embedSpy = vi.fn(async () => Float32Array.from([1, 0]));
    const rHybrid = await retrieve(
      withVec,
      'これどう思う？',
      { mode: 'hybrid', topK: 3, embeddingModelId: 'text-embedding-nomic-embed-text-v1.5', embeddingEndpointId: 'lmstudio' },
      { embedQuery: embedSpy },
    );
    expect(embedSpy).not.toHaveBeenCalled();
    expect(rHybrid.modeUsed).toBe('bm25');
    expect(rHybrid.citations.length).toBeGreaterThan(0);
    expect(rHybrid.citations.every((c) => !isLikelyNoiseChunk((c as { text?: string }).text ?? ''))).toBe(true);
    expect(rHybrid.citations.some((c) => c.page === 17)).toBe(true);
  });

  it('keeps original Japanese query untouched for Japanese documents', async () => {
    const jaChunks = [
      makeChunk('ja:1:0', 1, 0, '本研究では機械学習を用いた新しい異常検知手法を提案し、大規模な実験データセットで高い精度を確認した。'),
      makeChunk('ja:2:1', 2, 1, '結論として、提案手法は従来手法と比較して誤検知率を大幅に削減できることが示された。'),
    ];
    const jaIdx = buildIndexFromChunks('ja', jaChunks, new Map([[1, jaChunks[0]!.text], [2, jaChunks[1]!.text]]), []);
    expect(isPredominantlyLatinDocument(jaChunks)).toBe(false);
    const withVec: DocumentIndex = {
      ...jaIdx,
      embeddings: new Map(jaChunks.map((c) => [c.id, Float32Array.from([1, 0])] as const)),
      embeddingModel: 'text-embedding-nomic-embed-text-v1.5',
      embeddingDims: 2,
    };
    const seen: string[] = [];
    await retrieve(
      withVec,
      'この文書の結論はどこ？',
      { mode: 'hybrid', embeddingModelId: 'text-embedding-nomic-embed-text-v1.5', embeddingEndpointId: 'lmstudio' },
      {
        embedQuery: async (q) => {
          seen.push(q);
          return Float32Array.from([1, 0]);
        },
      },
    );
    expect(seen).toEqual(['この文書の結論はどこ？']);
  });
});
