import { z } from 'zod';
import type { Thread } from '../types';
import { parseCitationTokens } from './llm/citations';

const page = z.number().int().positive();
const coord = z.number().min(-1e7).max(1e7);
const span = z.object({
  page,
  rects: z
    .array(z.tuple([coord, coord, coord, coord]).refine(([x, y, r, t]) => r > x && t > y))
    .min(1)
    .max(5000),
});
const schema = z
  .object({
    v: z.literal(1),
    pdf: z.string().regex(/^[a-f0-9]{64}$/),
    summary: z.boolean(),
    threads: z
      .array(
        z.object({
          title: z.string().max(4096),
          scope: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('document') }),
            z.object({
              kind: z.literal('selection'),
              page,
              text: z.string(),
              sources: z.array(span).min(1),
            }),
            z.object({ kind: z.literal('region'), page, sources: z.array(span).length(1) }),
          ]),
          messages: z
            .array(
              z.object({
                role: z.enum(['assistant', 'user']),
                content: z.string(),
                status: z.enum(['done', 'error', 'aborted']),
              }),
            )
            .min(1)
            .max(10000),
        }),
      )
      .min(1)
      .max(2000),
  })
  .refine((d) => d.threads.filter((t) => t.scope.kind === 'document').length <= 1);
export type Share = z.infer<typeof schema>;

export function snapshot(pdf: string, threads: Thread[]): Share {
  return schema.parse({
    v: 1,
    pdf,
    summary: false,
    threads: threads
      .filter((t) => t.documentId === pdf && t.messages.length)
      .map(({ title, scope, messages }) => ({
        title,
        scope,
        messages: messages.map(({ role, content, status, citations }) => ({
          role,
          status,
          content:
            role === 'user'
              ? content
              : parseCitationTokens(content, citations ?? [])
                  .map((token) =>
                    token.kind === 'text'
                      ? token.text
                      : '[p.' +
                        [
                          ...new Set(
                            token.citations.flatMap((c) =>
                              c.sources.length ? c.sources.map((s) => s.page) : [c.page],
                            ),
                          ),
                        ].join(', ') +
                        ']',
                  )
                  .join(''),
        })),
      })),
  });
}

const limit = 16 * 1024 * 1024;
export async function pack(value: Share) {
  const blob = new Blob([JSON.stringify(value)]);
  if (blob.size > limit) throw Error('会話が16MBを超えています。');
  return new Blob([
    await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
  ]);
}

export async function unpack(blob: Blob): Promise<Share> {
  if (blob.size > limit + 65536) throw Error('ファイルが大きすぎます。');
  try {
    const reader = blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '',
      size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.length) > limit) {
        await reader.cancel();
        throw Error();
      }
      text += decoder.decode(value, { stream: true });
    }
    return schema.parse(JSON.parse(text + decoder.decode()));
  } catch {
    throw Error('共有データを読めません。リンクの欠落やファイル形式を確認してください。');
  }
}

export async function shareUrl(base: string, source: string, data: Share) {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  if (source) {
    const pdf = new URL(source);
    if (pdf.username || pdf.password || !/^https?:$/.test(pdf.protocol))
      throw Error('PDFのURLを確認してください。');
    url.searchParams.set('url', source);
  }
  const blob = await pack(data);
  if (blob.size > 24000) throw Error('リンクが長すぎます。要約かファイル共有をお試しください。');
  url.hash =
    'rwl=' +
    btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  if (url.href.length > 32000)
    throw Error('リンクが32,000文字を超えます。ファイル共有をご利用ください。');
  return url.href;
}

export async function fromHash(hash: string) {
  if (!/^#rwl=[A-Za-z0-9_-]{1,32000}$/.test(hash)) throw Error('共有リンクが不正です。');
  const raw = atob(hash.slice(5).replaceAll('-', '+').replaceAll('_', '/'));
  return unpack(new Blob([Uint8Array.from(raw, (c) => c.charCodeAt(0))]));
}

export async function restore(
  data: Share,
  pdf: string,
  pages: number,
  crop: (
    page: number,
    rect: [number, number, number, number],
  ) => Promise<{ imageDataUrl: string; width: number; height: number }>,
) {
  if (data.pdf !== pdf) throw Error('PDFが一致しません。送信者と同じ版のPDFを開いてください。');
  const result: Thread[] = [];
  let imageSize = 0;
  for (const { scope, title, messages } of data.threads) {
    if (
      scope.kind !== 'document' &&
      (scope.page > pages ||
        scope.sources.some((s) => s.page > pages) ||
        scope.sources[0]!.page !== scope.page)
    )
      throw Error('ページ番号が不正です。');
    const restored =
      scope.kind === 'region'
        ? { ...scope, ...(await crop(scope.page, scope.sources[0]!.rects[0]!)) }
        : scope;
    if (restored.kind === 'region' && (imageSize += restored.imageDataUrl.length) > 64 * 1024 * 1024)
      throw Error('画像が多すぎます。');
    const now = Date.now();
    result.push({
      id: crypto.randomUUID(),
      documentId: pdf,
      createdAt: now,
      updatedAt: now,
      scope: restored,
      title: '共有｜' + title.replace(/^共有｜/, ''),
      messages: messages.map((m) => ({ ...m, id: crypto.randomUUID(), createdAt: now })),
    });
  }
  return result;
}
