import type { Thread, PdfRect } from '../../types';

export interface Mark {
  thread: Thread;
  rects: PdfRect[];
}

export function discussionPages(threads: Thread[]) {
  const pages = new Map<number, Mark[]>();
  for (const thread of threads) {
    if (thread.scope.kind === 'document' || !thread.messages.length) continue;
    for (const { page, rects } of thread.scope.sources) {
      const valid = rects.filter(([x,y,r,t]) => r > x && t > y && [x,y,r,t].every(Number.isFinite));
      if (!valid.length) continue;
      const marks = pages.get(page) ?? [];
      marks.push({ thread, rects: valid });
      pages.set(page, marks);
    }
  }
  return pages;
}
