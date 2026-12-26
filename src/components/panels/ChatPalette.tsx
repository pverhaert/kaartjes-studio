import { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  GripHorizontal,
  Layers,
  Loader2,
  MessageSquareText,
  Mic,
  SendHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  CanvasNode,
  ChatMessage,
  GenerationProgressEvent,
  VariantCount,
} from '../../types/ipc';
import {
  formatRecordingDuration,
  InAppAudioRecorder,
  isAudioRecorderError,
  mapMediaErrorToDutch,
} from '../../lib/audioRecorder';
import {
  formatChatContentForDisplay,
  formatDateTimeNl,
  referenceLabelForIndex,
} from '../../lib/formatHelpers';
import { useFloatingPanel } from './useFloatingPanel';
import { PanelResizeHandles } from './PanelResizeHandles';

export interface ChatPaletteProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  messages: ChatMessage[];
  selectedNode: CanvasNode | null;
  selectedNodeThumbUrl: string | null;
  referenceCount: number;
  onClearSelection: () => void;
  variantCount: VariantCount;
  onChangeVariantCount: (count: VariantCount) => void;
  resolution: string;
  hasApiKey: boolean;
  isSendingChat: boolean;
  isGenerating: boolean;
  isTranscribing: boolean;
  generationProgress: GenerationProgressEvent | null;
  onSendMessage: (message: string) => Promise<void>;
  onGenerateNow: (overridePrompt?: string) => void;
  onApplySuggestedPrompt: (suggestedPrompt: string) => void;
  onTranscribeAudio: (audioBase64: string, mimeType: string) => Promise<string | null>;
  onNotifyError: (message: string) => void;
}

const FOLLOW_UP_SUGGESTIONS = [
  'Maak de kleuren iets warmer en zachter',
  'Zet de kaarttekst iets prominenter en beter leesbaar',
  'Geef de achtergrond een rustigere sfeer',
] as const;

