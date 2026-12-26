import type {
  AppError,
  ExportFormat,
  FormatPreset,
  GeminiModelInfo,
  OccasionItem,
  StyleItem,
} from '../types/ipc';

/**
 * Fallback format presets matching SPECS.md §7.1 (9 Gemini ratios + 6 DIN print aliases).
 * When the backend catalog (`get_catalog`) is loaded, prefer catalog.formats.
 */
export const FORMAT_PRESETS: readonly FormatPreset[] = [
  {
    id: '1:1',
    label: 'Vierkant (1:1)',
    group: 'digital',
    aspectRatio: '1:1',
    recommendedWidth: 1024,
    recommendedHeight: 1024,
  },
  {
    id: '4:5',
    label: 'Portret sociaal (4:5)',
    group: 'digital',
    aspectRatio: '4:5',
    recommendedWidth: 1080,
    recommendedHeight: 1350,
  },
  {
    id: '5:4',
    label: 'Liggend (5:4)',
    group: 'digital',
    aspectRatio: '5:4',
    recommendedWidth: 1350,
    recommendedHeight: 1080,
  },
  {
    id: '3:4',
    label: 'Kaart staand (3:4)',
    group: 'digital',
    aspectRatio: '3:4',
    recommendedWidth: 1024,
    recommendedHeight: 1365,
  },
  {
    id: '4:3',
    label: 'Kaart liggend (4:3)',
    group: 'digital',
    aspectRatio: '4:3',
    recommendedWidth: 1365,
    recommendedHeight: 1024,
  },
  {
    id: '2:3',
    label: 'Foto staand (2:3)',
    group: 'digital',
    aspectRatio: '2:3',
    recommendedWidth: 1024,
    recommendedHeight: 1536,
  },
  {
    id: '3:2',
    label: 'Foto liggend (3:2)',
    group: 'digital',
    aspectRatio: '3:2',
    recommendedWidth: 1536,
    recommendedHeight: 1024,
  },
  {
    id: '9:16',
    label: 'Mobiel / Story (9:16)',
    group: 'digital',
    aspectRatio: '9:16',
    recommendedWidth: 1080,
    recommendedHeight: 1920,
  },
  {
    id: '16:9',
    label: 'Breedbeeld (16:9)',
    group: 'digital',
    aspectRatio: '16:9',
    recommendedWidth: 1920,
    recommendedHeight: 1080,
  },
  {
    id: 'a6_portrait',
    label: 'A6 kaart staand (105×148 mm)',
    group: 'print',
    aspectRatio: '2:3',
    recommendedWidth: 1240,
    recommendedHeight: 1748,
  },
  {
    id: 'a6_landscape',
    label: 'A6 kaart liggend (148×105 mm)',
    group: 'print',
    aspectRatio: '3:2',
    recommendedWidth: 1748,
    recommendedHeight: 1240,
  },
  {
    id: 'a5_portrait',
    label: 'A5 kaart staand (148×210 mm)',
    group: 'print',
    aspectRatio: '2:3',
    recommendedWidth: 1748,
    recommendedHeight: 2480,
  },
  {
    id: 'a5_landscape',
    label: 'A5 kaart liggend (210×148 mm)',
    group: 'print',
    aspectRatio: '3:2',
    recommendedWidth: 2480,
    recommendedHeight: 1748,
  },
  {
    id: 'a4_portrait',
    label: 'A4 poster/kaart staand (210×297 mm)',
    group: 'print',
    aspectRatio: '2:3',
    recommendedWidth: 2480,
    recommendedHeight: 3508,
  },
  {
    id: 'a4_landscape',
    label: 'A4 poster/kaart liggend (297×210 mm)',
    group: 'print',
    aspectRatio: '3:2',
    recommendedWidth: 3508,
    recommendedHeight: 2480,
  },
] as const;

export const CARD_TEXT_SOFT_LIMIT = 120;
export const MIN_EXPORT_DIMENSION = 64;
export const MAX_EXPORT_DIMENSION = 8192;

