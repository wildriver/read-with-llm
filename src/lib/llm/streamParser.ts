import type { StreamEvent } from '../../types/index';

/* ------------------------------------------------------------------------- */
/* SSE framing                                                                */
/* ------------------------------------------------------------------------- */

export interface SseMessage {
  event?: string;
  data: string;
  id?: string;
}

/**
 * Incremental Server-Sent Events parser.
 * - UTF-8 decoding is streamed (`decode(chunk, { stream: true })`), so a
 *   multi-byte character split across chunks is never corrupted.
 * - Partial lines are buffered across chunks; `\n`, `\r\n` and `\r` all end a
 *   line, including a `\r\n` pair split across two chunks.
 */
export class SseParser {
  private decoder = new TextDecoder('utf-8');
  private buffer = '';
  private dataLines: string[] = [];
  private eventName: string | undefined;
  private lastId: string | undefined;

  push(chunk: Uint8Array | string): SseMessage[] {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    return this.drain(false);
  }

  /** Call once at end of stream: flushes the decoder, the last line and any pending event. */
  flush(): SseMessage[] {
    this.buffer += this.decoder.decode();
    const out = this.drain(true);
    if (this.buffer.length > 0) {
      this.processLine(this.buffer, out);
      this.buffer = '';
    }
    this.dispatch(out);
    return out;
  }

  private drain(final: boolean): SseMessage[] {
    const out: SseMessage[] = [];
    let start = 0;
    const buf = this.buffer;
    for (let i = 0; i < buf.length; i++) {
      const ch = buf.charCodeAt(i);
      if (ch !== 10 && ch !== 13) continue;
      if (ch === 13) {
        if (i + 1 >= buf.length && !final) break; // maybe a split "\r\n": wait for more
        this.processLine(buf.slice(start, i), out);
        if (buf.charCodeAt(i + 1) === 10) i++;
      } else {
        this.processLine(buf.slice(start, i), out);
      }
      start = i + 1;
    }
    this.buffer = buf.slice(start);
    return out;
  }

  private processLine(line: string, out: SseMessage[]): void {
    if (line === '') {
      this.dispatch(out);
      return;
    }
    if (line.startsWith(':')) return; // comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    switch (field) {
      case 'data':
        this.dataLines.push(value);
        break;
      case 'event':
        this.eventName = value;
        break;
      case 'id':
        this.lastId = value;
        break;
      default:
        break; // retry / unknown fields ignored
    }
  }

  private dispatch(out: SseMessage[]): void {
    if (this.dataLines.length === 0) {
      this.eventName = undefined;
      return;
    }
    const msg: SseMessage = { data: this.dataLines.join('\n') };
    if (this.eventName) msg.event = this.eventName;
    if (this.lastId !== undefined) msg.id = this.lastId;
    out.push(msg);
    this.dataLines = [];
    this.eventName = undefined;
  }
}

/* ------------------------------------------------------------------------- */
/* Reasoning / content splitting                                              */
/* ------------------------------------------------------------------------- */

export interface ChatDelta {
  content?: string | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
}

type TextEvent = Extract<StreamEvent, { type: 'reasoning' | 'content' }>;

const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';
const GEMMA_OPEN_TAG = '<|channel>thought';
const GEMMA_CLOSE_TAG = '<channel|>';

/** Length of the longest suffix of `text` that is a proper prefix of `tag`. */
function partialTagSuffix(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (tag.startsWith(text.slice(text.length - n))) return n;
  }
  return 0;
}

export interface ReasoningSplitterOptions {
  /** True when the model's chat template prefilled `<think>` in the prompt. */
  initialInThinking?: boolean;
}

/**
 * Splits streamed deltas into reasoning vs. answer content.
 * - Native fields: `delta.reasoning_content` or `delta.reasoning` (emitted once
 *   per delta even if a provider fills both).
 * - Inline `<think>…</think>` tags (Qwen / DeepSeek style) AND Gemma 4
 *   `<|channel>thought…<channel|>` blocks in `delta.content` (recognised before
 *   the answer text starts), including tags split across chunk boundaries.
 * - If `options.initialInThinking` is true, starts inside a `<think>` block
 *   waiting for `</think>`.
 * - If the provider streams native reasoning, inline thinking tags are assumed
 *   to duplicate it and are dropped (prevents double emission), without leaking
 *   into content.
 * - An unclosed thinking block at end of stream stays reasoning and is
 *   reported as `reasoningIncomplete`.
 */
