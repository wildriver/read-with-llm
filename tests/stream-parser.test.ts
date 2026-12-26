import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatRequest, StreamEvent } from '../src/types/index';
import { streamChat } from '../src/lib/llm/client';
import { isReasoningIncomplete, parseChatStream, ReasoningSplitter, SseParser, type DoneEvent } from '../src/lib/llm/streamParser';

afterEach(() => {
  vi.unstubAllGlobals();
});

const enc = new TextEncoder();

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++]!);
      else controller.close();
    },
  });
}

function bytewise(text: string): Uint8Array[] {
  return [...enc.encode(text)].map((b) => Uint8Array.of(b));
}

function sse(deltas: Array<Record<string, unknown>>, opts: { finish?: string; done?: boolean; eol?: string } = {}): string {
  const eol = opts.eol ?? '\n';
  const lines = deltas.map((d) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: null }] })}${eol}${eol}`);
  if (opts.finish) lines.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: opts.finish }] })}${eol}${eol}`);
  if (opts.done !== false) lines.push(`data: [DONE]${eol}${eol}`);
  return lines.join('');
}

async function collect(body: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<StreamEvent[]> {
  const out: StreamEvent[] = [];
  for await (const ev of parseChatStream(body, signal)) out.push(ev);
  return out;
}

function joined(events: StreamEvent[], type: 'content' | 'reasoning'): string {
  return events
    .filter((e): e is Extract<StreamEvent, { type: 'content' | 'reasoning' }> => e.type === type)
    .map((e) => e.text)
    .join('');
}

describe('SseParser', () => {
  it('decodes Japanese split at every byte boundary', () => {
    const text = 'data: 日本語のテキスト🙂\n\n';
    const p = new SseParser();
    const msgs = bytewise(text).flatMap((b) => p.push(b));
    msgs.push(...p.flush());
    expect(msgs).toEqual([{ data: '日本語のテキスト🙂' }]);
  });

  it('handles CRLF split across chunks, comments, multi-line data and event names', () => {
    const p = new SseParser();
    const parts = [': keep-alive\r', '\nevent: err', 'or\r\ndata: a\r', '\ndata: b\r\n', '\r\ndata: tail'];
    const msgs = parts.flatMap((s) => p.push(s));
    expect(msgs).toEqual([{ event: 'error', data: 'a\nb' }]);
    expect(p.flush()).toEqual([{ data: 'tail' }]);
  });
});

describe('parseChatStream', () => {
  it('reassembles Japanese content from 1-byte chunks', async () => {
    const answer = '自己注意機構は、系列内の全トークン間の関係を計算します。';
    const pieces = ['自己', '注意機構は、', '系列内の全トークン間の', '関係を計算します。'];
    const events = await collect(streamOf(bytewise(sse(pieces.map((c) => ({ content: c })), { finish: 'stop' }))));
    expect(joined(events, 'content')).toBe(answer);
    const done = events.at(-1) as DoneEvent;
    expect(done).toMatchObject({ type: 'done', finishReason: 'stop', reasoningIncomplete: false, receivedDoneSentinel: true });
  });

  it('works with CRLF framing and random fragmentation', async () => {
    const text = sse([{ content: 'こん' }, { content: 'にちは' }], { eol: '\r\n', finish: 'stop' });
    const bytes = enc.encode(text);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; ) {
      const n = 1 + ((i * 7) % 5);
      chunks.push(bytes.slice(i, i + n));
      i += n;
    }
    const events = await collect(streamOf(chunks));
    expect(joined(events, 'content')).toBe('こんにちは');
    expect(events.at(-1)!.type).toBe('done');
  });

  it('splits <think> tags across chunk boundaries', async () => {
    const deltas = ['<thi', 'nk>考え', '中です</th', 'ink>\n\n答え', 'は42です。'].map((content) => ({ content }));
    for (const chunks of [[enc.encode(sse(deltas))], bytewise(sse(deltas))]) {
      const events = await collect(streamOf(chunks));
      expect(joined(events, 'reasoning')).toBe('考え中です');
      expect(joined(events, 'content')).toBe('答えは42です。');
      expect(isReasoningIncomplete(events.at(-1)!)).toBe(false);
    }
  });

  it('uses delta.reasoning_content without double emission', async () => {
    const events = await collect(
      streamOf([
        enc.encode(
          sse([
            { reasoning_content: '考え', reasoning: '考え' },
            { reasoning_content: '中' },
            { content: '<think>考え中</think>' },
            { content: '答え' },
          ]),
        ),
      ]),
    );
    expect(joined(events, 'reasoning')).toBe('考え中');
    expect(joined(events, 'content')).toBe('答え');
  });

  it('also accepts delta.reasoning (OpenRouter / vLLM style)', async () => {
    const events = await collect(streamOf([enc.encode(sse([{ reasoning: 'R' }, { content: 'C' }], { finish: 'stop' }))]));
    expect(joined(events, 'reasoning')).toBe('R');
    expect(joined(events, 'content')).toBe('C');
  });

  it('keeps an unclosed <think> isolated and flags reasoningIncomplete', async () => {
    const events = await collect(streamOf([enc.encode(sse([{ content: '<think>まだ考え' }, { content: '中で答えは<' }], { finish: 'length' }))]));
    expect(joined(events, 'content')).toBe('');
    expect(joined(events, 'reasoning')).toBe('まだ考え中で答えは<');
    const done = events.at(-1)!;
    expect(done.type).toBe('done');
    expect(isReasoningIncomplete(done)).toBe(true);
    expect((done as DoneEvent).finishReason).toBe('length');
  });

  it('distinguishes [DONE], finish_reason-only, truncated streams and in-stream errors', async () => {
    const onlyDone = await collect(streamOf([enc.encode(sse([{ content: 'a' }]))]));
    expect(onlyDone.at(-1)).toMatchObject({ type: 'done', receivedDoneSentinel: true });
    expect((onlyDone.at(-1) as DoneEvent).finishReason).toBeUndefined();

    const onlyFinish = await collect(streamOf([enc.encode(sse([{ content: 'a' }], { finish: 'stop', done: false }))]));
    expect(onlyFinish.at(-1)).toMatchObject({ type: 'done', finishReason: 'stop', receivedDoneSentinel: false });

    const truncated = await collect(streamOf([enc.encode(sse([{ content: 'a' }], { done: false }))]));
    expect(truncated.at(-1)).toMatchObject({ type: 'error', code: 'STREAM_INCOMPLETE' });

    const inStream = await collect(streamOf([enc.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"error":{"message":"boom"}}\n\n')]));
    expect(inStream.at(-1)).toEqual({ type: 'error', code: 'UPSTREAM_ERROR', message: 'boom' });

    const eventErr = await collect(streamOf([enc.encode('event: error\ndata: {"error":"bad things"}\n\n')]));
    expect(eventErr.at(-1)).toEqual({ type: 'error', code: 'UPSTREAM_ERROR', message: 'bad things' });
  });

  it('stops after [DONE] even if more bytes follow', async () => {
    const events = await collect(streamOf([enc.encode(sse([{ content: 'a' }]) + 'data: {"choices":[{"delta":{"content":"zzz"}}]}\n\n')]));
    expect(joined(events, 'content')).toBe('a');
  });

  it('emits ABORTED when the signal aborts mid-stream', async () => {
    const ac = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"途中"}}]}\n\n'));
      },
    });
    const out: StreamEvent[] = [];
    for await (const ev of parseChatStream(body, ac.signal)) {
      out.push(ev);
      if (ev.type === 'content') ac.abort();
    }
    expect(out.map((e) => e.type)).toEqual(['content', 'error']);
    expect(out[1]).toMatchObject({ code: 'ABORTED' });
  });
});

