import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  TAURI_EVENTS,
  type AppError,
  type AssetDataUrl,
  type AssetKind,
  type AssetVariant,
  type ChatTurnResult,
  type CreateProjectInput,
  type DeleteNodeResult,
  type EnhancePromptInput,
  type EnhancePromptResult,
  type ExportFormat,
  type ExportNodeInput,
  type ExportNodeResult,
  type GeminiModelList,
  type GenerateBatchInput,
  type GenerateBatchResult,
  type GenerationProgressEvent,
  type ImageDimensions,
  type NodePositionUpdate,
  type ProjectAsset,
  type ProjectDetail,
  type ProjectSummary,
  type PublicSettings,
  type SendChatInput,
  type StudioCatalog,
  type TranscribeAudioInput,
  type TranscribeAudioResult,
  type UpdateProjectInput,
  type UpdateSettingsInput,
  type UpscaleNodeInput,
  type UpscaleNodeResult,
  type UpscaleProgressEvent,
  type Viewport,
} from '../types/ipc';

export class TauriApiError extends Error implements AppError {
  readonly code: string;
  readonly retryable: boolean;

  constructor(error: AppError) {
    super(error.message);
    this.name = 'TauriApiError';
    this.code = error.code;
    this.retryable = error.retryable;
  }
}

const OUTSIDE_TAURI_ERROR: AppError = {
  code: 'TAURI_UNAVAILABLE',
  message:
    'Deze functie is alleen beschikbaar in de Kaartjes Studio desktopapp (niet in een losse browser).',
  retryable: false,
};

export function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return '__TAURI_INTERNALS__' in window;
}

export function isAppError(value: unknown): value is AppError {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.retryable === 'boolean'
  );
}

export function unwrapAppError(error: unknown): AppError {
  if (error instanceof TauriApiError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
    };
  }
  if (isAppError(error)) {
    return error;
  }
  if (error instanceof Error) {
    return {
      code: 'UNKNOWN_ERROR',
      message: error.message || 'Er ging iets mis. Probeer het opnieuw.',
      retryable: false,
    };
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return {
      code: 'UNKNOWN_ERROR',
      message: error,
      retryable: false,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    message: 'Er is een onverwachte fout opgetreden.',
    retryable: false,
  };
}

export function getFriendlyErrorMessage(error: unknown): string {
  return unwrapAppError(error).message;
}

async function callCommand<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new TauriApiError(OUTSIDE_TAURI_ERROR);
  }
  try {
    return await invoke<T>(command, args);
  } catch (err) {
    throw new TauriApiError(unwrapAppError(err));
  }
}

async function subscribeEvent<T>(
  eventName: string,
  handler: (payload: T) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {
      // No-op outside Tauri runtime.
    };
  }
  return listen<T>(eventName, (event) => {
    handler(event.payload);
  });
}

// --- Settings (6 commands) ---

export function getSettings(): Promise<PublicSettings> {
  return callCommand<PublicSettings>('get_settings');
}

export function saveApiKey(apiKey: string): Promise<PublicSettings> {
  return callCommand<PublicSettings>('save_api_key', { apiKey });
}

export function clearApiKey(): Promise<PublicSettings> {
  return callCommand<PublicSettings>('clear_api_key');
}

export function updateSettings(input: UpdateSettingsInput): Promise<PublicSettings> {
  return callCommand<PublicSettings>('update_settings', { input });
}

export function setDataDirectory(path: string, migrateExisting: boolean): Promise<PublicSettings> {
  return callCommand<PublicSettings>('set_data_directory', {
    path,
    migrateExisting,
  });
}

export function resetDataDirectory(): Promise<PublicSettings> {
  return callCommand<PublicSettings>('reset_data_directory');
}

// --- Catalog (1 command) ---

export function getCatalog(): Promise<StudioCatalog> {
  return callCommand<StudioCatalog>('get_catalog');
}

// --- Projects (6 commands) ---

