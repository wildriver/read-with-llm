import { expect, it } from 'vitest';
import { threadMarkdown, threadsMarkdown } from '../src/lib/exportThread';
import type { Thread } from '../src/types';

const thread: Thread = {
  id: 't', documentId: 'd', scope: { kind: 'document' }, title: '議論',
  createdAt: 1, updatedAt: 2,
  messages: [
    { id: '1', role: 'user', content: '根拠は？', createdAt: 1, status: 'done' },
    { id: '2', role: 'assistant', content: '結果 [S1, S2]', reasoning: 'private',
      citations: [{ sourceId: 'S1', chunkId: 'c', page: 3, excerpt: 'hidden',
        sources: [{ page: 3, rects: [] }, { page: 4, rects: [] }] }],
      createdAt: 2, status: 'done' },
  ],
};

it('exports the dialogue with page references and preserves unresolved IDs', () => {
  expect(threadMarkdown(thread, '論文.pdf')).toBe(
    '# 論文.pdf\n\n## 議論\n\n### 質問\n\n根拠は？\n\n### AIの回答\n\n結果 [p.3, 4][S2]\n');
});

it('keeps the selected passage or cropped image with the discussion', () => {
  const base = { page: 2, sources: [] };
  expect(threadMarkdown({ ...thread, scope: { ...base, kind: 'selection', text: 'a\nb' } }, 'a'))
    .toContain('（p.2）\n\n> a\n> b');
  expect(threadMarkdown({ ...thread, scope: { ...base, kind: 'region', width: 1, height: 1,
    imageDataUrl: 'data:image/png;base64,AA==' } }, 'a')).toContain('](data:image/png;base64,AA==)');
});

it('groups all discussions under one PDF in reading order without changing the UI order', () => {
  const passage: Thread = { ...thread, id: 'p', title: '本文',
    scope: { kind: 'selection', page: 5, text: '抜粋', sources: [] } };
  const figure: Thread = { ...thread, id: 'f', title: '図',
    scope: { kind: 'region', page: 2, width: 1, height: 1, imageDataUrl: 'data:image/png;base64,AA==', sources: [] } };
  const input = [passage, figure, thread, { ...thread, title: '空', messages: [] }];
  const md = threadsMarkdown(input, '論文.pdf');
  expect(md.match(/^# .*$/gm)).toEqual(['# 論文.pdf']);
  expect(md.match(/^## .*$/gm)).toEqual(['## 議論', '## 図', '## 本文']);
  expect(md.match(/結果 \[p.3, 4\]/g)).toHaveLength(3);
  expect(input[0]).toBe(passage);
  expect(threadsMarkdown([passage], 'a')).toContain('抜粋');
});
