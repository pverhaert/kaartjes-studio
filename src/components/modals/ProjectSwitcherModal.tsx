import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FolderKanban,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { getFriendlyErrorMessage } from '../../lib/tauriApi';
import type { ProjectSummary } from '../../types/ipc';

export interface ProjectSwitcherModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: ProjectSummary[];
  activeProjectId: string | null;
  coverUrls?: Record<string, string>;
  isLoading?: boolean;
  onOpenProject: (projectId: string) => Promise<void>;
  onCreateProject: (title: string, description?: string) => Promise<void>;
  onRenameProject: (projectId: string, newTitle: string) => Promise<void>;
  onDuplicateProject: (projectId: string, newTitle: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onRefreshProjects?: (includeArchived: boolean) => Promise<void>;
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('nl-NL', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function ProjectSwitcherModal({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  coverUrls = {},
  isLoading = false,
  onOpenProject,
  onCreateProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onRefreshProjects,
}: ProjectSwitcherModalProps) {
  const [search, setSearch] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [duplicateTitle, setDuplicateTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSearch('');
      setNewTitle('');
      setShowCreateForm(false);
      setEditingId(null);
      setDuplicatingId(null);
      setConfirmDeleteId(null);
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const filteredProjects = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return projects;
    return projects.filter(
      (p) => p.title.toLowerCase().includes(query) || p.description.toLowerCase().includes(query),
    );
  }, [projects, search]);

  if (!isOpen) return null;

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setError(null);
    setBusyId(id);
    try {
      await fn();
    } catch (err) {
      setError(getFriendlyErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async () => {
    const trimmed = newTitle.trim();
    if (!trimmed) {
      setError('Geef het project een naam.');
      return;
    }
    await runAction('__create__', async () => {
      await onCreateProject(trimmed);
      setNewTitle('');
      setShowCreateForm(false);
      onClose();
    });
  };

  const handleRenameSubmit = async (projectId: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setError('De projectnaam mag niet leeg zijn.');
      return;
    }
    await runAction(projectId, async () => {
      await onRenameProject(projectId, trimmed);
      setEditingId(null);
    });
  };

  const handleDuplicateSubmit = async (projectId: string) => {
    const trimmed = duplicateTitle.trim();
    if (!trimmed) {
      setError('Geef de kopie een naam.');
      return;
    }
    await runAction(projectId, async () => {
      await onDuplicateProject(projectId, trimmed);
      setDuplicatingId(null);
    });
  };

  const handleDeleteConfirm = async (projectId: string) => {
    await runAction(projectId, async () => {
      await onDeleteProject(projectId);
      setConfirmDeleteId(null);
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="projects-modal-title"
    >
      <div
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border"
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
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <FolderKanban className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="projects-modal-title"
                className="text-lg font-semibold tracking-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Projecten
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Elk project heeft een eigen oneindig canvas met kaartjes en iteraties.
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

        {/* Actions bar */}
        <div
          className="flex flex-wrap items-center gap-2 border-b px-6 py-3"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-muted)',
          }}
        >
          <div className="relative flex-1 min-w-[180px]">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Zoek een project…"
              className="studio-input w-full rounded-xl py-1.5 pl-9 pr-3 text-sm"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowCreateForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            <Plus className="h-4 w-4" />
            <span>Nieuw project</span>
          </button>
        </div>

        {/* Body */}
        <div className="studio-scrollbar flex-1 space-y-3 overflow-y-auto px-6 py-4">
          {error && (
            <div
              className="rounded-xl border px-3.5 py-2 text-xs"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger)',
              }}
              role="alert"
            >
              {error}
            </div>
          )}

          {showCreateForm && (
            <div
              className="flex flex-col gap-2 rounded-2xl border p-3 sm:flex-row sm:items-center"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent-border)',
              }}
            >
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                }}
                placeholder="Bijv. Kerstkaarten familie 2026"
                autoFocus
                className="studio-input flex-1 rounded-xl px-3 py-2 text-sm"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCreate()}
                  disabled={busyId === '__create__'}
                  className="inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--text-inverse)',
                  }}
                >
                  {busyId === '__create__' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Aanmaken</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateForm(false);
                    setNewTitle('');
                  }}
                  className="rounded-xl px-2.5 py-2 text-xs font-medium hover:bg-[var(--surface-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Annuleren
                </button>
              </div>
            </div>
          )}

          {isLoading ? (
            <div
              className="flex items-center justify-center gap-2 py-12 text-sm"
              style={{ color: 'var(--text-muted)' }}
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Projecten laden…</span>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed py-10 text-center"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                {search.trim()
                  ? 'Geen projecten gevonden voor je zoekopdracht.'
                  : 'Nog geen projecten aangemaakt.'}
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                Klik op “Nieuw project” om te beginnen.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredProjects.map((project) => {
                const isActive = project.id === activeProjectId;
                const coverUrl = project.coverAssetId ? coverUrls[project.coverAssetId] : undefined;
                const isBusy = busyId === project.id;
                const isEditing = editingId === project.id;
                const isDuplicating = duplicatingId === project.id;
                const isConfirmingDelete = confirmDeleteId === project.id;

                return (
                  <div
                    key={project.id}
                    className="rounded-2xl border p-3 transition-colors"
                    style={{
                      backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--surface)',
                      borderColor: isActive ? 'var(--accent-border)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center gap-3">
                      {/* Cover thumbnail */}
                      <button
                        type="button"
                        onClick={() =>
                          void runAction(project.id, async () => {
                            await onOpenProject(project.id);
                            onClose();
                          })
                        }
                        className="flex h-14 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border"
                        style={{
                          backgroundColor: 'var(--surface-muted)',
                          borderColor: 'var(--border-subtle)',
                        }}
                        aria-label={`Open ${project.title}`}
                      >
                        {coverUrl ? (
                          <img src={coverUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <ImageIcon className="h-5 w-5" style={{ color: 'var(--text-muted)' }} />
                        )}
                      </button>

                      {/* Main info / inline edit */}
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void handleRenameSubmit(project.id);
                                } else if (e.key === 'Escape') {
                                  setEditingId(null);
                                }
                              }}
                              autoFocus
                              className="studio-input flex-1 rounded-lg px-2.5 py-1 text-sm"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRenameSubmit(project.id)}
                              disabled={isBusy}
                              className="rounded-lg p-1.5 text-white"
                              style={{ backgroundColor: 'var(--accent)' }}
                              aria-label="Naam opslaan"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded-lg p-1.5 hover:bg-[var(--surface-hover)]"
                              style={{ color: 'var(--text-secondary)' }}
                              aria-label="Annuleren"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(project.id, async () => {
                                await onOpenProject(project.id);
                                onClose();
                              })
                            }
                            className="block w-full text-left"
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="truncate text-sm font-semibold"
                                style={{ color: 'var(--text-primary)' }}
                              >
                                {project.title}
                              </span>
                              {isActive && (
                                <span
                                  className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--accent)',
                                    color: 'var(--text-inverse)',
                                  }}
                                >
                                  Geopend
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                              {project.nodeCount} {project.nodeCount === 1 ? 'kaartje' : 'kaartjes'}
                              {project.updatedAt ? ` · ${formatUpdatedAt(project.updatedAt)}` : ''}
                            </p>
                          </button>
                        )}
                      </div>

                      {/* Row actions */}
                      {!isEditing && !isConfirmingDelete && !isDuplicating && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(project.id);
                              setEditingTitle(project.title);
                              setDuplicatingId(null);
                              setConfirmDeleteId(null);
                            }}
                            disabled={isBusy}
                            className="rounded-lg p-2 transition-colors hover:bg-[var(--surface-hover)]"
                            style={{ color: 'var(--text-secondary)' }}
                            title="Hernoemen"
                            aria-label={`${project.title} hernoemen`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDuplicatingId(project.id);
                              setDuplicateTitle(`${project.title} (kopie)`);
                              setEditingId(null);
                              setConfirmDeleteId(null);
                            }}
                            disabled={isBusy}
                            className="rounded-lg p-2 transition-colors hover:bg-[var(--surface-hover)]"
                            style={{ color: 'var(--text-secondary)' }}
                            title="Dupliceren"
                            aria-label={`${project.title} dupliceren`}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(project.id);
                              setEditingId(null);
                              setDuplicatingId(null);
                            }}
                            disabled={isBusy}
                            className="rounded-lg p-2 transition-colors hover:bg-[var(--danger-soft)]"
                            style={{ color: 'var(--danger)' }}
                            title="Verwijderen"
                            aria-label={`${project.title} verwijderen`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Inline duplicate form */}
                    {isDuplicating && (
                      <div
                        className="mt-2.5 flex items-center gap-2 border-t pt-2.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <input
                          type="text"
                          value={duplicateTitle}
                          onChange={(e) => setDuplicateTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void handleDuplicateSubmit(project.id);
                            }
                          }}
                          autoFocus
                          className="studio-input flex-1 rounded-lg px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleDuplicateSubmit(project.id)}
                          disabled={isBusy}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                          style={{
                            backgroundColor: 'var(--accent)',
                            color: 'var(--text-inverse)',
                          }}
                        >
                          Kopiëren
                        </button>
                        <button
                          type="button"
                          onClick={() => setDuplicatingId(null)}
                          className="rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Annuleren
                        </button>
                      </div>
                    )}

                    {/* Inline delete confirm */}
                    {isConfirmingDelete && (
                      <div
                        className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <span className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
                          Dit verwijdert het project en alle opgeslagen kaartjes. Zeker weten?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteConfirm(project.id)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                            style={{ backgroundColor: 'var(--danger)' }}
                          >
                            {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                            <span>Ja, verwijder</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg px-2.5 py-1.5 text-xs hover:bg-[var(--surface-hover)]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            Annuleren
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-6 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {onRefreshProjects ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => {
                  const next = e.target.checked;
                  setIncludeArchived(next);
                  void onRefreshProjects(next);
                }}
                className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
              />
              <span style={{ color: 'var(--text-secondary)' }}>Toon gearchiveerde projecten</span>
            </label>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-primary)' }}
          >
            Sluiten
          </button>
        </div>
      </div>
    </div>
  );
}
