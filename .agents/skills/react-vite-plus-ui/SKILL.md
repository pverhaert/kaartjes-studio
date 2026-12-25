---
name: react-vite-plus-ui
description: Build and maintain the React, TypeScript, Vite+ (`vp`), Tailwind CSS, and Lucide Icons frontend for Kaartjes Studio. Use when setting up frontend tooling, configuring port 3652, building Dutch UI components, floating panels, light/dark themes, or calling typed Tauri commands.
---

# React + Vite+ UI

## Toolchain (`vite-plus` / `vp`)

This project uses **Vite+** (`vite-plus`, CLI `vp`), which unifies Vite, Vitest, Rolldown, Oxlint, and Oxfmt:

- `vp dev` — Start dev server (must run on port **`3652`**).
- `vp build` — Production build for Tauri bundling.
- `vp test` — Run Vitest unit/component tests.
- `vp check` — Run formatting, linting, and type-checking together.
- Centralize Vite, Vitest, Oxlint, and Oxfmt configuration in `vite.config.ts` (avoid adding redundant ESLint/Prettier/Vitest config files).

Keep `server.port: 3652` and `server.strictPort: true` in `vite.config.ts` so Tauri's `devUrl` (`http://localhost:3652`) always matches.

## Language & Visual Design

- **UI language:** Dutch only (natural, friendly, clear phrasing). Code, component names, types, and test descriptions remain in English.
- **Icons:** Use `lucide-react` consistently across floating toolbars, dropdowns, chat controls, and export panels.
- **Themes:** Support both **light** and **dark** modes, defaulting to a calm light studio/atelier theme (soft neutral canvas background so card colors remain true and easy to judge).
- **Accessibility & usability:** Clear visual hierarchy, generous spacing, visible focus rings, keyboard shortcuts for common actions (Esc to close popovers, Ctrl+Enter to submit prompt, zoom controls), and concise Dutch loading/error feedback.

## Domain UI Constraints

- **Two fixed upload boxes:**
  1. `Referentiefoto's (mensen/dieren)` (multiple images, no required label/name per photo).
  2. `In de stijl van` (optional single style reference image).
- **Dedicated card text field:** Always provide a separate text input for the exact text to appear on the card.
- **Model dropdowns:** Two separate dropdowns (Chat model & Image generation model) with a **Vernieuwen** button and a **Toon alle modellen** toggle.
- **Variation selector:** Clear segmented selector for `1`, `2`, or `3` similar generated images.
- **Voice input:** In-app microphone recording button that sends captured audio bytes to the Rust backend for Gemini transcription (do not rely on browser Web Speech API).
- **No raw secrets:** Never store, cache, or display the full Gemini API key in frontend state or `localStorage`.

## Verification

- Run `vp check` after every meaningful frontend edit.
- Run `vp test` when changing state logic, formatters, or UI helpers.
- Confirm no hardcoded dev ports other than `3652`.
