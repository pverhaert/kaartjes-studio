import { describe, expect, it } from 'vite-plus/test';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  buildBezierPath,
  clampZoom,
  computeBatchLayout,
  computeCardSizeForAspectRatio,
  computeCenterNodesViewport,
  computeFitViewport,
  getNodesBoundingBox,
  resolveSafeRect,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
} from './canvasMath';

describe('clampZoom', () => {
  it('keeps values inside [MIN_ZOOM, MAX_ZOOM]', () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(5)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('respects custom bounds', () => {
    expect(clampZoom(2, 0.5, 1.5)).toBe(1.5);
    expect(clampZoom(0.2, 0.5, 1.5)).toBe(0.5);
  });
});

describe('screenToWorld / worldToScreen', () => {
  it('are exact inverses across zoom and pan offsets', () => {
    const viewport = { x: 180, y: -95, zoom: 1.75 };
    const screen = { x: 640, y: 420 };
    const world = screenToWorld(screen, viewport);
    const roundTripped = worldToScreen(world, viewport);

    expect(roundTripped.x).toBeCloseTo(screen.x, 6);
    expect(roundTripped.y).toBeCloseTo(screen.y, 6);
  });

  it('maps origin correctly', () => {
    expect(worldToScreen({ x: 0, y: 0 }, { x: 50, y: 75, zoom: 2 })).toEqual({
      x: 50,
      y: 75,
    });
    expect(screenToWorld({ x: 50, y: 75 }, { x: 50, y: 75, zoom: 2 })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe('zoomAtPoint', () => {
  it('keeps the world point under the cursor stationary while zooming in', () => {
    const viewport = { x: 120, y: 80, zoom: 1 };
    const cursor = { x: 500, y: 300 };
    const worldBefore = screenToWorld(cursor, viewport);

    const zoomed = zoomAtPoint(viewport, cursor, 1.6);
    const worldAfter = screenToWorld(cursor, zoomed);

    expect(zoomed.zoom).toBeCloseTo(1.6, 6);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);
  });

  it('clamps zoom to valid range and preserves anchor', () => {
    const viewport = { x: 0, y: 0, zoom: 1 };
    const cursor = { x: 250, y: 200 };
    const zoomedOut = zoomAtPoint(viewport, cursor, 0.01);
    const zoomedIn = zoomAtPoint(viewport, cursor, 99);

    expect(zoomedOut.zoom).toBe(MIN_ZOOM);
    expect(zoomedIn.zoom).toBe(MAX_ZOOM);
    expect(screenToWorld(cursor, zoomedIn).x).toBeCloseTo(cursor.x, 6);
    expect(screenToWorld(cursor, zoomedIn).y).toBeCloseTo(cursor.y, 6);
  });
});

describe('resolveSafeRect', () => {
  it('returns the unobstructed rectangle for normal insets', () => {
    expect(
      resolveSafeRect({ width: 1440, height: 900 }, { left: 360, right: 360, top: 80, bottom: 40 }),
    ).toEqual({ x: 360, y: 80, width: 720, height: 780 });
  });

  it('falls back per axis when insets leave less than 120px', () => {
    expect(
      resolveSafeRect({ width: 800, height: 600 }, { left: 360, right: 360, top: 80, bottom: 20 }),
    ).toEqual({ x: 0, y: 80, width: 800, height: 500 });

    expect(
      resolveSafeRect(
        { width: 1200, height: 300 },
        { left: 100, right: 100, top: 150, bottom: 100 },
      ),
    ).toEqual({ x: 100, y: 0, width: 1000, height: 300 });
  });
});

describe('getNodesBoundingBox / computeFitViewport', () => {
  it('returns null bounding box for empty nodes', () => {
    expect(getNodesBoundingBox([])).toBeNull();
  });

  it('centers empty canvas gracefully', () => {
    const vp = computeFitViewport([], { width: 1200, height: 800 });
    expect(vp).toEqual({ x: 600, y: 400, zoom: 1 });
  });

  it('centers empty canvas inside unobstructed safe area', () => {
    const vp = computeFitViewport(
      [],
      { width: 1440, height: 900 },
      { insets: { left: 360, right: 200, top: 80, bottom: 20 } },
    );
    expect(vp).toEqual({ x: 360 + 880 / 2, y: 80 + 800 / 2, zoom: 1 });
  });

  it('fits multiple nodes inside the stage with padding', () => {
    const nodes = [
      { posX: 0, posY: 0, width: 300, height: 400 },
      { posX: 600, posY: 200, width: 300, height: 400 },
    ];
    const stage = { width: 1000, height: 700 };
    const vp = computeFitViewport(nodes, stage, { padding: 50, maxZoom: 1.5 });

    const topLeft = worldToScreen({ x: 0, y: 0 }, vp);
    const bottomRight = worldToScreen({ x: 900, y: 600 }, vp);

    expect(topLeft.x).toBeGreaterThanOrEqual(49.9);
    expect(topLeft.y).toBeGreaterThanOrEqual(49.9);
    expect(bottomRight.x).toBeLessThanOrEqual(stage.width - 49.9);
    expect(bottomRight.y).toBeLessThanOrEqual(stage.height - 49.9);

    const centerScreen = worldToScreen({ x: 450, y: 300 }, vp);
    expect(centerScreen.x).toBeCloseTo(stage.width / 2, 4);
    expect(centerScreen.y).toBeCloseTo(stage.height / 2, 4);
  });

  it('fits multiple nodes inside asymmetric safe insets', () => {
    const nodes = [
      { posX: -200, posY: -150, width: 280, height: 360 },
      { posX: 120, posY: -150, width: 280, height: 360 },
    ];
    const stage = { width: 1440, height: 900 };
    const insets = { left: 360, right: 360, top: 80, bottom: 40 };
    const vp = computeFitViewport(nodes, stage, { padding: 40, insets, maxZoom: 1.5 });

    const safeCenterX = 360 + (1440 - 720) / 2;
    const safeCenterY = 80 + (900 - 120) / 2;
    const screenCenter = worldToScreen({ x: 100, y: 30 }, vp);

    expect(screenCenter.x).toBeCloseTo(safeCenterX, 4);
    expect(screenCenter.y).toBeCloseTo(safeCenterY, 4);

    const topLeft = worldToScreen({ x: -200, y: -150 }, vp);
    const bottomRight = worldToScreen({ x: 400, y: 210 }, vp);
    expect(topLeft.x).toBeGreaterThanOrEqual(360 + 39.9);
    expect(bottomRight.x).toBeLessThanOrEqual(1440 - 360 - 39.9);
    expect(topLeft.y).toBeGreaterThanOrEqual(80 + 39.9);
    expect(bottomRight.y).toBeLessThanOrEqual(900 - 40 - 39.9);
  });
});

describe('computeCenterNodesViewport', () => {
  it('keeps preferredZoom=1 when a single card fits comfortably inside asymmetric insets', () => {
    const single = [{ posX: -140, posY: -180, width: 280, height: 360 }];
    const stage = { width: 1440, height: 900 };
    const insets = { left: 360, right: 240, top: 80, bottom: 20 };

    const vp = computeCenterNodesViewport(single, stage, { insets, padding: 48 });
    expect(vp.zoom).toBe(1);

    const screenCenter = worldToScreen({ x: 0, y: 0 }, vp);
    expect(screenCenter.x).toBeCloseTo(360 + 840 / 2, 4);
    expect(screenCenter.y).toBeCloseTo(80 + 800 / 2, 4);
  });

  it('keeps preferredZoom when 2 variants fit and centers both in the safe area', () => {
    const variants = [
      { posX: -294, posY: -180, width: 280, height: 360 },
      { posX: 14, posY: -180, width: 280, height: 360 },
    ];
    const stage = { width: 1440, height: 900 };
    const insets = { left: 360, right: 360, top: 80, bottom: 20 };
    const vp = computeCenterNodesViewport(variants, stage, { insets, padding: 48 });
    expect(vp.zoom).toBe(1);
    expect(worldToScreen({ x: 0, y: 0 }, vp)).toEqual({ x: 720, y: 480 });
  });

  it('scales down smoothly when 3 variants are wider than the safe area', () => {
    const variants = [
      { posX: -448, posY: -180, width: 280, height: 360 },
      { posX: -140, posY: -180, width: 280, height: 360 },
      { posX: 168, posY: -180, width: 280, height: 360 },
    ];
    const stage = { width: 1440, height: 900 };
    const insets = { left: 360, right: 360, top: 80, bottom: 20 };
    const vp = computeCenterNodesViewport(variants, stage, { insets, padding: 40 });
    expect(vp.zoom).toBeLessThan(1);
    expect(vp.zoom).toBeCloseTo((720 - 80) / 896, 4);

    const leftEdge = worldToScreen({ x: -448, y: -180 }, vp);
    const rightEdge = worldToScreen({ x: 448, y: 180 }, vp);
    expect(leftEdge.x).toBeGreaterThanOrEqual(360 + 39.9);
    expect(rightEdge.x).toBeLessThanOrEqual(1440 - 360 - 39.9);
    expect(worldToScreen({ x: 0, y: 0 }, vp).x).toBeCloseTo(720, 4);
    expect(worldToScreen({ x: 0, y: 0 }, vp).y).toBeCloseTo(480, 4);
  });

  it('honors custom preferredZoom when it fits', () => {
    const single = [{ posX: 0, posY: 0, width: 200, height: 200 }];
    const vp = computeCenterNodesViewport(
      single,
      { width: 1000, height: 800 },
      { preferredZoom: 1.2, maxZoom: 1.5, padding: 40 },
    );
    expect(vp.zoom).toBeCloseTo(1.2, 4);
  });

  it('handles empty node array inside safe rect', () => {
    const vp = computeCenterNodesViewport(
      [],
      { width: 1200, height: 800 },
      { insets: { left: 300, right: 100, top: 80, bottom: 20 }, preferredZoom: 1 },
    );
    expect(vp).toEqual({ x: 300 + 800 / 2, y: 80 + 700 / 2, zoom: 1 });
  });
});

describe('buildBezierPath', () => {
  it('produces valid vertical cubic bezier curve for top-to-bottom iteration', () => {
    const path = buildBezierPath({ x: 100, y: 200 }, { x: 140, y: 500 });
    expect(path.startsWith('M 100 200 C ')).toBe(true);
    expect(path.endsWith('140 500')).toBe(true);
  });

  it('produces horizontal curve when horizontal separation dominates', () => {
    const path = buildBezierPath({ x: 100, y: 200 }, { x: 520, y: 220 });
    expect(path.startsWith('M 100 200 C ')).toBe(true);
    expect(path).toContain(' 200, ');
    expect(path.endsWith('520 220')).toBe(true);
  });

  it('honors explicit orientation override', () => {
    const path = buildBezierPath({ x: 0, y: 0 }, { x: 10, y: 300 }, 'horizontal');
    expect(path).toContain('C 48 0, ');
  });
});

describe('computeBatchLayout', () => {
  it('returns empty array for zero count', () => {
    expect(computeBatchLayout(0, { x: 0, y: 0 })).toEqual([]);
  });

  it('centers a single card around anchor x', () => {
    const rects = computeBatchLayout(1, { x: 500, y: 100 }, { cardWidth: 280 });
    expect(rects).toHaveLength(1);
    expect(rects[0]?.x).toBe(360);
    expect(rects[0]?.y).toBe(100);
    expect(rects[0]?.width).toBe(280);
  });

  it('spaces 3 variants symmetrically with the requested gap', () => {
    const rects = computeBatchLayout(
      3,
      { x: 0, y: 50 },
      { cardWidth: 200, cardHeight: 260, gap: 20 },
    );
    expect(rects).toHaveLength(3);
    expect(rects[0]?.x).toBe(-320);
    expect(rects[1]?.x).toBe(-100);
    expect(rects[2]?.x).toBe(120);
    expect((rects[1]?.x ?? 0) - ((rects[0]?.x ?? 0) + 200)).toBe(20);
    expect((rects[2]?.x ?? 0) - ((rects[1]?.x ?? 0) + 200)).toBe(20);
  });
});

describe('computeCardSizeForAspectRatio', () => {
  it('scales standard ratios proportionally', () => {
    expect(computeCardSizeForAspectRatio('1:1', 280)).toEqual({
      width: 280,
      height: 280,
    });
    expect(computeCardSizeForAspectRatio('3:2', 300)).toEqual({
      width: 300,
      height: 200,
    });
  });

  it('caps height for tall 9:16 cards', () => {
    const size = computeCardSizeForAspectRatio('9:16', 280);
    expect(size.height).toBeLessThanOrEqual(406);
    expect(size.width).toBeLessThan(280);
  });
});
