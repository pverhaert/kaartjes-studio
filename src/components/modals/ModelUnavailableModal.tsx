import { useEffect } from 'react';
import { AlertTriangle, Settings, X } from 'lucide-react';

export interface MissingModelAlert {
  chatModel: string | null;
  imageModel: string | null;
  reason: 'refresh' | 'not_found';
}

export interface ModelUnavailableModalProps {
  alert: MissingModelAlert | null;
  onClose: () => void;
  onOpenSettings: () => void;
}

function formatModelId(modelId: string): string {
  return modelId.replace(/^models\//, '');
}

export function ModelUnavailableModal({
  alert,
  onClose,
  onOpenSettings,
}: ModelUnavailableModalProps) {
  useEffect(() => {
    if (!alert) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [alert, onClose]);

  if (!alert) return null;

  const missingItems: { role: string; modelId: string }[] = [];
  if (alert.chatModel) {
    missingItems.push({ role: 'Chat- en promptmodel', modelId: alert.chatModel });
  }
  if (alert.imageModel) {
    missingItems.push({ role: 'Beeldgeneratiemodel', modelId: alert.imageModel });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="model-unavailable-title"
    >
      <div
        className="flex w-full max-w-md flex-col overflow-hidden rounded-3xl border"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 border-b px-6 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning-border)',
                color: 'var(--warning)',
              }}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="model-unavailable-title"
                className="text-base font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Geselecteerd model niet beschikbaar
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                {alert.reason === 'not_found'
                  ? 'De Gemini API gaf aan dat dit model niet meer bestaat.'
                  : 'Een opgeslagen model staat niet meer in de Gemini API-lijst.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Sluiten"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 px-6 py-5">
          <div className="space-y-2">
            {missingItems.map((item) => (
              <div
                key={`${item.role}-${item.modelId}`}
                className="rounded-xl border px-3.5 py-2.5"
                style={{
                  backgroundColor: 'var(--surface-input)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                  {item.role}
                </div>
                <div
                  className="mt-0.5 break-all font-mono text-xs font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {formatModelId(item.modelId)}
                </div>
              </div>
            ))}
          </div>

          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Open <strong>Instellingen</strong> om de modellenlijst te vernieuwen en een ander
            beschikbaar model te kiezen.
            {alert.reason === 'refresh' &&
              ' Tijdelijk valt de app automatisch terug op een ander aanbevolen model.'}
          </p>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-6 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Sluiten
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            <Settings className="h-3.5 w-3.5" />
            <span>Open Instellingen</span>
          </button>
        </div>
      </div>
    </div>
  );
}
