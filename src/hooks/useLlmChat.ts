import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildChatMessages,
  estimateMaxContextChars,
  isReasoningIncomplete,
  streamChat,
} from '../lib/llm';
import { retrieve } from '../lib/rag';
import { deleteThread, loadThreads, saveThread } from '../lib/storage/db';
import type {
  ChatMessage,
  ChatRequest,
  DocumentIndex,
  LlmSettings,
  ModelInfo,
  RetrieveResult,
  SourceSpan,
  Thread,
} from '../types';

export interface SelectionPayload {
  text: string;
  page: number;
  sources: SourceSpan[];
}

export interface RegionSelectionPayload {
  imageDataUrl: string;
  width: number;
  height: number;
  page: number;
  sources: SourceSpan[];
  nearbyText?: string;
}

export interface UseLlmChatParams {
  documentId: string | null;
  index: DocumentIndex | null;
  settings: LlmSettings;
  selectedChatModel: ModelInfo | null;
  isPausedRef: React.MutableRefObject<boolean>;
  onModelPossiblyLoaded?: () => void;
}

export interface UseLlmChatResult {
  ready: boolean;
  importThreads: (incoming: Thread[]) => Promise<void>;
  threads: Thread[];
  activeThread: Thread | null;
  documentThread: Thread | null;
  selectionThreads: Thread[];
  isStreaming: boolean;
  waitingForFirstToken: boolean;
  composerDraft: string;
  setComposerDraft: React.Dispatch<React.SetStateAction<string>>;
  lastError: string | null;
  explainSelection: (selection: SelectionPayload) => Promise<void>;
  explainRegion: (region: RegionSelectionPayload) => Promise<void>;
  quoteToDocumentChat: (selection: SelectionPayload) => void;
  sendMessage: (prompt: string) => Promise<void>;
  stopGeneration: () => void;
  switchThread: (threadId: string) => void;
  selectDocumentThread: () => void;
  deleteThreadById: (threadId: string) => Promise<void>;
  clearError: () => void;
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeDocumentThread(documentId: string): Thread {
  const now = Date.now();
  return {
    id: `doc-${documentId}`,
    documentId,
    scope: { kind: 'document' },
    title: '文書全体への質問',
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeSelectionTitle(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= 28) return compact || '選択箇所の解説';
  return `${compact.slice(0, 28)}…`;
}

function buildCleanHistory(
  messages: ChatMessage[],
  scopeKind: Thread['scope']['kind'],
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const msg of messages) {
    if (msg.status === 'error' || msg.status === 'streaming') continue;
    const content = msg.content.trim();
    if (!content) continue;
    // Never send reasoning text into subsequent prompt history
    history.push({ role: msg.role, content });
  }
  // Ensure strict Jinja chat templates always see a user turn before an assistant turn
  if (history.length > 0 && history[0]!.role === 'assistant') {
    history.unshift({
      role: 'user',
      content:
        scopeKind === 'region'
          ? '囲んだ図・数式を解説してください。'
          : '選択した箇所を簡潔に解説してください。',
    });
  }
  return history;
}

interface ActiveRun {
  documentId: string;
  threadId: string;
  requestId: string;
  controller: AbortController;
}

export function useLlmChat({
  documentId,
  index,
  settings,
  selectedChatModel,
  isPausedRef,
  onModelPossiblyLoaded,
}: UseLlmChatParams): UseLlmChatResult {
  const [readyId,setReadyId] = useState<string | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [waitingForFirstToken, setWaitingForFirstToken] = useState(false);
  const [composerDraft, setComposerDraft] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);

  const threadsRef = useRef<Thread[]>([]);
  threadsRef.current = threads;

  const activeThreadIdRef = useRef<string | null>(null);
  activeThreadIdRef.current = activeThreadId;

  const documentIdRef = useRef<string | null>(null);
  documentIdRef.current = documentId;

  const indexRef = useRef<DocumentIndex | null>(null);
  indexRef.current = index;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const selectedModelRef = useRef(selectedChatModel);
  selectedModelRef.current = selectedChatModel;

  const onModelPossiblyLoadedRef = useRef(onModelPossiblyLoaded);
  onModelPossiblyLoadedRef.current = onModelPossiblyLoaded;

  const activeRunRef = useRef<ActiveRun | null>(null);
  const loadGenRef = useRef(0);

  const abortActiveRun = useCallback(() => {
    const run = activeRunRef.current;
    if (run) {
      run.controller.abort();
      activeRunRef.current = null;
    }
    isPausedRef.current = false;
    setIsStreaming(false);
    setWaitingForFirstToken(false);
  }, [isPausedRef]);

