import { useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  MessageSquareText,
  Sparkles,
  X,
} from 'lucide-react';
import type { CanvasNode, OccasionItem, StyleItem } from '../../types/ipc';
import {
  formatDateTimeNl,
  getOccasionDisplayLabel,
  getStyleDisplayLabel,
  stripModelPrefix,
} from '../../lib/formatHelpers';

export interface LightboxModalProps {
  open: boolean;
  onClose: () => void;
  node: CanvasNode | null;
  imageUrl: string | null;
  occasions: readonly OccasionItem[];
  styles: readonly StyleItem[];
  currentIndex?: number;
  totalCount?: number;
  onPrev?: () => void;
  onNext?: () => void;
  onIterate: (nodeId: string) => void;
  onExport: (nodeId: string) => void;
}

export function LightboxModal({
  open,
  onClose,
  node,
  imageUrl,
  occasions,
  styles,
  currentIndex = 0,
  totalCount = 1,
  onPrev,
  onNext,
  onIterate,
  onExport,
}: LightboxModalProps) {
  const canNavigate = totalCount > 1 && Boolean(onPrev) && Boolean(onNext);

  useEffect(() => {
    if (!open || !canNavigate) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onPrev?.();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        onNext?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canNavigate, onNext, onPrev, open]);

  if (!open || !node) return null;

  const occasionLabel = getOccasionDisplayLabel(node.occasionId, '', occasions);
  const styleLabel = getStyleDisplayLabel(node.styleId, '', styles);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 12, 14, 0.86)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Volledig scherm voorbeeld"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border lg:flex-row"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        {/* Main image preview */}
        <div
          className="relative flex min-h-[320px] flex-1 items-center justify-center overflow-hidden p-4 lg:p-6"
          style={{ backgroundColor: 'var(--canvas-bg)' }}
        >
          {imageUrl ? (
            <img
              src={imageUrl}
              alt={node.cardText || 'Gegenereerd kaartje'}
              className="max-h-[82vh] w-auto rounded-lg object-contain shadow-xl"
            />
          ) : (
            <Loader2 className="h-8 w-8 animate-spin" style={{ color: 'var(--text-muted)' }} />
          )}

          <button
            type="button"
            onClick={onClose}
            className="absolute left-4 top-4 flex h-9 w-9 items-center justify-center rounded-full border transition hover:bg-[var(--surface-hover)]"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
            title="Sluiten (Esc)"
            aria-label="Volledig scherm sluiten"
          >
            <X className="h-4 w-4" />
          </button>

          {canNavigate && (
            <>
              <div
                className="pointer-events-none absolute right-4 top-4 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {currentIndex + 1} / {totalCount}
              </div>

              <button
                type="button"
                onClick={onPrev}
                className="absolute left-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border shadow-md transition hover:bg-[var(--surface-hover)]"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                title="Vorige afbeelding (←)"
                aria-label="Vorige afbeelding"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={onNext}
                className="absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border shadow-md transition hover:bg-[var(--surface-hover)]"
                style={{
                  backgroundColor: 'var(--surface-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
                title="Volgende afbeelding (→)"
                aria-label="Volgende afbeelding"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}
        </div>

        {/* Metadata sidebar */}
        <aside
          className="studio-scrollbar flex w-full shrink-0 flex-col justify-between overflow-y-auto border-t p-5 lg:w-[320px] lg:border-l lg:border-t-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="space-y-4">
            <div>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent-text)',
                }}
              >
                <Sparkles className="h-3 w-3" />
                {node.nodeKind === 'upscaled'
                  ? `AI-upscale · ${node.resolution}`
                  : `Gegenereerd · ${node.resolution}`}
              </span>
              <h2 className="mt-2 text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                Kaartdetails
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Gemaakt op {formatDateTimeNl(node.createdAt)}
              </p>
            </div>

            <dl
              className="space-y-2 rounded-xl border p-3 text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface-input)',
              }}
            >
              <div className="flex justify-between gap-2">
                <dt style={{ color: 'var(--text-muted)' }}>Formaat</dt>
                <dd className="font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                  {node.formatId} ({node.aspectRatio})
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt style={{ color: 'var(--text-muted)' }}>Gelegenheid</dt>
                <dd className="font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                  {occasionLabel}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt style={{ color: 'var(--text-muted)' }}>Stijl</dt>
                <dd className="font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                  {styleLabel}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt style={{ color: 'var(--text-muted)' }}>Model</dt>
                <dd
                  className="truncate font-medium text-right"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {stripModelPrefix(node.modelName)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt style={{ color: 'var(--text-muted)' }}>Referentiefoto’s</dt>
                <dd className="font-medium text-right" style={{ color: 'var(--text-primary)' }}>
                  {node.referenceAssetIds.length}
                </dd>
              </div>
            </dl>

            {node.cardText && (
              <div className="space-y-1">
                <h3
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Tekst op het kaartje
                </h3>
                <p
                  className="rounded-xl border p-2.5 text-xs italic"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--surface-muted)',
                    color: 'var(--text-primary)',
                  }}
                >
                  “{node.cardText}”
                </p>
              </div>
            )}

            {node.userPrompt && (
              <div className="space-y-1">
                <h3
                  className="text-[11px] font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Gebruikte beschrijving
                </h3>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {node.userPrompt}
                </p>
              </div>
            )}
          </div>

          <div
            className="mt-6 space-y-2 border-t pt-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => onIterate(node.id)}
              className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--text-inverse)',
              }}
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span>Verder itereren</span>
            </button>
            <button
              type="button"
              onClick={() => onExport(node.id)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition hover:bg-[var(--surface-hover)]"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface)',
                color: 'var(--text-primary)',
              }}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exporteren / Upscalen</span>
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