const DEFAULT_FORMAT_PRESET: FormatPreset = {
  id: '3:4',
  label: 'Kaart staand (3:4)',
  group: 'digital',
  aspectRatio: '3:4',
  recommendedWidth: 1024,
  recommendedHeight: 1365,
};

export function findFormatPreset(
  formatId: string,
  catalogFormats?: readonly FormatPreset[],
): FormatPreset {
  const list = catalogFormats && catalogFormats.length > 0 ? catalogFormats : FORMAT_PRESETS;
  return (
    list.find((item) => item.id === formatId) ??
    FORMAT_PRESETS.find((item) => item.id === formatId) ??
    DEFAULT_FORMAT_PRESET
  );
}

export function groupFormats(formats: readonly FormatPreset[]): {
  digital: FormatPreset[];
  print: FormatPreset[];
} {
  return {
    digital: formats.filter((f) => f.group === 'digital'),
    print: formats.filter((f) => f.group === 'print'),
  };
}

/**
 * Parses an aspect ratio string such as `"3:4"` into width / height.
 */
export function parseAspectRatio(aspectRatio: string): number {
  const parts = aspectRatio.split(':').map((part) => Number.parseFloat(part.trim()));
  const w = parts[0];
  const h = parts[1];
  if (
    parts.length !== 2 ||
    w === undefined ||
    h === undefined ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w <= 0 ||
    h <= 0
  ) {
    return 3 / 4;
  }
  return w / h;
}

export function clampDimension(
  value: number,
  min = MIN_EXPORT_DIMENSION,
  max = MAX_EXPORT_DIMENSION,
): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Computes locked export dimensions when either width or height is edited.
 */
export function computeLockedDimensions(
  sourceWidth: number,
  sourceHeight: number,
  changedAxis: 'width' | 'height',
  rawValue: number,
  lockAspectRatio: boolean,
  currentOther: number,
): { width: number; height: number } {
  const safeSrcW = sourceWidth > 0 ? sourceWidth : 1024;
  const safeSrcH = sourceHeight > 0 ? sourceHeight : 1024;
  const ratio = safeSrcW / safeSrcH;

  if (!lockAspectRatio) {
    return changedAxis === 'width'
      ? { width: clampDimension(rawValue), height: clampDimension(currentOther) }
      : { width: clampDimension(currentOther), height: clampDimension(rawValue) };
  }

  if (changedAxis === 'width') {
    const width = clampDimension(rawValue);
    const height = clampDimension(width / ratio);
    return { width, height };
  }

  const height = clampDimension(rawValue);
  const width = clampDimension(height * ratio);
  return { width, height };
}

/**
 * Scales source dimensions so the longest side equals `longestEdge`.
 */
export function computeLongestEdgeDimensions(
  sourceWidth: number,
  sourceHeight: number,
  longestEdge: number,
): { width: number; height: number } {
  const safeW = sourceWidth > 0 ? sourceWidth : 1024;
  const safeH = sourceHeight > 0 ? sourceHeight : 1024;
  if (safeW >= safeH) {
    const width = clampDimension(longestEdge);
    const height = clampDimension((width * safeH) / safeW);
    return { width, height };
  }
  const height = clampDimension(longestEdge);
  const width = clampDimension((height * safeW) / safeH);
  return { width, height };
}

export type ExportResizePresetId =
  | 'original'
  | 'digital_1024'
  | 'social_1600'
  | 'print_a6'
  | 'print_a5'
  | 'print_a4'
  | 'custom';

export interface ExportResizePreset {
  id: ExportResizePresetId;
  label: string;
}

export const EXPORT_RESIZE_PRESETS: readonly ExportResizePreset[] = [
  { id: 'original', label: 'Origineel' },
  { id: 'digital_1024', label: 'Digitaal 1024 px (langste zijde)' },
  { id: 'social_1600', label: 'Sociaal 1600 px (langste zijde)' },
  { id: 'print_a6', label: 'Print A6 (300 DPI)' },
  { id: 'print_a5', label: 'Print A5 (300 DPI)' },
  { id: 'print_a4', label: 'Print A4 (300 DPI)' },
  { id: 'custom', label: 'Aangepast' },
] as const;

