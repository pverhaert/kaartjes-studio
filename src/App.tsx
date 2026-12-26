import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type {
  CanvasNode,
  CardDesignSettings,
  FormatPreset,
  GeminiModelInfo,
  GenerationProgressEvent,
  NodePositionUpdate,
  OccasionItem,
  ProjectAsset,
  ProjectDetail,
  ProjectSummary,
  PublicSettings,
  StyleItem,
  ThemeMode,
  UpscaleProgressEvent,
  UpscaleTargetSize,
  Viewport,
} from './types/ipc';
import {
  addReferenceAssetBytes,
  addReferenceAssets,
  attachReusableReference,
  createProject,
  deleteCanvasNode,
  deleteProject,
  deleteReusableReference,
  duplicateProject,
  enhancePrompt,
  generateCardBatch,
  getAssetDataUrl,
  getCatalog,
  getProjectDetail,
  getSettings,
  isTauriRuntime,
  listGeminiModels,
  listProjects,
  listReusableReferences,
  moveCanvasNodes,
  onGenerationProgress,
  onUpscaleProgress,
  removeProjectAsset,
  saveCanvasViewport,
  sendChatMessage,
  transcribeAudio,
  unwrapAppError,
  updateProject,
  updateSettings,
  upscaleCanvasNode,
} from './lib/tauriApi';
import {
  fileToBase64,
  FORMAT_PRESETS,
  formatErrorMessage,
  pickPreferredModelId,
} from './lib/formatHelpers';
import { TopBar } from './components/layout/TopBar';
import { InfiniteCanvas, type FocusNodesHandler } from './components/canvas/InfiniteCanvas';
import type { SafeInsets } from './lib/canvasMath';
import { ControlsPalette } from './components/panels/ControlsPalette';
import { ChatPalette } from './components/panels/ChatPalette';
import { SettingsModal } from './components/modals/SettingsModal';
import { ReusableReferencesModal } from './components/modals/ReusableReferencesModal';
import {
  ModelUnavailableModal,
  type MissingModelAlert,
} from './components/modals/ModelUnavailableModal';
import { StudioTooltipProvider } from './components/ui/StudioTooltip';
import { applyAccentColor } from './lib/accentColor';
import { ProjectSwitcherModal } from './components/modals/ProjectSwitcherModal';
import { ExportModal } from './components/modals/ExportModal';
import { LightboxModal } from './components/modals/LightboxModal';

interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

const DEFAULT_DESIGN_SETTINGS: CardDesignSettings = {
  formatId: '3:4',
  occasionId: 'verjaardag',
  customOccasion: '',
  styleId: 'aquarel',
  customStyle: '',
  cardText: '',
  variantCount: 3,
  resolution: '1K',
};

const LAST_DESIGN_SETTINGS_KEY = 'kaartjes-studio.last-design-settings';

