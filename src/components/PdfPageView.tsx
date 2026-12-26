import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RenderTask } from 'pdfjs-dist';
import {
  TextLayer,
  pdfRectToViewportBox,
  type PDFDocumentProxy,
  type PageRegistryEntry,
  type PageViewport,
} from '../lib/pdf/pdfLoader';
import type { ActiveHighlight, RotationDegrees } from '../hooks/usePdfDocument';

export interface PdfPageViewProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: RotationDegrees;
  shouldRender: boolean;
  estimatedWidth: number;
  estimatedHeight: number;
  highlight: ActiveHighlight | null;
  isSearchMatchPage?: boolean;
  onRegisterPage: (pageNumber: number, entry: PageRegistryEntry | null) => void;
  onPageMeasured: (
    pageNumber: number,
    unrotatedWidth: number,
    unrotatedHeight: number,
    inherentRotate: number,
  ) => void;
  pageRefCallback: (pageNumber: number, el: HTMLDivElement | null) => void;
}

export const PdfPageView: React.FC<PdfPageViewProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    rotation,
    shouldRender,
    estimatedWidth,
    estimatedHeight,
    highlight,
    isSearchMatchPage = false,
    onRegisterPage,
    onPageMeasured,
    pageRefCallback,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);

    const [viewport, setViewport] = useState<PageViewport | null>(null);
    const [renderStatus, setRenderStatus] = useState<'idle' | 'rendering' | 'done'>('idle');

    const setRefs = (el: HTMLDivElement | null) => {
      containerRef.current = el;
      pageRefCallback(pageNumber, el);
    };

    useEffect(() => {
      const canvas = canvasRef.current;
      const textLayerEl = textLayerRef.current;
      const containerEl = containerRef.current;

      if (!shouldRender) {
        onRegisterPage(pageNumber, null);
        setRenderStatus('idle');
        if (textLayerEl) {
          textLayerEl.replaceChildren();
        }
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }

      let cancelled = false;
      let renderTask: RenderTask | null = null;
      let textLayerInstance: TextLayer | null = null;

      setRenderStatus('rendering');

      const run = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1, rotation: 0 });
          onPageMeasured(pageNumber, baseViewport.width, baseViewport.height, page.rotate);

          const effectiveRotation = (page.rotate + rotation) % 360;
          const nextViewport = page.getViewport({
            scale,
            rotation: effectiveRotation,
          });
          if (cancelled) return;

          setViewport(nextViewport);

          if (containerEl) {
            onRegisterPage(pageNumber, {
              element: containerEl,
              viewport: nextViewport,
            });
          }

          // Render Canvas at devicePixelRatio while keeping CSS dimensions at viewport size
          if (canvas) {
            const dpr = Math.min(window.devicePixelRatio || 1, 3);
            const cssWidth = Math.floor(nextViewport.width);
            const cssHeight = Math.floor(nextViewport.height);
            canvas.width = Math.max(1, Math.floor(nextViewport.width * dpr));
            canvas.height = Math.max(1, Math.floor(nextViewport.height * dpr));
            canvas.style.width = `${cssWidth}px`;
            canvas.style.height = `${cssHeight}px`;

            // Clear canvas before drawing
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.clearRect(0, 0, canvas.width, canvas.height);
            }

            renderTask = page.render({
              canvas,
              viewport: nextViewport,
              transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            });

            await renderTask.promise;
          }

          if (cancelled) return;

          // Render PDF.js v5.4.624 TextLayer sharing the exact same CSS PageViewport
          if (textLayerEl) {
            textLayerEl.replaceChildren();
            const textContent = await page.getTextContent();
            if (cancelled) return;

            textLayerInstance = new TextLayer({
              textContentSource: textContent,
              container: textLayerEl,
              viewport: nextViewport,
            });
            await textLayerInstance.render();
          }

          if (!cancelled) {
            setRenderStatus('done');
          }
        } catch (err) {
          if (cancelled) return;
          const name = err instanceof Error ? err.name : '';
          if (name === 'RenderingCancelledException' || name === 'AbortException') {
            return;
          }
          // Non-fatal render error on single page
        }
      };

      void run();

      return () => {
        cancelled = true;
        if (renderTask) {
          try {
            renderTask.cancel();
          } catch {
            // Ignore cancel errors
          }
        }
        if (textLayerInstance) {
          try {
            textLayerInstance.cancel();
          } catch {
            // Ignore cancel errors
          }
        }
        onRegisterPage(pageNumber, null);
      };
    }, [pdfDoc, pageNumber, scale, rotation, shouldRender, onRegisterPage, onPageMeasured]);

    const displayWidth = viewport ? Math.floor(viewport.width) : Math.floor(estimatedWidth);
    const displayHeight = viewport ? Math.floor(viewport.height) : Math.floor(estimatedHeight);

    const highlightBoxes = useMemo(() => {
      if (!highlight || !viewport || highlight.rects.length === 0) return [];
      return highlight.rects.map((rect) => pdfRectToViewportBox(rect, viewport));
    }, [highlight, viewport]);

    const userUnit = viewport?.userUnit ?? 1;
    const totalScaleFactor = (viewport?.scale ?? scale) * userUnit;

    const cssVars = {
      width: `${displayWidth}px`,
      height: `${displayHeight}px`,
      '--scale-factor': String(viewport?.scale ?? scale),
      '--user-unit': String(userUnit),
      '--total-scale-factor': String(totalScaleFactor),
      '--scale-round-x': '1px',
      '--scale-round-y': '1px',
    } as React.CSSProperties;

    return (
      <div
        ref={setRefs}
        data-page-number={pageNumber}
        style={cssVars}
        className={`pdf-page-container relative mx-auto shrink-0 select-text bg-white shadow-sm ring-1 transition-shadow ${
          isSearchMatchPage
            ? 'ring-amber-400/90 shadow-md'
            : highlight
              ? 'ring-indigo-300 shadow-md'
              : 'ring-stone-300/70'
        }`}
      >
        {/* Canvas layer */}
        <canvas
          ref={canvasRef}
          className="block select-none bg-white"
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
          }}
        />

        {/* Subtle placeholder shimmer before first paint */}
        {renderStatus !== 'done' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-stone-50/40">
            {shouldRender && (
              <span className="rounded-md bg-white/85 px-2.5 py-1 text-[11px] font-medium text-stone-400 shadow-2xs ring-1 ring-stone-200/70">
                p.{pageNumber}
              </span>
            )}
          </div>
        )}

        {/* Citation / Jump highlight overlay (rendered beneath text selection interaction via pointer-events-none) */}
        {highlight && highlightBoxes.length > 0 && (
          <div
            key={highlight.nonce}
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            aria-label={highlight.label ? `参照箇所 ${highlight.label}` : '参照箇所ハイライト'}
          >
            {highlightBoxes.map((box, idx) => (
              <div
                key={`${highlight.nonce}-${idx}`}
                style={{
                  left: `${box.left - 2}px`,
                  top: `${box.top - 1}px`,
                  width: `${box.width + 4}px`,
                  height: `${box.height + 2}px`,
                }}
                className="citation-highlight-rect absolute rounded-[3px] bg-indigo-400/24 ring-1 ring-indigo-500/55"
              />
            ))}
          </div>
        )}

        {/* PDF.js v5.4.624 TextLayer */}
        <div ref={textLayerRef} className="textLayer" />

        {/* Subtle page number badge at bottom-right corner */}
        <div className="pointer-events-none absolute bottom-2 right-2.5 z-20 select-none rounded bg-stone-900/55 px-1.5 py-0.5 text-[10px] font-medium text-white/90 opacity-0 transition-opacity hover:opacity-100">
          {pageNumber}
        </div>
      </div>
    );
  },
);

PdfPageView.displayName = 'PdfPageView';