export function resolveExportPresetDimensions(
  presetId: ExportResizePresetId,
  sourceWidth: number,
  sourceHeight: number,
): { width: number; height: number } {
  const isLandscape = sourceWidth > sourceHeight;
  switch (presetId) {
    case 'original':
      return {
        width: clampDimension(sourceWidth || 1024),
        height: clampDimension(sourceHeight || 1024),
      };
    case 'digital_1024':
      return computeLongestEdgeDimensions(sourceWidth, sourceHeight, 1024);
    case 'social_1600':
      return computeLongestEdgeDimensions(sourceWidth, sourceHeight, 1600);
    case 'print_a6':
      return isLandscape ? { width: 1748, height: 1240 } : { width: 1240, height: 1748 };
    case 'print_a5':
      return isLandscape ? { width: 2480, height: 1748 } : { width: 1748, height: 2480 };
    case 'print_a4':
      return isLandscape ? { width: 3508, height: 2480 } : { width: 2480, height: 3508 };
    case 'custom':
    default:
      return {
        width: clampDimension(sourceWidth || 1024),
        height: clampDimension(sourceHeight || 1024),
      };
  }
}

export function isUpscalingExport(
  targetWidth: number,
  targetHeight: number,
  sourceWidth: number,
  sourceHeight: number,
): boolean {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return false;
  }
  return targetWidth > sourceWidth || targetHeight > sourceHeight;
}

export function sanitizeFilenameSegment(input: string): string {
  const cleaned = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'kaartje';
}

