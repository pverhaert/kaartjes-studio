import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TooltipState {
  text: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

const SHOW_DELAY_MS = 280;
const VIEWPORT_PAD = 10;

/**
 * Intercepts native `title` attributes (and `data-tooltip`) across the entire app so ugly
 * white OS tooltips are replaced by crisp, themed floating tooltips.
 */
export function StudioTooltipProvider() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const stashedTitleRef = useRef<string | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const restoreStashedTitle = () => {
      if (activeElRef.current && stashedTitleRef.current !== null) {
        activeElRef.current.setAttribute('title', stashedTitleRef.current);
      }
      activeElRef.current = null;
      stashedTitleRef.current = null;
    };

    const hideTooltip = () => {
      clearTimer();
      restoreStashedTitle();
      setTooltip(null);
    };

    const findTooltipHost = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null;
      const el = target.closest('[title], [data-tooltip]');
      if (!(el instanceof HTMLElement)) return null;
      return el;
    };

    const positionAndShow = (el: HTMLElement, text: string) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const preferBottom = rect.top < 56;
      const placement: 'top' | 'bottom' = preferBottom ? 'bottom' : 'top';
      const rawX = rect.left + rect.width / 2;
      const clampedX = Math.max(
        VIEWPORT_PAD + 80,
        Math.min(window.innerWidth - VIEWPORT_PAD - 80, rawX),
      );
      const y = placement === 'top' ? rect.top - 8 : rect.bottom + 8;

      setTooltip({ text, x: clampedX, y, placement });
    };

    const handleEnterOrFocus = (event: Event) => {
      const el = findTooltipHost(event.target);
      if (!el) return;

      if (activeElRef.current === el) return;

      hideTooltip();

      const explicit = el.getAttribute('data-tooltip');
      const nativeTitle = el.getAttribute('title');
      const text = (explicit ?? nativeTitle ?? '').trim();
      if (!text) return;

      activeElRef.current = el;
      if (nativeTitle !== null) {
        // Temporarily stash native title so the OS white tooltip never pops up.
        stashedTitleRef.current = nativeTitle;
        el.removeAttribute('title');
      }

      timerRef.current = setTimeout(() => {
        if (activeElRef.current === el && document.contains(el)) {
          positionAndShow(el, text);
        }
      }, SHOW_DELAY_MS);
    };

    const handleLeaveOrBlur = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (
        activeElRef.current &&
        (target === activeElRef.current || activeElRef.current.contains(target))
      ) {
        hideTooltip();
      }
    };

    document.addEventListener('pointerover', handleEnterOrFocus, true);
    document.addEventListener('pointerout', handleLeaveOrBlur, true);
    document.addEventListener('focusin', handleEnterOrFocus, true);
    document.addEventListener('focusout', handleLeaveOrBlur, true);
    document.addEventListener('pointerdown', hideTooltip, true);
    document.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('keydown', hideTooltip, true);
    window.addEventListener('blur', hideTooltip);

    return () => {
      hideTooltip();
      document.removeEventListener('pointerover', handleEnterOrFocus, true);
      document.removeEventListener('pointerout', handleLeaveOrBlur, true);
      document.removeEventListener('focusin', handleEnterOrFocus, true);
      document.removeEventListener('focusout', handleLeaveOrBlur, true);
      document.removeEventListener('pointerdown', hideTooltip, true);
      document.removeEventListener('scroll', hideTooltip, true);
      window.removeEventListener('keydown', hideTooltip, true);
      window.removeEventListener('blur', hideTooltip);
    };
  }, []);

  if (!tooltip || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="tooltip"
      className="studio-tooltip pointer-events-none fixed z-[9999] max-w-[260px] rounded-lg px-2.5 py-1.5 text-[11px] font-medium leading-snug shadow-lg"
      style={{
        left: `${tooltip.x}px`,
        top: `${tooltip.y}px`,
        transform: tooltip.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
    >
      {tooltip.text}
    </div>,
    document.body,
  );
}
