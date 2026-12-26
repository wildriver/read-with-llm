import type { Thread } from '../types';
import { parseCitationTokens } from './llm/citations';

export function threadMarkdown(thread: Thread, fileName: string) {
  const { scope } = thread;
  const parts = [`# ${fileName || 'PDF'}`, `## ${thread.title}`];
  if (scope.kind === 'selection') {
    parts.push(`選択箇所（p.${scope.page}）`, scope.text.replace(/^/gm, '> '));
  } else if (scope.kind === 'region') {
    parts.push(`![選択範囲（p.${scope.page}）](${scope.imageDataUrl})`);
  }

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
  return parts.join('\n\n') + '\n';
}

export function downloadThread(thread: Thread, fileName: string) {
  const blob = new Blob([threadMarkdown(thread, fileName)], { type: 'text/markdown;charset=utf-8' });
  const link = document.createElement('a');
  const name = fileName.replace(/\.pdf$/i, '') || 'PDF';
  link.download = `${name.slice(0, 64)}-${thread.title.slice(0, 32)}.md`.replace(/[\\/:*?"<>|\s]+/g, '_');
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