export function buildSuggestedExportFilename(
  projectTitle: string,
  formatId: string,
  resolutionLabel: string,
  extension: ExportFormat,
): string {
  const safeProject = sanitizeFilenameSegment(projectTitle);
  const safeFormat = sanitizeFilenameSegment(formatId.replace(':', 'x'));
  const safeRes = sanitizeFilenameSegment(resolutionLabel);
  return `${safeProject}-${safeFormat}-${safeRes}.${extension}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function formatDateTimeNl(isoString: string | null | undefined): string {
  if (!isoString) {
    return 'Onbekend';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('nl-NL', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function stripModelPrefix(modelId: string): string {
  return modelId.startsWith('models/') ? modelId.slice('models/'.length) : modelId;
}

export function formatModelLabel(model: Pick<GeminiModelInfo, 'id' | 'displayName'>): string {
  const display = model.displayName.trim();
  if (display) {
    return display;
  }
  return stripModelPrefix(model.id);
}

const EXCLUDED_MODEL_TERMS = [
  'embed',
  'embedding',
  'aqa',
  'tts',
  'text-to-speech',
  'whisper',
  'transcribe',
  'transcription',
  'speech-to-text',
  'lyria',
  'music',
  'native-audio',
  'veo',
  'omni',
  'genie',
  'world generation',
  'video generation',
  'robotics',
  'realtime',
  'bidi',
  'streaming',
  'computer-use',
  'deep-research',
] as const;

/**
 * Mirrors Rust exclusion rules for specialized non-chat / non-card-image models.
 */
export function isExcludedModel(
  model: Pick<GeminiModelInfo, 'id' | 'displayName' | 'description'>,
): boolean {
  const idDisplay = `${model.id} ${model.displayName}`.toLowerCase();
  const haystack = `${idDisplay} ${model.description}`.toLowerCase();
  if (EXCLUDED_MODEL_TERMS.some((term) => haystack.includes(term))) {
    return true;
  }
  if (/(?:^|[^a-z0-9])live(?:[^a-z0-9]|$)/.test(idDisplay)) {
    return true;
  }
  if (/(?:^|[^a-z0-9])audio(?:[^a-z0-9]|$)/.test(idDisplay)) {
    return true;
  }
  return false;
}

/**
 * Mirrors Rust smart model classification for image generation models.
 */
export function isModelRecommendedForImage(model: GeminiModelInfo): boolean {
  if (isExcludedModel(model)) {
    return false;
  }
  if (typeof model.isRecommendedImage === 'boolean') {
    return model.isRecommendedImage;
  }
  const idLower = model.id.toLowerCase();
  const displayLower = model.displayName.toLowerCase();
  const descLower = model.description.toLowerCase();
  return (
    idLower.includes('imagen') ||
    idLower.includes('nano-banana') ||
    idLower.includes('image') ||
    displayLower.includes('imagen') ||
    displayLower.includes('nano banana') ||
    displayLower.includes('image generation') ||
    descLower.includes('text-to-image') ||
    descLower.includes('image generation')
  );
}

/**
 * Mirrors Rust smart model classification for chat models.
 */
export function isModelRecommendedForChat(model: GeminiModelInfo): boolean {
  if (isExcludedModel(model) || isModelRecommendedForImage(model)) {
    return false;
  }
  if (typeof model.isRecommendedChat === 'boolean') {
    return model.isRecommendedChat;
  }
  return model.supportedActions.some((action) => action.toLowerCase().includes('generatecontent'));
}

export function filterModelsForRole(
  models: readonly GeminiModelInfo[],
  role: 'chat' | 'image',
  showAll: boolean,
): GeminiModelInfo[] {
  if (showAll) {
    return [...models];
  }
  return models.filter((model) =>
    role === 'chat' ? isModelRecommendedForChat(model) : isModelRecommendedForImage(model),
  );
}

export function pickPreferredModelId(
  models: readonly GeminiModelInfo[],
  role: 'chat' | 'image',
  configuredId: string | null,
): string | null {
  if (configuredId && models.some((m) => m.id === configuredId)) {
    return configuredId;
  }
  const recommended = filterModelsForRole(models, role, false);
  if (recommended.length > 0) {
    if (role === 'image') {
      const preferred =
        recommended.find((m) => m.prefersInteractionsApi) ??
        recommended.find((m) => m.id.toLowerCase().includes('flash-image')) ??
        recommended[0];
      return preferred?.id ?? null;
    }
    const preferred =
      recommended.find((m) => m.id.toLowerCase().includes('2.5-flash')) ??
      recommended.find((m) => m.id.toLowerCase().includes('flash')) ??
      recommended[0];
    return preferred?.id ?? null;
  }
  return configuredId ?? null;
}

export interface GroupedOccasions {
  feestdagen: OccasionItem[];
  levensgebeurtenissen: OccasionItem[];
  vrij: OccasionItem[];
}

export function groupOccasions(occasions: readonly OccasionItem[]): GroupedOccasions {
  return {
    feestdagen: occasions.filter((item) => item.group === 'feestdagen'),
    levensgebeurtenissen: occasions.filter((item) => item.group === 'levensgebeurtenissen'),
    vrij: occasions.filter((item) => item.group === 'vrij'),
  };
}

export interface StyleGroup {
  group: string;
  label: string;
  items: StyleItem[];
}

const STYLE_GROUP_LABELS: Record<string, string> = {
  fotografie: 'Fotografie',
  schilderkunst: 'Schilderkunst',
  tekenkunst: 'Tekenkunst',
  illustratie: 'Illustratie',
  retro: 'Retro & vintage',
  digitaal: 'Digitaal & 3D',
  ambacht: 'Ambacht & papier',
  vrij: 'Vrije keuze',
};

export function groupStyles(styles: readonly StyleItem[]): StyleGroup[] {
  const buckets = new Map<string, StyleItem[]>();
  for (const style of styles) {
    const key = style.group || 'overig';
    const existing = buckets.get(key);
    if (existing) {
      existing.push(style);
    } else {
      buckets.set(key, [style]);
    }
  }

  return Array.from(buckets.entries()).map(([group, items]) => ({
    group,
    label: STYLE_GROUP_LABELS[group] ?? group.charAt(0).toUpperCase() + group.slice(1),
    items,
  }));
}

export function isAppError(error: unknown): error is AppError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    typeof (error as AppError).message === 'string'
  );
}

export function formatErrorMessage(error: unknown, fallback = 'Er is iets misgegaan.'): string {
  if (isAppError(error)) {
    return error.message;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return fallback;
}

export function isSupportedImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  const type = file.type.toLowerCase();
  if (
    type === 'image/png' ||
    type === 'image/jpeg' ||
    type === 'image/jpg' ||
    type === 'image/webp'
  ) {
    return true;
  }
  return /\.(png|jpe?g|webp)$/i.test(file.name);
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Bestand kon niet worden gelezen.'));
        return;
      }
      const commaIndex = result.indexOf(',');
      resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => {
      reject(new Error('Bestand kon niet worden gelezen.'));
    };
    reader.readAsDataURL(file);
  });
}

export function getOccasionDisplayLabel(
  occasionId: string,
  customOccasion: string,
  occasions: readonly OccasionItem[],
): string {
  if (occasionId === 'custom') {
    return customOccasion.trim() || 'Eigen gelegenheid';
  }
  return occasions.find((o) => o.id === occasionId)?.label ?? occasionId;
}

export function getStyleDisplayLabel(
  styleId: string,
  customStyle: string,
  styles: readonly StyleItem[],
): string {
  if (styleId === 'custom') {
    return customStyle.trim() || 'Eigen stijl';
  }
  return styles.find((s) => s.id === styleId)?.label ?? styleId;
}

function pickStringField(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function extractQuestionText(item: unknown): string | null {
  if (typeof item === 'string' && item.trim().length > 0) {
    return item.trim();
  }
  if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
    const rec = item as Record<string, unknown>;
    return pickStringField(rec, ['vraag', 'question', 'text', 'label', 'titel', 'content']);
  }
  return null;
}

/**
 * Formats assistant chat content defensively for display.
 * Converts already-saved raw or fenced JSON objects (e.g. `{ inleiding, vragen, afsluiting }`
 * or `{ reply }`) into readable Dutch prose with numbered questions.
 * Non-JSON text is returned unchanged.
 */
export function formatChatContentForDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;

  let jsonCandidate: string | null = null;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    jsonCandidate = trimmed;
  } else {
    const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    const inner = fencedMatch?.[1]?.trim();
    if (inner && inner.startsWith('{') && inner.endsWith('}')) {
      jsonCandidate = inner;
    }
  }

  if (!jsonCandidate) return raw;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    return raw;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return raw;
  }

  const obj = parsed as Record<string, unknown>;
  const directReply = pickStringField(obj, ['reply', 'message', 'text', 'response', 'antwoord']);
  if (directReply) {
    return directReply;
  }

  const intro = pickStringField(obj, ['inleiding', 'intro', 'greeting']);
  const closing = pickStringField(obj, ['afsluiting', 'outro', 'closing', 'slot']);
  const rawQuestions = obj['vragen'] ?? obj['questions'];
  const questions: string[] = Array.isArray(rawQuestions)
    ? rawQuestions.map((item) => extractQuestionText(item)).filter((q): q is string => q !== null)
    : [];

  if (intro || questions.length > 0 || closing) {
    const parts: string[] = [];
    if (intro) parts.push(intro);
    if (questions.length > 0) {
      parts.push(questions.map((q, idx) => `${idx + 1}. ${q}`).join('\n'));
    }
    if (closing) parts.push(closing);
    return parts.join('\n\n');
  }

  return raw.replace(/\s*\u2014\s*/g, ', ').replace(/\u2013/g, '-');
}

/** Convert a 0-based reference index to Excel-style letters: 0 -> A, 1 -> B, ..., 26 -> AA. */
export function referenceLabelForIndex(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}
