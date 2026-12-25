// Exact 1:1 TypeScript IPC contract matching SPECS.md §2.4–2.7 and src-tauri/src/models.rs.
// All wire keys use camelCase (Rust #[serde(rename_all = "camelCase")]).

export interface AppError {
  code: string;
  message: string;
  retryable: boolean;
}

export type ThemeMode = 'light' | 'dark';
export type ImageResolution = '1K' | '2K' | '4K';
export type AssetKind = 'reference' | 'style_ref' | 'generated' | 'upscaled';
export type AssetVariant = 'thumb' | 'full';
export type ExportFormat = 'webp' | 'jpg' | 'png';
export type EdgeRelation = 'iteration' | 'upscale';
export type ChatRole = 'user' | 'assistant' | 'system';
export type ChatMode = 'clarify' | 'follow_up' | 'note';
export type NodeKind = 'generated' | 'upscaled';
export type VariantCount = 1 | 2 | 3 | 4 | 5;
export type UpscaleTargetSize = '2K' | '4K';
export type OccasionGroup = 'feestdagen' | 'levensgebeurtenissen' | 'vrij';
export type FormatGroup = 'digital' | 'print';

export interface PublicSettings {
  hasApiKey: boolean;
  apiKeyLastFour: string | null;
  dataDirectory: string;
  isDefaultDataDirectory: boolean;
  theme: ThemeMode;
  accentColor?: string | null;
  defaultChatModel: string | null;
  defaultImageModel: string | null;
  defaultResolution: ImageResolution;
  modelsLastFetchedAt: string | null;
  showAllModelsDefault: boolean;
}

export interface UpdateSettingsInput {
  theme?: ThemeMode;
  accentColor?: string | null;
  defaultChatModel?: string | null;
  defaultImageModel?: string | null;
  defaultResolution?: ImageResolution;
  showAllModelsDefault?: boolean;
}

