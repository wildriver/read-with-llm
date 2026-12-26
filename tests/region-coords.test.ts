import { describe, expect, it } from 'vitest';
import { clientBoxToPdfRect } from '../src/lib/pdf/coords';

function mockViewport(width: number, height: number, scale: number, rotation: 0 | 90 | 180 | 270) {
  return {
    width,
    height,
    convertToPdfPoint(vx: number, vy: number): [number, number] {
      const px = vx / scale;
      const py = vy / scale;
      const unrotW = rotation % 180 === 0 ? width / scale : height / scale;
      const unrotH = rotation % 180 === 0 ? height / scale : width / scale;
      switch (rotation) {
        case 0:
          return [px, unrotH - py];
        case 90:
          return [py, px];
        case 180:
          return [unrotW - px, py];
        case 270:
          return [unrotW - py, unrotH - px];
      }
    },
  };
}

describe('clientBoxToPdfRect', () => {
  it('normalizes drag direction, clamps to page bounds, and converts 0/90/180/270 rotations', () => {
    const vp0 = mockViewport(600, 800, 2, 0);
    const rect0 = clientBoxToPdfRect(
      { left: 260, top: 300, right: 100, bottom: 100 },
      { left: 50, top: 50, width: 600, height: 800 },
      vp0,
    );
    expect(rect0).toEqual([25, 275, 105, 375]);

    // Clamps out-of-bounds drag to container edges
    const clamped = clientBoxToPdfRect(
      { left: -20, top: -10, right: 800, bottom: 1000 },
      { left: 0, top: 0, width: 600, height: 800 },
      vp0,
    );
    expect(clamped).toEqual([0, 0, 300, 400]);

    // Rejects tiny clicks / accidental drags
    expect(
      clientBoxToPdfRect(
        { left: 100, top: 100, right: 105, bottom: 106 },
        { left: 0, top: 0, width: 600, height: 800 },
        vp0,
      ),
    ).toBeNull();

    // 90° rotation maps cleanly into normalized [xMin, yMin, xMax, yMax]
    const vp90 = mockViewport(800, 600, 2, 90);
    const rect90 = clientBoxToPdfRect(
      { left: 40, top: 20, right: 200, bottom: 120 },
      { left: 0, top: 0, width: 800, height: 600 },
      vp90,
    );
    expect(rect90).toEqual([10, 20, 60, 100]);

    // 180° & 270° rotations stay strictly ordered
    for (const rot of [180, 270] as const) {
      const vp = mockViewport(rot === 180 ? 600 : 800, rot === 180 ? 800 : 600, 2, rot);
      const r = clientBoxToPdfRect(
        { left: 40, top: 20, right: 200, bottom: 120 },
        { left: 0, top: 0, width: vp.width, height: vp.height },
        vp,
      );
      expect(r).not.toBeNull();
      expect(r![0]).toBeLessThan(r![2]);
      expect(r![1]).toBeLessThan(r![3]);
    }
  });
});
