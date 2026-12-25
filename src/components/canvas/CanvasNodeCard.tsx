import type React from 'react';
import { Image as ImageIcon, Sparkles } from 'lucide-react';
import type { CanvasNode } from '../../types/ipc';

export interface CanvasNodeCardProps {
  node: CanvasNode;
  imageUrl?: string;
  isSelected: boolean;
  isDragging: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>, node: CanvasNode) => void;
  onDoubleClick: (node: CanvasNode) => void;
}

export function CanvasNodeCard({
  node,
  imageUrl,
  isSelected,
  isDragging,
  onPointerDown,
  onDoubleClick,
}: CanvasNodeCardProps) {
  const isUpscaled = node.nodeKind === 'upscaled';

  return (
    <div
      data-canvas-node-id={node.id}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={`Kaartje ${node.resolution}${node.cardText ? `: ${node.cardText}` : ''}`}
      className="group absolute select-none rounded-2xl transition-shadow"
      style={{
        left: `${node.posX}px`,
        top: `${node.posY}px`,
        width: `${node.width}px`,
        height: `${node.height}px`,
        zIndex: isDragging ? 15 : isSelected ? 10 : 2,
        cursor: isDragging ? 'grabbing' : 'grab',
        boxShadow: isSelected ? 'var(--shadow-node-selected)' : 'var(--shadow-node)',
        backgroundColor: 'var(--surface)',
      }}
      onPointerDown={(e) => onPointerDown(e, node)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick(node);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.stopPropagation();
          onDoubleClick(node);
        }
      }}
    >
      {/* Card image surface (no expensive backdrop-blur per node for 60fps pan/zoom) */}
      <div className="relative h-full w-full overflow-hidden rounded-2xl">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={node.cardText || node.userPrompt || 'Gegenereerd kaartje'}
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : (
          <div
            className="flex h-full w-full flex-col items-center justify-center gap-2"
            style={{
              backgroundColor: 'var(--surface-muted)',
              color: 'var(--text-muted)',
            }}
          >
            <ImageIcon className="h-8 w-8 opacity-60" />
            <span className="text-xs font-medium">Laden…</span>
          </div>
        )}

        {/* Top-left badge: active iteration source */}
        {isSelected && (
          <div
            className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shadow-sm"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--text-inverse)',
            }}
          >
            <Sparkles className="h-3 w-3" />
            <span>Bron voor iteratie</span>
          </div>
        )}

        {/* Top-right resolution / upscale badge */}
        <div
          className="pointer-events-none absolute right-2.5 top-2.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow-sm"
          style={
            isUpscaled
              ? {
                  backgroundColor: 'var(--edge-upscale)',
                  color: '#ffffff',
                }
              : {
                  backgroundColor: 'rgba(20, 24, 22, 0.62)',
                  color: '#ffffff',
                }
          }
        >
          {isUpscaled ? `${node.resolution} HD` : node.resolution}
        </div>
      </div>

      {/* Subtle footer caption on hover or when selected */}
      <div
        className={`pointer-events-none absolute inset-x-0 -bottom-6 flex items-center justify-between gap-2 px-1 text-[11px] transition-opacity ${
          isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
        style={{ color: 'var(--text-secondary)' }}
      >
        <span className="truncate font-medium">
          {node.aspectRatio}
          {node.cardText ? ` · “${node.cardText}”` : ''}
        </span>
      </div>
    </div>
  );
}
