import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Loader2,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearApiKey,
  getFriendlyErrorMessage,
  pickDataDirectory,
  resetDataDirectory,
  saveApiKey,
  setDataDirectory,
  updateSettings,
} from '../../lib/tauriApi';
import { ACCENT_PRESETS, DEFAULT_ACCENT_COLOR } from '../../lib/accentColor';
import type { GeminiModelInfo, ImageResolution, PublicSettings, ThemeMode } from '../../types/ipc';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: PublicSettings;
  models: GeminiModelInfo[];
  modelsFetchedAt: string | null;
  modelsFromCache: boolean;
  isRefreshingModels: boolean;
  onRefreshModels: () => Promise<void>;
  onSettingsUpdated: (settings: PublicSettings) => void;
  onNotify?: (message: string, kind?: 'success' | 'error' | 'info') => void;
}

function formatFetchedAt(iso: string | null): string {
  if (!iso) return 'Nog niet opgehaald';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Onbekend';
  return parsed.toLocaleString('nl-NL', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  models,
  modelsFetchedAt,
  modelsFromCache,
  isRefreshingModels,
  onRefreshModels,
  onSettingsUpdated,
  onNotify,
}: SettingsModalProps) {
  // Raw API key lives strictly in this transient input while typing and is
  // wiped immediately after submit or modal close.
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showTypedKey, setShowTypedKey] = useState(false);
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);

  const [showAllModels, setShowAllModels] = useState(settings.showAllModelsDefault);
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [isUpdatingDir, setIsUpdatingDir] = useState(false);
  const [isSavingPref, setIsSavingPref] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [inlineSuccess, setInlineSuccess] = useState<string | null>(null);

  useEffect(() => {
    setShowAllModels(settings.showAllModelsDefault);
  }, [settings.showAllModelsDefault]);

  // Clear transient key input whenever modal closes.
  useEffect(() => {
    if (!isOpen) {
      setApiKeyInput('');
      setShowTypedKey(false);
      setConfirmClearKey(false);
      setInlineError(null);
      setInlineSuccess(null);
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

  const { chatModelOptions, chatFilteredCount } = useMemo(() => {
    const filtered = showAllModels ? models : models.filter((m) => m.isRecommendedChat);
    const items = filtered.map((model) => ({ model, mismatch: false }));
    if (
      !showAllModels &&
      settings.defaultChatModel &&
      !filtered.some((m) => m.id === settings.defaultChatModel)
    ) {
      const saved = models.find((m) => m.id === settings.defaultChatModel);
      if (saved) {
        return {
          chatModelOptions: [{ model: saved, mismatch: true }, ...items],
          chatFilteredCount: filtered.length,
        };
      }
    }
    return { chatModelOptions: items, chatFilteredCount: filtered.length };
  }, [models, showAllModels, settings.defaultChatModel]);

  const { imageModelOptions, imageFilteredCount } = useMemo(() => {
    const filtered = showAllModels ? models : models.filter((m) => m.isRecommendedImage);
    const items = filtered.map((model) => ({ model, mismatch: false }));
    if (
      !showAllModels &&
      settings.defaultImageModel &&
      !filtered.some((m) => m.id === settings.defaultImageModel)
    ) {
      const saved = models.find((m) => m.id === settings.defaultImageModel);
      if (saved) {
        return {
          imageModelOptions: [{ model: saved, mismatch: true }, ...items],
          imageFilteredCount: filtered.length,
        };
      }
    }
    return { imageModelOptions: items, imageFilteredCount: filtered.length };
  }, [models, showAllModels, settings.defaultImageModel]);

  if (!isOpen) return null;

  const handleSaveKey = async () => {
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setInlineError('Plak eerst je Gemini API-key.');
      return;
    }
    setInlineError(null);
    setInlineSuccess(null);
    setIsSavingKey(true);
    try {
      const updated = await saveApiKey(trimmed);
      // Wipe raw key from React state immediately after submission.
      setApiKeyInput('');
      setShowTypedKey(false);
      onSettingsUpdated(updated);
      const msg = 'API-key versleuteld opgeslagen.';
      setInlineSuccess(msg);
      onNotify?.(msg, 'success');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setInlineError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsSavingKey(false);
    }
  };

  const handleClearKey = async () => {
    setInlineError(null);
    setInlineSuccess(null);
    setIsSavingKey(true);
    try {
      const updated = await clearApiKey();
      setConfirmClearKey(false);
      setApiKeyInput('');
      onSettingsUpdated(updated);
      const msg = 'API-key verwijderd.';
      setInlineSuccess(msg);
      onNotify?.(msg, 'info');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setInlineError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsSavingKey(false);
    }
  };

  const handleUpdatePref = async (patch: Parameters<typeof updateSettings>[0]) => {
    setInlineError(null);
    setIsSavingPref(true);
    try {
      const updated = await updateSettings(patch);
      onSettingsUpdated(updated);
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setInlineError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsSavingPref(false);
    }
  };

  const handleChooseDataDir = async () => {
    setInlineError(null);
    setInlineSuccess(null);
    try {
      const chosen = await pickDataDirectory(settings.dataDirectory);
      if (!chosen) return;
      setIsUpdatingDir(true);
      const updated = await setDataDirectory(chosen, migrateExisting);
      onSettingsUpdated(updated);
      const msg = 'Datamap bijgewerkt.';
      setInlineSuccess(msg);
      onNotify?.(msg, 'success');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setInlineError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsUpdatingDir(false);
    }
  };

  const handleResetDataDir = async () => {
    setInlineError(null);
    setInlineSuccess(null);
    setIsUpdatingDir(true);
    try {
      const updated = await resetDataDirectory();
      onSettingsUpdated(updated);
      const msg = 'Standaard datamap hersteld.';
      setInlineSuccess(msg);
      onNotify?.(msg, 'success');
    } catch (err) {
      const msg = getFriendlyErrorMessage(err);
      setInlineError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setIsUpdatingDir(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="studio-scrollbar flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border"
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
          <div>
            <h2
              id="settings-modal-title"
              className="text-lg font-semibold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Instellingen
            </h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              API-key, live Gemini-modellen, lokale datamap en thema.
            </p>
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
        <div className="studio-scrollbar flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {inlineError && (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-sm"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'var(--danger-border)',
                color: 'var(--danger)',
              }}
              role="alert"
            >
              {inlineError}
            </div>
          )}

          {inlineSuccess && (
            <div
              className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm"
              style={{
                backgroundColor: 'var(--success-soft)',
                borderColor: 'var(--success-border)',
                color: 'var(--success)',
              }}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{inlineSuccess}</span>
            </div>
          )}

          {/* Section 1: App-scoped Gemini API Key */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Gemini API-key
                </h3>
              </div>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
                style={
                  settings.hasApiKey
                    ? {
                        backgroundColor: 'var(--success-soft)',
                        borderColor: 'var(--success-border)',
                        color: 'var(--success)',
                      }
                    : {
                        backgroundColor: 'var(--warning-soft)',
                        borderColor: 'var(--warning-border)',
                        color: 'var(--warning)',
                      }
                }
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {settings.hasApiKey
                  ? `Ingesteld (•••• ${settings.apiKeyLastFour ?? '****'})`
                  : 'Nog niet ingesteld'}
              </span>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <input
                  type={showTypedKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveKey();
                  }}
                  placeholder={
                    settings.hasApiKey
                      ? 'Nieuwe sleutel plakken om te vervangen…'
                      : 'Plak je Gemini API-key (AIza…)'
                  }
                  autoComplete="off"
                  spellCheck={false}
                  className="studio-input w-full rounded-xl px-3.5 py-2 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowTypedKey((prev) => !prev)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 transition-colors hover:bg-[var(--surface-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label={showTypedKey ? 'Sleutel verbergen' : 'Sleutel tonen'}
                >
                  {showTypedKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveKey()}
                disabled={isSavingKey || !apiKeyInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--text-inverse)',
                }}
              >
                {isSavingKey && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Opslaan</span>
              </button>
            </div>

            <div
              className="flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--warning-soft)',
                borderColor: 'var(--warning-border)',
                color: 'var(--warning)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>Let op:</strong> je hebt een <strong>betalende Gemini API-key</strong> nodig
                (met facturatie geactiveerd). Gratis API-keys kunnen geen afbeeldingen genereren.
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Versleuteld bewaard in het eigen app-instellingenbestand (niet in Windows Credential
                Manager) en uitsluitend gebruikt vanuit de Rust-backend.
              </p>

              {settings.hasApiKey &&
                (confirmClearKey ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium" style={{ color: 'var(--danger)' }}>
                      Zeker weten?
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleClearKey()}
                      disabled={isSavingKey}
                      className="rounded-lg px-2.5 py-1 text-xs font-semibold text-white"
                      style={{ backgroundColor: 'var(--danger)' }}
                    >
                      Verwijder
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearKey(false)}
                      className="rounded-lg px-2 py-1 text-xs hover:bg-[var(--surface-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Annuleren
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearKey(true)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--danger-soft)]"
                    style={{ color: 'var(--danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Sleutel verwijderen</span>
                  </button>
                ))}
            </div>
          </section>

          <hr style={{ borderColor: 'var(--border-subtle)' }} />

          {/* Section 2: Live Gemini Models */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Gemini-modellen
                </h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Laatst bijgewerkt: {formatFetchedAt(modelsFetchedAt)}
                  {modelsFromCache ? ' (cache)' : ''} · {models.length} modellen
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onRefreshModels()}
                disabled={isRefreshingModels || !settings.hasApiKey}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingModels ? 'animate-spin' : ''}`} />
                <span>Vernieuwen</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Chat- en promptmodel
                </span>
                <select
                  value={settings.defaultChatModel ?? ''}
                  onChange={(e) =>
                    void handleUpdatePref({
                      defaultChatModel: e.target.value || null,
                    })
                  }
                  disabled={isSavingPref}
                  className="studio-input w-full rounded-xl px-3 py-2 text-sm"
                >
                  <option value="">Kies een chatmodel…</option>
                  {chatModelOptions.map(({ model, mismatch }) => {
                    const label = model.displayName || model.id.replace(/^models\//, '');
                    return (
                      <option key={model.id} value={model.id}>
                        {mismatch ? `${label} (past niet bij filter)` : label}
                      </option>
                    );
                  })}
                </select>
                <p
                  className="text-[11px]"
                  style={{ color: showAllModels ? 'var(--warning)' : 'var(--text-muted)' }}
                >
                  {showAllModels
                    ? `Alle ${models.length} modellen zichtbaar (slim filter staat uit)`
                    : `Toont ${chatFilteredCount} chatmodellen van ${models.length}`}
                </p>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Beeldgeneratiemodel
                </span>
                <select
                  value={settings.defaultImageModel ?? ''}
                  onChange={(e) =>
                    void handleUpdatePref({
                      defaultImageModel: e.target.value || null,
                    })
                  }
                  disabled={isSavingPref}
                  className="studio-input w-full rounded-xl px-3 py-2 text-sm"
                >
                  <option value="">Kies een beeldmodel…</option>
                  {imageModelOptions.map(({ model, mismatch }) => {
                    const label = model.displayName || model.id.replace(/^models\//, '');
                    return (
                      <option key={model.id} value={model.id}>
                        {mismatch ? `${label} (past niet bij filter)` : label}
                      </option>
                    );
                  })}
                </select>
                <p
                  className="text-[11px]"
                  style={{ color: showAllModels ? 'var(--warning)' : 'var(--text-muted)' }}
                >
                  {showAllModels
                    ? `Alle ${models.length} modellen zichtbaar (slim filter staat uit)`
                    : `Toont ${imageFilteredCount} beeldgeneratiemodellen van ${models.length}`}
                </p>
              </label>
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={showAllModels}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setShowAllModels(checked);
                    void handleUpdatePref({ showAllModelsDefault: checked });
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[var(--accent)]"
                />
                <span className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  <strong className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Toon alle modellen
                  </strong>{' '}
                  : zet uit voor het strikte filter op geschikte chat- en beeldgeneratiemodellen.
                </span>
              </label>

              {showAllModels && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--warning-soft)',
                    borderColor: 'var(--warning-border)',
                    color: 'var(--warning)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Slim filter staat uit: ook video-, audio-, robotica- en testmodellen staan in
                      de lijsten.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllModels(false);
                      void handleUpdatePref({ showAllModelsDefault: false });
                    }}
                    disabled={isSavingPref}
                    className="shrink-0 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors hover:opacity-90 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--warning-border)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    Alleen geschikte modellen tonen
                  </button>
                </div>
              )}
            </div>
          </section>

          <hr style={{ borderColor: 'var(--border-subtle)' }} />

          {/* Section 3: Theme & Default Resolution */}
          <section className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Thema
              </h3>
              <div
                className="inline-flex rounded-xl border p-1"
                style={{
                  backgroundColor: 'var(--surface-muted)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {(['light', 'dark'] as ThemeMode[]).map((mode) => {
                  const active = settings.theme === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void handleUpdatePref({ theme: mode })}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--surface)',
                              color: 'var(--text-primary)',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                            }
                          : { color: 'var(--text-secondary)' }
                      }
                    >
                      {mode === 'light' ? (
                        <Sun className="h-3.5 w-3.5" />
                      ) : (
                        <Moon className="h-3.5 w-3.5" />
                      )}
                      <span>{mode === 'light' ? 'Licht' : 'Donker'}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Standaardresolutie
              </h3>
              <div
                className="inline-flex rounded-xl border p-1"
                style={{
                  backgroundColor: 'var(--surface-muted)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {(['1K', '2K', '4K'] as ImageResolution[]).map((res) => {
                  const active = settings.defaultResolution === res;
                  return (
                    <button
                      key={res}
                      type="button"
                      onClick={() => void handleUpdatePref({ defaultResolution: res })}
                      className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--surface)',
                              color: 'var(--text-primary)',
                              boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                            }
                          : { color: 'var(--text-secondary)' }
                      }
                    >
                      {res}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Aanbevolen: 1K voor digitaal verzenden; 2K/4K via AI-upscale.
              </p>
            </div>
          </section>

          {/* Accent color picker with presets */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Basiskleur (accent)
                </h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Kies een preset of stel je eigen kleur in voor knoppen en accenten.
                </p>
              </div>
              {settings.accentColor &&
                settings.accentColor.toLowerCase() !== DEFAULT_ACCENT_COLOR.toLowerCase() && (
                  <button
                    type="button"
                    onClick={() => void handleUpdatePref({ accentColor: null })}
                    disabled={isSavingPref}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    style={{ color: 'var(--text-secondary)' }}
                    title="Terug naar standaardkleur"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Standaard</span>
                  </button>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((preset) => {
                const currentHex = (settings.accentColor ?? DEFAULT_ACCENT_COLOR).toLowerCase();
                const isSelected = currentHex === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      void handleUpdatePref({
                        accentColor:
                          preset.hex.toLowerCase() === DEFAULT_ACCENT_COLOR.toLowerCase()
                            ? null
                            : preset.hex,
                      })
                    }
                    disabled={isSavingPref}
                    className="flex h-8 w-8 items-center justify-center rounded-full border-2 transition hover:scale-110 disabled:opacity-50"
                    style={{
                      backgroundColor: preset.hex,
                      borderColor: isSelected ? 'var(--text-primary)' : 'transparent',
                      boxShadow: isSelected ? '0 0 0 2px var(--surface)' : 'none',
                    }}
                    title={preset.label}
                    aria-label={`Kies basiskleur ${preset.label}`}
                    aria-pressed={isSelected}
                  />
                );
              })}

              <label
                className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition hover:bg-[var(--surface-hover)]"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
                title="Kies een eigen kleur"
              >
                <input
                  type="color"
                  value={settings.accentColor ?? DEFAULT_ACCENT_COLOR}
                  onChange={(e) => void handleUpdatePref({ accentColor: e.target.value })}
                  className="h-5 w-5 cursor-pointer rounded-full border-0 bg-transparent p-0"
                  aria-label="Eigen basiskleur kiezen"
                />
                <span>Eigen kleur</span>
              </label>
            </div>
          </section>

          <hr style={{ borderColor: 'var(--border-subtle)' }} />

          {/* Section 4: Local Data Directory */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Lokale datamap
              </h3>
              <span
                className="rounded-full border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--surface-muted)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {settings.isDefaultDataDirectory ? 'Standaardmap' : 'Aangepaste map'}
              </span>
            </div>

            <div
              className="studio-input rounded-xl px-3.5 py-2 font-mono text-xs break-all"
              style={{ color: 'var(--text-secondary)' }}
            >
              {settings.dataDirectory || '-'}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={migrateExisting}
                onChange={(e) => setMigrateExisting(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--accent)]"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                Bestaande projecten en afbeeldingen kopiëren bij wisselen
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleChooseDataDir()}
                disabled={isUpdatingDir}
                className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {isUpdatingDir ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" />
                )}
                <span>Kies andere map…</span>
              </button>

              {!settings.isDefaultDataDirectory && (
                <button
                  type="button"
                  onClick={() => void handleResetDataDir()}
                  disabled={isUpdatingDir}
                  className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Standaardmap herstellen</span>
                </button>
              )}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div
          className="flex justify-end border-t px-6 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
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