describe('ReasoningSplitter', () => {
  it('treats a literal <think> inside the answer as content (does not swallow the reply)', () => {
    const s = new ReasoningSplitter();
    const ev = [
      ...s.push({ reasoning_content: '推論' }),
      ...s.push({ content: 'R1 は <think> タグで' }),
      ...s.push({ content: '推論を囲みます。' }),
      ...s.finish('stop').events,
    ];
    expect(ev.filter((e) => e.type === 'content').map((e) => e.text).join('')).toBe('R1 は <think> タグで推論を囲みます。');
    expect(ev.filter((e) => e.type === 'reasoning').map((e) => e.text).join('')).toBe('推論');
    expect(s.finish('stop').reasoningIncomplete).toBe(false);
  });

  it('treats a literal "<" that is not a tag as content', () => {
    const s = new ReasoningSplitter();
    const ev = [...s.push({ content: 'a < b' }), ...s.push({ content: ' and <x>' }), ...s.finish('stop').events];
    expect(ev.map((e) => e.text).join('')).toBe('a < b and <x>');
    expect(ev.every((e) => e.type === 'content')).toBe(true);
  });

  it('supports prefilled <think> via initialInThinking', () => {
    const s = new ReasoningSplitter({ initialInThinking: true });
    const ev = [
      ...s.push({ content: '先頭から思考' }),
      ...s.push({ content: '</thi' }),
      ...s.push({ content: 'nk>\n\n結論' }),
      ...s.finish('stop').events,
    ];
    expect(ev.filter((e) => e.type === 'reasoning').map((e) => e.text).join('')).toBe('先頭から思考');
    expect(ev.filter((e) => e.type === 'content').map((e) => e.text).join('')).toBe('結論');
    expect(s.finish('stop').reasoningIncomplete).toBe(false);
  });

  it('splits Gemma 4 <|channel>thought...<channel|> across arbitrary boundaries', () => {
    const s = new ReasoningSplitter();
    const full = '<|channel>thought\n思考内容<channel|>\n\n最終回答';
    const ev = [];
    for (const ch of full) ev.push(...s.push({ content: ch }));
    const tail = s.finish('stop');
    ev.push(...tail.events);
    expect(ev.filter((e) => e.type === 'reasoning').map((e) => e.text).join('')).toBe('思考内容');
    expect(ev.filter((e) => e.type === 'content').map((e) => e.text).join('')).toBe('最終回答');
    expect(tail.reasoningIncomplete).toBe(false);
  });
});