export class ReasoningSplitter {
  private inThink = false;
  private activeCloseTag = CLOSE_TAG;
  private pending = '';
  private sawNativeReasoning = false;
  private sawReasoning = false;
  private contentStarted = false;
  private trimNextContent = false;
  private trimNextReasoning = false;

  constructor(options?: ReasoningSplitterOptions) {
    if (options?.initialInThinking) {
      this.inThink = true;
      this.activeCloseTag = CLOSE_TAG;
    }
  }

  push(delta: ChatDelta | null | undefined): TextEvent[] {
    const out: TextEvent[] = [];
    if (!delta) return out;
    const native =
      typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
          ? delta.reasoning
          : '';
    if (native) {
      this.sawNativeReasoning = true;
      this.emitReasoning(native, out, true);
    }
    if (typeof delta.content === 'string' && delta.content.length > 0) this.processContent(delta.content, out);
    return out;
  }

  finish(finishReason?: string): { events: TextEvent[]; reasoningIncomplete: boolean } {
    const out: TextEvent[] = [];
    if (this.pending) {
      if (this.inThink) this.emitReasoning(this.pending, out, false);
      else this.emitContent(this.pending, out);
      this.pending = '';
    }
    const reasoningIncomplete = this.inThink || (finishReason === 'length' && this.sawReasoning && !this.contentStarted);
    return { events: out, reasoningIncomplete };
  }

  get hasEmittedText(): boolean {
    return this.sawReasoning || this.contentStarted;
  }

  private processContent(chunk: string, out: TextEvent[]): void {
    let text = this.pending + chunk;
    this.pending = '';
    while (text.length > 0) {
      if (!this.inThink) {
        // A reasoning block only opens at the very start of the answer
        // (leading whitespace allowed). A literal "<think>" later in the
        // answer (e.g. explaining reasoning models) is plain content and must
        // not swallow the rest of the reply.
        if (!this.contentStarted) {
          const rest = text.replace(/^\s+/, '');
          if (rest.startsWith(OPEN_TAG)) {
            this.inThink = true;
            this.activeCloseTag = CLOSE_TAG;
            text = rest.slice(OPEN_TAG.length);
            continue;
          }
          if (rest.startsWith(GEMMA_OPEN_TAG)) {
            this.inThink = true;
            this.activeCloseTag = GEMMA_CLOSE_TAG;
            this.trimNextReasoning = true;
            text = rest.slice(GEMMA_OPEN_TAG.length);
            continue;
          }
          if (OPEN_TAG.startsWith(rest) || GEMMA_OPEN_TAG.startsWith(rest)) {
            this.pending = text; // possibly a tag split across chunks
            return;
          }
        }
        this.emitContent(text, out);
        return;
      }
      const closeTag = this.activeCloseTag;
      const idx = text.indexOf(closeTag);
      if (idx >= 0) {
        this.emitReasoning(text.slice(0, idx), out, false);
        this.inThink = false;
        this.trimNextContent = true;
        text = text.slice(idx + closeTag.length);
        continue;
      }
      const keep = partialTagSuffix(text, closeTag);
      this.emitReasoning(text.slice(0, text.length - keep), out, false);
      this.pending = text.slice(text.length - keep);
      return;
    }
  }

  private emitReasoning(text: string, out: TextEvent[], native: boolean): void {
    if (!text) return;
    // Inline <think> text duplicated by native reasoning fields is dropped.
    if (!native && this.sawNativeReasoning) return;
    if (!native && this.trimNextReasoning) {
      text = text.replace(/^\r?\n/, '');
      if (!text) return;
      this.trimNextReasoning = false;
    }
    this.sawReasoning = true;
    out.push({ type: 'reasoning', text });
  }

  private emitContent(text: string, out: TextEvent[]): void {
    if (!text) return;
    if (!this.contentStarted || this.trimNextContent) {
      text = text.replace(/^\s+/, '');
      if (!text) return;
    }
    this.trimNextContent = false;
    this.contentStarted = true;
    out.push({ type: 'content', text });
  }
}

/* ------------------------------------------------------------------------- */
/* Full chat-completions stream → StreamEvent                                 */
/* ------------------------------------------------------------------------- */

/**
 * `done` event with extra metadata. Structural subtype of the shared
 * `StreamEvent` so it flows through `AsyncIterable<StreamEvent>` unchanged.
 */
export interface DoneEvent {
  type: 'done';
  /** Upstream `finish_reason` (undefined if only `[DONE]` was received). */
  finishReason?: string;
  /** True when the stream ended inside an unclosed `<think>` block (or ran out of tokens while reasoning). */
  reasoningIncomplete?: boolean;
  /** Whether the `[DONE]` sentinel was received. */
  receivedDoneSentinel?: boolean;
}

