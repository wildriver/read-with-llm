import React, { useEffect, useMemo, useState } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {
  AlertCircle,
  BookMarked,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ImageOff,
  Loader2,
  StopCircle,
} from 'lucide-react';
import { parseCitationTokens } from '../lib/llm';
import type { ChatMessage, Citation, SourceSpan } from '../types';
import { CitationBadge } from './CitationBadge';

export interface MessageBubbleProps {
  message: ChatMessage;
  onJumpToSource: (sources: SourceSpan[], label?: string) => void;
}

function isSafeHref(href?: string): boolean {
  if (!href) return false;
  try {
    const parsed = new URL(href, 'http://127.0.0.1');
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

function renderChildrenWithCitations(
  children: React.ReactNode,
  citations: Citation[],
  onJumpToSource: (sources: SourceSpan[], label?: string) => void,
): React.ReactNode {
  if (!citations.length) return children;
  return React.Children.map(children, (child, idx) => {
    if (typeof child !== 'string') return child;
    const tokens = parseCitationTokens(child, citations);
    if (tokens.length === 1 && tokens[0]?.kind === 'text') {
      return child;
    }
    return (
      <React.Fragment key={`cit-frag-${idx}`}>
        {tokens.map((tok, tIdx) => {
          if (tok.kind === 'text') {
            return <React.Fragment key={tIdx}>{tok.text}</React.Fragment>;
          }
          return (
            <CitationBadge
              key={tIdx}
              label={tok.label}
              citations={tok.citations}
              onJumpToSource={onJumpToSource}
            />
          );
        })}
      </React.Fragment>
    );
  });
}

export const MessageBubble: React.FC<MessageBubbleProps> = React.memo(
  ({ message, onJumpToSource }) => {
    const [copied, setCopied] = useState(false);
    const [citationsExpanded, setCitationsExpanded] = useState(false);

    const isStreamingReasoning =
      message.status === 'streaming' &&
      Boolean(message.reasoning) &&
      !message.content;

    const [reasoningOpen, setReasoningOpen] = useState<boolean>(isStreamingReasoning);
    const [userToggledReasoning, setUserToggledReasoning] = useState(false);

    // Auto-expand while reasoning streams, then auto-collapse once final answer arrives/finishes
    useEffect(() => {
      if (userToggledReasoning) return;
      if (isStreamingReasoning) {
        setReasoningOpen(true);
      } else if (message.content || message.status !== 'streaming') {
        setReasoningOpen(false);
      }
    }, [isStreamingReasoning, message.content, message.status, userToggledReasoning]);

    const citations = message.citations ?? [];

    const markdownComponents: Components = useMemo(
      () => ({
        // Block external image loading for privacy & security
        img: ({ alt }) => (
          <span className="my-1 inline-flex items-center gap-1 rounded border border-stone-200 bg-stone-100 px-2 py-0.5 text-xs text-stone-500">
            <ImageOff className="h-3 w-3 shrink-0" />
            <span>[画像: {alt || '外部画像は非表示'}]</span>
          </span>
        ),
        a: ({ href, children }) =>
          isSafeHref(href) ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-700 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-900"
            >
              {renderChildrenWithCitations(children, citations, onJumpToSource)}
            </a>
          ) : (
            <span>{children}</span>
          ),
        p: ({ children }) => (
          <p className="mb-2.5 last:mb-0 leading-[1.75]">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </p>
        ),
        li: ({ children }) => (
          <li className="leading-[1.7]">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </li>
        ),
        blockquote: ({ children }) => (
          <blockquote className="my-2.5 border-l-2 border-stone-300 pl-3 text-stone-600">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </blockquote>
        ),
        td: ({ children }) => (
          <td className="border border-stone-200 px-2.5 py-1.5 text-xs">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </td>
        ),
        th: ({ children }) => (
          <th className="border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-left text-xs font-semibold text-stone-700">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </th>
        ),
        strong: ({ children }) => (
          <strong className="font-semibold text-stone-900">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </strong>
        ),
        em: ({ children }) => (
          <em>{renderChildrenWithCitations(children, citations, onJumpToSource)}</em>
        ),
        h1: ({ children }) => (
          <h1 className="mb-2 mt-3 text-base font-semibold text-stone-900 first:mt-0">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </h1>
        ),
        h2: ({ children }) => (
          <h2 className="mb-1.5 mt-3 text-sm font-semibold text-stone-900 first:mt-0">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 className="mb-1 mt-2.5 text-[13px] font-semibold text-stone-800 first:mt-0">
            {renderChildrenWithCitations(children, citations, onJumpToSource)}
          </h3>
        ),
        ul: ({ children }) => (
          <ul className="mb-2.5 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-2.5 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
        ),
        table: ({ children }) => (
          <div className="my-2.5 overflow-x-auto">
            <table className="w-full border-collapse text-xs">{children}</table>
          </div>
        ),
        pre: ({ children }) => (
          <pre className="my-2.5 overflow-x-auto rounded-lg bg-stone-900 p-3 text-xs leading-relaxed text-stone-100">
            {children}
          </pre>
        ),
        code: ({ className, children, ...props }) => {
          const isBlock = Boolean(className);
          if (isBlock) {
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          }
          return (
            <code
              className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[0.85em] text-stone-800"
              {...props}
            >
              {children}
            </code>
          );
        },
        hr: () => <hr className="my-3 border-stone-200" />,
      }),
      [citations, onJumpToSource],
    );

    const handleCopy = async () => {
      if (!message.content) return;
      try {
        await navigator.clipboard.writeText(message.content);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      } catch {
        // Ignore
      }
    };

    if (message.role === 'user') {
      return (
        <div className="flex justify-end">
          <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-stone-900 px-3.5 py-2.5 text-[13.5px] leading-[1.65] text-stone-50 shadow-2xs">
            {message.content}
          </div>
        </div>
      );
    }

    const hasReasoning = Boolean(message.reasoning && message.reasoning.trim().length > 0);

    return (
      <article className="group rounded-2xl border border-stone-200/85 bg-white px-4 py-3.5 shadow-2xs">
        {/* Reasoning disclosure */}
        {hasReasoning && (
          <div className="mb-3 rounded-xl border border-stone-200/80 bg-stone-50/80">
            <button
              type="button"
              onClick={() => {
                setUserToggledReasoning(true);
                setReasoningOpen((v) => !v);
              }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-stone-600 transition-colors hover:text-stone-900"
            >
              <span className="inline-flex items-center gap-1.5">
                {isStreamingReasoning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                ) : (
                  <Brain className="h-3.5 w-3.5 text-stone-400" />
                )}
                <span>{isStreamingReasoning ? '思考プロセスを生成中...' : '思考プロセス'}</span>
              </span>
              {reasoningOpen ? (
                <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
              )}
            </button>
            {reasoningOpen && (
              <div className="max-h-56 overflow-y-auto border-t border-stone-200/70 px-3 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-stone-500">
                {message.reasoning}
              </div>
            )}
            {message.reasoningIncomplete && (
              <div className="flex items-center gap-1.5 border-t border-amber-200/80 bg-amber-50/80 px-3 py-1.5 text-[11px] text-amber-800">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>推論が途中で中断されました（最大トークン到達または停止）</span>
              </div>
            )}
          </div>
        )}

        {/* Main assistant markdown content (NO rehype-raw for security) */}
        {message.content ? (
          <div className="markdown-body text-[13.5px] text-stone-800">
            <Markdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeKatex]}
              components={markdownComponents}
            >
              {message.content}
            </Markdown>
          </div>
        ) : message.status === 'streaming' && !hasReasoning ? (
          <div className="flex items-center gap-2 py-1 text-xs text-stone-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />
            <span>応答を生成中...</span>
          </div>
        ) : null}

        {/* Status notes (aborted / error) */}
        {message.status === 'aborted' && (
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-md bg-stone-100 px-2 py-1 text-[11px] text-stone-500">
            <StopCircle className="h-3.5 w-3.5" />
            <span>生成を中断しました</span>
          </div>
        )}

        {message.status === 'error' && (
          <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
            <span>{message.errorMessage || '応答の生成中にエラーが発生しました。'}</span>
          </div>
        )}

        {/* Footer: Collapsible Citations strip + Copy button */}
        {(citations.length > 0 || (message.content && message.status !== 'streaming')) && (
          <div className="mt-3 flex flex-col gap-2 border-t border-stone-100 pt-2.5">
            <div className="flex items-center justify-between gap-2">
              {citations.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setCitationsExpanded((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900"
                >
                  <BookMarked className="h-3.5 w-3.5 text-indigo-600" />
                  <span>参照箇所 ({citations.length})</span>
                  {citationsExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 text-stone-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-stone-400" />
                  )}
                </button>
              ) : (
                <span />
              )}

              {message.content && message.status !== 'streaming' && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700"
                  title="回答をコピー"
                >
                  {copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span className="text-emerald-700">コピー済</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>コピー</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {citationsExpanded && citations.length > 0 && (
              <div className="space-y-1.5">
                {citations.map((cit) => (
                  <button
                    key={`${cit.sourceId}-${cit.chunkId}`}
                    type="button"
                    onClick={() =>
                      onJumpToSource(
                        cit.sources.length > 0
                          ? cit.sources
                          : [{ page: cit.page, rects: [] }],
                        `${cit.sourceId} (p.${cit.page})`,
                      )
                    }
                    className="flex w-full items-start gap-2 rounded-lg border border-stone-200/80 bg-stone-50/70 px-2.5 py-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40"
                  >
                    <span className="mt-0.5 shrink-0 rounded bg-indigo-100/90 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                      p.{cit.page}
                    </span>
                    <span className="line-clamp-2 text-[11.5px] leading-relaxed text-stone-600">
                      <span className="mr-1 font-semibold text-stone-400">
                        [{cit.sourceId}]
                      </span>
                      {cit.excerpt}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </article>
    );
  },
);

MessageBubble.displayName = 'MessageBubble';