describe('streamChat', () => {
  const baseRequest: ChatRequest = {
    endpointId: 'lmstudio',
    modelId: 'qwen3-8b',
    contextLength: 8192,
    scope: { kind: 'document' },
    userPrompt: '要点は？',
    history: [],
    retrieval: { modeUsed: 'bm25', citations: [] },
    explainStyle: 'concise',
    temperature: 0.3,
    maxTokens: 512,
  };

  it('posts to the proxy and yields parsed events', async () => {
    const fetchMock = vi.fn(async () => new Response(sse([{ content: '答え' }], { finish: 'stop' }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const out: StreamEvent[] = [];
    for await (const ev of streamChat(baseRequest, new AbortController().signal)) out.push(ev);
    expect(joined(out, 'content')).toBe('答え');
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toBe('/api/llm/lmstudio/chat');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: 'qwen3-8b', stream: true, temperature: 0.3, max_tokens: 512 });
    expect(body.messages[0].role).toBe('system');
  });

  it('retries once with a reduced budget on a pre-stream context-length error', async () => {
    const bodies: Array<{ messages: Array<{ content: string }>; max_tokens: number }> = [];
    const fetchMock = vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      if (bodies.length === 1) {
        return new Response(JSON.stringify({ error: { message: 'The number of tokens to keep from the initial prompt is greater than the context length (n_ctx: 4096)' } }), { status: 400 });
      }
      return new Response(sse([{ content: 'OK' }], { finish: 'stop' }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const longHistory = Array.from({ length: 20 }, (_, i) => ({ role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant', content: '過去の発言'.repeat(60) }));
    const out: StreamEvent[] = [];
    for await (const ev of streamChat({ ...baseRequest, maxTokens: 4096, history: longHistory }, new AbortController().signal)) out.push(ev);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(bodies[0]!.max_tokens).toBe(4096);
    expect(bodies[1]!.max_tokens).toBeLessThan(bodies[0]!.max_tokens);
    const size = (b: { messages: Array<{ content: string }> }) => b.messages.reduce((n, m) => n + m.content.length, 0);
    expect(size(bodies[1]!)).toBeLessThan(size(bodies[0]!));
    expect(joined(out, 'content')).toBe('OK');
  });

  it('retries on an in-stream context error before any token, but not after tokens', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        const text = calls === 1 ? 'data: {"error":{"message":"context length exceeded"}}\n\n' : sse([{ content: 'B' }], { finish: 'stop' });
        return new Response(text, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }),
    );
    const out: StreamEvent[] = [];
    for await (const ev of streamChat(baseRequest, new AbortController().signal)) out.push(ev);
    expect(calls).toBe(2);
    expect(joined(out, 'content')).toBe('B');

    calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return new Response('data: {"choices":[{"delta":{"content":"A"}}]}\n\ndata: {"error":{"message":"context length exceeded"}}\n\n', { status: 200 });
      }),
    );
    const out2: StreamEvent[] = [];
    for await (const ev of streamChat(baseRequest, new AbortController().signal)) out2.push(ev);
    expect(calls).toBe(1);
    expect(out2.at(-1)).toMatchObject({ type: 'error', code: 'UPSTREAM_ERROR' });
  });

  it('does not retry non-context errors and reports aborts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"model not loaded"}}', { status: 404 })));
    const out: StreamEvent[] = [];
    for await (const ev of streamChat(baseRequest, new AbortController().signal)) out.push(ev);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: 'error', code: 'HTTP_ERROR' });

    const ac = new AbortController();
    ac.abort();
    const out2: StreamEvent[] = [];
    for await (const ev of streamChat(baseRequest, ac.signal)) out2.push(ev);
    expect(out2).toEqual([{ type: 'error', code: 'ABORTED', message: expect.any(String) }]);
  });
});
