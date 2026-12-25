import type { CanvasNode, Viewport } from '../types/ipc';

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface FitViewportOptions {
  padding?: number;
  maxZoom?: number;
  minZoom?: number;
  insets?: Partial<SafeInsets>;
}

export interface CenterNodesViewportOptions extends FitViewportOptions {
  preferredZoom?: number;
}

export interface BatchLayoutOptions {
  cardWidth?: number;
  cardHeight?: number;
  gap?: number;
}

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 3.0;
export const DEFAULT_CARD_WIDTH = 280;
export const DEFAULT_BATCH_GAP = 28;
export const DEFAULT_BATCH_VERTICAL_GAP = 96;

export function clampZoom(zoom: number, min: number = MIN_ZOOM, max: number = MAX_ZOOM): number {
  if (!Number.isFinite(zoom)) return 1;
  if (zoom < min) return min;
  if (zoom > max) return max;
  return zoom;
}

export function screenToWorld(point: Point, viewport: Viewport): Point {
  const safeZoom = clampZoom(viewport.zoom);
  return {
    x: (point.x - viewport.x) / safeZoom,
    y: (point.y - viewport.y) / safeZoom,
  };
}

export function worldToScreen(point: Point, viewport: Viewport): Point {
  const safeZoom = clampZoom(viewport.zoom);
  return {
    x: point.x * safeZoom + viewport.x,
    y: point.y * safeZoom + viewport.y,
  };
}

/**
 * Computes a new viewport zoomed around `cursorScreen` so the world point
 * beneath the cursor remains stationary.
 */
export function zoomAtPoint(viewport: Viewport, cursorScreen: Point, nextZoom: number): Viewport {
  const clampedNext = clampZoom(nextZoom);
  const worldBefore = screenToWorld(cursorScreen, viewport);
  return {
    x: cursorScreen.x - worldBefore.x * clampedNext,
    y: cursorScreen.y - worldBefore.y * clampedNext,
    zoom: clampedNext,
  };
}

