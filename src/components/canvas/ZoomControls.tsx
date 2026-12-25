import { Maximize2, Minus, Plus } from 'lucide-react';
import { MAX_ZOOM, MIN_ZOOM } from '../../lib/canvasMath';

export interface ZoomControlsProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetZoom: () => void;
  onFitContent: () => void;
}

export function ZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onResetZoom,
  onFitContent,
}: ZoomControlsProps) {
  const percent = Math.round(zoom * 100);
  const canZoomOut = zoom > MIN_ZOOM + 0.001;
  const canZoomIn = zoom < MAX_ZOOM - 0.001;

  return (
    <div
      data-canvas-overlay="true"
      className="studio-palette pointer-events-auto flex items-center gap-0.5 rounded-2xl p-1"
      role="toolbar"
      aria-label="Zoombediening"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={onZoomOut}
        disabled={!canZoomOut}
        className="flex h-8 w-8 items-center justify-center rounded-xl transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-40"
        style={{ color: 'var(--text-primary)' }}
        title="Uitzoomen (Ctrl+-)"
        aria-label="Uitzoomen"
      >
        <Minus className="h-4 w-4" />
      </button>

      <button
        type="button"
        onClick={onResetZoom}
        className="min-w-[52px] rounded-xl px-2 py-1 text-center text-xs font-semibold tabular-nums transition-colors hover:bg-[var(--surface-hover)]"
        style={{ color: 'var(--text-secondary)' }}
        title="Zoom resetten naar 100%"
        aria-label={`Zoomniveau ${percent} procent, klik om naar 100 procent te gaan`}
      >
        {percent}%
      </button>

      <button
        type="button"
        onClick={onZoomIn}
        disabled={!canZoomIn}
        className="flex h-8 w-8 items-center justify-center rounded-xl transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-40"
        style={{ color: 'var(--text-primary)' }}
        title="Inzoomen (Ctrl+=)"
        aria-label="Inzoomen"
      >
        <Plus className="h-4 w-4" />
      </button>

      <span
        className="mx-0.5 h-4 w-px"
        style={{ backgroundColor: 'var(--border-subtle)' }}
        aria-hidden="true"
      />

      <button
        type="button"
        onClick={onFitContent}
        className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
        style={{ color: 'var(--text-primary)' }}
        title="Alle kaartjes passend maken (Ctrl+0)"
      >
        <Maximize2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Passend maken</span>
      </button>
    </div>
  );
}