export interface CardDesignSettings {
  formatId: string;
  occasionId: string;
  customOccasion: string;
  styleId: string;
  customStyle: string;
  cardText: string;
  variantCount: VariantCount;
  resolution: ImageResolution;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CreateProjectInput {
  title: string;
  description?: string;
  designSettings?: Partial<CardDesignSettings>;
}

export interface UpdateProjectInput {
  projectId: string;
  title?: string;
  description?: string;
  archived?: boolean;
  designSettings?: CardDesignSettings;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description: string;
  archived: boolean;
  nodeCount: number;
  coverAssetId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAsset {
  id: string;
  projectId: string;
  kind: AssetKind;
  originalName: string;
  mimeType: string;
  width: number;
  height: number;
  fileSizeBytes: number;
  isActive: boolean;
  createdAt: string;
}

export interface CanvasNode {
  id: string;
  projectId: string;
  batchId: string | null;
  variantIndex: number;
  assetId: string;
  parentNodeId: string | null;
  nodeKind: NodeKind;
  posX: number;
  posY: number;
  width: number;
  height: number;
  promptUsed: string;
  userPrompt: string;
  cardText: string;
  formatId: string;
  aspectRatio: string;
  resolution: ImageResolution;
  occasionId: string;
  styleId: string;
  modelName: string;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  createdAt: string;
}

export interface CanvasEdge {
  id: string;
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relation: EdgeRelation;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  role: ChatRole;
  mode: ChatMode;
  content: string;
  targetNodeId: string | null;
  batchId: string | null;
  suggestedPrompt: string | null;
  readyToGenerate: boolean;
  createdAt: string;
}

export interface ProjectDetail {
  project: ProjectSummary;
  designSettings: CardDesignSettings;
  viewport: Viewport;
  assets: ProjectAsset[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  messages: ChatMessage[];
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
  description: string;
  supportedActions: string[];
  isRecommendedChat: boolean;
  isRecommendedImage: boolean;
  prefersInteractionsApi: boolean;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
}

export interface GeminiModelList {
  models: GeminiModelInfo[];
  fetchedAt: string;
  fromCache: boolean;
}

export interface GenerateBatchInput {
  projectId: string;
  modelId: string;
  userPrompt: string;
  designSettings: CardDesignSettings;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  parentNodeId: string | null;
  skipClarification: boolean;
  useGoogleSearch?: boolean;
  anchorWorldX?: number;
  anchorWorldY?: number;
}

export interface FailedVariant {
  variantIndex: number;
  error: AppError;
}

export interface GenerateBatchResult {
  batchId: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  failedVariants: FailedVariant[];
  followUpMessage: ChatMessage;
}

export interface SendChatInput {
  projectId: string;
  modelId: string;
  userMessage: string;
  designSettings: CardDesignSettings;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  selectedNodeId: string | null;
  useGoogleSearch?: boolean;
}

export interface ChatTurnResult {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}

export interface EnhancePromptInput {
  projectId: string;
  modelId: string;
  userPrompt: string;
  designSettings: CardDesignSettings;
  referenceCount: number;
  hasStyleReference: boolean;
  selectedNodeId: string | null;
  useGoogleSearch?: boolean;
}

export interface EnhancePromptResult {
  enhancedPrompt: string;
}

export interface TranscribeAudioInput {
  projectId: string;
  modelId: string;
  mimeType: string;
  audioBase64: string;
}

export interface TranscribeAudioResult {
  transcript: string;
}

export interface UpscaleNodeInput {
  projectId: string;
  sourceNodeId: string;
  modelId: string;
  targetSize: UpscaleTargetSize;
  preserveCardText: boolean;
}

export interface UpscaleNodeResult {
  node: CanvasNode;
  edge: CanvasEdge;
}

export interface ExportNodeInput {
  projectId: string;
  nodeId: string;
  targetPath: string;
  format: ExportFormat;
  quality: number;
  targetWidth: number;
  targetHeight: number;
  jpgBackgroundHex?: string;
}

export interface ExportNodeResult {
  savedPath: string;
  format: ExportFormat;
  width: number;
  height: number;
  fileSizeBytes: number;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface FormatPreset {
  id: string;
  label: string;
  group: FormatGroup;
  aspectRatio: string;
  recommendedWidth: number;
  recommendedHeight: number;
}

export interface OccasionItem {
  id: string;
  label: string;
  group: OccasionGroup;
  mood: string;
  symbols: string[];
  promptInstructions: string;
  avoid: string[];
}

export interface StyleItem {
  id: string;
  label: string;
  group: string;
  promptInstructions: string;
  faceAdaptation: string;
  lightingTexture: string;
  avoid: string[];
}

export interface StudioCatalog {
  skillsVersion: string;
  formats: FormatPreset[];
  occasions: OccasionItem[];
  styles: StyleItem[];
}

export interface NodePositionUpdate {
  nodeId: string;
  posX: number;
  posY: number;
}

export interface DeleteNodeResult {
  deletedNodeId: string;
  removedEdgeIds: string[];
}

export interface AssetDataUrl {
  assetId: string;
  variant: AssetVariant;
  mimeType: string;
  dataUrl: string;
  width: number;
  height: number;
}

export type GenerationProgressStatus =
  | 'started'
  | 'variant_completed'
  | 'variant_failed'
  | 'completed';

export interface GenerationProgressEvent {
  projectId: string;
  batchId: string;
  status: GenerationProgressStatus;
  completedCount: number;
  totalCount: number;
  latestNode: CanvasNode | null;
  error: AppError | null;
}

export type UpscaleProgressStatus = 'preparing' | 'calling_api' | 'saving' | 'done' | 'error';

export interface UpscaleProgressEvent {
  projectId: string;
  sourceNodeId: string;
  status: UpscaleProgressStatus;
  message: string;
}

export const TAURI_EVENTS = {
  generationProgress: 'generation://progress',
  upscaleProgress: 'upscale://progress',
} as const;
