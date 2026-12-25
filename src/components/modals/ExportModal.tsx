import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import type {
  CanvasNode,
  ExportFormat,
  ExportNodeResult,
  UpscaleProgressEvent,
  UpscaleTargetSize,
} from '../../types/ipc';
import {
  buildSuggestedExportFilename,
  computeLockedDimensions,
  EXPORT_RESIZE_PRESETS,
  type ExportResizePresetId,
  formatErrorMessage,
  formatFileSize,
  isUpscalingExport,
  MAX_EXPORT_DIMENSION,
  MIN_EXPORT_DIMENSION,
  resolveExportPresetDimensions,
} from '../../lib/formatHelpers';
import { exportCanvasNode, getImageDimensions, pickExportSavePath } from '../../lib/tauriApi';

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectTitle: string;
  node: CanvasNode | null;
  previewUrl: string | null;
  selectedImageModelId: string | null;
  hasApiKey: boolean;
  upscaleProgress: UpscaleProgressEvent | null;
  isUpscaling: boolean;
  onUpscale: (
    sourceNodeId: string,
    targetSize: UpscaleTargetSize,
    preserveCardText: boolean,
  ) => Promise<CanvasNode | null>;
}

const FORMAT_OPTIONS: readonly {
  id: ExportFormat;
  label: string;
  hint: string;
  defaultQuality: number;
}[] = [
  { id: 'webp', label: 'WebP', hint: 'Aanbevolen · klein & scherp', defaultQuality: 85 },
  { id: 'jpg', label: 'JPG', hint: 'Breed compatibel', defaultQuality: 88 },
  { id: 'png', label: 'PNG', hint: 'Verliesvrij · printklaar', defaultQuality: 100 },
];