/** Error codes emitted by `parseChatStream` / `streamChat`. */
export const STREAM_ERROR_CODES = {
  ABORTED: 'ABORTED',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  STREAM_INCOMPLETE: 'STREAM_INCOMPLETE',
  NETWORK_ERROR: 'NETWORK_ERROR',
  HTTP_ERROR: 'HTTP_ERROR',
  CONTEXT_LENGTH: 'CONTEXT_LENGTH',
} as const;

export function isReasoningIncomplete(event: StreamEvent): boolean {
  return event.type === 'done' && (event as DoneEvent).reasoningIncomplete === true;
}

export function isAbortEvent(event: StreamEvent): boolean {
  return event.type === 'error' && event.code === STREAM_ERROR_CODES.ABORTED;
}

export function extractErrorMessage(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec.message === 'string') return rec.message;
    if ('error' in rec) return extractErrorMessage(rec.error);
    if (typeof rec.detail === 'string') return rec.detail;
  }
  return null;
}

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err instanceof Error && err.name === 'AbortError');
}

/**
 * Parses an OpenAI-compatible chat-completions SSE body.
 * Terminal events:
 *  - `done`  — `[DONE]` sentinel and/or a `finish_reason` was received
 *  - `error` with code `ABORTED` — the signal aborted / the read was cancelled
 *  - `error` with code `UPSTREAM_ERROR` — provider sent an error inside the stream
 *  - `error` with code `STREAM_INCOMPLETE` — body ended with neither `[DONE]` nor `finish_reason`
 */
export async function* parseChatStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
  const reader = body.getReader();
  const parser = new SseParser();
  const splitter = new ReasoningSplitter();
  let finishReason: string | undefined;
  let sawDone = false;
  let finished = false;

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    outer: while (true) {
      if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      const { done, value } = await reader.read();
      if (signal?.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      const messages = done ? parser.flush() : value ? parser.push(value) : [];
      for (const msg of messages) {
        const data = msg.data.trim();
        if (data === '[DONE]') {
          sawDone = true;
          break outer;
        }
        if (msg.event === 'error') {
          let message = data;
          try {
            message = extractErrorMessage(JSON.parse(data)) ?? data;
          } catch {
            /* plain text */
          }
          for (const ev of splitter.finish(finishReason).events) yield ev;
          finished = true;
          yield { type: 'error', code: STREAM_ERROR_CODES.UPSTREAM_ERROR, message: message || 'Upstream stream error' };
          return;
        }
        if (!data) continue;
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch {
          continue; // ignore non-JSON keep-alives
        }
        if (!json || typeof json !== 'object') continue;
        const rec = json as Record<string, unknown>;
        if (rec.error !== undefined && rec.error !== null) {
          for (const ev of splitter.finish(finishReason).events) yield ev;
          finished = true;
          yield { type: 'error', code: STREAM_ERROR_CODES.UPSTREAM_ERROR, message: extractErrorMessage(rec.error) ?? 'Upstream stream error' };
          return;
        }
        const choices = Array.isArray(rec.choices) ? rec.choices : [];
        const choice = choices[0] as Record<string, unknown> | undefined;
        if (!choice) continue;
        const delta = (choice.delta ?? choice.message) as ChatDelta | undefined;
        for (const ev of splitter.push(delta)) yield ev;
        if (typeof choice.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason;
      }
      if (done) break;
    }
  } catch (err) {
    if (finished) return;
    for (const ev of splitter.finish(finishReason).events) yield ev;
    finished = true;
    if (isAbortError(err, signal)) {
      yield { type: 'error', code: STREAM_ERROR_CODES.ABORTED, message: '生成を中断しました' };
    } else {
      yield { type: 'error', code: STREAM_ERROR_CODES.NETWORK_ERROR, message: err instanceof Error ? err.message : String(err) };
    }
    return;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (sawDone || !finished) {
      void reader.cancel().catch(() => undefined);
    }
  }

  if (finished) return;
  const tail = splitter.finish(finishReason);
  for (const ev of tail.events) yield ev;
  if (sawDone || finishReason) {
    const done: DoneEvent = { type: 'done', reasoningIncomplete: tail.reasoningIncomplete, receivedDoneSentinel: sawDone };
    if (finishReason) done.finishReason = finishReason;
    yield done;
  } else {
    yield { type: 'error', code: STREAM_ERROR_CODES.STREAM_INCOMPLETE, message: '応答ストリームが途中で終了しました' };
  }
}