export function ChatPalette({
  collapsed,
  onToggleCollapse,
  messages,
  selectedNode,
  selectedNodeThumbUrl,
  referenceCount,
  onClearSelection,
  variantCount,
  onChangeVariantCount,
  resolution,
  hasApiKey,
  isSendingChat,
  isGenerating,
  isTranscribing,
  generationProgress,
  onSendMessage,
  onGenerateNow,
  onApplySuggestedPrompt,
  onTranscribeAudio,
  onNotifyError,
}: ChatPaletteProps) {
  const [draft, setDraft] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const panel = useFloatingPanel({
    storageKey: 'kaartjes-studio.panel.chat',
    getDefaultRect: () => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
      return {
        x: Math.max(16, vw - 348 - 16),
        y: 80,
        width: 348,
        height: Math.max(360, vh - 96),
      };
    },
    minWidth: 280,
    minHeight: 280,
  });

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const recorderRef = useRef<InAppAudioRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isStartingRef = useRef(false);
  const isStoppingRef = useRef(false);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSendingChat, generationProgress?.completedCount]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
      recorderRef.current?.cancel();
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecordingSeconds(0);
  };

  const handleSend = async () => {
    const trimmed = draft.trim();
    if (!trimmed || isSendingChat || !hasApiKey) return;
    setDraft('');
    await onSendMessage(trimmed);
  };

  const handleToggleRecording = async () => {
    if (isTranscribing || isStoppingRef.current || isStartingRef.current) return;

    if (isRecording && recorderRef.current) {
      isStoppingRef.current = true;
      try {
        const result = await recorderRef.current.stop();
        setIsRecording(false);
        stopTimer();
        const transcript = await onTranscribeAudio(result.audioBase64, result.mimeType);
        if (transcript && transcript.trim()) {
          setDraft((prev) =>
            prev.trim() ? `${prev.trim()} ${transcript.trim()}` : transcript.trim(),
          );
          inputRef.current?.focus();
        }
      } catch (err) {
        setIsRecording(false);
        stopTimer();
        const mapped = mapMediaErrorToDutch(err);
        if (mapped.code !== 'CANCELLED') {
          onNotifyError(mapped.message);
        }
      } finally {
        isStoppingRef.current = false;
      }
      return;
    }

    isStartingRef.current = true;
    const recorder = new InAppAudioRecorder();
    recorderRef.current = recorder;
    try {
      await recorder.start({
        onAutoStop: async (result) => {
          if (isStoppingRef.current) return;
          isStoppingRef.current = true;
          try {
            setIsRecording(false);
            stopTimer();
            const transcript = await onTranscribeAudio(result.audioBase64, result.mimeType);
            if (transcript && transcript.trim()) {
              setDraft((prev) =>
                prev.trim() ? `${prev.trim()} ${transcript.trim()}` : transcript.trim(),
              );
            }
          } finally {
            isStoppingRef.current = false;
          }
        },
        onAutoError: (error) => {
          setIsRecording(false);
          stopTimer();
          onNotifyError(error.message);
        },
      });
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      setIsRecording(false);
      stopTimer();
      onNotifyError(isAudioRecorderError(err) ? err.message : mapMediaErrorToDutch(err).message);
    } finally {
      isStartingRef.current = false;
    }
  };

  const handleCancelRecording = () => {
    recorderRef.current?.cancel();
    setIsRecording(false);
    stopTimer();
  };

  if (collapsed) {
    return (
      <div className="pointer-events-auto fixed bottom-4 right-4 z-30">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="studio-palette flex items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium transition hover:bg-[var(--surface-hover)]"
          style={{ color: 'var(--text-primary)' }}
          title="Chatpalet openen"
          aria-label="Chatpalet openen"
        >
          <MessageSquareText className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          <span>Chat &amp; itereren</span>
          {messages.length > 0 && (
            <span
              className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent-text)',
              }}
            >
              {messages.length}
            </span>
          )}
        </button>
      </div>
    );
  }

  const progressRatio =
    generationProgress && generationProgress.totalCount > 0
      ? Math.min(
          100,
          Math.round((generationProgress.completedCount / generationProgress.totalCount) * 100),
        )
      : 0;

  return (
    <aside
      aria-label="Chat en iteratie"
      className="pointer-events-auto fixed z-30"
      style={{
        left: `${panel.rect.x}px`,
        top: `${panel.rect.y}px`,
        width: `${panel.rect.width}px`,
        height: `${panel.rect.height}px`,
        userSelect: panel.isInteracting ? 'none' : undefined,
      }}
    >
      <div className="studio-palette flex h-full w-full flex-col overflow-hidden rounded-2xl">
        {/* Header (draggable) */}
        <div
          onPointerDown={panel.startDrag}
          onDoubleClick={panel.resetRect}
          className="flex shrink-0 cursor-grab select-none items-center justify-between border-b px-4 py-3 active:cursor-grabbing"
          style={{ borderColor: 'var(--border-subtle)' }}
          title="Versleep paneel (dubbelklik om terug te zetten)"
        >
          <div className="flex items-center gap-2">
            <GripHorizontal
              className="h-4 w-4 shrink-0 opacity-45"
              style={{ color: 'var(--text-muted)' }}
              aria-hidden="true"
            />
            <div
              className="flex h-7 w-7 items-center justify-center rounded-lg"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <MessageSquareText className="h-4 w-4" />
            </div>
            <div>
              <h2
                className="text-sm font-semibold leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Atelier-chat
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Korte vragen &amp; gerichte iteraties
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="Chatpalet inklappen"
            aria-label="Chatpalet inklappen"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Iteration context chip */}
        <div
          className="shrink-0 border-b px-3.5 py-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: selectedNode ? 'var(--accent-soft)' : 'var(--surface-muted)',
          }}
        >
          {selectedNode ? (
            <div className="flex items-center gap-2.5">
              {selectedNodeThumbUrl ? (
                <img
                  src={selectedNodeThumbUrl}
                  alt="Geselecteerde bron"
                  className="h-9 w-9 shrink-0 rounded-lg border object-cover"
                  style={{ borderColor: 'var(--accent-border)' }}
                />
              ) : (
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                  style={{ borderColor: 'var(--accent-border)', backgroundColor: 'var(--surface)' }}
                >
                  <Layers className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                  Bron voor iteratie ({selectedNode.aspectRatio} · {selectedNode.resolution})
                </p>
                <p className="text-[10px] font-medium" style={{ color: 'var(--accent-text)' }}>
                  Past enkel deze afbeelding aan
                </p>
                <p className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {selectedNode.cardText || selectedNode.userPrompt || 'Geselecteerde afbeelding'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClearSelection}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition hover:bg-black/10"
                style={{ color: 'var(--text-secondary)' }}
                title="Deselecteren (nieuw kaartje maken)"
                aria-label="Iteratiebron loskoppelen"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div
              className="flex items-center gap-2 text-xs"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>
                <strong style={{ color: 'var(--text-primary)' }}>Nieuw kaartje</strong>. Klik op een
                afbeelding op het canvas om verder te itereren.
              </span>
            </div>
          )}
          {referenceCount > 0 && (
            <p className="mt-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Referenties:{' '}
              <strong style={{ color: 'var(--text-secondary)' }}>
                {Array.from({ length: referenceCount }, (_, i) => referenceLabelForIndex(i)).join(
                  ', ',
                )}
              </strong>{' '}
              (verwijs in je opdracht naar deze letters)
            </p>
          )}
        </div>

        {/* Live generation progress */}
        {isGenerating && (
          <div
            className="shrink-0 border-b px-3.5 py-2.5"
            style={{
              borderColor: 'var(--accent-border)',
              backgroundColor: 'var(--accent-soft)',
            }}
          >
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium">
              <span className="flex items-center gap-1.5" style={{ color: 'var(--accent-text)' }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Kaartjes genereren…
              </span>
              <span style={{ color: 'var(--accent-text)' }}>
                {generationProgress
                  ? `${generationProgress.completedCount}/${generationProgress.totalCount}`
                  : `0/${variantCount}`}
              </span>
            </div>
            <div
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--surface)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(10, progressRatio)}%`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>
          </div>
        )}

        {/* Messages */}
        <div className="studio-scrollbar flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
          {messages.length === 0 ? (
            <div
              className="rounded-xl border p-3.5 text-xs leading-relaxed"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface-input)',
                color: 'var(--text-secondary)',
              }}
            >
              <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                Welkom in de Atelier-chat
              </p>
              <p className="mt-1">
                Stel je idee hier voor. Ik stel hooguit 2 tot 3 korte verhelderende vragen, of klik
                direct op <strong>Direct genereren</strong> om meteen te beginnen.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-sm"
                    style={{
                      backgroundColor: isUser ? 'var(--accent)' : 'var(--surface)',
                      color: isUser ? 'var(--text-inverse)' : 'var(--text-primary)',
                      border: isUser ? 'none' : '1px solid var(--border-subtle)',
                    }}
                  >
                    {!isUser && msg.mode !== 'note' && (
                      <span
                        className="mb-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent-text)',
                        }}
                      >
                        {msg.mode === 'follow_up' ? 'Opvolging' : 'Verheldering'}
                      </span>
                    )}
                    <p className="whitespace-pre-wrap">
                      {isUser ? msg.content : formatChatContentForDisplay(msg.content)}
                    </p>

                    {msg.suggestedPrompt && (
                      <div
                        className="mt-2.5 rounded-xl border p-2"
                        style={{
                          borderColor: 'var(--accent-border)',
                          backgroundColor: 'var(--accent-soft)',
                        }}
                      >
                        <p
                          className="mb-1 text-[10px] font-semibold uppercase tracking-wide"
                          style={{ color: 'var(--accent-text)' }}
                        >
                          Voorgestelde prompt
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-primary)' }}>
                          {msg.suggestedPrompt}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => onApplySuggestedPrompt(msg.suggestedPrompt!)}
                            className="rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:bg-[var(--surface-hover)]"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--surface)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            Zet in promptveld
                          </button>
                          <button
                            type="button"
                            disabled={isGenerating || !hasApiKey}
                            onClick={() => onGenerateNow(msg.suggestedPrompt!)}
                            className="rounded-lg px-2 py-1 text-[11px] font-semibold transition disabled:opacity-50"
                            style={{
                              backgroundColor: 'var(--accent)',
                              color: 'var(--text-inverse)',
                            }}
                          >
                            Genereer hiermee
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  <span className="mt-1 px-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {formatDateTimeNl(msg.createdAt)}
                  </span>
                </div>
              );
            })
          )}

          {isSendingChat && (
            <div className="flex items-start">
              <div
                className="flex items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--surface)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
                <span>Even meedenken…</span>
              </div>
            </div>
          )}

          {/* Quick follow-up chips when iterating on a selected node */}
          {selectedNode && !isGenerating && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                Snelle aanpassingen:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {FOLLOW_UP_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setDraft(suggestion);
                      inputRef.current?.focus();
                    }}
                    className="rounded-full border px-2.5 py-1 text-[11px] transition hover:bg-[var(--surface-hover)]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--surface)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div ref={listEndRef} />
        </div>

        {/* Input area */}
        <div
          className="shrink-0 space-y-2 border-t px-3.5 pb-2.5 pt-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface)',
          }}
        >
          {isRecording && (
            <div
              className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-current" />
                Opnemen… {formatRecordingDuration(recordingSeconds)}
              </span>
              <button type="button" onClick={handleCancelRecording} className="underline">
                Annuleren
              </button>
            </div>
          )}

          {isTranscribing && (
            <p className="text-[11px]" style={{ color: 'var(--accent-text)' }}>
              Spraak wordt omgezet naar tekst via Gemini…
            </p>
          )}

          <div className="flex items-end gap-1.5">
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                selectedNode
                  ? 'Beschrijf wat je wilt aanpassen…'
                  : 'Typ je wens of antwoord op de vraag…'
              }
              className="studio-input studio-scrollbar min-h-[56px] max-h-[260px] flex-1 resize-y rounded-xl px-3 py-2 text-xs leading-relaxed"
            />

            <div className="flex flex-col gap-1">
              <button
                type="button"
                onClick={() => void handleToggleRecording()}
                disabled={isTranscribing || !hasApiKey}
                className="flex h-8 w-8 items-center justify-center rounded-xl transition disabled:opacity-45"
                style={{
                  backgroundColor: isRecording ? 'var(--danger)' : 'var(--surface-muted)',
                  color: isRecording ? '#ffffff' : 'var(--text-secondary)',
                }}
                title={isRecording ? 'Opname stoppen' : 'Spreek bericht in'}
                aria-label={isRecording ? 'Opname stoppen' : 'Spreek bericht in'}
              >
                {isTranscribing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isRecording ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <Mic className="h-3.5 w-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={isSendingChat || !draft.trim() || !hasApiKey}
                className="flex h-8 w-8 items-center justify-center rounded-xl transition disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent-text)',
                }}
                title="Verstuur bericht (Ctrl+Enter)"
                aria-label="Verstuur bericht"
              >
                {isSendingChat ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <SendHorizontal className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Prominent Direct genereren button + variant count */}
        <div
          className="shrink-0 space-y-2 px-3.5 pb-3.5"
          style={{ backgroundColor: 'var(--surface)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Aantal afbeeldingen
            </span>
            <div
              className="grid grid-cols-5 gap-0.5 rounded-lg p-0.5"
              style={{ backgroundColor: 'var(--surface-muted)' }}
              role="radiogroup"
              aria-label="Aantal afbeeldingen in chat"
            >
              {([1, 2, 3, 4, 5] as const satisfies readonly VariantCount[]).map((count) => {
                const active = variantCount === count;
                const label = `${count} ${count === 1 ? 'kaartje' : 'varianten'}`;
                return (
                  <button
                    key={count}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={label}
                    title={label}
                    onClick={() => onChangeVariantCount(count)}
                    className="h-6 w-7 rounded-md text-[11px] font-semibold transition"
                    style={{
                      backgroundColor: active ? 'var(--surface)' : 'transparent',
                      color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                    }}
                  >
                    {count}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onGenerateNow(draft.trim() || undefined)}
            disabled={isGenerating || !hasApiKey}
            title={
              selectedNode
                ? 'Past uitsluitend de geselecteerde afbeelding aan'
                : 'Genereer direct een nieuw kaartje op basis van je instellingen'
            }
            aria-label={
              selectedNode
                ? `Direct genereren (past enkel de geselecteerde afbeelding aan, ${variantCount}× · ${resolution})`
                : `Direct genereren (${variantCount}× · ${resolution})`
            }
            className="flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            {isGenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>
              {isGenerating
                ? selectedNode
                  ? 'Geselecteerde afbeelding aanpassen…'
                  : 'Bezig met genereren…'
                : selectedNode
                  ? `Direct genereren (iteratie · ${variantCount}× · ${resolution})`
                  : `Direct genereren (${variantCount}× · ${resolution})`}
            </span>
          </button>
        </div>
      </div>
      <PanelResizeHandles onStartResize={panel.startResize} />
    </aside>
  );
}
