import { useEffect, useState } from 'react';
import { Download, Maximize2, MessageSquarePlus, Trash2 } from 'lucide-react';

export interface SelectionToolbarProps {
  screenX: number;
  screenY: number;
  onIterate: () => void;
  onFullscreen: () => void;
  onExport: () => void;
  onDelete: () => void;
}

export function SelectionToolbar({
  screenX,
  screenY,
  onIterate,
  onFullscreen,
  onExport,
  onDelete,
}: SelectionToolbarProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (!confirmingDelete) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setConfirmingDelete(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [confirmingDelete]);

  const clampedY = Math.max(68, screenY);

  return (
    <div
      data-canvas-overlay="true"
      className="pointer-events-auto absolute z-20 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-2xl border p-1"
      style={{
        left: `${screenX}px`,
        top: `${clampedY}px`,
        backgroundColor: 'var(--surface)',
        borderColor: 'var(--border-subtle)',
        boxShadow: 'var(--shadow-toolbar)',
      }}
      role="toolbar"
      aria-label="Acties voor geselecteerd kaartje"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {confirmingDelete ? (
        <div className="flex items-center gap-1.5 px-2 py-0.5">
          <span
            className="whitespace-nowrap text-xs font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            Kaartje verwijderen?
          </span>
          <button
            type="button"
            onClick={() => {
              setConfirmingDelete(false);
              onDelete();
            }}
            className="rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: 'var(--danger)',
              color: '#ffffff',
            }}
          >
            Ja, verwijder
          </button>
          <button
            type="button"
            onClick={() => setConfirmingDelete(false)}
            className="rounded-lg px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Annuleren
          </button>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={onIterate}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
            title="Verder itereren vanaf dit kaartje"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            <span>Verder itereren</span>
          </button>

          <button
            type="button"
            onClick={onFullscreen}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-primary)' }}
            title="Volledig scherm bekijken"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Volledig scherm</span>
          </button>

          <button
            type="button"
            onClick={onExport}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-primary)' }}
            title="Exporteren of AI-upscalen"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Exporteren / Upscalen</span>
          </button>

          <span
            className="mx-0.5 h-4 w-px"
            style={{ backgroundColor: 'var(--border-subtle)' }}
            aria-hidden="true"
          />

          <button
            type="button"
            onClick={() => setConfirmingDelete(true)}
            className="flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--danger-soft)]"
            style={{ color: 'var(--danger)' }}
            title="Verwijder dit kaartje"
            aria-label="Verwijderen"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </>
      )}
    </div>
  );
}
