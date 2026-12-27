import type { Thread } from '../types';
import { parseCitationTokens } from './llm/citations';

function threadSection(thread: Thread) {
  const { scope } = thread;
  const parts = [`## ${thread.title}`];
  if (scope.kind === 'selection') {
    parts.push(`選択箇所（p.${scope.page}）`, scope.text.replace(/^/gm, '> '));
  } else if (scope.kind === 'region') {
    parts.push(`![選択範囲（p.${scope.page}）](${scope.imageDataUrl})`);
  }

  parts.push(messageMarkdown(thread));
  return parts.join('\n\n');
}

export function messageMarkdown(thread: Thread) {
  const parts: string[] = [];
  for (const message of thread.messages) {
    const user = message.role === 'user';
    parts.push(user ? '### 質問' : '### AIの回答');
    const body = user ? message.content : parseCitationTokens(message.content, message.citations ?? [])
      .map(token => {
        if (token.kind === 'text') return token.text;
        const pages = new Set(token.citations.flatMap(c =>
          c.sources.length ? c.sources.map(s => s.page) : [c.page]));
        return `[p.${[...pages].join(', ')}]`;
      }).join('');
    if (body) parts.push(body);
    if (message.status !== 'done') {
      parts.push(message.status === 'error' ? '> 生成エラー' : '> 未完了の回答');
    }
  }
  return parts.join('\n\n');
}

function page(thread: Thread) {
  return thread.scope.kind === 'document' ? 0 : thread.scope.page;
}

export function threadsMarkdown(threads: Thread[], fileName: string) {
  const sections = threads
    .filter(t => t.messages.length > 0)
    .sort((a, b) => page(a) - page(b) || a.createdAt - b.createdAt)
    .map(threadSection);
  return [`# ${fileName || 'PDF'}`, ...sections].join('\n\n') + '\n';
}

export function threadMarkdown(thread: Thread, fileName: string) {
  return threadsMarkdown([thread], fileName);
}

export function downloadThreads(threads: Thread[], fileName: string, title: string) {
  const blob = new Blob([threadsMarkdown(threads, fileName)], { type: 'text/markdown;charset=utf-8' });
  const link = document.createElement('a');
  const name = fileName.replace(/\.pdf$/i, '') || 'PDF';
  link.download = `${name.slice(0, 64)}-${title.slice(0, 32)}.md`.replace(/[\\/:*?"<>|\s]+/g, '_');
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
