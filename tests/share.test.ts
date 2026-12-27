import { it, expect, vi } from 'vitest';
import { snapshot, pack, unpack, shareUrl, fromHash, restore } from '../src/lib/share';
import { summarize } from '../src/lib/shareSummary';
import type { Thread } from '../src/types';
import { streamChat } from '../src/lib/llm/client';
vi.mock('../src/lib/llm/client', () => ({ streamChat: vi.fn() }));

const pdf = 'a'.repeat(64);
const thread: Thread = {
  id: 'local',
  documentId: pdf,
  createdAt: 1,
  updatedAt: 2,
  title: 'テスト',
  scope: { kind: 'document' },
  messages: [
    {
      role: 'assistant',
      id: 'm',
      status: 'done',
      createdAt: 2,
      content: '結果 [S1]',
      reasoning: 'private',
      citations: [{ sourceId: 'S1', page: 2, chunkId: 'c', sources: [], excerpt: 'secret' }],
    },
  ],
};
const region: Thread = {
  ...thread,
  id: 'r',
  scope: {
    kind: 'region',
    page: 2,
    width: 10,
    height: 10,
    imageDataUrl: 'data:image/png;base64,secret',
    sources: [{ page: 2, rects: [[1, 2, 11, 12]] }],
  },
};
const data = snapshot(pdf, [thread, region]);
it('round trips a compressed fragment, retaining only the chosen PDF URL', async () => {
  const src = 'https://arxiv.org/pdf/2507.18072';
  const url = new URL(await shareUrl('https://example.org/app/?foo=private#old', src, data));
  expect(url.searchParams.get('url')).toBe(src);
  expect(url.searchParams.has('foo')).toBe(false);
  expect(await fromHash(url.hash)).toEqual(data);
  expect(JSON.stringify(data)).not.toMatch(/private|secret|imageDataUrl/);
  expect(data.threads[0]!.messages[0]!.content).toBe('結果 [p.2]');
});
it('matches the local PDF before regenerating crops and assigns fresh IDs', async () => {
  const crop = vi.fn(async () => ({ width: 2, height: 2, imageDataUrl: 'regenerated' }));
  const read = await unpack(await pack(data));
  await expect(restore(read, 'wrong', 2, crop)).rejects.toThrow();
  expect(crop).not.toHaveBeenCalled();
  const out = await restore(read, pdf, 2, crop);
  expect(out[0]!.id).not.toBe('local');
  expect(crop).toHaveBeenCalledWith(2, [1, 2, 11, 12]);
  expect(out[1]!.scope).toMatchObject({ imageDataUrl: 'regenerated' });
});
it('rejects invalid files, truncated links and invalid positions', async () => {
  await expect(unpack(new Blob(['{}']))).rejects.toThrow();
  await expect(fromHash('#rwl=bad')).rejects.toThrow();
  await expect(restore(data, pdf, 1, vi.fn())).rejects.toThrow();
});
it('summarizes each thread using content only without changing the full export', async () => {
  vi.mocked(streamChat).mockImplementation(async function* () {
    yield { type: 'content', text: '短い要約' } as const;
  });
  const short = await summarize(
    data,
    { endpointId: 'browser', chatModelId: 'test', explainStyle: 'concise' },
    new AbortController().signal,
    () => {},
  );
  expect(streamChat).toHaveBeenCalledTimes(2);
  expect(short.summary).toBe(true);
  expect(short.threads[1]!.messages[0]!.content).toContain('短い要約');
  expect(data.summary).toBe(false);
  expect(data.threads[0]!.messages[0]!.content).toContain('結果');
});
