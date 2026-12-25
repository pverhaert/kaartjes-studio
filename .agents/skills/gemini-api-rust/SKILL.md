---
name: gemini-api-rust
description: Integrate the Gemini REST API from the Kaartjes Studio Rust backend using `reqwest`. Covers live model listing (`GET /v1beta/models`), smart dropdown filtering, chat/clarifying questions, prompt enhancement, audio transcription, image generation with reference photos and strict face preservation, iterative image editing, and optional AI upscaling. Use whenever implementing or debugging Gemini API calls.
---

# Gemini API Integration (Rust)

## Security & HTTP Setup

- Perform **all** Gemini API calls in Rust with `reqwest` using the `x-goog-api-key` header (never append the key to URL query strings where it could leak into logs or error traces).
- Use explicit timeouts, structured error mapping (401 invalid key, 403 billing/permission, 429 rate limit, 5xx transient), and redact the key from all diagnostics.
- Return clear, actionable Dutch messages to the frontend while keeping internal error codes in English.

## 1. Live Model Listing & Filtering

- Endpoint: `GET https://generativelanguage.googleapis.com/v1beta/models` (handle `pageToken` pagination with `pageSize`).
- Cache the fetched list locally in SQLite with a timestamp; expose a **Vernieuwen** button to force refresh.
- Provide smart filtering for the two dropdowns, **plus** a **Toon alle modellen** toggle so newly released models are never hidden:
  - **Chat dropdown:** models supporting `generateContent` (excluding pure embedding, audio-only TTS, or image-only models).
  - **Image dropdown:** models supporting image generation/output based on model metadata/naming (e.g., image / nano-banana style models).

## 2. Image Generation, Editing & AI Upscale

- Check current upstream Gemini API documentation when finalizing payloads in `SPECS.md` / implementation:
  - The modern **Interactions API** (`POST https://generativelanguage.googleapis.com/v1beta/interactions` with header `Api-Revision: 2026-05-20`) supports `response_format` with `{ "type": "image", "aspect_ratio": "...", "image_size": "1K" | "2K" | "4K" }`.
  - Default digital card output targets **`1K`** resolution to keep cost and file size reasonable; expose **`2K` / `4K`** or AI-upscale re-render explicitly in the export panel when requested.
  - When generating **2 or 3 similar images**, execute the requested count safely (respecting rate limits) and return each variant individually so the canvas can display them side-by-side and allow selecting one for further iteration.
- **Reference images & strict face preservation:**
  - Always attach images from the `Referentiefoto's (mensen/dieren)` box alongside the corresponding runtime face/pet skills from `skills/`.
  - Strongly instruct the model to preserve exact facial identity (structure, eyes, nose, mouth, hairline, age, expression) even when applying stylized looks (clay, pen drawing, retro, etc.).
  - When an `In de stijl van` image is attached, attach it separately with the style-reference runtime skill so composition/style is borrowed **without** overriding human faces.
- **Separate card text:** Inject the user's dedicated card text verbatim using the card-text runtime skill so spelling and legibility stay accurate.

## 3. Chat, Clarifying Questions, Prompt Enhancer & Audio

- **Clarifying questions:** Use the selected chat model + runtime skill to ask concise Dutch clarifying questions when key details are missing; always allow the user to click **Direct genereren**.
- **Follow-up prompt:** After generation completes, prompt the user in chat for desired adjustments tied to the selected canvas image(s).
- **Prompt enhancer:** Combine active settings (occasion, style, format, card text, attached reference summary) and the prompt-enhancer runtime skill to produce an improved prompt without erasing user intent or card text.
- **Voice transcription:** Send recorded audio bytes (inline base64 or supported upload) to the selected chat model with a Dutch transcription instruction and return clean text to the prompt input.

## 4. Runtime Skills Composition

- Never hardcode all prompt rules in one giant Rust string. Load modular runtime skills from `skills/` (defined during `SPECS.md` design) and compose them deterministically based on active settings, selected reference boxes, and task mode (`clarify`, `enhance`, `generate`, `iterate`, `upscale`, `transcribe`).