  // Load persisted threads whenever the open PDF document changes
  useEffect(() => {
    abortActiveRun();
    setLastError(null);
    setComposerDraft('');

    setReadyId(null);
    const gen = ++loadGenRef.current;

    if (!documentId) {
      threadsRef.current = [];
      setThreads([]);
      setActiveThreadId(null);
      return;
    }

    const defaultDocThread = makeDocumentThread(documentId);
    threadsRef.current = [defaultDocThread];
    setThreads([defaultDocThread]);
    setActiveThreadId(defaultDocThread.id);

    loadThreads(documentId)
      .then((loaded) => {
        if (gen !== loadGenRef.current) return;

        // Mark any previously interrupted streaming messages cleanly
        const sanitized = loaded.map((t) => ({
          ...t,
          messages: t.messages.map((m) =>
            m.status === 'streaming'
              ? {
                  ...m,
                  status: 'aborted' as const,
                  reasoningIncomplete: Boolean(m.reasoning && !m.content),
                }
              : m,
          ),
        }));

        const hasDocThread = sanitized.some((t) => t.scope.kind === 'document');
        const nextThreads = hasDocThread
          ? sanitized
          : [defaultDocThread, ...sanitized];

        nextThreads.sort((a, b) => {
          if (a.scope.kind === 'document' && b.scope.kind !== 'document') return -1;
          if (a.scope.kind !== 'document' && b.scope.kind === 'document') return 1;
          return b.updatedAt - a.updatedAt;
        });

        const docT = nextThreads.find((t) => t.scope.kind === 'document') ?? nextThreads[0]!;
        threadsRef.current = nextThreads;
        setThreads(nextThreads);
        setActiveThreadId(docT.id);
      })
      .catch(() => {
        if (gen !== loadGenRef.current) return;
        threadsRef.current = [defaultDocThread];
        setThreads([defaultDocThread]);
        setActiveThreadId(defaultDocThread.id);
      }).finally(() => {
        if (gen === loadGenRef.current) setReadyId(documentId);
      });
  }, [documentId, abortActiveRun]);

  useEffect(() => {
    return () => {
      activeRunRef.current?.controller.abort();
      activeRunRef.current = null;
      isPausedRef.current = false;
    };
  }, [isPausedRef]);

  const mutateThread = useCallback(
    (
      targetDocId: string,
      threadId: string,
      updater: (thread: Thread) => Thread,
    ): Thread | null => {
      if (documentIdRef.current !== targetDocId) return null;
      let updatedThread: Thread | null = null;
      const next = threadsRef.current.map((t) => {
        if (t.id !== threadId) return t;
        updatedThread = updater(t);
        return updatedThread;
      });
      threadsRef.current = next;
      setThreads(next);
      return updatedThread;
    },
    [],
  );