function loadLastDesignSettings(
  fallbackResolution: CardDesignSettings['resolution'],
): CardDesignSettings {
  const base: CardDesignSettings = {
    ...DEFAULT_DESIGN_SETTINGS,
    resolution: fallbackResolution,
  };
  try {
    const raw = window.localStorage.getItem(LAST_DESIGN_SETTINGS_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<CardDesignSettings>;
    if (typeof parsed !== 'object' || parsed === null) return base;
    const variantCount =
      parsed.variantCount === 1 ||
      parsed.variantCount === 2 ||
      parsed.variantCount === 3 ||
      parsed.variantCount === 4 ||
      parsed.variantCount === 5
        ? parsed.variantCount
        : base.variantCount;
    const resolution =
      parsed.resolution === '1K' || parsed.resolution === '2K' || parsed.resolution === '4K'
        ? parsed.resolution
        : base.resolution;
    return {
      formatId:
        typeof parsed.formatId === 'string' && parsed.formatId.trim()
          ? parsed.formatId
          : base.formatId,
      occasionId:
        typeof parsed.occasionId === 'string' && parsed.occasionId.trim()
          ? parsed.occasionId
          : base.occasionId,
      customOccasion:
        typeof parsed.customOccasion === 'string' ? parsed.customOccasion : base.customOccasion,
      styleId:
        typeof parsed.styleId === 'string' && parsed.styleId.trim() ? parsed.styleId : base.styleId,
      customStyle: typeof parsed.customStyle === 'string' ? parsed.customStyle : base.customStyle,
      cardText: '',
      variantCount,
      resolution,
    };
  } catch {
    return base;
  }
}

function saveLastDesignSettings(next: CardDesignSettings): void {
  try {
    const toPersist: CardDesignSettings = {
      formatId: next.formatId,
      occasionId: next.occasionId,
      customOccasion: next.customOccasion,
      styleId: next.styleId,
      customStyle: next.customStyle,
      cardText: '',
      variantCount: next.variantCount,
      resolution: next.resolution,
    };
    window.localStorage.setItem(LAST_DESIGN_SETTINGS_KEY, JSON.stringify(toPersist));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

// Matches TopBar (`top-20` palette clearance), ControlsPalette (`left-4 w-[328px]`),
// and ChatPalette (`right-4 w-[348px]`).
const SAFE_INSET_TOP = 80;
const SAFE_INSET_BOTTOM = 24;
const LEFT_PALETTE_EXPANDED_INSET = 16 + 328;
const RIGHT_PALETTE_EXPANDED_INSET = 16 + 348;
const PALETTE_COLLAPSED_INSET = 16;
const MIN_USABLE_SAFE_WIDTH = 320;

function computeSafeInsets(
  windowWidth: number,
  leftCollapsed: boolean,
  chatCollapsed: boolean,
): SafeInsets {
  const rawLeft = leftCollapsed ? PALETTE_COLLAPSED_INSET : LEFT_PALETTE_EXPANDED_INSET;
  const rawRight = chatCollapsed ? PALETTE_COLLAPSED_INSET : RIGHT_PALETTE_EXPANDED_INSET;
  const maxTotalSides = Math.max(PALETTE_COLLAPSED_INSET * 2, windowWidth - MIN_USABLE_SAFE_WIDTH);

  let left = rawLeft;
  let right = rawRight;
  if (rawLeft + rawRight > maxTotalSides) {
    const excess = rawLeft + rawRight - maxTotalSides;
    const expandableLeft = Math.max(0, rawLeft - PALETTE_COLLAPSED_INSET);
    const expandableRight = Math.max(0, rawRight - PALETTE_COLLAPSED_INSET);
    const totalExpandable = expandableLeft + expandableRight;
    if (totalExpandable > 0) {
      left = Math.max(
        PALETTE_COLLAPSED_INSET,
        Math.round(rawLeft - (excess * expandableLeft) / totalExpandable),
      );
      right = Math.max(
        PALETTE_COLLAPSED_INSET,
        Math.round(rawRight - (excess * expandableRight) / totalExpandable),
      );
    } else {
      left = PALETTE_COLLAPSED_INSET;
      right = PALETTE_COLLAPSED_INSET;
    }
  }

  return {
    top: SAFE_INSET_TOP,
    right,
    bottom: SAFE_INSET_BOTTOM,
    left,
  };
}

function isDefaultViewport(vp: Viewport): boolean {
  return Math.abs(vp.x) < 1 && Math.abs(vp.y) < 1 && Math.abs(vp.zoom - 1) < 0.01;
}

function isAnyNodeVisibleInSafeArea(
  nodes: readonly CanvasNode[],
  viewport: Viewport,
  stageWidth: number,
  stageHeight: number,
  insets: SafeInsets,
): boolean {
  const safeLeft = insets.left;
  const safeTop = insets.top;
  const safeRight = Math.max(safeLeft + 1, stageWidth - insets.right);
  const safeBottom = Math.max(safeTop + 1, stageHeight - insets.bottom);
  const zoom = viewport.zoom > 0 ? viewport.zoom : 1;

  return nodes.some((node) => {
    const sx1 = node.posX * zoom + viewport.x;
    const sy1 = node.posY * zoom + viewport.y;
    const sx2 = (node.posX + node.width) * zoom + viewport.x;
    const sy2 = (node.posY + node.height) * zoom + viewport.y;
    return sx2 > safeLeft && sx1 < safeRight && sy2 > safeTop && sy1 < safeBottom;
  });
}

const DEFAULT_SETTINGS: PublicSettings = {
  hasApiKey: false,
  apiKeyLastFour: null,
  dataDirectory: '',
  isDefaultDataDirectory: true,
  theme: 'light',
  defaultChatModel: null,
  defaultImageModel: null,
  defaultResolution: '1K',
  modelsLastFetchedAt: null,
  showAllModelsDefault: false,
};

export default function App() {
  const [settings, setSettings] = useState<PublicSettings>(DEFAULT_SETTINGS);
  const [formats, setFormats] = useState<readonly FormatPreset[]>(FORMAT_PRESETS);
  const [occasions, setOccasions] = useState<OccasionItem[]>([]);
  const [styles, setStyles] = useState<StyleItem[]>([]);
  const [models, setModels] = useState<GeminiModelInfo[]>([]);
  const [modelsFetchedAt, setModelsFetchedAt] = useState<string | null>(null);
  const [modelsFromCache, setModelsFromCache] = useState(false);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectDetail | null>(null);
  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEWPORT);
  const [designSettings, setDesignSettings] = useState<CardDesignSettings>(DEFAULT_DESIGN_SETTINGS);
  const [userPrompt, setUserPrompt] = useState('');
  const [useGoogleSearch, setUseGoogleSearch] = useState(false);
  const [previousPrompt, setPreviousPrompt] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [fullUrls, setFullUrls] = useState<Record<string, string>>({});
  const [reusableRefs, setReusableRefs] = useState<ProjectAsset[]>([]);
  const loadingThumbsRef = useRef<Set<string>>(new Set());
  const loadingFullRef = useRef<Set<string>>(new Set());

  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const [windowSize, setWindowSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [reusableRefsOpen, setReusableRefsOpen] = useState(false);
  const [missingModelAlert, setMissingModelAlert] = useState<MissingModelAlert | null>(null);
  const [exportNodeId, setExportNodeId] = useState<string | null>(null);
  const [lightboxNodeId, setLightboxNodeId] = useState<string | null>(null);

  const [isLoadingBoot, setIsLoadingBoot] = useState(true);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [dataDirError, setDataDirError] = useState(false);
  const [desktopNotice, setDesktopNotice] = useState<string | null>(null);

  const [isUploadingRefs, setIsUploadingRefs] = useState(false);
  const [isUploadingStyle, setIsUploadingStyle] = useState(false);
  const [isSendingChat, setIsSendingChat] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUpscaling, setIsUpscaling] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<GenerationProgressEvent | null>(
    null,
  );
  const [upscaleProgress, setUpscaleProgress] = useState<UpscaleProgressEvent | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeqRef = useRef(0);
  const designSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fitRequestRef = useRef<(() => void) | null>(null);
  const zoomByRef = useRef<((factor: number) => void) | null>(null);
  const focusNodesRef = useRef<FocusNodesHandler | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const activeProjectNodesRef = useRef<CanvasNode[]>([]);
  const windowSizeRef = useRef(windowSize);
  const safeInsetsRef = useRef<SafeInsets>({
    top: SAFE_INSET_TOP,
    right: RIGHT_PALETTE_EXPANDED_INSET,
    bottom: SAFE_INSET_BOTTOM,
    left: LEFT_PALETTE_EXPANDED_INSET,
  });
  const pendingFocusRafRef = useRef<number | null>(null);

  const safeInsets = useMemo(
    () => computeSafeInsets(windowSize.width, leftCollapsed, chatCollapsed),
    [chatCollapsed, leftCollapsed, windowSize.width],
  );

  useEffect(() => {
    windowSizeRef.current = windowSize;
  }, [windowSize]);

  useEffect(() => {
    safeInsetsRef.current = safeInsets;
  }, [safeInsets]);

  useEffect(() => {
    activeProjectIdRef.current = activeProject?.project.id ?? null;
    activeProjectNodesRef.current = activeProject?.nodes ?? [];
  }, [activeProject?.nodes, activeProject?.project.id]);

  useEffect(() => {
    const handleResize = () => {
      setWindowSize({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      if (pendingFocusRafRef.current !== null) {
        cancelAnimationFrame(pendingFocusRafRef.current);
      }
    };
  }, []);

  // Apply light/dark theme attribute and accent color tokens to <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    applyAccentColor(settings.accentColor, settings.theme);
  }, [settings.theme, settings.accentColor]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, kind: ToastItem['kind'] = 'info') => {
      const id = ++toastSeqRef.current;
      setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
      window.setTimeout(
        () => {
          dismissToast(id);
        },
        kind === 'error' ? 7000 : 4500,
      );
    },
    [dismissToast],
  );

  const ensureAssetThumb = useCallback(async (assetId: string) => {
    if (!isTauriRuntime()) return;
    if (loadingThumbsRef.current.has(assetId)) return;
    loadingThumbsRef.current.add(assetId);
    try {
      const res = await getAssetDataUrl(assetId, 'thumb');
      setThumbUrls((prev) => (prev[assetId] ? prev : { ...prev, [assetId]: res.dataUrl }));
    } catch {
      // Keep UI graceful if a single thumb is missing
    } finally {
      loadingThumbsRef.current.delete(assetId);
    }
  }, []);

  const ensureAssetFull = useCallback(async (assetId: string) => {
    if (!isTauriRuntime()) return;
    if (loadingFullRef.current.has(assetId)) return;
    loadingFullRef.current.add(assetId);
    try {
      const res = await getAssetDataUrl(assetId, 'full');
      setFullUrls((prev) => (prev[assetId] ? prev : { ...prev, [assetId]: res.dataUrl }));
    } catch {
      // Fallback to thumb silently
    } finally {
      loadingFullRef.current.delete(assetId);
    }
  }, []);

  // Automatically load thumbnails for project assets and canvas nodes
  useEffect(() => {
    if (!activeProject) return;
    const ids = new Set<string>();
    for (const asset of activeProject.assets) {
      if (asset.isActive) {
        ids.add(asset.id);
      }
    }
    for (const node of activeProject.nodes) {
      ids.add(node.assetId);
    }
    for (const id of ids) {
      if (!thumbUrls[id]) {
        void ensureAssetThumb(id);
      }
    }
  }, [activeProject, ensureAssetThumb, thumbUrls]);

  // Also load cover thumbnails for project switcher
  useEffect(() => {
    if (!projectsOpen) return;
    for (const summary of projects) {
      if (summary.coverAssetId && !thumbUrls[summary.coverAssetId]) {
        void ensureAssetThumb(summary.coverAssetId);
      }
    }
  }, [ensureAssetThumb, projects, projectsOpen, thumbUrls]);

  // Load full-resolution image when opening Lightbox or Export modal
  useEffect(() => {
    if (!activeProject) return;
    const targetNodeId = lightboxNodeId ?? exportNodeId;
    if (!targetNodeId) return;
    const node = activeProject.nodes.find((n) => n.id === targetNodeId);
    if (node && !fullUrls[node.assetId]) {
      void ensureAssetFull(node.assetId);
    }
  }, [activeProject, ensureAssetFull, exportNodeId, fullUrls, lightboxNodeId]);

  const scheduleFocusNodes = useCallback(
    (
      nodesToFocus: readonly CanvasNode[],
      options: { animate: boolean; persist: boolean },
      doubleFrame = false,
    ) => {
      if (nodesToFocus.length === 0) return;
      if (pendingFocusRafRef.current !== null) {
        cancelAnimationFrame(pendingFocusRafRef.current);
        pendingFocusRafRef.current = null;
      }
      const run = () => {
        pendingFocusRafRef.current = null;
        focusNodesRef.current?.([...nodesToFocus], options);
      };
      if (doubleFrame) {
        pendingFocusRafRef.current = requestAnimationFrame(() => {
          pendingFocusRafRef.current = requestAnimationFrame(run);
        });
      } else {
        pendingFocusRafRef.current = requestAnimationFrame(run);
      }
    },
    [],
  );

  const refreshReusableReferences = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const refs = await listReusableReferences();
      setReusableRefs(refs);
      for (const ref of refs) {
        if (!thumbUrls[ref.id]) {
          void ensureAssetThumb(ref.id);
        }
      }
    } catch {
      // Non-critical helper list.
    }
  }, [ensureAssetThumb, thumbUrls]);

  const applyProjectDetail = useCallback(
    (detail: ProjectDetail) => {
      const nextViewport = detail.viewport ?? DEFAULT_VIEWPORT;
      setActiveProject(detail);
      setDesignSettings(detail.designSettings ?? DEFAULT_DESIGN_SETTINGS);
      setViewport(nextViewport);
      setSelectedNodeId(null);
      setUserPrompt('');
      setUseGoogleSearch(false);
      setPreviousPrompt(null);
      setExportNodeId(null);
      setLightboxNodeId(null);
      void refreshReusableReferences();

      if (detail.nodes.length > 0) {
        const size = windowSizeRef.current;
        const insets = safeInsetsRef.current;
        const shouldAutoFrame =
          isDefaultViewport(nextViewport) ||
          !isAnyNodeVisibleInSafeArea(detail.nodes, nextViewport, size.width, size.height, insets);
        if (shouldAutoFrame) {
          scheduleFocusNodes(detail.nodes, { animate: false, persist: false }, true);
        }
      }
    },
    [scheduleFocusNodes],
  );

  const refreshModels = useCallback(
    async (forceRefresh: boolean) => {
      if (!isTauriRuntime()) return;
      setIsRefreshingModels(true);
      try {
        const list = await listGeminiModels(forceRefresh);
        setModels(list.models);
        setModelsFetchedAt(list.fetchedAt);
        setModelsFromCache(list.fromCache);

        if (list.models.length > 0) {
          const current = settingsRef.current;
          const missingChat =
            current.defaultChatModel && !list.models.some((m) => m.id === current.defaultChatModel)
              ? current.defaultChatModel
              : null;
          const missingImage =
            current.defaultImageModel &&
            !list.models.some((m) => m.id === current.defaultImageModel)
              ? current.defaultImageModel
              : null;
          if (missingChat || missingImage) {
            setMissingModelAlert({
              chatModel: missingChat,
              imageModel: missingImage,
              reason: 'refresh',
            });
          } else if (forceRefresh) {
            pushToast(`${list.models.length} Gemini-modellen bijgewerkt.`, 'success');
          }
        } else if (forceRefresh) {
          pushToast(`${list.models.length} Gemini-modellen bijgewerkt.`, 'success');
        }
      } catch (err) {
        const appErr = unwrapAppError(err);
        if (appErr.code !== 'API_KEY_MISSING') {
          pushToast(appErr.message, 'error');
        }
      } finally {
        setIsRefreshingModels(false);
      }
    },
    [pushToast],
  );

  const refreshProjectList = useCallback(
    async (includeArchived = true) => {
      if (!isTauriRuntime()) return;
      setIsLoadingProjects(true);
      try {
        const list = await listProjects(includeArchived);
        setProjects(list);
      } catch (err) {
        const appErr = unwrapAppError(err);
        if (appErr.code === 'DATA_DIR_UNAVAILABLE') {
          setDataDirError(true);
        }
        pushToast(appErr.message, 'error');
      } finally {
        setIsLoadingProjects(false);
      }
    },
    [pushToast],
  );

  // Initial app boot
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      if (!isTauriRuntime()) {
        setDesktopNotice(
          'Voorbeeldweergave in browser: start via Tauri om lokaal op te slaan en Gemini aan te roepen.',
        );
        setIsLoadingBoot(false);
        return;
      }

      try {
        const loadedSettings = await getSettings();
        if (cancelled) return;
        setSettings(loadedSettings);

        const catalog = await getCatalog();
        if (cancelled) return;
        if (catalog.formats.length > 0) setFormats(catalog.formats);
        setOccasions(catalog.occasions);
        setStyles(catalog.styles);

        const list = await listProjects(true);
        if (cancelled) return;
        setProjects(list);
        setDataDirError(false);

        const activeCandidate = list.find((p) => !p.archived) ?? list[0];
        if (activeCandidate) {
          const detail = await getProjectDetail(activeCandidate.id);
          if (!cancelled) applyProjectDetail(detail);
        } else {
          const created = await createProject({
            title: 'Mijn eerste kaartje',
            description: 'Nieuw project in Kaartjes Studio',
            designSettings: loadLastDesignSettings(loadedSettings.defaultResolution),
          });
          if (!cancelled) {
            setProjects([created.project]);
            applyProjectDetail(created);
          }
        }

        // Load cached models or fetch once if API key is configured
        try {
          const modelList = await listGeminiModels(false);
          if (!cancelled) {
            setModels(modelList.models);
            setModelsFetchedAt(modelList.fetchedAt);
            setModelsFromCache(modelList.fromCache);
            if (modelList.models.length === 0 && loadedSettings.hasApiKey) {
              void refreshModels(true);
            } else if (modelList.models.length > 0) {
              const missingChat =
                loadedSettings.defaultChatModel &&
                !modelList.models.some((m) => m.id === loadedSettings.defaultChatModel)
                  ? loadedSettings.defaultChatModel
                  : null;
              const missingImage =
                loadedSettings.defaultImageModel &&
                !modelList.models.some((m) => m.id === loadedSettings.defaultImageModel)
                  ? loadedSettings.defaultImageModel
                  : null;
              if (missingChat || missingImage) {
                setMissingModelAlert({
                  chatModel: missingChat,
                  imageModel: missingImage,
                  reason: 'refresh',
                });
              }
            }
          }
        } catch {
          if (!cancelled && loadedSettings.hasApiKey) {
            void refreshModels(true);
          }
        }
      } catch (err) {
        if (cancelled) return;
        const appErr = unwrapAppError(err);
        if (appErr.code === 'DATA_DIR_UNAVAILABLE') {
          setDataDirError(true);
        }
        pushToast(appErr.message, 'error');
      } finally {
        if (!cancelled) {
          setIsLoadingBoot(false);
        }
      }
    }

    void boot();
    return () => {
      cancelled = true;
    };
  }, [applyProjectDetail, pushToast, refreshModels]);

  // Subscribe to backend progress events
  useEffect(() => {
    let unlistenGen: (() => void) | null = null;
    let unlistenUpscale: (() => void) | null = null;

    void onGenerationProgress((event) => {
      if (event.projectId !== activeProjectIdRef.current) return;
      setGenerationProgress(event);

      if (event.latestNode) {
        const node = event.latestNode;
        const existingNodes = activeProjectNodesRef.current;
        const nodeMap = new Map<string, CanvasNode>();
        for (const existing of existingNodes) {
          if (event.batchId && existing.batchId === event.batchId) {
            nodeMap.set(existing.id, existing);
          }
        }
        nodeMap.set(node.id, node);
        const batchNodes = Array.from(nodeMap.values());

        activeProjectNodesRef.current = existingNodes.some((n) => n.id === node.id)
          ? existingNodes
          : [...existingNodes, node];

        setActiveProject((prev) => {
          if (!prev || prev.project.id !== event.projectId) return prev;
          if (prev.nodes.some((n) => n.id === node.id)) return prev;
          return { ...prev, nodes: [...prev.nodes, node] };
        });
        void ensureAssetThumb(node.assetId);
        scheduleFocusNodes(batchNodes, { animate: true, persist: true });
      }

      if (event.status === 'completed') {
        setIsGenerating(false);
      }
    }).then((fn) => {
      unlistenGen = fn;
    });

    void onUpscaleProgress((event) => {
      if (event.projectId !== activeProjectIdRef.current) return;
      setUpscaleProgress(event);
      if (event.status === 'done' || event.status === 'error') {
        setIsUpscaling(false);
      }
    }).then((fn) => {
      unlistenUpscale = fn;
    });

    return () => {
      unlistenGen?.();
      unlistenUpscale?.();
    };
  }, [ensureAssetThumb, scheduleFocusNodes]);

  // Derived active models
  const activeChatModel = useMemo(
    () => pickPreferredModelId(models, 'chat', settings.defaultChatModel),
    [models, settings.defaultChatModel],
  );
  const activeImageModel = useMemo(
    () => pickPreferredModelId(models, 'image', settings.defaultImageModel),
    [models, settings.defaultImageModel],
  );

  // Derived assets and selection
  const referenceAssets = useMemo<ProjectAsset[]>(
    () => activeProject?.assets.filter((a) => a.kind === 'reference' && a.isActive) ?? [],
    [activeProject?.assets],
  );

  const styleAsset = useMemo<ProjectAsset | null>(
    () => activeProject?.assets.find((a) => a.kind === 'style_ref' && a.isActive) ?? null,
    [activeProject?.assets],
  );

  const selectedNode = useMemo<CanvasNode | null>(
    () => activeProject?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeProject?.nodes, selectedNodeId],
  );

  const exportNode = useMemo<CanvasNode | null>(
    () => activeProject?.nodes.find((n) => n.id === exportNodeId) ?? null,
    [activeProject?.nodes, exportNodeId],
  );

  const lightboxNodes = activeProject?.nodes ?? [];
  const lightboxIndex = lightboxNodeId
    ? lightboxNodes.findIndex((n) => n.id === lightboxNodeId)
    : -1;
  const lightboxNode = lightboxIndex >= 0 ? (lightboxNodes[lightboxIndex] ?? null) : null;

  const handleLightboxPrev = useCallback(() => {
    if (lightboxNodes.length <= 1 || lightboxIndex < 0) return;
    const prevIndex = (lightboxIndex - 1 + lightboxNodes.length) % lightboxNodes.length;
    const target = lightboxNodes[prevIndex];
    if (target) setLightboxNodeId(target.id);
  }, [lightboxIndex, lightboxNodes]);

  const handleLightboxNext = useCallback(() => {
    if (lightboxNodes.length <= 1 || lightboxIndex < 0) return;
    const nextIndex = (lightboxIndex + 1) % lightboxNodes.length;
    const target = lightboxNodes[nextIndex];
    if (target) setLightboxNodeId(target.id);
  }, [lightboxIndex, lightboxNodes]);

  // Persist design settings (debounced)
  const handleChangeDesignSettings = useCallback(
    (patch: Partial<CardDesignSettings>) => {
      setDesignSettings((prev) => {
        const next = { ...prev, ...patch };
        saveLastDesignSettings(next);
        if (activeProject && isTauriRuntime()) {
          if (designSaveTimerRef.current) {
            clearTimeout(designSaveTimerRef.current);
          }
          const projectId = activeProject.project.id;
          designSaveTimerRef.current = setTimeout(() => {
            void updateProject({ projectId, designSettings: next }).catch(() => {
              // Silent background save failure
            });
          }, 500);
        }
        return next;
      });
    },
    [activeProject],
  );

  // Persist canvas viewport (debounced)
  const handleViewportCommit = useCallback(
    (nextViewport: Viewport) => {
      if (!activeProject || !isTauriRuntime()) return;
      if (viewportSaveTimerRef.current) {
        clearTimeout(viewportSaveTimerRef.current);
      }
      const projectId = activeProject.project.id;
      viewportSaveTimerRef.current = setTimeout(() => {
        void saveCanvasViewport(projectId, nextViewport).catch(() => {
          // Non-critical persistence
        });
      }, 300);
    },
    [activeProject],
  );

  const handleNodesPositionCommit = useCallback(
    (positions: NodePositionUpdate[]) => {
      if (!activeProject || positions.length === 0) return;
      setActiveProject((prev) => {
        if (!prev) return prev;
        const map = new Map(positions.map((p) => [p.nodeId, p]));
        return {
          ...prev,
          nodes: prev.nodes.map((node) => {
            const update = map.get(node.id);
            return update ? { ...node, posX: update.posX, posY: update.posY } : node;
          }),
        };
      });
      if (isTauriRuntime()) {
        void moveCanvasNodes(activeProject.project.id, positions).catch((err) => {
          pushToast(formatErrorMessage(err, 'Positie opslaan mislukt.'), 'error');
        });
      }
    },
    [activeProject, pushToast],
  );

  const handleDeleteNode = useCallback(
    async (nodeId: string) => {
      if (!activeProject) return;
      try {
        const result = await deleteCanvasNode(activeProject.project.id, nodeId);
        const removedEdges = new Set(result.removedEdgeIds);
        setActiveProject((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            nodes: prev.nodes
              .filter((n) => n.id !== nodeId)
              .map((n) => (n.parentNodeId === nodeId ? { ...n, parentNodeId: null } : n)),
            edges: prev.edges.filter((e) => !removedEdges.has(e.id)),
          };
        });
        if (selectedNodeId === nodeId) setSelectedNodeId(null);
        if (exportNodeId === nodeId) setExportNodeId(null);
        if (lightboxNodeId === nodeId) setLightboxNodeId(null);
        pushToast('Kaartje verwijderd van het canvas.', 'info');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Verwijderen is mislukt.'), 'error');
      }
    },
    [activeProject, exportNodeId, lightboxNodeId, pushToast, selectedNodeId],
  );

  // Asset uploads
  const handleUploadReferencePaths = useCallback(
    async (paths: string[]) => {
      if (!activeProject || paths.length === 0) return;
      setIsUploadingRefs(true);
      try {
        const added = await addReferenceAssets(activeProject.project.id, 'reference', paths);
        setActiveProject((prev) => (prev ? { ...prev, assets: [...prev.assets, ...added] } : prev));
        for (const asset of added) {
          void ensureAssetThumb(asset.id);
        }
        void refreshReusableReferences();
        pushToast(
          added.length === 1
            ? 'Referentiefoto toegevoegd.'
            : `${added.length} referentiefoto’s toegevoegd.`,
          'success',
        );
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Referentiefoto uploaden mislukt.'), 'error');
      } finally {
        setIsUploadingRefs(false);
      }
    },
    [activeProject, ensureAssetThumb, pushToast, refreshReusableReferences],
  );

  const handleAttachReusableReference = useCallback(
    async (sourceAssetId: string) => {
      if (!activeProject) return;
      setIsUploadingRefs(true);
      try {
        const asset = await attachReusableReference(activeProject.project.id, sourceAssetId);
        setActiveProject((prev) => {
          if (!prev) return prev;
          const exists = prev.assets.some((a) => a.id === asset.id);
          return {
            ...prev,
            assets: exists
              ? prev.assets.map((a) => (a.id === asset.id ? asset : a))
              : [...prev.assets, asset],
          };
        });
        void ensureAssetThumb(asset.id);
        pushToast('Referentiefoto hergebruikt.', 'success');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Referentiefoto hergebruiken mislukt.'), 'error');
      } finally {
        setIsUploadingRefs(false);
      }
    },
    [activeProject, ensureAssetThumb, pushToast],
  );

  const handleDeleteReusableReference = useCallback(
    async (sourceAssetId: string) => {
      try {
        const target = reusableRefs.find((r) => r.id === sourceAssetId);
        await deleteReusableReference(sourceAssetId);
        setReusableRefs((prev) => prev.filter((r) => r.id !== sourceAssetId));
        if (target) {
          setActiveProject((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              assets: prev.assets.filter(
                (a) =>
                  !(
                    a.kind === 'reference' &&
                    (a.id === sourceAssetId || a.originalName === target.originalName)
                  ),
              ),
            };
          });
        }
        pushToast('Referentiefoto verwijderd uit bibliotheek.', 'info');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Referentiefoto verwijderen mislukt.'), 'error');
      }
    },
    [pushToast, reusableRefs],
  );

  const handleUploadReferenceFiles = useCallback(
    async (files: File[]) => {
      if (!activeProject || files.length === 0) return;
      setIsUploadingRefs(true);
      try {
        const added: ProjectAsset[] = [];
        for (const file of files) {
          const base64 = await fileToBase64(file);
          const asset = await addReferenceAssetBytes(
            activeProject.project.id,
            'reference',
            file.name,
            file.type || 'image/png',
            base64,
          );
          added.push(asset);
          void ensureAssetThumb(asset.id);
        }
        setActiveProject((prev) => (prev ? { ...prev, assets: [...prev.assets, ...added] } : prev));
        void refreshReusableReferences();
        pushToast(
          added.length === 1
            ? 'Referentiefoto toegevoegd.'
            : `${added.length} referentiefoto’s toegevoegd.`,
          'success',
        );
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Referentiefoto uploaden mislukt.'), 'error');
      } finally {
        setIsUploadingRefs(false);
      }
    },
    [activeProject, ensureAssetThumb, pushToast, refreshReusableReferences],
  );

  const handleUploadStylePaths = useCallback(
    async (paths: string[]) => {
      const firstPath = paths[0];
      if (!activeProject || !firstPath) return;
      setIsUploadingStyle(true);
      try {
        const added = await addReferenceAssets(activeProject.project.id, 'style_ref', [firstPath]);
        const newAsset = added[0];
        if (newAsset) {
          setActiveProject((prev) => {
            if (!prev) return prev;
            const deactivated = prev.assets.map((a) =>
              a.kind === 'style_ref' ? { ...a, isActive: false } : a,
            );
            return { ...prev, assets: [...deactivated, newAsset] };
          });
          void ensureAssetThumb(newAsset.id);
          pushToast('Stijlreferentie ingesteld.', 'success');
        }
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Stijlreferentie uploaden mislukt.'), 'error');
      } finally {
        setIsUploadingStyle(false);
      }
    },
    [activeProject, ensureAssetThumb, pushToast],
  );

  const handleUploadStyleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!activeProject || !file) return;
      setIsUploadingStyle(true);
      try {
        const base64 = await fileToBase64(file);
        const asset = await addReferenceAssetBytes(
          activeProject.project.id,
          'style_ref',
          file.name,
          file.type || 'image/png',
          base64,
        );
        setActiveProject((prev) => {
          if (!prev) return prev;
          const deactivated = prev.assets.map((a) =>
            a.kind === 'style_ref' ? { ...a, isActive: false } : a,
          );
          return { ...prev, assets: [...deactivated, asset] };
        });
        void ensureAssetThumb(asset.id);
        pushToast('Stijlreferentie ingesteld.', 'success');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Stijlreferentie uploaden mislukt.'), 'error');
      } finally {
        setIsUploadingStyle(false);
      }
    },
    [activeProject, ensureAssetThumb, pushToast],
  );

  const handleRemoveAsset = useCallback(
    async (assetId: string) => {
      if (!activeProject) return;
      try {
        await removeProjectAsset(activeProject.project.id, assetId);
        setActiveProject((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            assets: prev.assets.map((a) => (a.id === assetId ? { ...a, isActive: false } : a)),
          };
        });
        pushToast('Afbeelding verwijderd uit uploadvak.', 'info');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Verwijderen mislukt.'), 'error');
      }
    },
    [activeProject, pushToast],
  );

  // Prompt enhancer
  const handleEnhancePrompt = useCallback(async () => {
    if (!activeProject || !userPrompt.trim()) return;
    if (!settings.hasApiKey) {
      pushToast('Stel eerst je Gemini API-key in bij Instellingen.', 'warning');
      setSettingsOpen(true);
      return;
    }
    if (!activeChatModel) {
      pushToast('Kies eerst een Gemini-chatmodel in Instellingen.', 'warning');
      setSettingsOpen(true);
      return;
    }

    setIsEnhancing(true);
    try {
      const result = await enhancePrompt({
        projectId: activeProject.project.id,
        modelId: activeChatModel,
        userPrompt,
        designSettings,
        referenceCount: referenceAssets.length,
        hasStyleReference: Boolean(styleAsset),
        selectedNodeId,
        useGoogleSearch,
      });
      setPreviousPrompt(userPrompt);
      setUserPrompt(result.enhancedPrompt);
      pushToast('Prompt verbeterd! Klik op Herstel om de vorige tekst terug te zetten.', 'success');
    } catch (err) {
      if (unwrapAppError(err).code === 'MODEL_NOT_FOUND') {
        setMissingModelAlert({ chatModel: activeChatModel, imageModel: null, reason: 'not_found' });
      }
      pushToast(formatErrorMessage(err, 'Prompt verbeteren is mislukt.'), 'error');
    } finally {
      setIsEnhancing(false);
    }
  }, [
    activeChatModel,
    activeProject,
    designSettings,
    pushToast,
    referenceAssets.length,
    selectedNodeId,
    settings.hasApiKey,
    styleAsset,
    useGoogleSearch,
    userPrompt,
  ]);

  // Voice transcription via Rust Gemini chat model
  const handleTranscribeAudio = useCallback(
    async (audioBase64: string, mimeType: string): Promise<string | null> => {
      if (!activeProject) return null;
      if (!settings.hasApiKey || !activeChatModel) {
        pushToast('Stel eerst een API-key en chatmodel in voor spraaktranscriptie.', 'warning');
        setSettingsOpen(true);
        return null;
      }

      setIsTranscribing(true);
      try {
        const result = await transcribeAudio({
          projectId: activeProject.project.id,
          modelId: activeChatModel,
          mimeType,
          audioBase64,
        });
        return result.transcript;
      } catch (err) {
        if (unwrapAppError(err).code === 'MODEL_NOT_FOUND') {
          setMissingModelAlert({
            chatModel: activeChatModel,
            imageModel: null,
            reason: 'not_found',
          });
        }
        pushToast(formatErrorMessage(err, 'Spraak omzetten mislukt.'), 'error');
        return null;
      } finally {
        setIsTranscribing(false);
      }
    },
    [activeChatModel, activeProject, pushToast, settings.hasApiKey],
  );

  // Chat message
  const handleSendChatMessage = useCallback(
    async (message: string) => {
      if (!activeProject) return;
      if (!settings.hasApiKey) {
        pushToast('Stel eerst je Gemini API-key in bij Instellingen.', 'warning');
        setSettingsOpen(true);
        return;
      }
      if (!activeChatModel) {
        pushToast('Kies eerst een Gemini-chatmodel in Instellingen.', 'warning');
        setSettingsOpen(true);
        return;
      }

      setIsSendingChat(true);
      try {
        const result = await sendChatMessage({
          projectId: activeProject.project.id,
          modelId: activeChatModel,
          userMessage: message,
          designSettings,
          referenceAssetIds: referenceAssets.map((a) => a.id),
          styleAssetId: styleAsset?.id ?? null,
          selectedNodeId,
          useGoogleSearch,
        });
        setActiveProject((prev) => {
          if (!prev || prev.project.id !== activeProject.project.id) return prev;
          return {
            ...prev,
            messages: [...prev.messages, result.userMessage, result.assistantMessage],
          };
        });
      } catch (err) {
        if (unwrapAppError(err).code === 'MODEL_NOT_FOUND') {
          setMissingModelAlert({
            chatModel: activeChatModel,
            imageModel: null,
            reason: 'not_found',
          });
        }
        pushToast(formatErrorMessage(err, 'Bericht versturen mislukt.'), 'error');
      } finally {
        setIsSendingChat(false);
      }
    },
    [
      activeChatModel,
      activeProject,
      designSettings,
      pushToast,
      referenceAssets,
      selectedNodeId,
      settings.hasApiKey,
      styleAsset?.id,
      useGoogleSearch,
    ],
  );

  // Generate card batch (1, 2 or 3 variants)
  const handleGenerateNow = useCallback(
    async (overridePrompt?: string) => {
      if (!activeProject || isGenerating) return;
      if (!settings.hasApiKey) {
        pushToast('Stel eerst je Gemini API-key in bij Instellingen.', 'warning');
        setSettingsOpen(true);
        return;
      }
      if (!activeImageModel) {
        pushToast('Kies eerst een Gemini-beeldmodel in Instellingen.', 'warning');
        setSettingsOpen(true);
        return;
      }

      const promptToUse = (overridePrompt ?? userPrompt).trim();
      setIsGenerating(true);
      setGenerationProgress({
        projectId: activeProject.project.id,
        batchId: '',
        status: 'started',
        completedCount: 0,
        totalCount: designSettings.variantCount,
        latestNode: null,
        error: null,
      });

      try {
        const result = await generateCardBatch({
          projectId: activeProject.project.id,
          modelId: activeImageModel,
          userPrompt: promptToUse,
          designSettings,
          referenceAssetIds: referenceAssets.map((a) => a.id),
          styleAssetId: styleAsset?.id ?? null,
          parentNodeId: selectedNodeId,
          skipClarification: true,
          useGoogleSearch,
        });

        setActiveProject((prev) => {
          if (!prev || prev.project.id !== activeProject.project.id) return prev;
          const existingIds = new Set(prev.nodes.map((n) => n.id));
          const mergedNodes = [
            ...prev.nodes,
            ...result.nodes.filter((n) => !existingIds.has(n.id)),
          ];
          const existingEdgeIds = new Set(prev.edges.map((e) => e.id));
          const mergedEdges = [
            ...prev.edges,
            ...result.edges.filter((e) => !existingEdgeIds.has(e.id)),
          ];
          return {
            ...prev,
            nodes: mergedNodes,
            edges: mergedEdges,
            messages: [...prev.messages, result.followUpMessage],
          };
        });

        for (const node of result.nodes) {
          void ensureAssetThumb(node.assetId);
        }

        const firstNode = result.nodes[0];
        if (firstNode && !selectedNodeId) {
          setSelectedNodeId(firstNode.id);
        }

        if (result.nodes.length > 0) {
          scheduleFocusNodes(result.nodes, { animate: true, persist: true });
        }

        const firstFailure = result.failedVariants[0];
        if (firstFailure) {
          const firstErr = firstFailure.error.message;
          pushToast(
            `${result.nodes.length} van ${designSettings.variantCount} gelukt. Overige mislukt: ${firstErr}`,
            'warning',
          );
        } else {
          pushToast(
            result.nodes.length === 1
              ? 'Je kaartje staat op het canvas!'
              : `${result.nodes.length} varianten staan naast elkaar op het canvas!`,
            'success',
          );
        }
      } catch (err) {
        if (unwrapAppError(err).code === 'MODEL_NOT_FOUND') {
          setMissingModelAlert({
            chatModel: null,
            imageModel: activeImageModel,
            reason: 'not_found',
          });
        }
        pushToast(formatErrorMessage(err, 'Afbeelding genereren is mislukt.'), 'error');
      } finally {
        setIsGenerating(false);
        setGenerationProgress(null);
      }
    },
    [
      activeImageModel,
      activeProject,
      designSettings,
      ensureAssetThumb,
      isGenerating,
      pushToast,
      referenceAssets,
      scheduleFocusNodes,
      selectedNodeId,
      settings.hasApiKey,
      styleAsset?.id,
      useGoogleSearch,
      userPrompt,
    ],
  );

  // AI-upscale from ExportModal
  const handleUpscaleNode = useCallback(
    async (
      sourceNodeId: string,
      targetSize: UpscaleTargetSize,
      preserveCardText: boolean,
    ): Promise<CanvasNode | null> => {
      if (!activeProject) return null;
      if (!settings.hasApiKey || !activeImageModel) {
        pushToast('Stel eerst een API-key en beeldmodel in bij Instellingen.', 'warning');
        return null;
      }

      setIsUpscaling(true);
      setUpscaleProgress({
        projectId: activeProject.project.id,
        sourceNodeId,
        status: 'preparing',
        message: `AI-upscale naar ${targetSize} voorbereiden…`,
      });

      try {
        const result = await upscaleCanvasNode({
          projectId: activeProject.project.id,
          sourceNodeId,
          modelId: activeImageModel,
          targetSize,
          preserveCardText,
        });

        setActiveProject((prev) => {
          if (!prev || prev.project.id !== activeProject.project.id) return prev;
          return {
            ...prev,
            nodes: [...prev.nodes, result.node],
            edges: [...prev.edges, result.edge],
          };
        });

        void ensureAssetThumb(result.node.assetId);
        void ensureAssetFull(result.node.assetId);
        setSelectedNodeId(result.node.id);
        setExportNodeId(result.node.id);
        scheduleFocusNodes([result.node], { animate: true, persist: true });
        pushToast(`Kaartje geupscaled naar ${targetSize}!`, 'success');
        return result.node;
      } catch (err) {
        if (unwrapAppError(err).code === 'MODEL_NOT_FOUND') {
          setMissingModelAlert({
            chatModel: null,
            imageModel: activeImageModel,
            reason: 'not_found',
          });
        }
        pushToast(formatErrorMessage(err, 'AI-upscale is mislukt.'), 'error');
        return null;
      } finally {
        setIsUpscaling(false);
        setUpscaleProgress(null);
      }
    },
    [
      activeImageModel,
      activeProject,
      ensureAssetFull,
      ensureAssetThumb,
      pushToast,
      scheduleFocusNodes,
      settings.hasApiKey,
    ],
  );

  // Theme toggle
  const handleToggleTheme = useCallback(() => {
    const nextTheme: ThemeMode = settings.theme === 'light' ? 'dark' : 'light';
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    if (isTauriRuntime()) {
      void updateSettings({ theme: nextTheme })
        .then((updated) => setSettings(updated))
        .catch(() => {
          // Keep optimistic theme toggle
        });
    }
  }, [settings.theme]);

  // Project switcher handlers
  const handleOpenProject = useCallback(
    async (projectId: string) => {
      try {
        const detail = await getProjectDetail(projectId);
        applyProjectDetail(detail);
        setProjectsOpen(false);
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Project openen mislukt.'), 'error');
      }
    },
    [applyProjectDetail, pushToast],
  );

  const handleCreateProject = useCallback(
    async (title: string, description?: string) => {
      try {
        const detail = await createProject({
          title,
          description,
          designSettings: loadLastDesignSettings(settings.defaultResolution),
        });
        setProjects((prev) => [detail.project, ...prev]);
        applyProjectDetail(detail);
        setProjectsOpen(false);
        pushToast(`Project ‘${detail.project.title}’ aangemaakt.`, 'success');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Project aanmaken mislukt.'), 'error');
      }
    },
    [applyProjectDetail, pushToast, settings.defaultResolution],
  );

  const handleRenameProject = useCallback(
    async (projectId: string, newTitle: string) => {
      try {
        const updated = await updateProject({ projectId, title: newTitle });
        setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
        setActiveProject((prev) =>
          prev && prev.project.id === projectId ? { ...prev, project: updated } : prev,
        );
        pushToast('Projectnaam bijgewerkt.', 'success');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Hernoemen mislukt.'), 'error');
      }
    },
    [pushToast],
  );

  const handleDuplicateProject = useCallback(
    async (projectId: string, newTitle: string) => {
      try {
        const detail = await duplicateProject(projectId, newTitle);
        setProjects((prev) => [detail.project, ...prev]);
        applyProjectDetail(detail);
        setProjectsOpen(false);
        pushToast(`Project gedupliceerd als ‘${detail.project.title}’.`, 'success');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Dupliceren mislukt.'), 'error');
      }
    },
    [applyProjectDetail, pushToast],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      try {
        await deleteProject(projectId);
        const remaining = projects.filter((p) => p.id !== projectId);
        setProjects(remaining);
        if (activeProject?.project.id === projectId) {
          const nextProject = remaining[0];
          if (nextProject) {
            const detail = await getProjectDetail(nextProject.id);
            applyProjectDetail(detail);
          } else {
            const created = await createProject({
              title: 'Nieuw kaartje',
              designSettings: loadLastDesignSettings(settings.defaultResolution),
            });
            setProjects([created.project]);
            applyProjectDetail(created);
          }
        }
        pushToast('Project verwijderd.', 'info');
      } catch (err) {
        pushToast(formatErrorMessage(err, 'Project verwijderen mislukt.'), 'error');
      }
    },
    [
      activeProject?.project.id,
      applyProjectDetail,
      projects,
      pushToast,
      settings.defaultResolution,
    ],
  );

  // Global keyboard shortcuts (Esc, Ctrl+0, Ctrl+=/-)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (lightboxNodeId) {
          setLightboxNodeId(null);
        } else if (exportNodeId && !isUpscaling) {
          setExportNodeId(null);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (projectsOpen) {
          setProjectsOpen(false);
        } else if (selectedNodeId) {
          setSelectedNodeId(null);
        }
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key === '0') {
        event.preventDefault();
        fitRequestRef.current?.();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        zoomByRef.current?.(1.2);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '-') {
        event.preventDefault();
        zoomByRef.current?.(1 / 1.2);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportNodeId, isUpscaling, lightboxNodeId, projectsOpen, selectedNodeId, settingsOpen]);

  const handleSettingsUpdated = useCallback(
    (updated: PublicSettings) => {
      const gainedKey = !settings.hasApiKey && updated.hasApiKey;
      setSettings(updated);
      setDataDirError(false);
      if (gainedKey) {
        void refreshModels(true);
      }
      void refreshProjectList();
    },
    [refreshModels, refreshProjectList, settings.hasApiKey],
  );

  const selectedNodeLabel = selectedNode
    ? `${selectedNode.aspectRatio} · ${selectedNode.resolution}`
    : null;

  return (
    <div
      className="relative h-screen w-screen overflow-hidden"
      style={{ backgroundColor: 'var(--canvas-bg)' }}
    >
      {/* Desktop runtime notice when opened in plain browser */}
      {desktopNotice && (
        <div
          className="fixed left-1/2 top-16 z-40 -translate-x-1/2 rounded-full border px-4 py-1.5 text-xs font-medium shadow-sm"
          style={{
            backgroundColor: 'var(--warning-soft)',
            borderColor: 'var(--warning-border)',
            color: 'var(--warning)',
          }}
        >
          {desktopNotice}
        </div>
      )}

      {/* Lightweight custom infinite canvas */}
      <InfiniteCanvas
        nodes={activeProject?.nodes ?? []}
        edges={activeProject?.edges ?? []}
        assetUrls={thumbUrls}
        viewport={viewport}
        safeInsets={safeInsets}
        selectedNodeId={selectedNodeId}
        isGenerating={isGenerating}
        generatingCount={designSettings.variantCount}
        onViewportChange={setViewport}
        onViewportCommit={handleViewportCommit}
        onNodesPositionCommit={handleNodesPositionCommit}
        onSelectNode={setSelectedNodeId}
        onIterateNode={(nodeId) => {
          setSelectedNodeId(nodeId);
          setChatCollapsed(false);
        }}
        onOpenFullscreen={(nodeId) => setLightboxNodeId(nodeId)}
        onOpenExport={(nodeId) => setExportNodeId(nodeId)}
        onDeleteNode={(nodeId) => void handleDeleteNode(nodeId)}
        onFitRequestRef={fitRequestRef}
        onZoomByRef={zoomByRef}
        onFocusNodesRef={focusNodesRef}
        onEmptyAction={() => setLeftCollapsed(false)}
      />

      {/* Compact floating top bar */}
      <TopBar
        projectTitle={isLoadingBoot ? 'Laden…' : activeProject?.project.title || 'Geen project'}
        hasApiKey={settings.hasApiKey}
        activeChatModel={activeChatModel}
        activeImageModel={activeImageModel}
        theme={settings.theme}
        dataDirError={dataDirError}
        onOpenProjectSwitcher={() => {
          setProjectsOpen(true);
          void refreshProjectList();
        }}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      {/* Left floating controls palette */}
      <ControlsPalette
        collapsed={leftCollapsed}
        onToggleCollapse={() => setLeftCollapsed((prev) => !prev)}
        designSettings={designSettings}
        onChangeDesignSettings={handleChangeDesignSettings}
        userPrompt={userPrompt}
        onChangeUserPrompt={setUserPrompt}
        useGoogleSearch={useGoogleSearch}
        onToggleGoogleSearch={() => setUseGoogleSearch((prev) => !prev)}
        previousPrompt={previousPrompt}
        onRestorePreviousPrompt={() => {
          if (previousPrompt !== null) {
            setUserPrompt(previousPrompt);
            setPreviousPrompt(null);
          }
        }}
        referenceAssets={referenceAssets}
        reusableRefCount={reusableRefs.length}
        styleAsset={styleAsset}
        assetUrls={thumbUrls}
        formats={formats}
        occasions={occasions}
        styles={styles}
        hasApiKey={settings.hasApiKey}
        isGenerating={isGenerating}
        isEnhancing={isEnhancing}
        isUploadingRefs={isUploadingRefs}
        isUploadingStyle={isUploadingStyle}
        isTranscribingPrompt={isTranscribing}
        selectedNodeLabel={selectedNodeLabel}
        onUploadReferencePaths={handleUploadReferencePaths}
        onUploadReferenceFiles={handleUploadReferenceFiles}
        onOpenReusableRefsModal={() => {
          void refreshReusableReferences();
          setReusableRefsOpen(true);
        }}
        onUploadStylePaths={handleUploadStylePaths}
        onUploadStyleFiles={handleUploadStyleFiles}
        onRemoveAsset={handleRemoveAsset}
        onEnhancePrompt={handleEnhancePrompt}
        onTranscribeAudio={handleTranscribeAudio}
        onGenerateNow={() => void handleGenerateNow()}
        onOpenChat={() => setChatCollapsed(false)}
        onNotifyError={(msg) => pushToast(msg, 'error')}
      />

      {/* Right/bottom floating chat palette */}
      <ChatPalette
        collapsed={chatCollapsed}
        onToggleCollapse={() => setChatCollapsed((prev) => !prev)}
        messages={activeProject?.messages ?? []}
        selectedNode={selectedNode}
        selectedNodeThumbUrl={selectedNode ? (thumbUrls[selectedNode.assetId] ?? null) : null}
        referenceCount={referenceAssets.length}
        onClearSelection={() => setSelectedNodeId(null)}
        variantCount={designSettings.variantCount}
        onChangeVariantCount={(variantCount) => handleChangeDesignSettings({ variantCount })}
        resolution={designSettings.resolution}
        hasApiKey={settings.hasApiKey}
        isSendingChat={isSendingChat}
        isGenerating={isGenerating}
        isTranscribing={isTranscribing}
        generationProgress={generationProgress}
        onSendMessage={handleSendChatMessage}
        onGenerateNow={(overridePrompt) => void handleGenerateNow(overridePrompt)}
        onApplySuggestedPrompt={(suggested) => {
          setPreviousPrompt(userPrompt || null);
          setUserPrompt(suggested);
          setLeftCollapsed(false);
          pushToast('Voorgestelde prompt ingevuld in het ontwerppalet.', 'info');
        }}
        onTranscribeAudio={handleTranscribeAudio}
        onNotifyError={(msg) => pushToast(msg, 'error')}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        models={models}
        modelsFetchedAt={modelsFetchedAt}
        modelsFromCache={modelsFromCache}
        isRefreshingModels={isRefreshingModels}
        onRefreshModels={() => refreshModels(true)}
        onSettingsUpdated={handleSettingsUpdated}
        onNotify={(msg, kind) =>
          pushToast(msg, kind === 'error' ? 'error' : kind === 'success' ? 'success' : 'info')
        }
      />

      {/* Project Switcher Modal */}
      <ProjectSwitcherModal
        isOpen={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        projects={projects}
        activeProjectId={activeProject?.project.id ?? null}
        coverUrls={thumbUrls}
        isLoading={isLoadingProjects}
        onOpenProject={handleOpenProject}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
        onRefreshProjects={refreshProjectList}
      />

      {/* Export & AI-upscale Modal */}
      <ExportModal
        open={exportNode !== null}
        onClose={() => setExportNodeId(null)}
        projectId={activeProject?.project.id ?? ''}
        projectTitle={activeProject?.project.title ?? 'kaartje'}
        node={exportNode}
        previewUrl={
          exportNode
            ? (fullUrls[exportNode.assetId] ?? thumbUrls[exportNode.assetId] ?? null)
            : null
        }
        selectedImageModelId={activeImageModel}
        hasApiKey={settings.hasApiKey}
        upscaleProgress={upscaleProgress}
        isUpscaling={isUpscaling}
        onUpscale={handleUpscaleNode}
      />

      {/* Fullscreen Lightbox Preview Modal */}
      <LightboxModal
        open={lightboxNode !== null}
        onClose={() => setLightboxNodeId(null)}
        node={lightboxNode}
        imageUrl={
          lightboxNode
            ? (fullUrls[lightboxNode.assetId] ?? thumbUrls[lightboxNode.assetId] ?? null)
            : null
        }
        occasions={occasions}
        styles={styles}
        currentIndex={lightboxIndex}
        totalCount={lightboxNodes.length}
        onPrev={handleLightboxPrev}
        onNext={handleLightboxNext}
        onIterate={(nodeId) => {
          setLightboxNodeId(null);
          setSelectedNodeId(nodeId);
          setChatCollapsed(false);
        }}
        onExport={(nodeId) => {
          setLightboxNodeId(null);
          setExportNodeId(nodeId);
        }}
      />

      <ReusableReferencesModal
        isOpen={reusableRefsOpen}
        onClose={() => setReusableRefsOpen(false)}
        references={reusableRefs}
        activeReferenceIds={
          new Set(
            reusableRefs
              .filter((r) =>
                referenceAssets.some(
                  (active) => active.id === r.id || active.originalName === r.originalName,
                ),
              )
              .map((r) => r.id),
          )
        }
        assetUrls={thumbUrls}
        isBusy={isUploadingRefs}
        onSelectReference={handleAttachReusableReference}
        onDeleteReference={handleDeleteReusableReference}
      />

      <ModelUnavailableModal
        alert={missingModelAlert}
        onClose={() => setMissingModelAlert(null)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <StudioTooltipProvider />

      {/* Toast stack */}
      {toasts.length > 0 && (
        <div
          className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4"
          aria-live="polite"
        >
          {toasts.map((toast) => {
            const palette =
              toast.kind === 'success'
                ? {
                    bg: 'var(--success-soft)',
                    border: 'var(--success-border)',
                    fg: 'var(--success)',
                  }
                : toast.kind === 'warning'
                  ? {
                      bg: 'var(--warning-soft)',
                      border: 'var(--warning-border)',
                      fg: 'var(--warning)',
                    }
                  : toast.kind === 'error'
                    ? {
                        bg: 'var(--danger-soft)',
                        border: 'var(--danger-border)',
                        fg: 'var(--danger)',
                      }
                    : {
                        bg: 'var(--surface)',
                        border: 'var(--border-subtle)',
                        fg: 'var(--text-primary)',
                      };

            return (
              <div
                key={toast.id}
                className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs font-medium shadow-lg"
                style={{
                  backgroundColor: palette.bg,
                  borderColor: palette.border,
                  color: palette.fg,
                }}
              >
                {toast.kind === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : toast.kind === 'error' || toast.kind === 'warning' ? (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span className="flex-1 leading-snug">{toast.message}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="shrink-0 opacity-70 hover:opacity-100"
                  aria-label="Melding sluiten"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
