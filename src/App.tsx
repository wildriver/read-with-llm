import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
import { ChatPane } from './components/ChatPane';
import { HeaderBar } from './components/HeaderBar';
import { PdfPane } from './components/PdfPane';
import { SettingsModal } from './components/SettingsModal';
import {
  useLlmChat,
  type RegionSelectionPayload,
  type SelectionPayload,
} from './hooks/useLlmChat';
import { useLlmSettings } from './hooks/useLlmSettings';
import { usePdfDocument } from './hooks/usePdfDocument';
import { useRagIndex } from './hooks/useRagIndex';
import type { SourceSpan } from './types';

export const App: React.FC = () => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'pdf' | 'chat'>('pdf');

  // Shared pause flag: chat streaming pauses background embeddings to prevent LM Studio Auto-Evict thrashing
  const isEmbeddingPausedRef = useRef<boolean>(false);

  const llmSettings = useLlmSettings();
  const pdf = usePdfDocument();
  const initialUrlHandledRef = useRef(false);
  const { loadFromUrl } = pdf;

  useEffect(() => {
    if (initialUrlHandledRef.current) return;
    const param = new URLSearchParams(window.location.search).get('url')?.trim();
    if (!param) {
      initialUrlHandledRef.current = true;
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || initialUrlHandledRef.current) return;
      initialUrlHandledRef.current = true;
      void loadFromUrl(param);
    });
    return () => {
      cancelled = true;
    };
  }, [loadFromUrl]);

  const rag = useRagIndex({
    documentId: pdf.documentId,
    fileName: pdf.fileName,
    fileSize: pdf.fileSize,
    pageCount: pdf.pageCount,
    pdfDoc: pdf.pdfDoc,
    settings: llmSettings.settings,
    isPausedRef: isEmbeddingPausedRef,
  });

  const chat = useLlmChat({
    documentId: pdf.documentId,
    index: rag.index,
    settings: llmSettings.settings,
    selectedChatModel: llmSettings.selectedChatModel,
    isPausedRef: isEmbeddingPausedRef,
    onModelPossiblyLoaded: () => void llmSettings.refreshModels(),
  });

  const handleExplainSelection = useCallback(
    (selection: SelectionPayload) => {
      setMobileTab('chat');
      void chat.explainSelection(selection);
    },
    [chat],
  );

  const handleExplainRegion = useCallback(
    (region: RegionSelectionPayload) => {
      setMobileTab('chat');
      void chat.explainRegion(region);
    },
    [chat],
  );

  const handleQuoteToDocumentChat = useCallback(
    (selection: SelectionPayload) => {
      setMobileTab('chat');
      chat.quoteToDocumentChat(selection);
    },
    [chat],
  );

  const handleJumpToSource = useCallback(
    (sources: SourceSpan[], label?: string) => {
      setMobileTab('pdf');
      pdf.jumpToSource(sources, label);
    },
    [pdf],
  );

  const handleToggleAutoExplain = useCallback(
    (enabled: boolean) => {
      llmSettings.updateSettings({ autoExplain: enabled });
    },
    [llmSettings],
  );

  return (
    <>
      <AppShell
        mobileActiveTab={mobileTab}
        onMobileTabChange={setMobileTab}
        chatBadgeCount={chat.selectionThreads.length}
        header={
          <HeaderBar
            fileName={pdf.fileName}
            pageCount={pdf.pageCount}
            progress={rag.progress}
            settings={llmSettings.settings}
            activeEndpoint={llmSettings.activeEndpoint}
            selectedChatModel={llmSettings.selectedChatModel}
            isDiscovering={llmSettings.isDiscovering}
            browserLlmStatus={llmSettings.browserLlmStatus}
            onSelectFile={(file) => void pdf.loadPdfFile(file)}
            onLoadUrl={(url) => void pdf.loadFromUrl(url)}
            isLoadingUrl={pdf.isLoadingUrl}
            urlError={pdf.urlError}
            onClearUrlError={pdf.clearUrlError}
            onToggleAutoExplain={handleToggleAutoExplain}
            onOpenSettings={() => setSettingsOpen(true)}
            onJumpToPage={pdf.goToPage}
          />
        }
        leftPane={
          <PdfPane
            pdfDoc={pdf.pdfDoc}
            pageCount={pdf.pageCount}
            isLoading={pdf.isLoading}
            error={pdf.error}
            currentPage={pdf.currentPage}
            zoom={pdf.zoom}
            zoomMode={pdf.zoomMode}
            rotation={pdf.rotation}
            searchOpen={pdf.searchOpen}
            searchQuery={pdf.searchQuery}
            pageTexts={rag.index?.pageTexts ?? null}
            activeHighlight={pdf.activeHighlight}
            jumpTarget={pdf.jumpTarget}
            autoExplain={llmSettings.settings.autoExplain}
            onSelectFile={(file) => void pdf.loadPdfFile(file)}
            onLoadUrl={(url) => void pdf.loadFromUrl(url)}
            isLoadingUrl={pdf.isLoadingUrl}
            urlError={pdf.urlError}
            onClearUrlError={pdf.clearUrlError}
            onCurrentPageChange={pdf.setCurrentPage}
            onGoToPage={pdf.goToPage}
            onZoomIn={pdf.zoomIn}
            onZoomOut={pdf.zoomOut}
            onSetFitWidth={pdf.setFitWidth}
            onSetFittedZoom={pdf.setFittedZoom}
            onRotateClockwise={pdf.rotateClockwise}
            onSearchOpenChange={pdf.setSearchOpen}
            onSearchQueryChange={pdf.setSearchQuery}
            onExplainSelection={handleExplainSelection}
            onExplainRegion={handleExplainRegion}
            onQuoteToDocumentChat={handleQuoteToDocumentChat}
            onClearError={pdf.clearError}
          />
        }
        rightPane={
          <ChatPane
            fileName={pdf.fileName ?? ""}
            hasDocument={Boolean(pdf.documentId)}
            activeThread={chat.activeThread}
            documentThread={chat.documentThread}
            selectionThreads={chat.selectionThreads}
            isStreaming={chat.isStreaming}
            waitingForFirstToken={chat.waitingForFirstToken}
            composerDraft={chat.composerDraft}
            lastError={chat.lastError}
            hasChatModel={Boolean(llmSettings.settings.chatModelId)}
            endpointId={llmSettings.settings.endpointId}
            browserLlmStatus={llmSettings.browserLlmStatus}
            selectedChatModel={llmSettings.selectedChatModel}
            onComposerDraftChange={chat.setComposerDraft}
            onSendMessage={(prompt) => void chat.sendMessage(prompt)}
            onStopGeneration={chat.stopGeneration}
            onSwitchThread={chat.switchThread}
            onSelectDocumentThread={chat.selectDocumentThread}
            onDeleteThread={(id) => void chat.deleteThreadById(id)}
            onJumpToSource={handleJumpToSource}
            onClearError={chat.clearError}
            onOpenSettings={() => setSettingsOpen(true)}
            onPreloadBrowserLlm={() => void llmSettings.preloadBrowserLlm()}
          />
        }
      />

      <SettingsModal
        open={settingsOpen}
        settings={llmSettings.settings}
        endpoints={llmSettings.endpoints}
        isDiscovering={llmSettings.isDiscovering}
        discoveryError={llmSettings.discoveryError}
        hasDocument={Boolean(pdf.documentId)}
        browserLlmStatus={llmSettings.browserLlmStatus}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={llmSettings.updateSettings}
        onRefreshModels={() => void llmSettings.refreshModels()}
        onRetryEmbeddings={rag.retryEmbeddings}
        onPreloadBrowserLlm={() => void llmSettings.preloadBrowserLlm()}
        onUnloadBrowserLlm={() => void llmSettings.unloadBrowserLlm()}
      />
    </>
  );
};
