import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  GripHorizontal,
  ImagePlus,
  Images,
  Loader2,
  Mic,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CardDesignSettings,
  FormatPreset,
  OccasionItem,
  ProjectAsset,
  StyleItem,
  VariantCount,
} from '../../types/ipc';
import {
  CARD_TEXT_SOFT_LIMIT,
  FORMAT_PRESETS,
  groupFormats,
  groupOccasions,
  groupStyles,
  isSupportedImageFile,
  referenceLabelForIndex,
} from '../../lib/formatHelpers';
import {
  formatRecordingDuration,
  InAppAudioRecorder,
  isAudioRecorderError,
  mapMediaErrorToDutch,
} from '../../lib/audioRecorder';
import { isTauriRuntime, pickImageFiles } from '../../lib/tauriApi';
import { useFloatingPanel } from './useFloatingPanel';
import { PanelResizeHandles } from './PanelResizeHandles';

export interface ControlsPaletteProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  designSettings: CardDesignSettings;
  onChangeDesignSettings: (patch: Partial<CardDesignSettings>) => void;
  userPrompt: string;
  onChangeUserPrompt: (value: string) => void;
  useGoogleSearch: boolean;
  onToggleGoogleSearch: () => void;
  previousPrompt: string | null;
  onRestorePreviousPrompt: () => void;
  referenceAssets: ProjectAsset[];
  reusableRefCount: number;
  styleAsset: ProjectAsset | null;
  assetUrls: Record<string, string>;
  formats: readonly FormatPreset[];
  occasions: readonly OccasionItem[];
  styles: readonly StyleItem[];
  hasApiKey: boolean;
  isGenerating: boolean;
  isEnhancing: boolean;
  isUploadingRefs: boolean;
  isUploadingStyle: boolean;
  isTranscribingPrompt: boolean;
  selectedNodeLabel: string | null;
  onUploadReferencePaths: (paths: string[]) => Promise<void>;
  onUploadReferenceFiles: (files: File[]) => Promise<void>;
  onOpenReusableRefsModal: () => void;
  onUploadStylePaths: (paths: string[]) => Promise<void>;
  onUploadStyleFiles: (files: File[]) => Promise<void>;
  onRemoveAsset: (assetId: string) => Promise<void>;
  onEnhancePrompt: () => Promise<void>;
  onTranscribeAudio: (audioBase64: string, mimeType: string) => Promise<string | null>;
  onGenerateNow: () => void;
  onOpenChat: () => void;
  onNotifyError: (message: string) => void;
}

