import type { PdfRect } from '../../types';

export function normalizePdfRect(x1: number, y1: number, x2: number, y2: number): PdfRect {
  const xMin = Math.min(x1, x2);
  const yMin = Math.min(y1, y2);
  const xMax = Math.max(x1, x2, xMin + 0.5);
  const yMax = Math.max(y1, y2, yMin + 0.5);
  return [xMin, yMin, xMax, yMax] as const;
}

/**
 * Pure helper (free of pdfjs-dist / DOM globals so Node tests can import it directly).
 * Converts a client-space drag rectangle on a PDF page container into a
 * normalized unrotated PDF user-space `PdfRect`, clamped to page bounds.
 * Returns `null` if the box is too small to represent a meaningful region.
 */
export function clientBoxToPdfRect(
  box: { left: number; top: number; right: number; bottom: number },
  containerRect: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number; convertToPdfPoint(x: number, y: number): number[] },
): PdfRect | null {
  const relLeft = Math.max(0, Math.min(containerRect.width, Math.min(box.left, box.right) - containerRect.left));
  const relRight = Math.max(0, Math.min(containerRect.width, Math.max(box.left, box.right) - containerRect.left));
  const relTop = Math.max(0, Math.min(containerRect.height, Math.min(box.top, box.bottom) - containerRect.top));
  const relBottom = Math.max(0, Math.min(containerRect.height, Math.max(box.top, box.bottom) - containerRect.top));

  if (relRight - relLeft < 10 || relBottom - relTop < 10) {
    return null;
  }

  const sx = containerRect.width > 0 ? viewport.width / containerRect.width : 1;
  const sy = containerRect.height > 0 ? viewport.height / containerRect.height : 1;

  const p1 = viewport.convertToPdfPoint(relLeft * sx, relTop * sy) as [number, number];
  const p2 = viewport.convertToPdfPoint(relRight * sx, relBottom * sy) as [number, number];
  if (
    !Number.isFinite(p1[0]) ||
    !Number.isFinite(p1[1]) ||
    !Number.isFinite(p2[0]) ||
    !Number.isFinite(p2[1])
  ) {
    return null;
  }
  return normalizePdfRect(p1[0], p1[1], p2[0], p2[1]);
}