export function getNodesBoundingBox(
  nodes: Pick<CanvasNode, 'posX' | 'posY' | 'width' | 'height'>[],
): Rect | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of nodes) {
    if (node.posX < minX) minX = node.posX;
    if (node.posY < minY) minY = node.posY;
    if (node.posX + node.width > maxX) maxX = node.posX + node.width;
    if (node.posY + node.height > maxY) maxY = node.posY + node.height;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export const MIN_SAFE_AREA_PX = 120;

/**
 * Resolves the unobstructed canvas rectangle inside `stageSize` after removing
 * floating UI `insets`. Falls back to the full axis when insets would leave less
 * than `MIN_SAFE_AREA_PX` usable space.
 */
export function resolveSafeRect(stageSize: Size, insets?: Partial<SafeInsets>): Rect {
  const safeWidth = Math.max(1, stageSize.width);
  const safeHeight = Math.max(1, stageSize.height);

  const left = Math.max(0, insets?.left ?? 0);
  const right = Math.max(0, insets?.right ?? 0);
  const top = Math.max(0, insets?.top ?? 0);
  const bottom = Math.max(0, insets?.bottom ?? 0);

  const rawW = safeWidth - left - right;
  const rawH = safeHeight - top - bottom;

  const useHorizontal = rawW >= MIN_SAFE_AREA_PX;
  const useVertical = rawH >= MIN_SAFE_AREA_PX;

  return {
    x: useHorizontal ? left : 0,
    y: useVertical ? top : 0,
    width: useHorizontal ? rawW : safeWidth,
    height: useVertical ? rawH : safeHeight,
  };
}

export function computeFitViewport(
  nodes: Pick<CanvasNode, 'posX' | 'posY' | 'width' | 'height'>[],
  stageSize: Size,
  options: FitViewportOptions = {},
): Viewport {
  const padding = options.padding ?? 80;
  const minZoom = options.minZoom ?? MIN_ZOOM;
  const maxZoom = options.maxZoom ?? 1.25;

  const safeRect = resolveSafeRect(stageSize, options.insets);
  const safeCenterX = safeRect.x + safeRect.width / 2;
  const safeCenterY = safeRect.y + safeRect.height / 2;

  const bounds = getNodesBoundingBox(nodes);
  if (!bounds) {
    return { x: safeCenterX, y: safeCenterY, zoom: 1 };
  }

  const availW = Math.max(1, safeRect.width - padding * 2);
  const availH = Math.max(1, safeRect.height - padding * 2);
  const rawZoom = Math.min(availW / bounds.width, availH / bounds.height);
  const zoom = clampZoom(rawZoom, minZoom, maxZoom);

  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;

  return {
    x: safeCenterX - centerX * zoom,
    y: safeCenterY - centerY * zoom,
    zoom,
  };
}

/**
 * Centers `nodes` dead-center inside the unobstructed safe rectangle. Keeps
 * `preferredZoom` when the batch fits comfortably, otherwise scales down smoothly
 * so every node fits inside the safe rectangle with `padding`.
 */
export function computeCenterNodesViewport(
  nodes: Pick<CanvasNode, 'posX' | 'posY' | 'width' | 'height'>[],
  stageSize: Size,
  options: CenterNodesViewportOptions = {},
): Viewport {
  const padding = options.padding ?? 56;
  const minZoom = options.minZoom ?? MIN_ZOOM;
  const maxZoom = options.maxZoom ?? 1.25;
  const preferredZoom = options.preferredZoom ?? 1;

  const safeRect = resolveSafeRect(stageSize, options.insets);
  const safeCenterX = safeRect.x + safeRect.width / 2;
  const safeCenterY = safeRect.y + safeRect.height / 2;

  const bounds = getNodesBoundingBox(nodes);
  if (!bounds) {
    return {
      x: safeCenterX,
      y: safeCenterY,
      zoom: clampZoom(preferredZoom, minZoom, maxZoom),
    };
  }

  const availW = Math.max(1, safeRect.width - padding * 2);
  const availH = Math.max(1, safeRect.height - padding * 2);
  const fitZoom = Math.min(availW / bounds.width, availH / bounds.height);
  const zoom = clampZoom(Math.min(preferredZoom, fitZoom), minZoom, maxZoom);

  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;

  return {
    x: safeCenterX - centerX * zoom,
    y: safeCenterY - centerY * zoom,
    zoom,
  };
}

/**
 * Builds a smooth cubic Bézier SVG path between two world-space anchor points.
 * Uses horizontal tangents when connecting left-to-right/right-to-left (e.g. upscale),
 * or vertical tangents when flowing top-to-bottom (e.g. iteration lineage).
 */
export function buildBezierPath(
  source: Point,
  target: Point,
  orientation: 'auto' | 'vertical' | 'horizontal' = 'auto',
): string {
  const dx = target.x - source.x;
  const dy = target.y - source.y;

  const useHorizontal =
    orientation === 'horizontal' || (orientation === 'auto' && Math.abs(dx) > Math.abs(dy) * 1.15);

  if (useHorizontal) {
    const controlOffset = Math.max(48, Math.min(220, Math.abs(dx) * 0.45));
    const dir = dx >= 0 ? 1 : -1;
    const c1x = source.x + controlOffset * dir;
    const c1y = source.y;
    const c2x = target.x - controlOffset * dir;
    const c2y = target.y;
    return `M ${round(source.x)} ${round(source.y)} C ${round(c1x)} ${round(c1y)}, ${round(c2x)} ${round(c2y)}, ${round(target.x)} ${round(target.y)}`;
  }

  const controlOffset = Math.max(48, Math.min(220, Math.abs(dy) * 0.48));
  const dir = dy >= 0 ? 1 : -1;
  const c1x = source.x;
  const c1y = source.y + controlOffset * dir;
  const c2x = target.x;
  const c2y = target.y - controlOffset * dir;
  return `M ${round(source.x)} ${round(source.y)} C ${round(c1x)} ${round(c1y)}, ${round(c2x)} ${round(c2y)}, ${round(target.x)} ${round(target.y)}`;
}

/**
 * Computes side-by-side world coordinates for a batch of 1–3 generated variants
 * centered around `anchor`.
 */
export function computeBatchLayout(
  count: number,
  anchor: Point,
  options: BatchLayoutOptions = {},
): Rect[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return [];

  const cardWidth = options.cardWidth ?? DEFAULT_CARD_WIDTH;
  const cardHeight = options.cardHeight ?? Math.round((cardWidth * 4) / 3);
  const gap = options.gap ?? DEFAULT_BATCH_GAP;

  const totalWidth = safeCount * cardWidth + (safeCount - 1) * gap;
  const startX = anchor.x - totalWidth / 2;
  const startY = anchor.y;

  const rects: Rect[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    rects.push({
      x: round(startX + i * (cardWidth + gap)),
      y: round(startY),
      width: cardWidth,
      height: cardHeight,
    });
  }
  return rects;
}

export function computeCardSizeForAspectRatio(
  aspectRatio: string,
  baseWidth: number = DEFAULT_CARD_WIDTH,
): Size {
  const parts = aspectRatio.split(':');
  const rw = Number(parts[0]);
  const rh = Number(parts[1]);
  if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
    return { width: baseWidth, height: Math.round((baseWidth * 4) / 3) };
  }
  const ratio = rh / rw;
  if (ratio > 1.45) {
    // Tall cards (e.g. 9:16): cap height so canvas rows remain balanced.
    const height = Math.round(baseWidth * 1.45);
    return { width: Math.round(height / ratio), height };
  }
  return {
    width: Math.round(baseWidth),
    height: Math.round(baseWidth * ratio),
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