export function ControlsPalette({
  collapsed,
  onToggleCollapse,
  designSettings,
  onChangeDesignSettings,
  userPrompt,
  onChangeUserPrompt,
  useGoogleSearch,
  onToggleGoogleSearch,
  previousPrompt,
  onRestorePreviousPrompt,
  referenceAssets,
  reusableRefCount,
  styleAsset,
  assetUrls,
  formats,
  occasions,
  styles,
  hasApiKey,
  isGenerating,
  isEnhancing,
  isUploadingRefs,
  isUploadingStyle,
  isTranscribingPrompt,
  selectedNodeLabel,
  onUploadReferencePaths,
  onUploadReferenceFiles,
  onOpenReusableRefsModal,
  onUploadStylePaths,
  onUploadStyleFiles,
  onRemoveAsset,
  onEnhancePrompt,
  onTranscribeAudio,
  onGenerateNow,
  onOpenChat,
  onNotifyError,
}: ControlsPaletteProps) {
  const [refDragOver, setRefDragOver] = useState(false);
  const [styleDragOver, setStyleDragOver] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  const panel = useFloatingPanel({
    storageKey: 'kaartjes-studio.panel.controls',
    getDefaultRect: () => ({
      x: 16,
      y: 80,
      width: 328,
      height: Math.max(360, (typeof window !== 'undefined' ? window.innerHeight : 900) - 96),
    }),
    minWidth: 270,
    minHeight: 300,
  });

  const refInputRef = useRef<HTMLInputElement | null>(null);
  const styleInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<InAppAudioRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const userPromptRef = useRef(userPrompt);

  useEffect(() => {
    userPromptRef.current = userPrompt;
  }, [userPrompt]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
      recorderRef.current?.cancel();
    };
  }, []);

  const effectiveFormats = formats.length > 0 ? formats : FORMAT_PRESETS;
  const groupedFormats = useMemo(() => groupFormats(effectiveFormats), [effectiveFormats]);
  const groupedOccasions = useMemo(() => groupOccasions(occasions), [occasions]);
  const groupedStyles = useMemo(() => groupStyles(styles), [styles]);

  const stopRecordingTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecordingSeconds(0);
  };

  const handleToggleRecording = async () => {
    if (isTranscribingPrompt) return;

    if (isRecording && recorderRef.current) {
      try {
        const result = await recorderRef.current.stop();
        setIsRecording(false);
        stopRecordingTimer();
        const transcript = await onTranscribeAudio(result.audioBase64, result.mimeType);
        if (transcript && transcript.trim()) {
          const current = userPromptRef.current.trim();
          const next = current ? `${current} ${transcript.trim()}` : transcript.trim();
          onChangeUserPrompt(next);
        }
      } catch (err) {
        setIsRecording(false);
        stopRecordingTimer();
        const mapped = mapMediaErrorToDutch(err);
        if (mapped.code !== 'CANCELLED') {
          onNotifyError(mapped.message);
        }
      }
      return;
    }

    const recorder = new InAppAudioRecorder();
    recorderRef.current = recorder;
    try {
      await recorder.start({
        onAutoStop: async (result) => {
          setIsRecording(false);
          stopRecordingTimer();
          const transcript = await onTranscribeAudio(result.audioBase64, result.mimeType);
          if (transcript && transcript.trim()) {
            const current = userPromptRef.current.trim();
            const next = current ? `${current} ${transcript.trim()}` : transcript.trim();
            onChangeUserPrompt(next);
          }
        },
        onAutoError: (error) => {
          setIsRecording(false);
          stopRecordingTimer();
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
      stopRecordingTimer();
      onNotifyError(isAudioRecorderError(err) ? err.message : mapMediaErrorToDutch(err).message);
    }
  };

  const handleCancelRecording = () => {
    recorderRef.current?.cancel();
    setIsRecording(false);
    stopRecordingTimer();
  };

  const handlePickRefs = async () => {
    if (isUploadingRefs) return;
    if (isTauriRuntime()) {
      try {
        const paths = await pickImageFiles(true);
        if (paths.length > 0) {
          await onUploadReferencePaths(paths);
        }
      } catch {
        refInputRef.current?.click();
      }
    } else {
      refInputRef.current?.click();
    }
  };

  const handlePickStyle = async () => {
    if (isUploadingStyle) return;
    if (isTauriRuntime()) {
      try {
        const paths = await pickImageFiles(false);
        if (paths.length > 0) {
          await onUploadStylePaths(paths);
        }
      } catch {
        styleInputRef.current?.click();
      }
    } else {
      styleInputRef.current?.click();
    }
  };

  const handleRefDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setRefDragOver(false);
    const files = Array.from(event.dataTransfer.files).filter(isSupportedImageFile);
    if (files.length === 0) {
      onNotifyError('Gebruik PNG-, JPG- of WebP-afbeeldingen voor referentiefoto’s.');
      return;
    }
    await onUploadReferenceFiles(files);
  };

  const handleStyleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setStyleDragOver(false);
    const files = Array.from(event.dataTransfer.files).filter(isSupportedImageFile);
    const firstFile = files[0];
    if (!firstFile) {
      onNotifyError('Gebruik een PNG-, JPG- of WebP-afbeelding als stijlreferentie.');
      return;
    }
    await onUploadStyleFiles([firstFile]);
  };

  if (collapsed) {
    return (
      <div className="pointer-events-auto fixed left-4 top-20 z-30">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="studio-palette flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm font-medium transition hover:bg-[var(--surface-hover)]"
          style={{ color: 'var(--text-primary)' }}
          title="Ontwerppalet openen"
          aria-label="Ontwerppalet openen"
        >
          <SlidersHorizontal className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          <span>Ontwerp</span>
          <ChevronRight className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
        </button>
      </div>
    );
  }

  const cardTextLen = designSettings.cardText.length;

  return (
    <aside
      aria-label="Ontwerpinstellingen"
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
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2
                className="text-sm font-semibold leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                Kaart ontwerpen
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {selectedNodeLabel ? `Iteratie op ${selectedNodeLabel}` : 'Nieuw kaartje op canvas'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition hover:bg-[var(--surface-hover)]"
            style={{ color: 'var(--text-secondary)' }}
            title="Palet inklappen"
            aria-label="Palet inklappen"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="studio-scrollbar flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
          {/* Upload box 1: Reference photos (people/pets) */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                className="flex items-center gap-1.5 text-xs font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <Users className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                Referentiefoto’s (mensen/dieren)
              </label>
              {referenceAssets.length > 0 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {referenceAssets.length} toegevoegd
                </span>
              )}
            </div>

            <input
              ref={refInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []).filter(isSupportedImageFile);
                event.target.value = '';
                if (files.length > 0) {
                  void onUploadReferenceFiles(files);
                }
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setRefDragOver(true);
              }}
              onDragLeave={() => setRefDragOver(false)}
              onDrop={(e) => void handleRefDrop(e)}
              className="rounded-xl border border-dashed p-2.5 transition"
              style={{
                borderColor: refDragOver ? 'var(--accent)' : 'var(--border-strong)',
                backgroundColor: refDragOver ? 'var(--accent-soft)' : 'var(--surface-input)',
              }}
            >
              {referenceAssets.length > 0 && (
                <div className="mb-2 grid grid-cols-4 gap-1.5">
                  {referenceAssets.map((asset, index) => {
                    const thumb = assetUrls[asset.id];
                    const refLabel = referenceLabelForIndex(index);
                    return (
                      <div
                        key={asset.id}
                        className="group relative aspect-square overflow-hidden rounded-lg border"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--surface-muted)',
                        }}
                        title={`Referentiefoto ${refLabel}: ${asset.originalName}`}
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={`Referentiefoto ${refLabel}: ${asset.originalName}`}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <Loader2
                              className="h-3.5 w-3.5 animate-spin"
                              style={{ color: 'var(--text-muted)' }}
                            />
                          </div>
                        )}
                        <span
                          className="pointer-events-none absolute left-1 top-1 flex h-5 min-w-[20px] items-center justify-center rounded-md px-1 text-[10px] font-bold leading-none text-white shadow-sm"
                          style={{ backgroundColor: 'rgba(15, 23, 42, 0.8)' }}
                          aria-label={`Referentiefoto ${refLabel}`}
                        >
                          {refLabel}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onRemoveAsset(asset.id)}
                          className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                          title={`Foto ${refLabel} verwijderen`}
                          aria-label={`Foto ${refLabel} verwijderen`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenReusableRefsModal}
                  disabled={isUploadingRefs}
                  className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition hover:bg-[var(--surface-hover)] disabled:opacity-60"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--surface)',
                    color: 'var(--accent)',
                  }}
                  title={
                    reusableRefCount > 0
                      ? `Kies uit bibliotheek (${reusableRefCount})`
                      : 'Bibliotheek met eerdere referentiefoto’s'
                  }
                  aria-label="Kies eerdere referentiefoto’s uit bibliotheek"
                >
                  <Images className="h-4 w-4" />
                  {reusableRefCount > 0 && (
                    <span
                      className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none shadow-sm"
                      style={{
                        backgroundColor: 'var(--accent)',
                        color: 'var(--text-inverse)',
                      }}
                    >
                      {reusableRefCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handlePickRefs()}
                  disabled={isUploadingRefs}
                  className="flex flex-1 items-center justify-center gap-2 rounded-lg px-2 py-2 text-xs font-medium transition hover:bg-[var(--surface-hover)] disabled:opacity-60"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {isUploadingRefs ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  )}
                  <span>
                    {referenceAssets.length > 0
                      ? 'Meer foto’s toevoegen'
                      : 'Sleep foto’s of klik om te kiezen'}
                  </span>
                </button>
              </div>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Verwijs in prompts en opvolgprompts met letters (bijv. &quot;persoon A links&quot;).
              Alleen gezichten worden herkenbaar overgenomen; kleding en achtergrond passen mee aan.
            </p>
          </section>

          {/* Upload box 2: Style reference (optional single image) */}
          <section className="space-y-1.5">
            <label
              className="flex items-center gap-1.5 text-xs font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              <Palette className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              In de stijl van
              <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                (optioneel)
              </span>
            </label>

            <input
              ref={styleInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file && isSupportedImageFile(file)) {
                  void onUploadStyleFiles([file]);
                }
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setStyleDragOver(true);
              }}
              onDragLeave={() => setStyleDragOver(false)}
              onDrop={(e) => void handleStyleDrop(e)}
              className="rounded-xl border border-dashed p-2.5 transition"
              style={{
                borderColor: styleDragOver ? 'var(--accent)' : 'var(--border-strong)',
                backgroundColor: styleDragOver ? 'var(--accent-soft)' : 'var(--surface-input)',
              }}
            >
              {styleAsset ? (
                <div className="flex items-center gap-2.5">
                  <div
                    className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--surface-muted)',
                    }}
                  >
                    {assetUrls[styleAsset.id] ? (
                      <img
                        src={assetUrls[styleAsset.id]}
                        alt={styleAsset.originalName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          style={{ color: 'var(--text-muted)' }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className="truncate text-xs font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {styleAsset.originalName}
                    </p>
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handlePickStyle()}
                        className="text-[11px] font-medium hover:underline"
                        style={{ color: 'var(--accent-text)' }}
                      >
                        Vervangen
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRemoveAsset(styleAsset.id)}
                        className="flex items-center gap-0.5 text-[11px] font-medium hover:underline"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="h-3 w-3" />
                        Verwijderen
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handlePickStyle()}
                  disabled={isUploadingStyle}
                  className="flex w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-xs font-medium transition hover:bg-[var(--surface-hover)] disabled:opacity-60"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {isUploadingStyle ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Palette className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  )}
                  <span>Stijlreferentie kiezen of slepen</span>
                </button>
              )}
            </div>
          </section>

          {/* Format dropdown */}
          <section className="space-y-1">
            <label
              htmlFor="control-format"
              className="block text-xs font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              Formaat
            </label>
            <select
              id="control-format"
              value={designSettings.formatId}
              onChange={(e) => onChangeDesignSettings({ formatId: e.target.value })}
              className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
            >
              <optgroup label="Digitaal (beeldverhouding)">
                {groupedFormats.digital.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Print (DIN-aliassen)">
                {groupedFormats.print.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </section>

          {/* Occasion dropdown */}
          <section className="space-y-1.5">
            <label
              htmlFor="control-occasion"
              className="block text-xs font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              Gelegenheid
            </label>
            <select
              id="control-occasion"
              value={designSettings.occasionId}
              onChange={(e) => onChangeDesignSettings({ occasionId: e.target.value })}
              className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
            >
              {groupedOccasions.feestdagen.length > 0 && (
                <optgroup label="Feestdagen">
                  {groupedOccasions.feestdagen.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedOccasions.levensgebeurtenissen.length > 0 && (
                <optgroup label="Levensgebeurtenissen">
                  {groupedOccasions.levensgebeurtenissen.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {groupedOccasions.vrij.length > 0 ? (
                <optgroup label="Vrije keuze">
                  {groupedOccasions.vrij.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ) : (
                <option value="custom">Vrije keuze</option>
              )}
            </select>
            {designSettings.occasionId === 'custom' && (
              <input
                type="text"
                value={designSettings.customOccasion}
                onChange={(e) => onChangeDesignSettings({ customOccasion: e.target.value })}
                placeholder="Bijv. Housewarming, diploma-uitreiking…"
                className="studio-input w-full rounded-xl px-3 py-2 text-xs"
              />
            )}
          </section>

          {/* Style dropdown */}
          <section className="space-y-1.5">
            <label
              htmlFor="control-style"
              className="block text-xs font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              Stijl
            </label>
            <select
              id="control-style"
              value={designSettings.styleId}
              onChange={(e) => onChangeDesignSettings({ styleId: e.target.value })}
              className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
            >
              {groupedStyles.map((group) => (
                <optgroup key={group.group} label={group.label}>
                  {group.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ))}
              {!styles.some((s) => s.id === 'custom') && (
                <option value="custom">Vrije keuze</option>
              )}
            </select>
            {designSettings.styleId === 'custom' && (
              <input
                type="text"
                value={designSettings.customStyle}
                onChange={(e) => onChangeDesignSettings({ customStyle: e.target.value })}
                placeholder="Beschrijf je eigen stijl…"
                className="studio-input w-full rounded-xl px-3 py-2 text-xs"
              />
            )}
          </section>

          {/* Dedicated card text field */}
          <section className="space-y-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="control-card-text"
                className="flex items-center gap-1.5 text-xs font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <Type className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                Tekst op het kaartje
              </label>
              <span
                className="text-[11px]"
                style={{
                  color:
                    cardTextLen > CARD_TEXT_SOFT_LIMIT ? 'var(--warning)' : 'var(--text-muted)',
                }}
              >
                {cardTextLen} tekens
              </span>
            </div>
            <textarea
              id="control-card-text"
              rows={2}
              value={designSettings.cardText}
              onChange={(e) => onChangeDesignSettings({ cardText: e.target.value })}
              placeholder="Bijv. Van harte gefeliciteerd, Oma! Liefs, Lisa"
              className="studio-input studio-scrollbar min-h-[56px] max-h-[240px] w-full resize-y rounded-xl px-3 py-2 text-xs leading-relaxed"
            />
            {cardTextLen > CARD_TEXT_SOFT_LIMIT && (
              <p className="text-[11px]" style={{ color: 'var(--warning)' }}>
                Tip: kortere tekst wordt doorgaans scherper op een kaartje geplaatst.
              </p>
            )}
          </section>

          {/* Variant count segmented control (1-5) */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Aantal afbeeldingen
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {designSettings.variantCount}{' '}
                {designSettings.variantCount === 1 ? 'kaartje' : 'varianten'} ·{' '}
                {designSettings.resolution}
              </span>
            </div>
            <div
              className="grid grid-cols-5 gap-1 rounded-xl p-1"
              style={{ backgroundColor: 'var(--surface-muted)' }}
              role="radiogroup"
              aria-label="Aantal afbeeldingen"
            >
              {([1, 2, 3, 4, 5] as const satisfies readonly VariantCount[]).map((count) => {
                const active = designSettings.variantCount === count;
                const label = `${count} ${count === 1 ? 'kaartje' : 'varianten'}`;
                return (
                  <button
                    key={count}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={label}
                    title={label}
                    onClick={() => onChangeDesignSettings({ variantCount: count })}
                    className="rounded-lg py-1.5 text-xs font-semibold transition"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'transparent',
                      color: active ? 'var(--text-inverse)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 2px 6px rgba(0,0,0,0.18)' : 'none',
                    }}
                  >
                    {count}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Standaard 1K voor digitaal verzenden; 2K/4K via Exporteren / Upscalen.
            </p>
          </section>

          {/* Prompt input + voice mic */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="control-prompt"
                className="text-xs font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                Beschrijving / idee
              </label>
              <div className="flex items-center gap-1">
                {previousPrompt !== null && (
                  <button
                    type="button"
                    onClick={onRestorePreviousPrompt}
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition hover:bg-[var(--surface-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                    title="Vorige prompt herstellen"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Herstel
                  </button>
                )}
                {isRecording && (
                  <button
                    type="button"
                    onClick={handleCancelRecording}
                    className="flex h-6 w-6 items-center justify-center rounded-full text-white"
                    style={{ backgroundColor: 'var(--text-muted)' }}
                    title="Opname annuleren"
                    aria-label="Opname annuleren"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onToggleGoogleSearch}
                  aria-pressed={useGoogleSearch}
                  className="flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-medium transition"
                  style={{
                    backgroundColor: useGoogleSearch ? 'var(--accent)' : 'var(--surface-muted)',
                    color: useGoogleSearch ? 'var(--text-inverse)' : 'var(--text-secondary)',
                  }}
                  title={
                    useGoogleSearch
                      ? 'Google Search aan: gebruikt alleen indien nodig voor actuele of feitelijke details'
                      : 'Google Search (uit): zet alleen aan als actuele of feitelijke info nodig is voor je prompt of promptverbeteraar'
                  }
                  aria-label="Google Search in- of uitschakelen"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleRecording()}
                  disabled={isTranscribingPrompt || !hasApiKey}
                  className="flex h-7 w-7 items-center justify-center rounded-full transition disabled:opacity-45"
                  style={{
                    backgroundColor: isRecording ? 'var(--danger)' : 'var(--surface-muted)',
                    color: isRecording ? '#ffffff' : 'var(--text-secondary)',
                  }}
                  title={isRecording ? 'Opname stoppen en transcriberen' : 'Spreek je idee in'}
                  aria-label={isRecording ? 'Opname stoppen' : 'Spreek je idee in'}
                >
                  {isTranscribingPrompt ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isRecording ? (
                    <Square className="h-3 w-3 fill-current" />
                  ) : (
                    <Mic className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <textarea
              id="control-prompt"
              rows={5}
              value={userPrompt}
              onChange={(e) => onChangeUserPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  if (!isGenerating && hasApiKey) {
                    onGenerateNow();
                  }
                }
              }}
              placeholder="Vertel hoe het kaartje eruit moet zien (sfeer, omgeving, details)…"
              className="studio-input studio-scrollbar min-h-[84px] max-h-[420px] w-full resize-y rounded-xl px-3 py-2 text-xs leading-relaxed"
            />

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
                <span>Klik op stop om om te zetten</span>
              </div>
            )}

            {isTranscribingPrompt && (
              <p className="text-[11px]" style={{ color: 'var(--accent-text)' }}>
                Spraakopname wordt omgezet naar tekst via Gemini…
              </p>
            )}
          </section>
        </div>

        {/* Footer actions */}
        <div
          className="shrink-0 space-y-2 border-t p-3.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface)',
          }}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onEnhancePrompt()}
              disabled={isEnhancing || isGenerating || !userPrompt.trim() || !hasApiKey}
              className="flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent-text)',
              }}
              title="Verbeter prompt met Gemini"
            >
              {isEnhancing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="h-3.5 w-3.5" />
              )}
              <span>{isEnhancing ? 'Bezig…' : 'Verbeter prompt'}</span>
            </button>

            <button
              type="button"
              onClick={onGenerateNow}
              disabled={isGenerating || !hasApiKey}
              className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55"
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
                  ? 'Bezig…'
                  : `Genereren (${designSettings.variantCount}× · ${designSettings.resolution})`}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenChat}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition hover:bg-[var(--surface-hover)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Eerst verhelderende vragen in chat</span>
          </button>
        </div>
      </div>
      <PanelResizeHandles onStartResize={panel.startResize} />
    </aside>
  );
}
