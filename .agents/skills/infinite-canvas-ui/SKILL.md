---
name: infinite-canvas-ui
description: Build and maintain the lightweight infinite canvas for Kaartjes Studio using CSS transforms for pan/zoom, SVG connectors for iteration lineage, grouped variant rows (1–3 images), node selection, and Stitch-inspired floating palettes. Use when designing or implementing canvas interaction, layout, or floating controls.
---

# Infinite Canvas & Floating Palettes

## Architecture Choice

Do **not** install heavy graph libraries (no React Flow, tldraw, or Konva). Build a clean, custom, lightweight infinite canvas using:

- A full-viewport interactive stage with pointer/wheel event handlers.
- A world container transformed via CSS: `transform: translate3d(x, y, 0) scale(z)` (`transform-origin: 0 0`).
- An SVG overlay layer inside the transformed world coordinate space for smooth curved **iteration lineage connectors** linking parent images to child iterations.
- Absolute-positioned card image nodes in world coordinates (persisted in SQLite per project so reopening restores the exact layout).

## Interaction Standards

- **Pan:** Middle-mouse drag, Space + left-drag, or dragging empty canvas space (when pan mode is active).
- **Zoom:** Mouse wheel anchored around the **cursor position** (adjust translation so the point under the cursor stays stationary), plus floating zoom controls (`-`, `%`, `+`, **Passend maken** / fit-to-content).
- **Selection:** Clicking a generated image selects it as the active iteration source (clear visual highlight + badge). Clicking another image switches context cleanly. Multi-generation runs of **2 or 3 variants** appear side-by-side in a logical group with a subtle batch label.
- **Node dragging:** Allow dragging cards to tidy the workspace without accidentally triggering canvas pan (`pointer-events` / `stopPropagation` + pointer capture).
- **Performance:** Use `will-change: transform` sparingly, avoid expensive CSS blur filters on every card node while panning/zooming, and display cached thumbnails where appropriate while keeping full-res files for preview/export.

## Floating Palettes (Stitch-inspired)

Keep the canvas breathing room prominent — floating palettes sit cleanly at the viewport edges with subtle elevation and light atelier styling:

- **Top bar (compact):** Project switcher/title, model status indicator, light/dark toggle, Settings gear.
- **Left floating palette:** Collapsible card controls — upload boxes (`Referentiefoto's`, `In de stijl van`), Format, Occasion, Style (20+ + free choice), separate Card Text field, Variant count (`1`/`2`/`3`), Prompt Enhancer.
- **Right/bottom floating chat palette:** Collapsible chat for clarifying questions, **Direct genereren** button, voice input mic button, and post-generation follow-up prompts targeting the currently selected canvas image.
- **Contextual selection toolbar:** Appears near or above a selected image with quick actions: **Verder itereren**, **Volledig scherm**, **Exporteren / Upscalen**, **Verwijderen** (with confirmation).

## Coordinate Math Hygiene

- Isolate `screenToWorld(point, viewport)` and `worldToScreen(point, viewport)` in a pure TypeScript utility module with unit tests (`vp test`).
- Clamp zoom to sensible bounds (e.g., `0.15` to `3.0`).
- Debounce viewport and node-position persistence writes to SQLite so dragging/zooming stays 60fps.
