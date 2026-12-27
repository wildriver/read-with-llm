import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import type { Thread } from '../../types';
import { discussionPages } from './discussions';
import { messageMarkdown } from '../exportThread';

export async function annotate(bytes: Uint8Array, threads: Thread[]) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context;
  const pages = doc.getPages();
  for (const [n, marks] of discussionPages(threads)) {
    const page = pages[n - 1];
    if (!page) continue;
    for (const { thread, rects } of marks) {
      const region = thread.scope.kind === 'region';
      const x = Math.min(...rects.map(r => r[0]));
      const y = Math.min(...rects.map(r => r[1]));
      const right = Math.max(...rects.map(r => r[2]));
      const top = Math.max(...rects.map(r => r[3]));
      const w = right - x, h = top - y;
      const color = region ? [0.05, 0.48, 0.9] : [1, 0.85, 0.18];
      const draw = region
        ? '2 w 1 1 ' + Math.max(0,w-2) + ' ' + Math.max(0,h-2) + ' re S'
        : rects.map(([l,b,r,t]) => [l-x,b-y,r-l,t-b,'re f'].join(' ')).join('\n');
      const appearance = ctx.flateStream('/G gs '+color.join(' ')+(region ? ' RG ' : ' rg ')+draw, {
        Type: 'XObject', Subtype: 'Form', BBox: [0,0,w,h],
        Resources: { ExtGState: { G: { Type: 'ExtGState', ca: region ? 1 : 0.42, BM: 'Multiply' } } },
      });
      const annotation = ctx.obj({
        Type: 'Annot', Subtype: region ? 'Square' : 'Highlight', Rect: [x,y,right,top],
        C: color, F: 4, P: page.ref, AP: { N: ctx.register(appearance) },
        T: PDFHexString.fromText('Read with LLM'),
        Contents: PDFHexString.fromText(discussion(thread)),
      });
      if (!region) annotation.set(PDFName.of('QuadPoints'), ctx.obj(
        rects.flatMap(([l,b,r,t]) => [l,t,r,t,l,b,r,b])));
      page.node.addAnnot(ctx.register(annotation));
    }
  }
  const whole = threads.find(t => t.scope.kind === 'document' && t.messages.length);
  if (whole && pages[0]) {
    const page = pages[0];
    const { x,y,height } = page.getCropBox();
    page.node.addAnnot(ctx.register(ctx.obj({
      Type: 'Annot', Subtype: 'Text', Name: 'Comment', P: page.ref,
      Rect: [x+4,y+height-24,x+24,y+height-4],
      T: PDFHexString.fromText('文書全体への質問'), Contents: PDFHexString.fromText(discussion(whole)),
    })));
  }
  return doc.save();
}

// Keep the conversation, without embedding the region's data URL in the comment.
function discussion(thread: Thread) {
  return thread.title + '\n\n' + messageMarkdown(thread).replace(/^### (質問|AIの回答)$/gm, '$1');
}
