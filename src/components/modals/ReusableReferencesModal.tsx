import { useEffect, useState } from 'react';
import { Check, Images, Loader2, Trash2, X } from 'lucide-react';
import type { ProjectAsset } from '../../types/ipc';

export interface ReusableReferencesModalProps {
  isOpen: boolean;
  onClose: () => void;
  references: ProjectAsset[];
  activeReferenceIds: Set<string>;
  assetUrls: Record<string, string>;
  isBusy: boolean;
  onSelectReference: (sourceAssetId: string) => Promise<void>;
  onDeleteReference: (sourceAssetId: string) => Promise<void>;
}

export function ReusableReferencesModal({
  isOpen,
  onClose,
  references,
  activeReferenceIds,
  assetUrls,
  isBusy,
  onSelectReference,
  onDeleteReference,
}: ReusableReferencesModalProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDeleteId(null);
      setDeletingId(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (confirmDeleteId) {
          setConfirmDeleteId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [confirmDeleteId, isOpen, onClose]);

  if (!isOpen) return null;

  const handleConfirmDelete = async (assetId: string) => {
    setDeletingId(assetId);
    try {
      await onDeleteReference(assetId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reusable-refs-modal-title"
    >
      <div
        className="studio-scrollbar flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-6 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Images className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="reusable-refs-modal-title"
                className="text-base font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Bibliotheek referentiefoto’s
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Klik op een foto om toe te voegen aan dit project, of verwijder overbodige foto’s.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Sluiten"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scrollbar flex-1 overflow-y-auto px-6 py-5">
          {references.length === 0 ? (
            <div
              className="flex flex-col items-center justify-center rounded-2xl border border-dashed py-12 text-center"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--surface-input)',
              }}
            >
              <Images className="mb-2 h-8 w-8" style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                Nog geen referentiefoto’s in de bibliotheek
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                Foto’s die je uploadt worden bewaard in de gedeelde map references/.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {references.map((asset) => {
                const thumb = assetUrls[asset.id];
                const isAlreadyActive = activeReferenceIds.has(asset.id);
                const isConfirming = confirmDeleteId === asset.id;
                const isDeleting = deletingId === asset.id;

                return (
                  <div
                    key={asset.id}
                    className="group relative flex flex-col overflow-hidden rounded-2xl border transition"
                    style={{
                      borderColor: isAlreadyActive ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: 'var(--surface-muted)',
                    }}
                  >
                    {/* Thumbnail click to add */}
                    <button
                      type="button"
                      disabled={isBusy || isDeleting || isAlreadyActive}
                      onClick={() => {
                        void onSelectReference(asset.id);
                      }}
                      className="relative aspect-square w-full overflow-hidden disabled:cursor-default"
                      title={
                        isAlreadyActive
                          ? `${asset.originalName} (al toegevoegd)`
                          : `Toevoegen: ${asset.originalName}`
                      }
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={asset.originalName}
                          className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Loader2
                            className="h-5 w-5 animate-spin"
                            style={{ color: 'var(--text-muted)' }}
                          />
                        </div>
                      )}

                      {isAlreadyActive && (
                        <div
                          className="absolute left-2 top-2 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-sm"
                          style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--text-inverse)',
                          }}
                        >
                          <Check className="h-3 w-3" />
                          <span>Actief</span>
                        </div>
                      )}
                    </button>

                    {/* Delete trash icon */}
                    {!isConfirming && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(asset.id)}
                        disabled={isDeleting}
                        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition hover:bg-[var(--danger)] group-hover:opacity-100 focus:opacity-100"
                        title="Definitief verwijderen"
                        aria-label={`Verwijder ${asset.originalName}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {/* Confirm delete overlay */}
                    {isConfirming && (
                      <div
                        className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-2 text-center backdrop-blur-[2px]"
                        style={{ backgroundColor: 'rgba(18, 20, 22, 0.82)' }}
                      >
                        <p className="text-[11px] font-medium leading-tight text-white">
                          Foto definitief verwijderen?
                        </p>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleConfirmDelete(asset.id)}
                            disabled={isDeleting}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white transition hover:opacity-90 disabled:opacity-60"
                            style={{ backgroundColor: 'var(--danger)' }}
                          >
                            {isDeleting && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>Verwijder</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={isDeleting}
                            className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/25"
                          >
                            Annuleer
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Filename footer */}
                    <div
                      className="flex items-center justify-between gap-1 border-t px-2.5 py-1.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--surface)',
                      }}
                    >
                      <span
                        className="truncate text-[11px] font-medium"
                        style={{ color: 'var(--text-primary)' }}
                        title={asset.originalName}
                      >
                        {asset.originalName}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-6 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {references.length} {references.length === 1 ? 'foto' : 'foto’s'} in bibliotheek
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-sm font-semibold transition-colors"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            Klaar
          </button>
        </div>
      </div>
    </div>
  );
}