export function listProjects(includeArchived = false): Promise<ProjectSummary[]> {
  return callCommand<ProjectSummary[]>('list_projects', { includeArchived });
}

export function createProject(input: CreateProjectInput): Promise<ProjectDetail> {
  return callCommand<ProjectDetail>('create_project', { input });
}

export function getProjectDetail(projectId: string): Promise<ProjectDetail> {
  return callCommand<ProjectDetail>('get_project_detail', { projectId });
}

export function updateProject(input: UpdateProjectInput): Promise<ProjectSummary> {
  return callCommand<ProjectSummary>('update_project', { input });
}

export function duplicateProject(projectId: string, newTitle: string): Promise<ProjectDetail> {
  return callCommand<ProjectDetail>('duplicate_project', {
    projectId,
    newTitle,
  });
}

export function deleteProject(projectId: string): Promise<void> {
  return callCommand<void>('delete_project', { projectId });
}

// --- Canvas (3 commands) ---

export function saveCanvasViewport(projectId: string, viewport: Viewport): Promise<void> {
  return callCommand<void>('save_canvas_viewport', { projectId, viewport });
}

export function moveCanvasNodes(projectId: string, positions: NodePositionUpdate[]): Promise<void> {
  return callCommand<void>('move_canvas_nodes', { projectId, positions });
}

export function deleteCanvasNode(projectId: string, nodeId: string): Promise<DeleteNodeResult> {
  return callCommand<DeleteNodeResult>('delete_canvas_node', {
    projectId,
    nodeId,
  });
}

// --- Assets (4 commands) ---

export function addReferenceAssets(
  projectId: string,
  kind: AssetKind,
  filePaths: string[],
): Promise<ProjectAsset[]> {
  return callCommand<ProjectAsset[]>('add_reference_assets', {
    projectId,
    kind,
    filePaths,
  });
}

export function addReferenceAssetBytes(
  projectId: string,
  kind: AssetKind,
  fileName: string,
  mimeType: string,
  bytesBase64: string,
): Promise<ProjectAsset> {
  return callCommand<ProjectAsset>('add_reference_asset_bytes', {
    projectId,
    kind,
    fileName,
    mimeType,
    bytesBase64,
  });
}

export function removeProjectAsset(projectId: string, assetId: string): Promise<void> {
  return callCommand<void>('remove_project_asset', { projectId, assetId });
}

export function listReusableReferences(): Promise<ProjectAsset[]> {
  return callCommand<ProjectAsset[]>('list_reusable_references');
}

export function attachReusableReference(
  projectId: string,
  sourceAssetId: string,
): Promise<ProjectAsset> {
  return callCommand<ProjectAsset>('attach_reusable_reference', {
    projectId,
    sourceAssetId,
  });
}

export function deleteReusableReference(sourceAssetId: string): Promise<void> {
  return callCommand<void>('delete_reusable_reference', { sourceAssetId });
}

export function getAssetDataUrl(assetId: string, variant: AssetVariant): Promise<AssetDataUrl> {
  return callCommand<AssetDataUrl>('get_asset_data_url', {
    assetId,
    variant,
  });
}

// --- Gemini Models (1 command) ---

export function listGeminiModels(forceRefresh = false): Promise<GeminiModelList> {
  return callCommand<GeminiModelList>('list_gemini_models', { forceRefresh });
}

// --- Gemini Chat / Prompt / Audio (3 commands) ---

export function sendChatMessage(input: SendChatInput): Promise<ChatTurnResult> {
  return callCommand<ChatTurnResult>('send_chat_message', { input });
}

export function enhancePrompt(input: EnhancePromptInput): Promise<EnhancePromptResult> {
  return callCommand<EnhancePromptResult>('enhance_prompt', { input });
}

export function transcribeAudio(input: TranscribeAudioInput): Promise<TranscribeAudioResult> {
  return callCommand<TranscribeAudioResult>('transcribe_audio', { input });
}

// --- Gemini Image Generation & Upscale (2 commands) ---

