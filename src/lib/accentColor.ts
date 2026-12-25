import type { ThemeMode } from '../types/ipc';

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

export const DEFAULT_ACCENT_COLOR = '#2c5e5a';

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'atelier-green', label: 'Ateliergroen', hex: '#2c5e5a' },
  { id: 'terracotta', label: 'Terracotta', hex: '#c85a32' },
  { id: 'indigo', label: 'Indigo', hex: '#3b5998' },
  { id: 'plum', label: 'Pruim', hex: '#6d466b' },
  { id: 'ochre', label: 'Oker', hex: '#b57a1e' },
  { id: 'slate', label: 'Leigrijs', hex: '#4a5568' },
  { id: 'rose', label: 'Bessenrood', hex: '#9f3a52' },
  { id: 'ocean', label: 'Oceaanblauw', hex: '#1d6f8a' },
];

function parseHex(hex: string): [number, number, number] | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  return [r, g, b];
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function toHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((n) => clampByte(n).toString(16).padStart(2, '0')).join('');
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const normalize = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * normalize(r) + 0.7152 * normalize(g) + 0.0722 * normalize(b);
}

const ACCENT_CSS_VARS = [
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--accent-border',
  '--accent-text',
  '--edge-iteration-active',
  '--shadow-node-selected',
  '--text-inverse',
] as const;

/**
 * Applies the user's chosen accent color to `:root` CSS variables, deriving accessible
 * hover, soft, border, text, and selection shadow tokens for both light and dark themes.
 */
export function applyAccentColor(hex: string | null | undefined, theme: ThemeMode): void {
  const root = document.documentElement;
  if (!hex || hex.trim().toLowerCase() === DEFAULT_ACCENT_COLOR.toLowerCase()) {
    // Reset to stylesheet defaults when no custom accent (or default green) is selected.
    for (const v of ACCENT_CSS_VARS) {
      root.style.removeProperty(v);
    }
    return;
  }

  const base = parseHex(hex);
  if (!base) {
    for (const v of ACCENT_CSS_VARS) {
      root.style.removeProperty(v);
    }
    return;
  }

  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [20, 23, 26];

  if (theme === 'dark') {
    const accent = mixRgb(base, white, 0.28);
    const hover = mixRgb(accent, white, 0.16);
    const soft = mixRgb(black, base, 0.28);
    const border = mixRgb(black, accent, 0.45);
    const text = mixRgb(accent, white, 0.32);
    const accentHex = toHex(...accent);
    const inverse = relativeLuminance(accent) > 0.38 ? '#14171a' : '#ffffff';

    root.style.setProperty('--accent', accentHex);
    root.style.setProperty('--accent-hover', toHex(...hover));
    root.style.setProperty('--accent-soft', toHex(...soft));
    root.style.setProperty('--accent-border', toHex(...border));
    root.style.setProperty('--accent-text', toHex(...text));
    root.style.setProperty('--edge-iteration-active', accentHex);
    root.style.setProperty(
      '--shadow-node-selected',
      `0 0 0 2px ${accentHex}, 0 12px 32px rgba(0, 0, 0, 0.55)`,
    );
    root.style.setProperty('--text-inverse', inverse);
  } else {
    const hover = mixRgb(base, black, 0.18);
    const soft = mixRgb(white, base, 0.11);
    const border = mixRgb(white, base, 0.32);
    const text = mixRgb(base, black, 0.2);
    const accentHex = toHex(...base);
    const inverse = relativeLuminance(base) > 0.46 ? '#1f2421' : '#ffffff';

    root.style.setProperty('--accent', accentHex);
    root.style.setProperty('--accent-hover', toHex(...hover));
    root.style.setProperty('--accent-soft', toHex(...soft));
    root.style.setProperty('--accent-border', toHex(...border));
    root.style.setProperty('--accent-text', toHex(...text));
    root.style.setProperty('--edge-iteration-active', accentHex);
    root.style.setProperty(
      '--shadow-node-selected',
      `0 0 0 2px ${accentHex}, 0 10px 28px rgba(${base[0]}, ${base[1]}, ${base[2]}, 0.24)`,
    );
    root.style.setProperty('--text-inverse', inverse);
  }
}
