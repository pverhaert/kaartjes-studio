import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import {
  clampZoom,
  computeCenterNodesViewport,
  computeFitViewport,
  resolveSafeRect,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
  type SafeInsets,
  type Size,
} from '../../lib/canvasMath';
import type { CanvasEdge, CanvasNode, NodePositionUpdate, Viewport } from '../../types/ipc';
import { CanvasNodeCard } from './CanvasNodeCard';
import { EdgeLayer } from './EdgeLayer';
import { SelectionToolbar } from './SelectionToolbar';
import { ZoomControls } from './ZoomControls';

export interface FocusNodesOptions {
  preferredZoom?: number;
  animate?: boolean;
  persist?: boolean;
}

export type FocusNodesHandler = (
  nodes: Pick<CanvasNode, 'posX' | 'posY' | 'width' | 'height'>[],
  options?: FocusNodesOptions,
) => void;

export interface InfiniteCanvasProps {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  assetUrls: Record<string, string>;
  viewport: Viewport;
  selectedNodeId: string | null;
  safeInsets?: Partial<SafeInsets>;
  isGenerating?: boolean;
  generatingCount?: number;
  onViewportChange: (viewport: Viewport) => void;
  onViewportCommit?: (viewport: Viewport) => void;
  onNodesPositionCommit: (positions: NodePositionUpdate[]) => void;
  onSelectNode: (nodeId: string | null) => void;
  onIterateNode: (nodeId: string) => void;
  onOpenFullscreen: (nodeId: string) => void;
  onOpenExport: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onFitRequestRef?: MutableRefObject<(() => void) | null>;
  onZoomByRef?: MutableRefObject<((factor: number) => void) | null>;
  onFocusNodesRef?: MutableRefObject<FocusNodesHandler | null>;
  onEmptyAction?: () => void;
}

interface PanSession {
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  startViewportX: number;
  startViewportY: number;
  moved: boolean;
}

interface DragSession {
  pointerId: number;
  nodeId: string;
  startScreenX: number;
  startScreenY: number;
  originPosX: number;
  originPosY: number;
  moved: boolean;
  latestPosX: number;
  latestPosY: number;
}

interface BatchGroupBox {
  batchId: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const VIEWPORT_DEBOUNCE_MS = 300;
const NODE_MOVE_DEBOUNCE_MS = 300;
const DRAG_THRESHOLD_PX = 4;
const CAMERA_ANIMATION_MS = 360;
const CAMERA_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function InfiniteCanvas({
  nodes,
  edges,
  assetUrls,
  viewport,
  selectedNodeId,
  safeInsets,
  isGenerating = false,
  generatingCount = 0,
  onViewportChange,
  onViewportCommit,
  onNodesPositionCommit,
  onSelectNode,
  onIterateNode,
  onOpenFullscreen,
  onOpenExport,
  onDeleteNode,
  onFitRequestRef,
  onZoomByRef,
  onFocusNodesRef,
  onEmptyAction,
}: InfiniteCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<Viewport>(viewport);
  viewportRef.current = viewport;
  const safeInsetsRef = useRef<Partial<SafeInsets> | undefined>(safeInsets);
  safeInsetsRef.current = safeInsets;

  const [stageSize, setStageSize] = useState<Size>({ width: 0, height: 0 });
  const [isSpaceDown, setIsSpaceDown] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isAnimatingCamera, setIsAnimatingCamera] = useState(false);
  const [activeDragNodeId, setActiveDragNodeId] = useState<string | null>(null);
  const [dragOverrides, setDragOverrides] = useState<
    Record<string, { posX: number; posY: number }>
  >({});

  const panSessionRef = useRef<PanSession | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const viewportTimerRef = useRef<number | null>(null);
  const cameraAnimTimerRef = useRef<number | null>(null);
  const pendingNodeMovesRef = useRef<Map<string, NodePositionUpdate>>(new Map());
  const nodeMoveTimerRef = useRef<number | null>(null);