export function generateCardBatch(input: GenerateBatchInput): Promise<GenerateBatchResult> {
  return callCommand<GenerateBatchResult>('generate_card_batch', { input });
}

export function upscaleCanvasNode(input: UpscaleNodeInput): Promise<UpscaleNodeResult> {
  return callCommand<UpscaleNodeResult>('upscale_canvas_node', { input });
}

// --- Export (2 commands) ---

export function exportCanvasNode(input: ExportNodeInput): Promise<ExportNodeResult> {
  return callCommand<ExportNodeResult>('export_canvas_node', { input });
}

export function getImageDimensions(assetId: string): Promise<ImageDimensions> {
  return callCommand<ImageDimensions>('get_image_dimensions', { assetId });
}

// --- Events (2 events) ---

export function onGenerationProgress(
  handler: (event: GenerationProgressEvent) => void,
): Promise<UnlistenFn> {
  return subscribeEvent<GenerationProgressEvent>(TAURI_EVENTS.generationProgress, handler);
}

export function onUpscaleProgress(
  handler: (event: UpscaleProgressEvent) => void,
): Promise<UnlistenFn> {
  return subscribeEvent<UpscaleProgressEvent>(TAURI_EVENTS.upscaleProgress, handler);
}

// --- Native Dialog helpers ---

export async function pickDataDirectory(defaultPath?: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new TauriApiError(OUTSIDE_TAURI_ERROR);
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Kies datamap voor Kaartjes Studio',
    defaultPath,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickImageFiles(multiple: boolean): Promise<string[]> {
  if (!isTauriRuntime()) {
    throw new TauriApiError(OUTSIDE_TAURI_ERROR);
  }
  const selected = await open({
    directory: false,
    multiple,
    title: multiple ? 'Kies referentiefoto’s' : 'Kies stijlreferentie',
    filters: [
      {
        name: 'Afbeeldingen',
        extensions: ['png', 'jpg', 'jpeg', 'webp'],
      },
    ],
  });
  if (Array.isArray(selected)) return selected;
  if (typeof selected === 'string') return [selected];
  return [];
}

export async function pickExportSavePath(
  defaultFileName: string,
  format: ExportFormat,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new TauriApiError(OUTSIDE_TAURI_ERROR);
  }
  const extensionMap: Record<ExportFormat, { name: string; ext: string[] }> = {
    webp: { name: 'WebP-afbeelding', ext: ['webp'] },
    jpg: { name: 'JPEG-afbeelding', ext: ['jpg', 'jpeg'] },
    png: { name: 'PNG-afbeelding', ext: ['png'] },
  };
  const info = extensionMap[format];
  const selected = await save({
    title: 'Kaartje opslaan als',
    defaultPath: defaultFileName,
    filters: [{ name: info.name, extensions: info.ext }],
  });
  return typeof selected === 'string' ? selected : null;
}

export const tauriApi = {
  isTauriRuntime,
  isAppError,
  unwrapAppError,
  getFriendlyErrorMessage,
  getSettings,
  saveApiKey,
  clearApiKey,
  updateSettings,
  setDataDirectory,
  resetDataDirectory,
  getCatalog,
  listProjects,
  createProject,
  getProjectDetail,
  updateProject,
  duplicateProject,
  deleteProject,
  saveCanvasViewport,
  moveCanvasNodes,
  deleteCanvasNode,
  addReferenceAssets,
  addReferenceAssetBytes,
  removeProjectAsset,
  listReusableReferences,
  attachReusableReference,
  deleteReusableReference,
  getAssetDataUrl,
  listGeminiModels,
  sendChatMessage,
  enhancePrompt,
  transcribeAudio,
  generateCardBatch,
  upscaleCanvasNode,
  exportCanvasNode,
  getImageDimensions,
  onGenerationProgress,
  onUpscaleProgress,
  pickDataDirectory,
  pickImageFiles,
  pickExportSavePath,
} as const;