  const runChatTurn = useCallback(
    async (
      targetDocId: string,
      thread: Thread,
      userPrompt: string,
      options: {
        isInitialSelectionExplain: boolean;
        appendUserMessage: boolean;
      },
    ) => {
      const curSettings = settingsRef.current;
      const curModel = selectedModelRef.current;

      if (!curSettings.chatModelId) {
        setLastError(
          'モデルが選択されていません。右上のモデル設定から接続先とモデルを確認してください。',
        );
        return;
      }

      if (thread.scope.kind === 'region' && curModel?.vision === 'no') {
        setLastError(
          `選択中のモデル（${curModel.displayName}）は画像入力（Vision）非対応です。ブラウザ内蔵 VLM（Qwen3.5 / Gemma 4）または LM Studio の Vision 対応モデルに切り替えてください。`,
        );
        return;
      }

      // Abort any prior stream cleanly before starting a new request
      if (activeRunRef.current) {
        activeRunRef.current.controller.abort();
        activeRunRef.current = null;
      }

      const requestId = makeId('req');
      const controller = new AbortController();
      const run: ActiveRun = {
        documentId: targetDocId,
        threadId: thread.id,
        requestId,
        controller,
      };
      activeRunRef.current = run;

      const isStillActive = () =>
        activeRunRef.current?.requestId === requestId &&
        activeRunRef.current?.documentId === targetDocId &&
        activeRunRef.current?.threadId === thread.id &&
        documentIdRef.current === targetDocId;

      setLastError(null);
      setIsStreaming(true);
      setWaitingForFirstToken(true);
      // Pause background embeddings while chat streams to avoid LM Studio Auto-Evict thrashing
      isPausedRef.current = true;

      const history = buildCleanHistory(thread.messages, thread.scope.kind);
      const now = Date.now();
      const userMessage: ChatMessage | null = options.appendUserMessage
        ? {
            id: makeId('msg-u'),
            role: 'user',
            content: userPrompt,
            createdAt: now,
            status: 'done',
          }
        : null;

      const assistantId = makeId('msg-a');
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        reasoning: '',
        createdAt: now + 1,
        status: 'streaming',
      };

      const initialUpdated = mutateThread(targetDocId, thread.id, (t) => ({
        ...t,
        messages: userMessage
          ? [...t.messages, userMessage, assistantPlaceholder]
          : [...t.messages, assistantPlaceholder],
        updatedAt: Date.now(),
      }));

      if (initialUpdated) {
        void saveThread(initialUpdated).catch(() => {});
      }

      let reasoningBuf = '';
      let contentBuf = '';
      let receivedAnyToken = false;
      let inReasoning = false;
      let doneReasoningIncomplete = false;
      let finishedStatus: ChatMessage['status'] = 'done';
      let errorMessage: string | undefined;

      try {
        // Retrieve relevant context from RAG index (gracefully handles indexing-in-progress)
        const effectiveContextLength =
          curModel?.contextLength ??
          (curSettings.endpointId === 'browser'
            ? 8192
            : curModel?.maxContextLength
              ? Math.min(curModel.maxContextLength, 8192)
              : undefined);
        const curIndex = indexRef.current;
        const sampleText =
          curIndex && curIndex.documentId === targetDocId
            ? curIndex.chunks.slice(0, 6).map((c) => c.text).join(' ').slice(0, 2000)
            : undefined;
        const maxContextChars = estimateMaxContextChars(
          effectiveContextLength,
          curSettings.maxTokens,
          sampleText,
        );
        const retrievalQuery =
          thread.scope.kind === 'selection'
            ? `${thread.scope.text.slice(0, 600)}\n${userPrompt}`
            : thread.scope.kind === 'region'
              ? `${(thread.scope.nearbyText ?? '').slice(0, 600)}\n${userPrompt}`
              : userPrompt;

        let retrieval: RetrieveResult = {
          modeUsed: 'bm25',
          citations: [],
        };

        if (curIndex && curIndex.documentId === targetDocId && curIndex.bm25Ready) {
          retrieval = await retrieve(curIndex, retrievalQuery, {
            mode: curSettings.ragMode,
            embeddingEndpointId: curSettings.enableEmbeddings
              ? curSettings.embeddingEndpointId
              : null,
            embeddingModelId: curSettings.enableEmbeddings
              ? curSettings.embeddingModelId
              : null,
            signal: controller.signal,
            maxContextChars,
          });
        }

        if (!isStillActive() || controller.signal.aborted) {
          finishedStatus = 'aborted';
          return;
        }

        // Keep `retrieval` intact in ChatRequest so Worker A's full chunk text stays available for prompts.
        const chatRequest: ChatRequest = {
          endpointId: curSettings.endpointId,
          modelId: curSettings.chatModelId,
          contextLength: effectiveContextLength,
          scope: thread.scope,
          userPrompt,
          history,
          retrieval,
          explainStyle: curSettings.explainStyle,
          temperature: curSettings.temperature,
          maxTokens: curSettings.maxTokens,
          isInitialSelectionExplain: options.isInitialSelectionExplain,
        };

        // Display only the citations actually admitted into the prompt budget
        const { usedRetrieval } = buildChatMessages(chatRequest);
        if (usedRetrieval.citations.length > 0) {
          mutateThread(targetDocId, thread.id, (t) => ({
            ...t,
            messages: t.messages.map((m) =>
              m.id === assistantId ? { ...m, citations: usedRetrieval.citations } : m,
            ),
          }));
        }

        const stream = streamChat(chatRequest, controller.signal);

        for await (const event of stream) {
          if (!isStillActive()) {
            finishedStatus = 'aborted';
            break;
          }

          if (event.type === 'reasoning') {
            if (!receivedAnyToken) {
              receivedAnyToken = true;
              setWaitingForFirstToken(false);
            }
            inReasoning = true;
            reasoningBuf += event.text;
            const snapshotReasoning = reasoningBuf;
            mutateThread(targetDocId, thread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, reasoning: snapshotReasoning } : m,
              ),
            }));
          } else if (event.type === 'content') {
            if (!receivedAnyToken) {
              receivedAnyToken = true;
              setWaitingForFirstToken(false);
            }
            inReasoning = false;
            contentBuf += event.text;
            const snapshotContent = contentBuf;
            mutateThread(targetDocId, thread.id, (t) => ({
              ...t,
              messages: t.messages.map((m) =>
                m.id === assistantId ? { ...m, content: snapshotContent } : m,
              ),
            }));
          } else if (event.type === 'error') {
            if (event.code === 'ABORTED') {
              finishedStatus = 'aborted';
              break;
            }
            finishedStatus = 'error';
            const errMsg =
              typeof event.message === 'string' && event.message.length > 0
                ? event.message
                : `エラーが発生しました (${event.code})`;
            errorMessage = errMsg;
            setLastError(errMsg);
            break;
          } else if (event.type === 'done') {
            finishedStatus = 'done';
            doneReasoningIncomplete = isReasoningIncomplete(event);
            break;
          }
        }
      } catch (err) {
        const isAbort =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError');
        if (isAbort) {
          finishedStatus = 'aborted';
        } else {
          finishedStatus = 'error';
          const errMsg =
            err instanceof Error ? err.message : '応答の生成中にエラーが発生しました。';
          errorMessage = errMsg;
          if (isStillActive()) {
            setLastError(errMsg);
          }
        }
      } finally {
        const reasoningIncomplete =
          doneReasoningIncomplete ||
          (finishedStatus !== 'done' &&
            Boolean(reasoningBuf.trim()) &&
            (!contentBuf.trim() || inReasoning));

        const finalThread = mutateThread(targetDocId, thread.id, (t) => ({
          ...t,
          messages: t.messages.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: contentBuf,
                  reasoning: reasoningBuf || undefined,
                  reasoningIncomplete: reasoningIncomplete || undefined,
                  status: finishedStatus,
                  errorMessage,
                }
              : m,
          ),
          updatedAt: Date.now(),
        }));

        if (finalThread) {
          void saveThread(finalThread).catch(() => {});
        }

        if (activeRunRef.current?.requestId === requestId) {
          activeRunRef.current = null;
          isPausedRef.current = false;
          setIsStreaming(false);
          setWaitingForFirstToken(false);
        }

        if (finishedStatus === 'done' && curSettings.endpointId !== 'browser' && curModel?.loaded !== true) {
          onModelPossiblyLoadedRef.current?.();
        }
      }
    },
    [isPausedRef, mutateThread],
  );

  const explainSelection = useCallback(
    async (selection: SelectionPayload) => {
      const targetDocId = documentIdRef.current;
      if (!targetDocId) return;

      const trimmed = selection.text.trim();
      if (!trimmed) return;

      const now = Date.now();
      const newThread: Thread = {
        id: makeId('sel'),
        documentId: targetDocId,
        scope: {
          kind: 'selection',
          text: trimmed,
          page: selection.page,
          sources: selection.sources,
        },
        title: makeSelectionTitle(trimmed),
        messages: [],
        createdAt: now,
        updatedAt: now,
      };

      const prevSel = threadsRef.current;
      const nextSel = [
        ...prevSel.filter((t) => t.scope.kind === 'document'),
        newThread,
        ...prevSel.filter((t) => t.scope.kind !== 'document'),
      ];
      threadsRef.current = nextSel;
      setThreads(nextSel);
      setActiveThreadId(newThread.id);
      void saveThread(newThread).catch(() => {});

      await runChatTurn(targetDocId, newThread, '選択した箇所をわかりやすく簡潔に解説してください。', {
        isInitialSelectionExplain: true,
        appendUserMessage: false,
      });
    },
    [runChatTurn],
  );

  const explainRegion = useCallback(
    async (region: RegionSelectionPayload) => {
      const targetDocId = documentIdRef.current;
      if (!targetDocId || !region.imageDataUrl) return;

      const now = Date.now();
      const newThread: Thread = {
        id: makeId('reg'),
        documentId: targetDocId,
        scope: {
          kind: 'region',
          imageDataUrl: region.imageDataUrl,
          width: region.width,
          height: region.height,
          page: region.page,
          sources: region.sources,
          ...(region.nearbyText ? { nearbyText: region.nearbyText } : {}),
        },
        title: `p.${region.page} 数式・図の解説`,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };

      const prevReg = threadsRef.current;
      const nextReg = [
        ...prevReg.filter((t) => t.scope.kind === 'document'),
        newThread,
        ...prevReg.filter((t) => t.scope.kind !== 'document'),
      ];
      threadsRef.current = nextReg;
      setThreads(nextReg);
      setActiveThreadId(newThread.id);
      void saveThread(newThread).catch(() => {});

      await runChatTurn(targetDocId, newThread, '囲んだ数式・図の内容を読み取ってわかりやすく解説してください。', {
        isInitialSelectionExplain: true,
        appendUserMessage: false,
      });
    },
    [runChatTurn],
  );

  const quoteToDocumentChat = useCallback((selection: SelectionPayload) => {
    const docT = threadsRef.current.find((t) => t.scope.kind === 'document');
    if (docT) {
      setActiveThreadId(docT.id);
    }
    const compact = selection.text.replace(/\s+/g, ' ').trim();
    const snippet = compact.length > 320 ? `${compact.slice(0, 320)}…` : compact;
    const quoteBlock = `> (p.${selection.page}) ${snippet}\n\n`;
    setComposerDraft((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${quoteBlock}` : quoteBlock));
  }, []);

  const sendMessage = useCallback(
    async (prompt: string) => {
      const targetDocId = documentIdRef.current;
      const trimmed = prompt.trim();
      if (!targetDocId || !trimmed) return;

      const currentThread =
        threadsRef.current.find((t) => t.id === activeThreadIdRef.current) ??
        threadsRef.current.find((t) => t.scope.kind === 'document');
      if (!currentThread) return;

      await runChatTurn(targetDocId, currentThread, trimmed, {
        isInitialSelectionExplain: false,
        appendUserMessage: true,
      });
    },
    [runChatTurn],
  );

  const stopGeneration = useCallback(() => {
    const run = activeRunRef.current;
    if (run) {
      run.controller.abort();
    }
  }, []);

  const switchThread = useCallback((threadId: string) => {
    setLastError(null);
    setActiveThreadId(threadId);
  }, []);

  const selectDocumentThread = useCallback(() => {
    setLastError(null);
    const docT = threadsRef.current.find((t) => t.scope.kind === 'document');
    if (docT) {
      setActiveThreadId(docT.id);
    }
  }, []);

  const deleteThreadById = useCallback(
    async (threadId: string) => {
      const targetDocId = documentIdRef.current;
      if (!targetDocId) return;

      const target = threadsRef.current.find((t) => t.id === threadId);
      if (!target || target.scope.kind === 'document') return;

      if (activeRunRef.current?.threadId === threadId) {
        abortActiveRun();
      }

      setThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId);
        threadsRef.current = next;
        return next;
      });

      if (activeThreadIdRef.current === threadId) {
        const docT = threadsRef.current.find((t) => t.scope.kind === 'document');
        setActiveThreadId(docT?.id ?? null);
      }

      await deleteThread(targetDocId, threadId).catch(() => {});
    },
    [abortActiveRun],
  );

  const clearError = useCallback(() => {
    setLastError(null);
  }, []);

  const documentThread = useMemo(
    () => threads.find((t) => t.scope.kind === 'document') ?? null,
    [threads],
  );

  const selectionThreads = useMemo(
    () => threads.filter((t) => t.scope.kind === 'selection' || t.scope.kind === 'region'),
    [threads],
  );

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? documentThread,
    [threads, activeThreadId, documentThread],
  );

  return {
    ready: !!documentId && readyId === documentId,
    importThreads: async incoming => {
      if (!documentId || documentId !== documentIdRef.current || readyId !== documentId ||
          activeRunRef.current || incoming.some(t=>t.documentId!==documentId)) throw Error('PDFを確認してください。');
      const current = threadsRef.current;
      const doc = current.find(t=>t.scope.kind==='document')!;
      const sharedDoc = incoming.find(t=>t.scope.kind==='document');
      const merged = sharedDoc ? {...doc, updatedAt:Date.now(), messages:[
        ...doc.messages, ...sharedDoc.messages.map((m,i)=>i?m:{...m,content:'【共有された議論】\n'+m.content})
      ]} : doc;
      const additions = incoming.filter(t=>t.scope.kind!=='document');
      const next = [merged,...additions,...current.filter(t=>t!==doc)];
      threadsRef.current = next;
      setThreads(next);
      setActiveThreadId(sharedDoc ? merged.id : additions[0]!.id);
      await Promise.all([...additions,...(sharedDoc?[merged]:[])].map(saveThread));
    },
    threads,
    activeThread,
    documentThread,
    selectionThreads,
    isStreaming,
    waitingForFirstToken,
    composerDraft,
    setComposerDraft,
    lastError,
    explainSelection,
    explainRegion,
    quoteToDocumentChat,
    sendMessage,
    stopGeneration,
    switchThread,
    selectDocumentThread,
    deleteThreadById,
    clearError,
  };
}