export function ExportModal({
  open,
  onClose,
  projectId,
  projectTitle,
  node,
  previewUrl,
  selectedImageModelId,
  hasApiKey,
  upscaleProgress,
  isUpscaling,
  onUpscale,
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>('webp');
  const [quality, setQuality] = useState(85);
  const [jpgBackgroundHex, setJpgBackgroundHex] = useState('#FFFFFF');
  const [resizePreset, setResizePreset] = useState<ExportResizePresetId>('original');
  const [sourceDims, setSourceDims] = useState<{ width: number; height: number }>({
    width: 1024,
    height: 1024,
  });
  const [targetWidth, setTargetWidth] = useState(1024);
  const [targetHeight, setTargetHeight] = useState(1024);
  const [lockRatio, setLockRatio] = useState(true);

  const [upscaleSize, setUpscaleSize] = useState<UpscaleTargetSize>('2K');
  const [preserveCardText, setPreserveCardText] = useState(true);

  const [isExporting, setIsExporting] = useState(false);
  const [exportResult, setExportResult] = useState<ExportNodeResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [upscaleSuccessText, setUpscaleSuccessText] = useState<string | null>(null);
  const upscaleSourceNodeIdRef = useRef<string | null>(null);
  const justUpscaledNodeIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      upscaleSourceNodeIdRef.current = null;
      justUpscaledNodeIdRef.current = null;
      setUpscaleSuccessText(null);
      return;
    }
    if (!node) return;
    setExportResult(null);
    setErrorMessage(null);
    setResizePreset('original');

    const switchedToJustUpscaled =
      justUpscaledNodeIdRef.current === node.id ||
      (node.nodeKind === 'upscaled' &&
        node.parentNodeId !== null &&
        node.parentNodeId === upscaleSourceNodeIdRef.current);

    if (switchedToJustUpscaled) {
      justUpscaledNodeIdRef.current = node.id;
      upscaleSourceNodeIdRef.current = null;
      setUpscaleSuccessText(
        `AI-upscale naar ${node.resolution} is gelukt! De preview en export gebruiken nu deze nieuwe versie.`,
      );
    } else {
      upscaleSourceNodeIdRef.current = null;
      justUpscaledNodeIdRef.current = null;
      setUpscaleSuccessText(null);
    }

    let active = true;
    void getImageDimensions(node.assetId)
      .then((dims) => {
        if (!active) return;
        const w = dims.width > 0 ? dims.width : 1024;
        const h = dims.height > 0 ? dims.height : 1024;
        setSourceDims({ width: w, height: h });
        setTargetWidth(w);
        setTargetHeight(h);
      })
      .catch(() => {
        // Fallback to approximate dimensions from node aspect ratio
        if (!active) return;
        const w = Math.max(64, Math.round(node.width * 3));
        const h = Math.max(64, Math.round(node.height * 3));
        setSourceDims({ width: w, height: h });
        setTargetWidth(w);
        setTargetHeight(h);
      });

    return () => {
      active = false;
    };
  }, [open, node?.id, node?.assetId]);

  if (!open || !node) return null;

  const isExceedingSource = isUpscalingExport(
    targetWidth,
    targetHeight,
    sourceDims.width,
    sourceDims.height,
  );

  const handleFormatChange = (nextFormat: ExportFormat) => {
    setFormat(nextFormat);
    setExportResult(null);
    const meta = FORMAT_OPTIONS.find((item) => item.id === nextFormat);
    if (meta && nextFormat !== 'png') {
      setQuality(meta.defaultQuality);
    }
  };

  const handlePresetChange = (presetId: ExportResizePresetId) => {
    setResizePreset(presetId);
    setExportResult(null);
    if (presetId !== 'custom') {
      const next = resolveExportPresetDimensions(presetId, sourceDims.width, sourceDims.height);
      setTargetWidth(next.width);
      setTargetHeight(next.height);
    }
  };

  const handleDimensionChange = (axis: 'width' | 'height', valueStr: string) => {
    const parsed = Number.parseInt(valueStr, 10);
    if (Number.isNaN(parsed)) return;
    setResizePreset('custom');
    setExportResult(null);
    const next = computeLockedDimensions(
      sourceDims.width,
      sourceDims.height,
      axis,
      parsed,
      lockRatio,
      axis === 'width' ? targetHeight : targetWidth,
    );
    setTargetWidth(next.width);
    setTargetHeight(next.height);
  };

  const handleRunExport = async () => {
    setErrorMessage(null);
    setExportResult(null);

    const suggested = buildSuggestedExportFilename(
      projectTitle,
      node.formatId,
      node.resolution,
      format,
    );

    let targetPath: string | null = null;
    try {
      targetPath = await pickExportSavePath(suggested, format);
    } catch (err) {
      setErrorMessage(formatErrorMessage(err, 'Opslagvenster kon niet worden geopend.'));
      return;
    }

    if (!targetPath) {
      return; // User cancelled save dialog
    }

    setIsExporting(true);
    try {
      const result = await exportCanvasNode({
        projectId,
        nodeId: node.id,
        targetPath,
        format,
        quality: format === 'png' ? 100 : quality,
        targetWidth,
        targetHeight,
        jpgBackgroundHex: format === 'jpg' ? jpgBackgroundHex : undefined,
      });
      setExportResult(result);
    } catch (err) {
      setErrorMessage(formatErrorMessage(err, 'Exporteren is mislukt.'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleRunUpscale = async () => {
    setErrorMessage(null);
    setUpscaleSuccessText(null);
    setExportResult(null);
    upscaleSourceNodeIdRef.current = node.id;
    justUpscaledNodeIdRef.current = null;

    const created = await onUpscale(node.id, upscaleSize, preserveCardText);
    if (created) {
      justUpscaledNodeIdRef.current = created.id;
      upscaleSourceNodeIdRef.current = null;
      setUpscaleSuccessText(
        `AI-upscale naar ${created.resolution} is gelukt! De preview en export gebruiken nu deze nieuwe versie.`,
      );
    } else {
      upscaleSourceNodeIdRef.current = null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--backdrop)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting && !isUpscaling) {
          onClose();
        }
      }}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--border-subtle)',
          boxShadow: 'var(--shadow-modal)',
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between border-b px-5 py-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <h2
              id="export-modal-title"
              className="text-base font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              Exporteren &amp; AI-upscale
            </h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Bron: {sourceDims.width}×{sourceDims.height} px · {node.aspectRatio} ·{' '}
              {node.resolution}
              {node.nodeKind === 'upscaled' ? ' (geupscaled)' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting || isUpscaling}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition hover:bg-[var(--surface-hover)] disabled:opacity-40"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Sluiten"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="studio-scrollbar grid flex-1 gap-6 overflow-y-auto p-5 md:grid-cols-[1fr_1.15fr]">
          {/* Preview column */}
          <div className="flex flex-col gap-3">
            <div
              className="flex min-h-[260px] flex-1 items-center justify-center overflow-hidden rounded-xl border p-3"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface-muted)',
              }}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Exportvoorbeeld"
                  className="max-h-[380px] w-auto rounded-lg object-contain shadow-md"
                />
              ) : (
                <Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--text-muted)' }} />
              )}
            </div>

            <div
              className="rounded-xl border p-3 text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--surface-input)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex justify-between">
                <span>Exportformaat</span>
                <strong style={{ color: 'var(--text-primary)' }}>{format.toUpperCase()}</strong>
              </div>
              <div className="mt-1 flex justify-between">
                <span>Uitvoerafmetingen</span>
                <strong style={{ color: 'var(--text-primary)' }}>
                  {targetWidth} × {targetHeight} px
                </strong>
              </div>
              {format !== 'png' && (
                <div className="mt-1 flex justify-between">
                  <span>Kwaliteit</span>
                  <strong style={{ color: 'var(--text-primary)' }}>{quality}%</strong>
                </div>
              )}
            </div>
          </div>

          {/* Controls column */}
          <div className="space-y-5">
            {/* Format selector */}
            <section className="space-y-2">
              <h3
                className="text-xs font-semibold uppercase tracking-wide"
                style={{ color: 'var(--text-muted)' }}
              >
                Bestandsformaat
              </h3>
              <div className="grid grid-cols-3 gap-2">
                {FORMAT_OPTIONS.map((opt) => {
                  const active = format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleFormatChange(opt.id)}
                      className="rounded-xl border p-2.5 text-left transition"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--surface-input)',
                      }}
                    >
                      <span
                        className="block text-sm font-semibold"
                        style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}
                      >
                        {opt.label}
                      </span>
                      <span
                        className="mt-0.5 block text-[10px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Compression quality */}
            {format !== 'png' ? (
              <section className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="export-quality"
                    className="font-semibold"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Compressiekwaliteit
                  </label>
                  <span className="font-semibold" style={{ color: 'var(--accent-text)' }}>
                    {quality} / 100
                  </span>
                </div>
                <input
                  id="export-quality"
                  type="range"
                  min={1}
                  max={100}
                  value={quality}
                  onChange={(e) => {
                    setQuality(Number.parseInt(e.target.value, 10));
                    setExportResult(null);
                  }}
                  className="w-full accent-[var(--accent)]"
                />
                <div
                  className="flex justify-between text-[10px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>Kleiner bestand</span>
                  <span>Hoogste kwaliteit</span>
                </div>

                {format === 'jpg' && (
                  <div className="flex items-center justify-between pt-1 text-xs">
                    <label htmlFor="export-jpg-bg" style={{ color: 'var(--text-secondary)' }}>
                      Achtergrondkleur (bij transparantie)
                    </label>
                    <input
                      id="export-jpg-bg"
                      type="color"
                      value={jpgBackgroundHex}
                      onChange={(e) => setJpgBackgroundHex(e.target.value)}
                      className="h-7 w-10 cursor-pointer rounded border bg-transparent"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                )}
              </section>
            ) : (
              <p
                className="rounded-xl px-3 py-2 text-xs"
                style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-secondary)' }}
              >
                PNG is verliesvrij — geen compressieschuif nodig.
              </p>
            )}

            {/* Resize presets & dimensions */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="export-resize-preset"
                  className="text-xs font-semibold uppercase tracking-wide"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Afmetingen
                </label>
                <button
                  type="button"
                  onClick={() => setLockRatio((prev) => !prev)}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition hover:bg-[var(--surface-hover)]"
                  style={{
                    color: lockRatio ? 'var(--accent-text)' : 'var(--text-muted)',
                  }}
                >
                  {lockRatio ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                  {lockRatio ? 'Verhouding vast' : 'Vrije verhouding'}
                </button>
              </div>

              <select
                id="export-resize-preset"
                value={resizePreset}
                onChange={(e) => handlePresetChange(e.target.value as ExportResizePresetId)}
                className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
              >
                {EXPORT_RESIZE_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="export-width"
                    className="mb-1 block text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Breedte (px)
                  </label>
                  <input
                    id="export-width"
                    type="number"
                    min={MIN_EXPORT_DIMENSION}
                    max={MAX_EXPORT_DIMENSION}
                    value={targetWidth}
                    onChange={(e) => handleDimensionChange('width', e.target.value)}
                    className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  />
                </div>
                <div>
                  <label
                    htmlFor="export-height"
                    className="mb-1 block text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Hoogte (px)
                  </label>
                  <input
                    id="export-height"
                    type="number"
                    min={MIN_EXPORT_DIMENSION}
                    max={MAX_EXPORT_DIMENSION}
                    value={targetHeight}
                    onChange={(e) => handleDimensionChange('height', e.target.value)}
                    className="studio-input w-full rounded-xl px-3 py-2 text-xs font-medium"
                  />
                </div>
              </div>

              {isExceedingSource && (
                <div
                  className="flex items-start gap-2 rounded-xl border px-3 py-2 text-xs"
                  style={{
                    borderColor: 'var(--warning-border)',
                    backgroundColor: 'var(--warning-soft)',
                    color: 'var(--warning)',
                  }}
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    De gekozen afmetingen zijn groter dan de bron ({sourceDims.width}×
                    {sourceDims.height}
                    px). Tip: gebruik AI-upscale hieronder voor een scherper resultaat.
                  </span>
                </div>
              )}
            </section>

            {/* Optional AI-upscale section */}
            <section
              className="space-y-3 rounded-xl border p-3.5"
              style={{
                borderColor: 'var(--accent-border)',
                backgroundColor: 'var(--accent-soft)',
              }}
            >
              <div className="flex items-center justify-between">
                <h3
                  className="flex items-center gap-1.5 text-xs font-semibold"
                  style={{ color: 'var(--accent-text)' }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Optionele AI-upscale
                </h3>
                <span className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  Via geselecteerd beeldmodel
                </span>
              </div>

              <div className="flex items-center gap-2">
                {(['2K', '4K'] as const).map((size) => {
                  const active = upscaleSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => setUpscaleSize(size)}
                      disabled={isUpscaling}
                      className="flex-1 rounded-lg border py-1.5 text-xs font-semibold transition"
                      style={{
                        borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--surface)' : 'transparent',
                        color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                      }}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>

              <label
                className="flex cursor-pointer items-center gap-2 text-xs"
                style={{ color: 'var(--text-primary)' }}
              >
                <input
                  type="checkbox"
                  checked={preserveCardText}
                  onChange={(e) => setPreserveCardText(e.target.checked)}
                  disabled={isUpscaling}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <span>Kaarttekst exact behouden</span>
              </label>

              <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                Maakt 1 nieuwe API-aanroep naar je Gemini-beeldmodel op {upscaleSize}. De originele
                afbeelding blijft altijd bewaard op het canvas.
              </p>

              {isUpscaling && (
                <div
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs"
                  style={{ backgroundColor: 'var(--surface)', color: 'var(--accent-text)' }}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>{upscaleProgress?.message || `AI-upscale naar ${upscaleSize} bezig…`}</span>
                </div>
              )}

              {upscaleSuccessText && (
                <div
                  className="flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs"
                  style={{
                    borderColor: 'var(--success-border)',
                    backgroundColor: 'var(--success-soft)',
                    color: 'var(--success)',
                  }}
                >
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{upscaleSuccessText}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void handleRunUpscale()}
                disabled={isUpscaling || !hasApiKey || !selectedImageModelId}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition hover:bg-[var(--surface-hover)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--surface)',
                  color: 'var(--accent-text)',
                }}
              >
                {isUpscaling ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowUpRight className="h-3.5 w-3.5" />
                )}
                <span>
                  Upscalen naar {upscaleSize} (1× {upscaleSize} aanroep)
                </span>
              </button>
            </section>

            {/* Feedback banners */}
            {errorMessage && (
              <div
                className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs"
                style={{
                  borderColor: 'var(--danger-border)',
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            {exportResult && (
              <div
                className="space-y-1 rounded-xl border px-3 py-2.5 text-xs"
                style={{
                  borderColor: 'var(--success-border)',
                  backgroundColor: 'var(--success-soft)',
                  color: 'var(--success)',
                }}
              >
                <p className="flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Kaartje opgeslagen!
                </p>
                <p className="break-all text-[11px]">{exportResult.savedPath}</p>
                <p className="text-[11px]">
                  {exportResult.format.toUpperCase()} · {exportResult.width}×{exportResult.height}{' '}
                  px · {formatFileSize(exportResult.fileSizeBytes)}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex shrink-0 items-center justify-end gap-2.5 border-t px-5 py-3.5"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-muted)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting || isUpscaling}
            className="rounded-xl border px-4 py-2 text-xs font-medium transition hover:bg-[var(--surface-hover)] disabled:opacity-50"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface)',
              color: 'var(--text-primary)',
            }}
          >
            Sluiten
          </button>
          <button
            type="button"
            onClick={() => void handleRunExport()}
            disabled={isExporting || isUpscaling}
            className="flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-55"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            {isExporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            <span>{isExporting ? 'Exporteren…' : 'Opslaan als bestand'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
