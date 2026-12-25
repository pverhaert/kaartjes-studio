import { useMemo } from 'react';
import { buildBezierPath } from '../../lib/canvasMath';
import type { CanvasEdge, CanvasNode } from '../../types/ipc';

export interface EdgeLayerProps {
  edges: CanvasEdge[];
  nodesById: Map<string, CanvasNode>;
  selectedNodeId: string | null;
}

export function EdgeLayer({ edges, nodesById, selectedNodeId }: EdgeLayerProps) {
  const renderedEdges = useMemo(() => {
    return edges
      .map((edge) => {
        const source = nodesById.get(edge.sourceNodeId);
        const target = nodesById.get(edge.targetNodeId);
        if (!source || !target) return null;

        const isUpscale = edge.relation === 'upscale';
        const isHighlighted =
          selectedNodeId !== null &&
          (edge.sourceNodeId === selectedNodeId || edge.targetNodeId === selectedNodeId);

        const sourceCenterX = source.posX + source.width / 2;
        const sourceCenterY = source.posY + source.height / 2;
        const targetCenterX = target.posX + target.width / 2;
        const targetCenterY = target.posY + target.height / 2;

        const dx = targetCenterX - sourceCenterX;
        const dy = targetCenterY - sourceCenterY;

        let startX = sourceCenterX;
        let startY = source.posY + source.height;
        let endX = targetCenterX;
        let endY = target.posY;
        let orientation: 'horizontal' | 'vertical' = 'vertical';

        if (isUpscale || Math.abs(dx) > Math.abs(dy) * 1.15) {
          orientation = 'horizontal';
          if (dx >= 0) {
            startX = source.posX + source.width;
            startY = sourceCenterY;
            endX = target.posX;
            endY = targetCenterY;
          } else {
            startX = source.posX;
            startY = sourceCenterY;
            endX = target.posX + target.width;
            endY = targetCenterY;
          }
        } else if (dy < 0) {
          startX = sourceCenterX;
          startY = source.posY;
          endX = targetCenterX;
          endY = target.posY + target.height;
        }

        const d = buildBezierPath({ x: startX, y: startY }, { x: endX, y: endY }, orientation);

        const midX = (startX + endX) / 2;
        const midY = (startY + endY) / 2;

        return {
          id: edge.id,
          d,
          isUpscale,
          isHighlighted,
          midX,
          midY,
          badgeLabel: isUpscale ? target.resolution : null,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [edges, nodesById, selectedNodeId]);

  if (renderedEdges.length === 0) return null;

  return (
    <svg
      className="pointer-events-none absolute left-0 top-0 overflow-visible"
      width="1"
      height="1"
      style={{ overflow: 'visible', zIndex: 1 }}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="ks-arrow-iteration"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--edge-iteration)" />
        </marker>
        <marker
          id="ks-arrow-iteration-active"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--edge-iteration-active)" />
        </marker>
        <marker
          id="ks-arrow-upscale"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--edge-upscale)" />
        </marker>
      </defs>

      {renderedEdges.map((edge) => {
        const strokeColor = edge.isUpscale
          ? 'var(--edge-upscale)'
          : edge.isHighlighted
            ? 'var(--edge-iteration-active)'
            : 'var(--edge-iteration)';
        const markerEnd = edge.isUpscale
          ? 'url(#ks-arrow-upscale)'
          : edge.isHighlighted
            ? 'url(#ks-arrow-iteration-active)'
            : 'url(#ks-arrow-iteration)';

        return (
          <g key={edge.id}>
            <path
              d={edge.d}
              fill="none"
              stroke={strokeColor}
              strokeWidth={edge.isHighlighted ? 2.5 : 1.75}
              strokeDasharray={edge.isUpscale ? '6 5' : undefined}
              strokeLinecap="round"
              opacity={edge.isHighlighted ? 0.95 : 0.7}
              markerEnd={markerEnd}
            />
            {edge.badgeLabel && (
              <g transform={`translate(${edge.midX}, ${edge.midY})`}>
                <rect
                  x="-18"
                  y="-10"
                  width="36"
                  height="20"
                  rx="10"
                  fill="var(--surface)"
                  stroke="var(--edge-upscale)"
                  strokeWidth="1.25"
                />
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fill="var(--edge-upscale)"
                >
                  {edge.badgeLabel}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
