import {
  AlertTriangle,
  ChevronDown,
  FolderKanban,
  Moon,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { ThemeMode } from '../../types/ipc';

export interface TopBarProps {
  projectTitle: string;
  hasApiKey: boolean;
  activeChatModel: string | null;
  activeImageModel: string | null;
  theme: ThemeMode;
  dataDirError?: boolean;
  onOpenProjectSwitcher: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
}

function shortenModelName(modelId: string | null): string {
  if (!modelId) return 'niet gekozen';
  return modelId.replace(/^models\//, '');
}

export function TopBar({
  projectTitle,
  hasApiKey,
  activeChatModel,
  activeImageModel,
  theme,
  dataDirError = false,
  onOpenProjectSwitcher,
  onToggleTheme,
  onOpenSettings,
}: TopBarProps) {
  const modelsReady = hasApiKey && Boolean(activeImageModel);

  return (
    <header
      className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between px-4 py-3"
      aria-label="Bovenbalk"
    >
      {/* Left: Brand + Project switcher */}
      <div className="studio-palette pointer-events-auto flex items-center gap-2 rounded-2xl px-2.5 py-1.5">
        <div className="flex items-center gap-2 pl-1 pr-2">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
            aria-hidden="true"
          >
            <Sparkles className="h-4 w-4" />
          </span>
          <span
            className="hidden text-sm font-semibold tracking-tight sm:inline"
            style={{ color: 'var(--text-primary)' }}
          >
            Kaartjes Studio
          </span>
        </div>

        <span
          className="h-5 w-px"
          style={{ backgroundColor: 'var(--border-subtle)' }}
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onOpenProjectSwitcher}
          className="flex max-w-[240px] items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--surface-hover)]"
          style={{ color: 'var(--text-primary)' }}
          title="Project wisselen of beheren"
        >
          <FolderKanban className="h-4 w-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
          <span className="truncate">{projectTitle || 'Geen project'}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
        </button>
      </div>

      {/* Right: Model status pill, Theme toggle, Settings */}
      <div className="studio-palette pointer-events-auto flex items-center gap-1.5 rounded-2xl px-2 py-1.5">
        {dataDirError && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--danger-soft)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger)',
            }}
            title="Datamap niet bereikbaar — open Instellingen"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Datamap onbereikbaar</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors hover:opacity-90"
          style={
            !hasApiKey
              ? {
                  backgroundColor: 'var(--warning-soft)',
                  borderColor: 'var(--warning-border)',
                  color: 'var(--warning)',
                }
              : modelsReady
                ? {
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent-border)',
                    color: 'var(--accent-text)',
                  }
                : {
                    backgroundColor: 'var(--surface-muted)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }
          }
          title={
            hasApiKey
              ? `Chat: ${shortenModelName(activeChatModel)} · Beeld: ${shortenModelName(activeImageModel)}`
              : 'Stel je Gemini API-key in bij Instellingen'
          }
        >
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor: !hasApiKey
                ? 'var(--warning)'
                : modelsReady
                  ? 'var(--success)'
                  : 'var(--text-muted)',
            }}
            aria-hidden="true"
          />
          {!hasApiKey ? (
            <span>Geen API-key</span>
          ) : (
            <span className="hidden max-w-[260px] items-center gap-1.5 truncate md:inline-flex">
              <span className="truncate">{shortenModelName(activeImageModel)}</span>
              {activeChatModel && (
                <>
                  <span style={{ opacity: 0.5 }}>·</span>
                  <span className="truncate opacity-80">{shortenModelName(activeChatModel)}</span>
                </>
              )}
            </span>
          )}
          {hasApiKey && <span className="md:hidden">Modellen</span>}
        </button>

        <span
          className="h-5 w-px"
          style={{ backgroundColor: 'var(--border-subtle)' }}
          aria-hidden="true"
        />

        <button
          type="button"
          onClick={onToggleTheme}
          className="flex h-8 w-8 items-center justify-center rounded-xl transition-colors hover:bg-[var(--surface-hover)]"
          style={{ color: 'var(--text-secondary)' }}
          title={
            theme === 'light' ? 'Schakel naar donker thema' : 'Schakel naar licht atelier-thema'
          }
          aria-label={
            theme === 'light' ? 'Schakel naar donker thema' : 'Schakel naar licht atelier-thema'
          }
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-[var(--surface-hover)]"
          style={{ color: 'var(--text-primary)' }}
          title="Instellingen"
          aria-label="Instellingen"
        >
          <Settings className="h-4 w-4" />
          <span className="hidden lg:inline">Instellingen</span>
        </button>
      </div>
    </header>
  );
}
