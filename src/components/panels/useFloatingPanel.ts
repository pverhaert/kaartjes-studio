import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface UseFloatingPanelOptions {
  storageKey: string;
  getDefaultRect: () => PanelRect;
  minWidth?: number;
  minHeight?: number;
  margin?: number;
}

const DEFAULT_MARGIN = 8;

function clampRect(
  rect: PanelRect,
  minWidth: number,
  minHeight: number,
  margin: number,
): PanelRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;

  const maxW = Math.max(minWidth, vw - margin * 2);
  const maxH = Math.max(minHeight, vh - margin * 2);
  const width = Math.min(Math.max(rect.width, minWidth), maxW);
  const height = Math.min(Math.max(rect.height, minHeight), maxH);

  const maxX = Math.max(margin, vw - width - margin);
  const maxY = Math.max(margin, vh - height - margin);
  const x = Math.min(Math.max(rect.x, margin), maxX);
  const y = Math.min(Math.max(rect.y, margin), maxY);

  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function loadStoredRect(
  storageKey: string,
  fallback: PanelRect,
  minWidth: number,
  minHeight: number,
  margin: number,
): PanelRect {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return clampRect(fallback, minWidth, minHeight, margin);
    const parsed = JSON.parse(raw) as Partial<PanelRect>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y) &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.height)
    ) {
      return clampRect(
        { x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height },
        minWidth,
        minHeight,
        margin,
      );
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  return clampRect(fallback, minWidth, minHeight, margin);
}

function saveStoredRect(storageKey: string, rect: PanelRect): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(rect));
  } catch {
    // Ignore quota or storage errors.
  }
}

interface ActiveInteraction {
  mode: 'drag' | 'resize';
  direction?: ResizeDirection;
  startPointerX: number;
  startPointerY: number;
  startRect: PanelRect;
  pointerId: number;
  target: HTMLElement;
}

export function useFloatingPanel({
  storageKey,
  getDefaultRect,
  minWidth = 260,
  minHeight = 260,
  margin = DEFAULT_MARGIN,
}: UseFloatingPanelOptions) {
  const defaultRectRef = useRef(getDefaultRect);
  defaultRectRef.current = getDefaultRect;

  const [rect, setRect] = useState<PanelRect>(() =>
    loadStoredRect(storageKey, getDefaultRect(), minWidth, minHeight, margin),
  );
  const [isInteracting, setIsInteracting] = useState(false);
  const rectRef = useRef(rect);
  rectRef.current = rect;
  const interactionRef = useRef<ActiveInteraction | null>(null);

  // Keep panel inside the viewport when the window is resized.
  useEffect(() => {
    const handleWindowResize = () => {
      setRect((prev) => clampRect(prev, minWidth, minHeight, margin));
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [margin, minHeight, minWidth]);

  const finishInteraction = useCallback(() => {
    const active = interactionRef.current;
    if (!active) return;
    try {
      if (active.target.hasPointerCapture(active.pointerId)) {
        active.target.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Ignore if already released.
    }
    interactionRef.current = null;
    setIsInteracting(false);
    saveStoredRect(storageKey, rectRef.current);
  }, [storageKey]);

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const active = interactionRef.current;
      if (!active || event.pointerId !== active.pointerId) return;

      const dx = event.clientX - active.startPointerX;
      const dy = event.clientY - active.startPointerY;
      const start = active.startRect;

      if (active.mode === 'drag') {
        setRect(
          clampRect(
            { x: start.x + dx, y: start.y + dy, width: start.width, height: start.height },
            minWidth,
            minHeight,
            margin,
          ),
        );
        return;
      }

      const dir = active.direction ?? 'se';
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let { x, y, width, height } = start;

      if (dir.includes('e')) {
        const maxW = Math.max(minWidth, vw - margin - start.x);
        width = Math.min(Math.max(start.width + dx, minWidth), maxW);
      }
      if (dir.includes('s')) {
        const maxH = Math.max(minHeight, vh - margin - start.y);
        height = Math.min(Math.max(start.height + dy, minHeight), maxH);
      }
      if (dir.includes('w')) {
        const rightEdge = start.x + start.width;
        const nextX = Math.max(margin, Math.min(start.x + dx, rightEdge - minWidth));
        x = nextX;
        width = rightEdge - nextX;
      }
      if (dir.includes('n')) {
        const bottomEdge = start.y + start.height;
        const nextY = Math.max(margin, Math.min(start.y + dy, bottomEdge - minHeight));
        y = nextY;
        height = bottomEdge - nextY;
      }

      setRect({
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      });
    },
    [margin, minHeight, minWidth],
  );

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishInteraction);
    window.addEventListener('pointercancel', finishInteraction);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishInteraction);
      window.removeEventListener('pointercancel', finishInteraction);
    };
  }, [finishInteraction, handlePointerMove]);

  const startDrag = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    if (
      event.target instanceof Element &&
      event.target.closest('button, input, textarea, select, a, [role="button"]')
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Non-fatal fallback: window listeners still track pointer.
    }
    interactionRef.current = {
      mode: 'drag',
      startPointerX: event.clientX,
      startPointerY: event.clientY,
      startRect: rectRef.current,
      pointerId: event.pointerId,
      target,
    };
    setIsInteracting(true);
  }, []);

  const startResize = useCallback(
    (direction: ResizeDirection, event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.currentTarget;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Non-fatal fallback: window listeners still track pointer.
      }
      interactionRef.current = {
        mode: 'resize',
        direction,
        startPointerX: event.clientX,
        startPointerY: event.clientY,
        startRect: rectRef.current,
        pointerId: event.pointerId,
        target,
      };
      setIsInteracting(true);
    },
    [],
  );

  const resetRect = useCallback(() => {
    const next = clampRect(defaultRectRef.current(), minWidth, minHeight, margin);
    setRect(next);
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage errors.
    }
  }, [margin, minHeight, minWidth, storageKey]);

  return {
    rect,
    isInteracting,
    startDrag,
    startResize,
    resetRect,
  };
}
