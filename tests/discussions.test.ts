import { expect, it } from 'vitest';
import { PDFDocument, PDFDict, PDFName, PDFHexString } from 'pdf-lib';
import type { Thread } from '../src/types';
import { annotate } from '../src/lib/pdf/annotate';
import { discussionPages } from '../src/lib/pdf/discussions';

const doc: Thread = {
  id: 'doc', documentId: 'a', title: '論文', createdAt: 1, updatedAt: 1,
  scope: { kind: 'document' },
  messages: [{ id: 'q', role: 'user', content: '根拠は？', status: 'done', createdAt: 1 },
    { id: 'a', role: 'assistant', content: '表を参照', reasoning: 'private', status: 'done', createdAt: 2 }],
};
const text: Thread = { ...doc, id: 't', scope: { kind: 'selection', text: 'Example', page: 1,
  sources: [{ page: 1, rects: [[50,220,135,240]] }, { page: 2, rects: [[40,50,75,80]] }] } };
const image: Thread = { ...doc, id: 'i', scope: { kind: 'region', imageDataUrl: 'data:image/png;base64,AA==',
  width: 80, height: 60, page: 1, sources: [{ page: 1, rects: [[50,100,220,180]] }] } };

it('indexes saved discussions by source page and skips empty threads', () => {
  const pages = discussionPages([doc, text, image, { ...text, messages: [] }]);
  expect(pages.get(1)?.map(m => m.thread.id)).toEqual(['t','i']);
  expect(pages.get(2)?.map(m => m.thread.id)).toEqual(['t']);
});

it('round trips Japanese comments, highlights and rectangles without leaking reasoning or image URLs', async () => {
  const src = await PDFDocument.create();
  const first = src.addPage([300,300]);
  first.drawText('Example', { x: 50, y: 225, size: 18 });
  first.drawText('x + y = 1', { x: 80, y: 135, size: 18 });
  src.addPage([300,300]);
  const bytes = await annotate(await src.save(), [doc, text, image]);
  const pdf = await PDFDocument.load(bytes);
  const annotations = pdf.getPages().map(p => p.node.Annots()!.asArray().map(ref => pdf.context.lookup(ref, PDFDict)));
  expect(annotations.map(list => list.map(a => a.get(PDFName.of('Subtype'))?.toString())))
    .toEqual([['/Highlight','/Square','/Text'],['/Highlight']]);
  for (const a of annotations.flat()) {
    const comment = a.lookup(PDFName.of('Contents'), PDFHexString).decodeText();
    expect(comment).toContain('根拠は？');
    expect(comment).toContain('表を参照');
    expect(comment).not.toMatch(/private|base64/);
  }
});
