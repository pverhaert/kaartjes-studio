---
name: tauri-rust-backend
description: Build and maintain the Tauri v2 Rust backend for Kaartjes Studio, including typed IPC commands, bundled SQLite metadata storage, configurable local data directories, app-scoped encrypted Gemini API key storage, and local image export (WebP/JPG/PNG, resize, compression). Use when editing `src-tauri/` or designing backend commands and storage.
---

# Tauri v2 Rust Backend

## Core Principles

1. **Zero external runtime requirements for end users:** Compile everything into the native Windows `.exe` / `.msi` installer. Always use `rusqlite` with the `bundled` feature so users never install SQLite, Rust, or Node.js.
2. **All sensitive operations stay in Rust:** Keep the Gemini API key, HTTP requests (`reqwest`), local filesystem I/O, and image processing strictly inside the Rust backend. Never expose the raw API key to the WebView.
3. **App-scoped API key storage:** Do **not** use Windows Credential Manager / OS keyring. Store the API key encrypted in the app's own local settings file (app-scoped / portable-friendly). Return only masked metadata to the frontend (e.g., `hasKey: boolean`, `lastFour: string | null`).
4. **Configurable local data directory:** Default to the OS app-data directory, but allow switching the data root in Settings so projects, uploaded reference images, style images, generated cards, and chat history remain portable.

## Suggested Module Layout (`src-tauri/src/`)

- `commands/` — Thin, typed `#[tauri::command]` handlers grouped by domain (`settings`, `projects`, `canvas`, `gemini`, `assets`, `export`).
- `db/` — SQLite connection management, schema migrations, and repositories (projects, canvas nodes/edges, assets, messages, cached models).
- `storage/` — Safe local file path resolution inside the configured data directory, atomic writes, and cleanup guards (never overwrite prior iterations).
- `security/` — Encryption/decryption helper for the app-scoped settings file containing the Gemini API key; redact secrets from all logs and error strings.
- `gemini/` — REST client built with `reqwest` (covered by the `gemini-api-rust` skill).
- `skills_loader/` — Reads runtime card-skill files from `skills/` (bundled as Tauri resources or resolved next to the app).
- `export/` — Image decode/resize/encode (PNG, JPG, WebP with quality/compression factor) using Rust image crates.
- `error.rs` — Unified `AppError` implementing `Serialize` with machine-readable `code` and user-friendly Dutch `message` fields.

## Command & IPC Rules

- Return `Result<T, AppError>` from all async commands.
- Perform blocking SQLite or image-encoding work off the main async executor (e.g., `tokio::task::spawn_blocking` or dedicated DB mutex).
- Validate every file path from the frontend so operations cannot escape the configured data directory (except explicit Save/Open file dialogs triggered by the user).
- Keep `src-tauri/tauri.conf.json` synchronized with `devUrl: "http://localhost:3652"`.
- Restrict Tauri capabilities/permissions to the minimum required plugins (dialog, fs where needed, shell disabled unless explicitly required).

## Verification

- Run `cargo check` and `cargo test` inside `src-tauri/` after Rust changes.
- Verify no raw API key appears in serialized command outputs, logs, or panic messages.