  // Track stage dimensions so safe-area overlays stay centered inside unobstructed canvas space.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      setStageSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const stopCameraAnimation = useCallback(() => {
    if (cameraAnimTimerRef.current !== null) {
      window.clearTimeout(cameraAnimTimerRef.current);
      cameraAnimTimerRef.current = null;
    }
    setIsAnimatingCamera(false);
  }, []);

  const startCameraAnimation = useCallback(() => {
    if (cameraAnimTimerRef.current !== null) {
      window.clearTimeout(cameraAnimTimerRef.current);
    }
    setIsAnimatingCamera(true);
    cameraAnimTimerRef.current = window.setTimeout(() => {
      cameraAnimTimerRef.current = null;
      setIsAnimatingCamera(false);
    }, CAMERA_ANIMATION_MS);
  }, []);

  const scheduleViewportCommit = useCallback(
    (nextViewport: Viewport) => {
      if (!onViewportCommit) return;
      if (viewportTimerRef.current !== null) {
        window.clearTimeout(viewportTimerRef.current);
      }
      viewportTimerRef.current = window.setTimeout(() => {
        viewportTimerRef.current = null;
        onViewportCommit(nextViewport);
      }, VIEWPORT_DEBOUNCE_MS);
    },
    [onViewportCommit],
  );

  const flushPendingNodeMoves = useCallback(() => {
    if (nodeMoveTimerRef.current !== null) {
      window.clearTimeout(nodeMoveTimerRef.current);
      nodeMoveTimerRef.current = null;
    }
    if (pendingNodeMovesRef.current.size === 0) return;
    const batch = Array.from(pendingNodeMovesRef.current.values());
    pendingNodeMovesRef.current.clear();
    onNodesPositionCommit(batch);
  }, [onNodesPositionCommit]);

  const scheduleNodeMoveCommit = useCallback(
    (update: NodePositionUpdate) => {
      pendingNodeMovesRef.current.set(update.nodeId, update);
      if (nodeMoveTimerRef.current !== null) {
        window.clearTimeout(nodeMoveTimerRef.current);
      }
      nodeMoveTimerRef.current = window.setTimeout(() => {
        nodeMoveTimerRef.current = null;
        const batch = Array.from(pendingNodeMovesRef.current.values());
        pendingNodeMovesRef.current.clear();
        if (batch.length > 0) {
          onNodesPositionCommit(batch);
        }
      }, NODE_MOVE_DEBOUNCE_MS);
    },
    [onNodesPositionCommit],
  );

  useEffect(() => {
    return () => {
      if (viewportTimerRef.current !== null) {
        window.clearTimeout(viewportTimerRef.current);
      }
      if (cameraAnimTimerRef.current !== null) {
        window.clearTimeout(cameraAnimTimerRef.current);
      }
      flushPendingNodeMoves();
    };
  }, [flushPendingNodeMoves]);

  // Clear local drag overrides once parent nodes reflect committed positions.
  useEffect(() => {
    setDragOverrides((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const node of nodes) {
        const override = next[node.id];
        if (
          override &&
          activeDragNodeId !== node.id &&
          Math.abs(override.posX - node.posX) < 0.5 &&
          Math.abs(override.posY - node.posY) < 0.5
        ) {
          delete next[node.id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [nodes, activeDragNodeId]);

  // Space key pan mode (ignored when typing inside inputs/textareas).
  useEffect(() => {
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isEditable(e.target)) {
        e.preventDefault();
        setIsSpaceDown(true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpaceDown(false);
      }
    };
    const handleWindowBlur = () => {
      setIsSpaceDown(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  const displayNodes = useMemo(() => {
    if (Object.keys(dragOverrides).length === 0) return nodes;
    return nodes.map((node) => {
      const override = dragOverrides[node.id];
      return override ? { ...node, posX: override.posX, posY: override.posY } : node;
    });
  }, [nodes, dragOverrides]);

  const nodesById = useMemo(() => {
    const map = new Map<string, CanvasNode>();
    for (const node of displayNodes) {
      map.set(node.id, node);
    }
    return map;
  }, [displayNodes]);

  const batchGroups = useMemo<BatchGroupBox[]>(() => {
    const grouped = new Map<string, CanvasNode[]>();
    for (const node of displayNodes) {
      if (!node.batchId || node.nodeKind !== 'generated') continue;
      const list = grouped.get(node.batchId) ?? [];
      list.push(node);
      grouped.set(node.batchId, list);
    }

    const boxes: BatchGroupBox[] = [];
    for (const [batchId, groupNodes] of grouped.entries()) {
      if (groupNodes.length < 2) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of groupNodes) {
        if (n.posX < minX) minX = n.posX;
        if (n.posY < minY) minY = n.posY;
        if (n.posX + n.width > maxX) maxX = n.posX + n.width;
        if (n.posY + n.height > maxY) maxY = n.posY + n.height;
      }
      const res = groupNodes[0]?.resolution ?? '1K';
      boxes.push({
        batchId,
        label: `Batch · ${groupNodes.length} varianten · ${res}`,
        x: minX - 16,
        y: minY - 34,
        width: maxX - minX + 32,
        height: maxY - minY + 50,
      });
    }
    return boxes;
  }, [displayNodes]);

  const applyViewport = useCallback(
    (next: Viewport, options?: { animate?: boolean; persist?: boolean }) => {
      if (options?.animate) {
        startCameraAnimation();
      } else {
        stopCameraAnimation();
      }
      viewportRef.current = next;
      onViewportChange(next);
      if (options?.persist !== false) {
        scheduleViewportCommit(next);
      }
    },
    [onViewportChange, scheduleViewportCommit, startCameraAnimation, stopCameraAnimation],
  );

  const getSafeCenterForStage = useCallback((): { x: number; y: number } | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    const safeRect = resolveSafeRect(
      { width: rect.width, height: rect.height },
      safeInsetsRef.current,
    );
    return {
      x: safeRect.x + safeRect.width / 2,
      y: safeRect.y + safeRect.height / 2,
    };
  }, []);

  const zoomAtStageCenter = useCallback(
    (factor: number) => {
      const center = getSafeCenterForStage();
      if (!center) return;
      const current = viewportRef.current;
      applyViewport(zoomAtPoint(current, center, current.zoom * factor));
    },
    [applyViewport, getSafeCenterForStage],
  );

  const handleResetZoom = useCallback(() => {
    const center = getSafeCenterForStage();
    if (!center) return;
    applyViewport(zoomAtPoint(viewportRef.current, center, 1), { animate: true });
  }, [applyViewport, getSafeCenterForStage]);

  const handleFitContent = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const next = computeFitViewport(
      displayNodes,
      { width: rect.width, height: rect.height },
      { padding: 64, maxZoom: 1.25, insets: safeInsetsRef.current },
    );
    applyViewport(next, { animate: true });
  }, [displayNodes, applyViewport]);

  const handleFocusNodes = useCallback<FocusNodesHandler>(
    (targetNodes, options) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const next = computeCenterNodesViewport(
        targetNodes,
        { width: rect.width, height: rect.height },
        {
          padding: 56,
          maxZoom: 1.25,
          preferredZoom: options?.preferredZoom ?? 1,
          insets: safeInsetsRef.current,
        },
      );
      applyViewport(next, {
        animate: options?.animate ?? true,
        persist: options?.persist ?? true,
      });
    },
    [applyViewport],
  );

  useEffect(() => {
    if (onFitRequestRef) {
      onFitRequestRef.current = handleFitContent;
    }
    return () => {
      if (onFitRequestRef) onFitRequestRef.current = null;
    };
  }, [onFitRequestRef, handleFitContent]);

  useEffect(() => {
    if (onZoomByRef) {
      onZoomByRef.current = zoomAtStageCenter;
    }
    return () => {
      if (onZoomByRef) onZoomByRef.current = null;
    };
  }, [onZoomByRef, zoomAtStageCenter]);

  useEffect(() => {
    if (onFocusNodesRef) {
      onFocusNodesRef.current = handleFocusNodes;
    }
    return () => {
      if (onFocusNodesRef) onFocusNodesRef.current = null;
    };
  }, [onFocusNodesRef, handleFocusNodes]);

  const handleWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      if (e.target instanceof Element && e.target.closest('[data-canvas-overlay="true"]')) {
        return;
      }
      e.preventDefault();
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const cursor = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
      const current = viewportRef.current;
      const intensity = e.ctrlKey ? 0.01 : 0.0014;
      const scaleFactor = Math.exp(-e.deltaY * intensity);
      const nextZoom = clampZoom(current.zoom * scaleFactor);
      applyViewport(zoomAtPoint(current, cursor, nextZoom));
    },
    [applyViewport],
  );

  const handleStagePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const isMiddle = e.button === 1;
      const isLeft = e.button === 0;
      if (!isMiddle && !isLeft) return;

      // Never steal pointer capture from interactive overlays/controls rendered inside the stage.
      if (
        e.target instanceof Element &&
        e.target.closest(
          'button, a, input, textarea, select, [role="toolbar"], [data-canvas-overlay="true"]',
        )
      ) {
        return;
      }

      stopCameraAnimation();
      e.currentTarget.setPointerCapture(e.pointerId);
      panSessionRef.current = {
        pointerId: e.pointerId,
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startViewportX: viewportRef.current.x,
        startViewportY: viewportRef.current.y,
        moved: false,
      };
      setIsPanning(true);
    },
    [stopCameraAnimation],
  );

  const handleNodePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, node: CanvasNode) => {
      // Middle-mouse or Space+drag should pan instead of moving the node.
      if (e.button === 1 || (e.button === 0 && isSpaceDown)) {
        return;
      }
      if (e.button !== 0) return;

      e.stopPropagation();
      stopCameraAnimation();

      // Defer setPointerCapture and activeDragNodeId until movement exceeds
      // DRAG_THRESHOLD_PX so click and dblclick events land cleanly on
      // CanvasNodeCard (otherwise Chromium/WebView2 retargets them to stage).
      dragSessionRef.current = {
        pointerId: e.pointerId,
        nodeId: node.id,
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        originPosX: node.posX,
        originPosY: node.posY,
        moved: false,
        latestPosX: node.posX,
        latestPosY: node.posY,
      };
      if (selectedNodeId !== node.id) {
        onSelectNode(node.id);
      }
    },
    [isSpaceDown, onSelectNode, selectedNodeId, stopCameraAnimation],
  );

  const handleStagePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragSessionRef.current;
      if (drag && drag.pointerId === e.pointerId) {
        const dxScreen = e.clientX - drag.startScreenX;
        const dyScreen = e.clientY - drag.startScreenY;
        if (!drag.moved) {
          if (Math.hypot(dxScreen, dyScreen) < DRAG_THRESHOLD_PX) {
            return;
          }
          drag.moved = true;
          setActiveDragNodeId(drag.nodeId);
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Ignore if capture is unavailable (e.g. synthetic events).
            }
          }
        }
        const zoom = clampZoom(viewportRef.current.zoom);
        const nextX = drag.originPosX + dxScreen / zoom;
        const nextY = drag.originPosY + dyScreen / zoom;
        drag.latestPosX = nextX;
        drag.latestPosY = nextY;

        setDragOverrides((prev) => ({
          ...prev,
          [drag.nodeId]: { posX: nextX, posY: nextY },
        }));
        return;
      }

      const pan = panSessionRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const dx = e.clientX - pan.startScreenX;
        const dy = e.clientY - pan.startScreenY;
        if (!pan.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
          return;
        }
        pan.moved = true;
        applyViewport({
          x: pan.startViewportX + dx,
          y: pan.startViewportY + dy,
          zoom: viewportRef.current.zoom,
        });
      }
    },
    [applyViewport],
  );

  const handleStagePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragSessionRef.current;
      if (drag && drag.pointerId === e.pointerId) {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        dragSessionRef.current = null;
        setActiveDragNodeId(null);

        if (drag.moved) {
          scheduleNodeMoveCommit({
            nodeId: drag.nodeId,
            posX: Math.round(drag.latestPosX * 100) / 100,
            posY: Math.round(drag.latestPosY * 100) / 100,
          });
        }
        return;
      }

      const pan = panSessionRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        const wasClickOnEmpty = !pan.moved && e.button === 0;
        panSessionRef.current = null;
        setIsPanning(false);

        if (wasClickOnEmpty) {
          onSelectNode(null);
        }
      }
    },
    [onSelectNode, scheduleNodeMoveCommit],
  );

  const selectedNode = selectedNodeId ? (nodesById.get(selectedNodeId) ?? null) : null;

  const toolbarScreenPos = useMemo(() => {
    if (!selectedNode) return null;
    const anchor = worldToScreen(
      {
        x: selectedNode.posX + selectedNode.width / 2,
        y: selectedNode.posY,
      },
      viewport,
    );
    return { x: anchor.x, y: anchor.y - 12 };
  }, [selectedNode, viewport]);

  const safeRect = useMemo(
    () =>
      stageSize.width > 0 && stageSize.height > 0 ? resolveSafeRect(stageSize, safeInsets) : null,
    [stageSize, safeInsets],
  );

  const safeCenterStyle = useMemo(() => {
    if (!safeRect) {
      return { left: '50%', top: '50%' };
    }
    return {
      left: `${safeRect.x + safeRect.width / 2}px`,
      top: `${safeRect.y + safeRect.height / 2}px`,
    };
  }, [safeRect]);

  const zoomControlsStyle = useMemo(() => {
    if (!safeRect) {
      return { left: '50%', bottom: '16px' };
    }
    return {
      left: `${safeRect.x + safeRect.width / 2}px`,
      bottom: '16px',
    };
  }, [safeRect]);

  // Keep dot grid visually pleasant across zoom extremes.
  const gridStep = useMemo(() => {
    let step = 28 * viewport.zoom;
    while (step < 14) step *= 2;
    while (step > 56) step /= 2;
    return step;
  }, [viewport.zoom]);

  const stageCursor = isPanning ? 'grabbing' : isSpaceDown ? 'grab' : 'default';

  // Ensure screenToWorld is available for subtle accessibility or future double-click placement.
  const debugWorldOriginHint = useMemo(() => screenToWorld({ x: 0, y: 0 }, viewport), [viewport]);

  const cameraTransition = isAnimatingCamera
    ? `transform ${CAMERA_ANIMATION_MS}ms ${CAMERA_EASING}`
    : 'none';
  const gridTransition = isAnimatingCamera
    ? `background-position ${CAMERA_ANIMATION_MS}ms ${CAMERA_EASING}, background-size ${CAMERA_ANIMATION_MS}ms ${CAMERA_EASING}`
    : 'none';

  return (
    <div
      ref={stageRef}
      data-testid="infinite-canvas-stage"
      data-origin-x={Math.round(debugWorldOriginHint.x)}
      className="studio-canvas-bg relative h-full w-full overflow-hidden touch-none select-none"
      style={{
        cursor: stageCursor,
        backgroundSize: `${gridStep}px ${gridStep}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        transition: gridTransition,
      }}
      onWheel={handleWheel}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onAuxClick={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
    >
      {/* Transformed world layer */}
      <div
        className="absolute left-0 top-0"
        style={{
          transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})`,
          transformOrigin: '0 0',
          transition: cameraTransition,
          willChange: isPanning || activeDragNodeId || isAnimatingCamera ? 'transform' : 'auto',
        }}
      >
        {/* Batch group frames behind edges & nodes */}
        {batchGroups.map((group) => (
          <div
            key={group.batchId}
            className="pointer-events-none absolute rounded-3xl border border-dashed"
            style={{
              left: `${group.x}px`,
              top: `${group.y}px`,
              width: `${group.width}px`,
              height: `${group.height}px`,
              borderColor: 'var(--border-strong)',
              backgroundColor: 'rgba(128, 128, 120, 0.04)',
              zIndex: 0,
            }}
          >
            <span
              className="absolute -top-2.5 left-4 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide"
              style={{
                backgroundColor: 'var(--surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {group.label}
            </span>
          </div>
        ))}

        {/* SVG iteration & upscale lineage connectors */}
        <EdgeLayer edges={edges} nodesById={nodesById} selectedNodeId={selectedNodeId} />

        {/* Card image nodes */}
        {displayNodes.map((node) => (
          <CanvasNodeCard
            key={node.id}
            node={node}
            imageUrl={assetUrls[node.assetId]}
            isSelected={node.id === selectedNodeId}
            isDragging={node.id === activeDragNodeId}
            onPointerDown={handleNodePointerDown}
            onDoubleClick={(target) => onOpenFullscreen(target.id)}
          />
        ))}
      </div>

      {/* Empty canvas guidance centered inside unobstructed safe area */}
      {nodes.length === 0 && !isGenerating && (
        <div
          className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2 p-4"
          style={safeCenterStyle}
        >
          <div
            data-canvas-overlay="true"
            className="pointer-events-auto w-[min(360px,calc(100vw-32px))] rounded-3xl border px-7 py-6 text-center"
            style={{
              backgroundColor: 'var(--surface-elevated)',
              borderColor: 'var(--border-subtle)',
              boxShadow: 'var(--shadow-palette)',
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
              Een rustig leeg atelier
            </h2>
            <p
              className="mt-1.5 text-sm leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              Voeg links eventueel referentiefoto’s toe, kies een gelegenheid en stijl, en genereer
              je eerste kaartje.
            </p>
            {onEmptyAction && (
              <button
                type="button"
                onClick={onEmptyAction}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition-colors"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--text-inverse)',
                }}
              >
                <Sparkles className="h-4 w-4" />
                <span>Eerste kaartje ontwerpen</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Generating indicator centered inside unobstructed safe area */}
      {isGenerating && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
          style={
            nodes.length === 0
              ? safeCenterStyle
              : {
                  left: safeCenterStyle.left,
                  top: `${(safeRect?.y ?? 64) + 28}px`,
                }
          }
        >
          {nodes.length === 0 ? (
            <div
              className="studio-palette flex w-[260px] flex-col items-center gap-3 rounded-3xl px-6 py-8 text-center"
              style={{ color: 'var(--accent-text)' }}
            >
              <div
                className="flex h-12 w-12 items-center justify-center rounded-2xl"
                style={{ backgroundColor: 'var(--accent-soft)' }}
              >
                <Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--accent)' }} />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {generatingCount > 1
                    ? `${generatingCount} varianten worden gegenereerd…`
                    : 'Kaartje wordt gegenereerd…'}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Verschijnt zo direct gecentreerd op het canvas.
                </p>
              </div>
            </div>
          ) : (
            <div
              className="studio-palette flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold"
              style={{ color: 'var(--accent-text)' }}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                {generatingCount > 1
                  ? `${generatingCount} varianten worden gegenereerd…`
                  : 'Kaartje wordt gegenereerd…'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Contextual toolbar positioned in screen space above the selected node */}
      {selectedNode &&
        toolbarScreenPos &&
        !isPanning &&
        !isAnimatingCamera &&
        activeDragNodeId === null && (
          <div
            data-canvas-overlay="true"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <SelectionToolbar
              key={selectedNode.id}
              screenX={toolbarScreenPos.x}
              screenY={toolbarScreenPos.y}
              onIterate={() => onIterateNode(selectedNode.id)}
              onFullscreen={() => onOpenFullscreen(selectedNode.id)}
              onExport={() => onOpenExport(selectedNode.id)}
              onDelete={() => onDeleteNode(selectedNode.id)}
            />
          </div>
        )}

      {/* Floating bottom zoom controls centered inside unobstructed safe area */}
      <div
        data-canvas-overlay="true"
        className="pointer-events-none absolute z-20 -translate-x-1/2"
        style={zoomControlsStyle}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <ZoomControls
          zoom={viewport.zoom}
          onZoomIn={() => zoomAtStageCenter(1.2)}
          onZoomOut={() => zoomAtStageCenter(1 / 1.2)}
          onResetZoom={handleResetZoom}
          onFitContent={handleFitContent}
        />
      </div>
    </div>
  );
}
