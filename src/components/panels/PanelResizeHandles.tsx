import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ResizeDirection } from './useFloatingPanel';

export interface PanelResizeHandlesProps {
  onStartResize: (direction: ResizeDirection, event: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * Edge & corner pointer hitboxes that make any floating panel resizable in both width and height.
 */
export function PanelResizeHandles({ onStartResize }: PanelResizeHandlesProps) {
  return (
    <>
      {/* Edges */}
      <div
        onPointerDown={(e) => onStartResize('n', e)}
        className="absolute inset-x-3 -top-1 z-20 h-2 cursor-ns-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('s', e)}
        className="absolute inset-x-3 -bottom-1 z-20 h-2 cursor-ns-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('w', e)}
        className="absolute inset-y-3 -left-1 z-20 w-2 cursor-ew-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('e', e)}
        className="absolute inset-y-3 -right-1 z-20 w-2 cursor-ew-resize"
        aria-hidden="true"
      />

      {/* Corners */}
      <div
        onPointerDown={(e) => onStartResize('nw', e)}
        className="absolute -left-1 -top-1 z-30 h-3.5 w-3.5 cursor-nwse-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('ne', e)}
        className="absolute -right-1 -top-1 z-30 h-3.5 w-3.5 cursor-nesw-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('sw', e)}
        className="absolute -bottom-1 -left-1 z-30 h-3.5 w-3.5 cursor-nesw-resize"
        aria-hidden="true"
      />
      <div
        onPointerDown={(e) => onStartResize('se', e)}
        className="absolute -bottom-1 -right-1 z-30 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 opacity-40 transition-opacity hover:opacity-90"
        title="Versleep om grootte aan te passen"
        aria-hidden="true"
      >
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" style={{ color: 'var(--text-muted)' }}>
          <path
            d="M9 1L1 9M9 5L5 9"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </>
  );
}
