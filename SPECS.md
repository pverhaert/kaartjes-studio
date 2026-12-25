# SPECS.md — Kaartjes Studio

> **Versie:** 1.0 (vastgestelde specificatie voor implementatie)
> **Status:** Definitief — backend, frontend en runtime-skills bouwen rechtstreeks tegen dit document.
> **Taalconventie:** UI-teksten en projectdocs in het **Nederlands**; broncode, types, Tauri-commands, Rust-modules, databasekolommen en JSON-sleutels in het **Engels**.

---

## Inhoudsopgave

1. [Doel, scope & niet-doelen](#1-doel-scope--niet-doelen)
2. [Architectuur & mappenstructuur](#2-architectuur--mappenstructuur)
3. [Lokale opslag, SQLite-schema & beveiliging van de API-key](#3-lokale-opslag-sqlite-schema--beveiliging-van-de-api-key)
4. [Runtime kaart-skills (`skills/`)](#4-runtime-kaart-skills-skills)
5. [Gemini API-integratie](#5-gemini-api-integratie)
6. [Infinite canvas & zwevende UI/UX-flow](#6-infinite-canvas--zwevende-uiux-flow)
7. [Dropdowns & vrije keuzes](#7-dropdowns--vrije-keuzes)
8. [Export, compressie & AI-upscale](#8-export-compressie--ai-upscale)
9. [Foutafhandeling, kostenbewaking & randgevallen](#9-foutafhandeling-kostenbewaking--randgevallen)
10. [Bouwen, testen & Windows-packaging (`.exe` / `.msi`)](#10-bouwen-testen--windows-packaging-exe--msi)

---

## 1. Doel, scope & niet-doelen

### 1.1 Doel

**Kaartjes Studio** is een Windows-desktopapplicatie waarmee gebruikers gepersonaliseerde digitale en afdrukbare kaartjes ontwerpen, genereren en iteratief verfijnen via hun eigen **Gemini API-key**. De app biedt een rustig, licht oneindig canvas met zwevende paletten (geïnspireerd door `stitch.google.com`), waarin elk kaartje en elke iteratie overzichtelijk bewaard en visueel met elkaar verbonden blijft.

### 1.2 In scope (v1.0)

- **Native Windows-distributie:** `.exe` (NSIS) en `.msi` (WiX) zonder dat de eindgebruiker Rust, Node.js, SQLite of OpenSSL hoeft te installeren.
- **Projectenbeheer:** meerdere projecten met één oneindig canvas per project, aanmaken/hernoemen/dupliceren/archiveren/verwijderen (met bevestiging).
- **App-scoped API-key & instellingen:** versleutelde opslag van de eigen (betalende) Gemini API-key in het eigen instellingenbestand van de app (**niet** in Windows Credential Manager), configureerbare datamap, standaardmodellen en licht/donker thema (standaard rustig licht atelier-thema).
- **Live Gemini-modellen:** ophalen via `GET /v1beta/models` (met paginering & SQLite-cache), slim gefilterd voor Chat en Beeldgeneratie, met knop **Vernieuwen** en schakelaar **Toon alle modellen**.
- **Twee vaste uploadvakken:**
  1. `Referentiefoto's (mensen/dieren)` (meerdere afbeeldingen, geen verplicht label per foto; strikte gezichtsherkenning).
  2. `In de stijl van` (optioneel, één visuele stijlreferentie-afbeelding).
- **Apart tekstveld** voor exacte tekst op het kaartje (`card_text`).
- **Dropdowns & vrije keuzes:**
  - Formaten (9 standaard Gemini beeldformaten + 6 print-aliassen A4/A5/A6 staand en liggend).
  - Gelegenheden (26+ feestdagen en levensgebeurtenissen + `Vrije keuze`).
  - Stijlen (26+ visuele stijlen + `Vrije keuze`).
- **Varianten:** `1`, `2` of `3` soortgelijke afbeeldingen per generatie, gegroepeerd naast elkaar op het canvas.
- **Prompt-verbeteraar (`Verbeter prompt`):** verrijkt de invoer via het geselecteerde Gemini-chatmodel zonder intentie, referentieconstraints of kaarttekst te verliezen.
- **Spraakinvoer:** microfoonopname in de app, verzonden naar de Rust-backend voor transcriptie via het geselecteerde Gemini-chatmodel (geen browser Web Speech API).
- **Chat- en iteratieflow:** korte verhelderende Nederlandse vragen vóór generatie, knop **Direct genereren** om over te slaan, opvolgvraag na generatie, en itereren vanaf een op het canvas geselecteerde afbeelding met visuele SVG-verbindingslijn.
- **Eigen lichtgewicht infinite canvas:** CSS transforms + SVG-curves, zonder zware externe canvas-dependency (geen React Flow, tldraw of Konva).
- **Export & optionele AI-upscale:** WebP, JPG of PNG, kwaliteits-/compressieschuif, afmetingen (presets + eigen B/H), standaard `1K`, optionele AI-upscale naar `2K` of `4K` via het geselecteerde Gemini-beeldmodel.
- **Modulaire runtime kaart-skills** in `skills/` (strikt gescheiden van `.agents/skills/`).

### 1.3 Niet-doelen (buiten scope v1.0)

- Geen cloud-sync, gebruikersaccounts, login of eigen backend-server.
- Geen ingebouwde webshop, drukkerij-bestelintegratie of e-mail-/WhatsApp-verzending vanuit de app.
- Geen vector-editor voor handmatig tekenen, lagen/maskers of Photoshop-achtige bewerkingen.
- Geen samenwerking in real time tussen meerdere gebruikers.
- Geen lokaal geïnstalleerde AI-modellen (alle generatie loopt via Gemini API).
- Geen macOS/Linux-builds in v1.0 (architectuur blijft wel zo portable mogelijk).
- Geen directe Gemini API-aanroepen vanuit de React WebView.

---

## 2. Architectuur & mappenstructuur

### 2.1 Hoog-over architectuur

```mermaid
flowchart LR
    subgraph UI["Frontend (React + TS + Vite+ :3652)"]
        Canvas["Infinite Canvas\n(CSS transform + SVG)"]
        Left["Linker palet\n(Uploads, instellingen, kaarttekst)"]
        Chat["Chatpalet\n(Vragen, spraak, iteratie)"]
        ExportUI["Export / Upscale dialoog"]
        SettingsUI["Instellingen & modellen"]
    end

    subgraph IPC["Tauri v2 IPC"]
        Cmds["Typed commands\nResult<T, AppError>"]
        Events["Events\n(batch voortgang)"]
    end

    subgraph Rust["Rust Backend (src-tauri/)"]
        Sec["security/\n(app-scoped AES-256-GCM)"]
        DB["db/\n(rusqlite bundled)"]
        Store["storage/\n(projectbestanden & thumbs)"]
        Skills["skills_loader/\n(skills/*.json & *.md)"]
        Gemini["gemini/\n(reqwest + rustls-tls)"]
        Img["export/\n(image crate + WebP/JPG/PNG)"]
    end

    API["Gemini REST API\n(v1beta/models,\nv1beta/interactions,\ngenerateContent)"]

    UI <--> IPC <--> Rust
    Gemini -->|"x-goog-api-key header"| API
    Skills --> Gemini
    DB <--> Store
```

### 2.2 Vaste repository-structuur

```text
kaartjes/
├── AGENTS.md                        # Bindende ontwikkelregels (NL)
├── README.md                        # Projectoverzicht (NL)
├── SPECS.md                         # Dit specificatiedocument (NL)
├── package.json                     # Vite+ scripts (vp dev/build/test/check)
├── vite.config.ts                   # Vite+, poort 3652, React, Tailwind v4, Vitest
├── tsconfig.json
├── index.html
├── skills/                          # Runtime kaart-skills (gebundeld als Tauri resource)
│   ├── README.md
│   ├── manifest.json
│   ├── occasions.json
│   ├── styles.json
│   ├── card-text.md
│   ├── composition-format.md
│   ├── references/
│   │   ├── person-face-preservation.md
│   │   ├── pet-preservation.md
│   │   └── style-reference.md
│   └── workflows/
│       ├── clarifying-questions.md
│       ├── prompt-enhancer.md
│       ├── follow-up-iterate.md
│       ├── ai-upscale.md
│       └── transcribe-audio.md
├── .agents/skills/                  # Coding-agent skills (EN, NIET gebundeld)
├── src/                             # React + TypeScript frontend
│   ├── main.tsx
│   ├── App.tsx
│   ├── index.css                    # Tailwind v4 + licht/donker atelier tokens
│   ├── lib/
│   │   ├── ipc.ts                   # Getypeerde invoke() wrappers voor alle commands
│   │   ├── types.ts                 # Gedeelde TypeScript-interfaces (synchroon met Rust)
│   │   ├── canvasMath.ts            # Pure functies: screenToWorld, worldToScreen, clampZoom
│   │   ├── canvasMath.test.ts       # Vitest tests
│   │   ├── formats.ts               # Formaatpresets & print-aliassen
│   │   └── audioRecorder.ts         # MediaRecorder → WAV/WebM/OGG bytes voor IPC
│   ├── state/
│   │   └── studioStore.ts           # Centrale app-state (project, canvas, selectie, instellingen)
│   └── components/
│       ├── TopBar.tsx
│       ├── ProjectSwitcherModal.tsx
│       ├── LeftControlsPalette.tsx
│       ├── ReferenceUploadBox.tsx
│       ├── StyleUploadBox.tsx
│       ├── InfiniteCanvas.tsx
│       ├── CanvasCardNode.tsx
│       ├── CanvasConnectors.tsx
│       ├── SelectionToolbar.tsx
│       ├── ZoomControls.tsx
│       ├── ChatPalette.tsx
│       ├── ExportModal.tsx
│       ├── FullscreenPreviewModal.tsx
│       └── SettingsModal.tsx
└── src-tauri/
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json              # productName, identifier, devUrl :3652, resources
    ├── capabilities/default.json    # core:default, dialog:default
    ├── icons/
    └── src/
        ├── main.rs
        ├── lib.rs                   # State init, plugins & invoke_handler registratie
        ├── error.rs                 # AppError (Serialize: { code, message, retryable })
        ├── models.rs                # Gedeelde Serde structs (camelCase op JSON-wire)
        ├── security/mod.rs          # App-scoped AES-256-GCM sleutelbeheer & log-redactie
        ├── storage/mod.rs           # Datamap-beheer, padvalidatie, atomaire writes, thumbs
        ├── db/
        │   ├── mod.rs               # Connectie-mutex, migraties, PRAGMA foreign_keys = ON
        │   └── queries.rs           # Repositories voor alle tabellen
        ├── skills_loader/mod.rs     # Inladen en deterministisch samenstellen van skills/
        ├── gemini/
        │   ├── mod.rs               # reqwest client, errors, redactie
        │   ├── models_api.rs        # GET /v1beta/models + paginering + slim filter
        │   ├── chat_api.rs          # Verhelderende vragen, prompt enhancer, transcriptie
        │   └── image_api.rs         # Interactions API + generateContent fallback + upscale
        ├── export/mod.rs            # Decode, resize (Lanczos3), WebP/JPG/PNG encode
        └── commands/
            ├── mod.rs
            ├── settings.rs
            ├── projects.rs
            ├── canvas.rs
            ├── assets.rs
            ├── gemini.rs
            └── export.rs
```

### 2.3 Serde & IPC-conventie

- Alle Rust structs die naar/van de frontend reizen gebruiken `#[serde(rename_all = "camelCase")]`.
- Alle Tauri commands retourneren `Result<T, AppError>`.
- Blokkerend werk (SQLite, filesystem I/O, `image`-encoding) loopt via `tokio::task::spawn_blocking`.
- Alle IPC-parameters in TypeScript worden aangeroepen met `camelCase` sleutels (standaard Tauri v2 gedrag voor Rust `snake_case` argumentnamen).
- De ruwe Gemini API-key verlaat **nooit** de Rust-backend.

### 2.4 Uniform foutobject (`AppError`)

```rust
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,       // Engelse machine-readable foutcode (zie §9.1)
    pub message: String,    // Begrijpelijke Nederlandse foutmelding voor de UI
    pub retryable: bool,    // True als een nieuwe poging zinvol is (bijv. 429/5xx/timeout)
}
```

```ts
export interface AppError {
  code: string;
  message: string;
  retryable: boolean;
}
```

### 2.5 Exact IPC-commandcontract

| Domein                           | IPC commandnaam             | JS-parameters                                                                                     | Returnwaarde (`T`)                  | Doel                                                                                                                                                                                                                   |
| -------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settings**                     | `get_settings`              | `{}`                                                                                              | `PublicSettings`                    | Publieke instellingen (gemaskeerde API-key status).                                                                                                                                                                    |
|                                  | `save_api_key`              | `{ apiKey: string }`                                                                              | `PublicSettings`                    | Valideert basisvorm, versleutelt & slaat app-scoped op.                                                                                                                                                                |
|                                  | `clear_api_key`             | `{}`                                                                                              | `PublicSettings`                    | Verwijdert opgeslagen API-key uit settingsbestand.                                                                                                                                                                     |
|                                  | `update_settings`           | `{ input: UpdateSettingsInput }`                                                                  | `PublicSettings`                    | Werkt thema, standaardmodellen of standaard resolutie bij.                                                                                                                                                             |
|                                  | `set_data_directory`        | `{ path: string, migrateExisting: boolean }`                                                      | `PublicSettings`                    | Wijzigt datamap (optioneel kopiëren van bestaande data).                                                                                                                                                               |
|                                  | `reset_data_directory`      | `{}`                                                                                              | `PublicSettings`                    | Zet datamap terug naar standaard OS app-data map.                                                                                                                                                                      |
| **Modellen / Catalogus**         | `get_catalog`               | `{}`                                                                                              | `StudioCatalog`                     | Retourneert geladen `occasions`, `styles`, `formats` en `skillsVersion`.                                                                                                                                               |
| **Projects**                     | `list_projects`             | `{ includeArchived?: boolean }`                                                                   | `ProjectSummary[]`                  | Lijst van projecten, nieuwst gewijzigd eerst.                                                                                                                                                                          |
|                                  | `create_project`            | `{ input: CreateProjectInput }`                                                                   | `ProjectDetail`                     | Maakt nieuw project met leeg canvas & standaard instellingen.                                                                                                                                                          |
|                                  | `get_project_detail`        | `{ projectId: string }`                                                                           | `ProjectDetail`                     | Laadt project + nodes + edges + assets + chatberichten.                                                                                                                                                                |
|                                  | `update_project`            | `{ input: UpdateProjectInput }`                                                                   | `ProjectSummary`                    | Hernoemt project, past beschrijving, archiefstatus of ontwerpinstellingen aan.                                                                                                                                         |
|                                  | `duplicate_project`         | `{ projectId: string, newTitle: string }`                                                         | `ProjectDetail`                     | Dupliceert projectmetadata, canvaslayout en kopieert lokale bestanden.                                                                                                                                                 |
|                                  | `delete_project`            | `{ projectId: string }`                                                                           | `void`                              | Verwijdert project, DB-records en projectmap op schijf.                                                                                                                                                                |
| **Canvas**                       | `save_canvas_viewport`      | `{ projectId: string, viewport: Viewport }`                                                       | `void`                              | Bewaart pan (`x`, `y`) en `zoom` (gedebounced vanuit frontend).                                                                                                                                                        |
|                                  | `move_canvas_nodes`         | `{ projectId: string, positions: NodePositionUpdate[] }`                                          | `void`                              | Batched update van node `posX`/`posY` na slepen.                                                                                                                                                                       |
|                                  | `delete_canvas_node`        | `{ projectId: string, nodeId: string }`                                                           | `DeleteNodeResult`                  | Verwijdert node (met optionele opschoning wees-edges; child-nodes blijven bestaan met `parent_node_id = NULL` of gemarkeerde herkomst).                                                                                |
| **Assets**                       | `add_reference_assets`      | `{ projectId: string, kind: AssetKind, filePaths: string[] }`                                     | `ProjectAsset[]`                    | Importeert bestanden in projectmap (`references/` of `style_ref/`), maakt thumb (`thumbs/`). Voor `style_ref` wordt actieve stijlreferentie vervangen (oud bestand blijft bij eerdere batches bewaard tot opschoning). |
|                                  | `add_reference_asset_bytes` | `{ projectId: string, kind: AssetKind, fileName: string, mimeType: string, bytesBase64: string }` | `ProjectAsset`                      | Drag-and-drop / paste import vanaf WebView zonder lokaal pad.                                                                                                                                                          |
|                                  | `remove_project_asset`      | `{ projectId: string, assetId: string }`                                                          | `void`                              | Deactiveert/verwijdert een upload uit de actieve uploadvakken (bestaande gegenereerde nodes blijven intact).                                                                                                           |
|                                  | `get_asset_data_url`        | `{ assetId: string, variant: "thumb" \| "full" }`                                                 | `AssetDataUrl`                      | Leest veilige lokale thumbnail of volledige afbeelding als data-URL (geen raw `file://` blootstelling).                                                                                                                |
| **Gemini Modellen**              | `list_gemini_models`        | `{ forceRefresh?: boolean }`                                                                      | `GeminiModelList`                   | Haalt modellen uit SQLite-cache of live via `GET /v1beta/models` (paginering + smart classification).                                                                                                                  |
| **Gemini Chat / Prompt / Audio** | `send_chat_message`         | `{ input: SendChatInput }`                                                                        | `ChatTurnResult`                    | Verwerkt gebruikersbericht: vraagt verhelderende vragen (via `clarifying-questions` skill) of antwoordt in iteratiecontext.                                                                                            |
|                                  | `enhance_prompt`            | `{ input: EnhancePromptInput }`                                                                   | `EnhancePromptResult`               | Verrijkt prompt via geselecteerd chatmodel (`prompt-enhancer` skill).                                                                                                                                                  |
|                                  | `transcribe_audio`          | `{ input: TranscribeAudioInput }`                                                                 | `TranscribeAudioResult`             | Stuurt opgenomen audiobytes naar geselecteerd chatmodel (`transcribe-audio` skill).                                                                                                                                    |
| **Gemini Beeldgeneratie**        | `generate_card_batch`       | `{ input: GenerateBatchInput }`                                                                   | `GenerateBatchResult`               | Genereert `1`, `2` of `3` varianten via geselecteerd beeldmodel (met event-updates per variant).                                                                                                                       |
|                                  | `upscale_canvas_node`       | `{ input: UpscaleNodeInput }`                                                                     | `UpscaleNodeResult`                 | AI-upscale van bestaande node naar `2K` of `4K` via geselecteerd beeldmodel; maakt nieuwe node + SVG-edge (`relation = "upscale"`).                                                                                    |
| **Export**                       | `export_canvas_node`        | `{ input: ExportNodeInput }`                                                                      | `ExportNodeResult`                  | Decodeert, schaalt (Lanczos3) en codeert naar WebP, JPG of PNG met compressiefactor naar gekozen doelpad.                                                                                                              |
|                                  | `get_image_dimensions`      | `{ assetId: string }`                                                                             | `{ width: number, height: number }` | Haalt werkelijke pixeldimensies op voor exportpreview.                                                                                                                                                                 |

### 2.6 Tauri Events (backend → frontend)

| Eventnaam               | Payload                                                                         | Wanneer                                                                       |
| ----------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `generation://progress` | `{ projectId, batchId, status, completedCount, totalCount, latestNode, error }` | Na elke gestarte, voltooide of mislukte variant binnen `generate_card_batch`. |
| `upscale://progress`    | `{ projectId, sourceNodeId, status, message }`                                  | Tijdens AI-upscale (`preparing`, `calling_api`, `saving`, `done`, `error`).   |

### 2.7 Gedeelde TypeScript / Rust types (kern)

```ts
export type ThemeMode = 'light' | 'dark';
export type ImageResolution = '1K' | '2K' | '4K';
export type AssetKind = 'reference' | 'style_ref' | 'generated' | 'upscaled';
export type ExportFormat = 'webp' | 'jpg' | 'png';
export type EdgeRelation = 'iteration' | 'upscale';
export type ChatRole = 'user' | 'assistant' | 'system';
export type ChatMode = 'clarify' | 'follow_up' | 'note';

export interface PublicSettings {
  hasApiKey: boolean;
  apiKeyLastFour: string | null;
  dataDirectory: string;
  isDefaultDataDirectory: boolean;
  theme: ThemeMode;
  defaultChatModel: string | null;
  defaultImageModel: string | null;
  defaultResolution: ImageResolution;
  modelsLastFetchedAt: string | null;
  showAllModelsDefault: boolean;
}

export interface UpdateSettingsInput {
  theme?: ThemeMode;
  defaultChatModel?: string | null;
  defaultImageModel?: string | null;
  defaultResolution?: ImageResolution;
  showAllModelsDefault?: boolean;
}

export interface CardDesignSettings {
  formatId: string; // bijv. "3:4" of print-alias "a5_portrait"
  occasionId: string; // bijv. "verjaardag" of "custom"
  customOccasion: string; // alleen gebruikt als occasionId === "custom"
  styleId: string; // bijv. "aquarel" of "custom"
  customStyle: string; // alleen gebruikt als styleId === "custom"
  cardText: string; // exacte tekst voor op het kaartje
  variantCount: 1 | 2 | 3;
  resolution: ImageResolution; // standaard "1K"
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number; // clamped 0.15 .. 3.0
}

export interface CreateProjectInput {
  title: string;
  description?: string;
  designSettings?: Partial<CardDesignSettings>;
}

export interface UpdateProjectInput {
  projectId: string;
  title?: string;
  description?: string;
  archived?: boolean;
  designSettings?: CardDesignSettings;
}

export interface ProjectSummary {
  id: string;
  title: string;
  description: string;
  archived: boolean;
  nodeCount: number;
  coverAssetId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAsset {
  id: string;
  projectId: string;
  kind: AssetKind;
  originalName: string;
  mimeType: string;
  width: number;
  height: number;
  fileSizeBytes: number;
  isActive: boolean; // true als zichtbaar in uploadvak
  createdAt: string;
}

export interface CanvasNode {
  id: string;
  projectId: string;
  batchId: string | null;
  variantIndex: number; // 0, 1 of 2
  assetId: string;
  parentNodeId: string | null;
  nodeKind: 'generated' | 'upscaled';
  posX: number;
  posY: number;
  width: number; // logische kaartbreedte op canvas (px)
  height: number; // logische kaarthoogte op canvas (px)
  promptUsed: string;
  userPrompt: string;
  cardText: string;
  formatId: string;
  aspectRatio: string; // Gemini ratio zoals "3:4"
  resolution: ImageResolution;
  occasionId: string;
  styleId: string;
  modelName: string;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  createdAt: string;
}

export interface CanvasEdge {
  id: string;
  projectId: string;
  sourceNodeId: string;
  targetNodeId: string;
  relation: EdgeRelation;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  role: ChatRole;
  mode: ChatMode;
  content: string;
  targetNodeId: string | null;
  batchId: string | null;
  suggestedPrompt: string | null;
  readyToGenerate: boolean;
  createdAt: string;
}

export interface ProjectDetail {
  project: ProjectSummary;
  designSettings: CardDesignSettings;
  viewport: Viewport;
  assets: ProjectAsset[];
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  messages: ChatMessage[];
}

export interface GeminiModelInfo {
  id: string; // bijv. "models/gemini-2.5-flash"
  displayName: string;
  description: string;
  supportedActions: string[]; // uit supportedGenerationMethods / actions
  isRecommendedChat: boolean;
  isRecommendedImage: boolean;
  prefersInteractionsApi: boolean;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
}

export interface GeminiModelList {
  models: GeminiModelInfo[];
  fetchedAt: string;
  fromCache: boolean;
}

export interface GenerateBatchInput {
  projectId: string;
  modelId: string;
  userPrompt: string;
  designSettings: CardDesignSettings;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  parentNodeId: string | null; // null = nieuwe generatie, gezet = iteratie
  skipClarification: boolean;
  anchorWorldX?: number; // optioneel voor plaatsing op canvas
  anchorWorldY?: number;
}

export interface GenerateBatchResult {
  batchId: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  failedVariants: { variantIndex: number; error: AppError }[];
  followUpMessage: ChatMessage;
}

export interface SendChatInput {
  projectId: string;
  modelId: string;
  userMessage: string;
  designSettings: CardDesignSettings;
  referenceAssetIds: string[];
  styleAssetId: string | null;
  selectedNodeId: string | null;
}

export interface ChatTurnResult {
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}

export interface EnhancePromptInput {
  projectId: string;
  modelId: string;
  userPrompt: string;
  designSettings: CardDesignSettings;
  referenceCount: number;
  hasStyleReference: boolean;
  selectedNodeId: string | null;
}

export interface EnhancePromptResult {
  enhancedPrompt: string;
}

export interface TranscribeAudioInput {
  projectId: string;
  modelId: string;
  mimeType: string; // bijv. "audio/webm", "audio/wav", "audio/ogg"
  audioBase64: string; // max 10 MB gedecodeerd
}

export interface TranscribeAudioResult {
  transcript: string;
}

export interface UpscaleNodeInput {
  projectId: string;
  sourceNodeId: string;
  modelId: string;
  targetSize: '2K' | '4K';
  preserveCardText: boolean;
}

export interface UpscaleNodeResult {
  node: CanvasNode;
  edge: CanvasEdge;
}

export interface ExportNodeInput {
  projectId: string;
  nodeId: string;
  targetPath: string; // via native Save File Dialog gekozen
  format: ExportFormat;
  quality: number; // 1..100 (voor webp/jpg; genegeerd voor png)
  targetWidth: number; // 64..8192
  targetHeight: number; // 64..8192
  jpgBackgroundHex?: string; // standaard "#FFFFFF" voor transparantie
}

export interface FormatPreset {
  id: string; // bijv. "3:4" of "a5_portrait"
  label: string; // Nederlandse weergavenaam
  group: 'digital' | 'print';
  aspectRatio: string; // Gemini ratio zoals "3:4"
  recommendedWidth: number;
  recommendedHeight: number;
}

export interface OccasionItem {
  id: string;
  label: string;
  group: 'feestdagen' | 'levensgebeurtenissen' | 'vrij';
  mood: string;
  symbols: string[];
  promptInstructions: string;
  avoid: string[];
}

export interface StyleItem {
  id: string;
  label: string;
  group: string;
  promptInstructions: string;
  faceAdaptation: string;
  lightingTexture: string;
  avoid: string[];
}

export interface StudioCatalog {
  skillsVersion: string;
  formats: FormatPreset[];
  occasions: OccasionItem[];
  styles: StyleItem[];
}

export interface NodePositionUpdate {
  nodeId: string;
  posX: number;
  posY: number;
}

export interface DeleteNodeResult {
  deletedNodeId: string;
  removedEdgeIds: string[];
}

export interface AssetDataUrl {
  assetId: string;
  variant: 'thumb' | 'full';
  mimeType: string;
  dataUrl: string;
  width: number;
  height: number;
}

export interface GenerationProgressEvent {
  projectId: string;
  batchId: string;
  status: 'started' | 'variant_completed' | 'variant_failed' | 'completed';
  completedCount: number;
  totalCount: number;
  latestNode: CanvasNode | null;
  error: AppError | null;
}

export interface UpscaleProgressEvent {
  projectId: string;
  sourceNodeId: string;
  status: 'preparing' | 'calling_api' | 'saving' | 'done' | 'error';
  message: string;
}

export interface ExportNodeResult {
  savedPath: string;
  format: ExportFormat;
  width: number;
  height: number;
  fileSizeBytes: number;
}
```

---

## 3. Lokale opslag, SQLite-schema & beveiliging van de API-key

### 3.1 App-scoped configuratie vs. configureerbare datamap

Er zijn twee gescheiden locaties:

1. **Vaste app-configuratiemap** (`dirs::config_dir()` / Tauri `app_config_dir()` → op Windows `%APPDATA%\nl.kaartjesstudio.app\`):
   - Bevat **uitsluitend** `app_settings.json` (met de versleutelde API-key en de verwijzing naar `dataDirectory`).
   - Zo weet de app bij opstarten altijd waar de (eventueel verplaatste / portable) datamap staat.
   - **Nooit** Windows Credential Manager / OS keyring gebruiken.
2. **Configureerbare datamap** (standaard `app_data_dir()` → op Windows `%LOCALAPPDATA%\nl.kaartjesstudio.app\data\`, aanpasbaar in Instellingen naar bijv. een eigen map of portable schijf):

```text
<data_directory>/
├── kaartjes.db                      # SQLite database (WAL mode, rusqlite bundled)
├── kaartjes.db-wal
├── kaartjes.db-shm
└── projects/
    └── <project_id>/                # UUID v4
        ├── references/              # Originele uploadvak-1 foto's (<asset_id>.<ext>)
        ├── style_ref/               # Originele uploadvak-2 stijlreferentie (<asset_id>.<ext>)
        ├── generated/               # Gegenereerde afbeeldingen (<asset_id>.png/.jpg)
        ├── upscaled/                # AI-geupscalede afbeeldingen (<asset_id>.png/.jpg)
        └── thumbs/                  # Gecachete WebP thumbnails, max 512px (<asset_id>.webp)
```

### 3.2 Beveiliging van de Gemini API-key (app-scoped encryptie)

- **Bestand:** `app_settings.json` in `app_config_dir()`.
- **Structuur van `app_settings.json`:**
  ```json
  {
    "version": 1,
    "dataDirectory": null,
    "theme": "light",
    "defaultChatModel": null,
    "defaultImageModel": null,
    "defaultResolution": "1K",
    "showAllModelsDefault": false,
    "apiKeyCipher": {
      "algorithm": "AES-256-GCM",
      "nonceB64": "...",
      "ciphertextB64": "...",
      "saltB64": "...",
      "lastFour": "AB12"
    }
  }
  ```
- **Sleutelafleiding & encryptie:**
  - Gebruik **AES-256-GCM** (`aes-gcm` crate) met een willekeurige 12-byte nonce (`rand::rngs::OsRng`) per keer dat de sleutel wordt opgeslagen.
  - De 256-bit encryptiesleutel wordt afgeleid met **SHA-256 / HKDF** uit een app-eigen geheime seed (`saltB64` in `app_settings.json` + een lokaal gegenereerd 32-byte keyfile `app_secret.key` in dezelfde `app_config_dir()` met zo strikt mogelijke bestandsrechten, of bij portable modus gebonden aan de app-installatie).
  - **Belangrijk:** bewaar nooit de platte sleutel in SQLite, `localStorage`, logs, console-output of panics. `app_settings.json` wordt **atomair** geschreven (tijdelijk bestand → `fs::rename`).
- **Redactieregels:**
  - De Rust `Debug`/`Display`-implementatie van het geheime sleuteltype (`SecretApiKey`) maskeert de waarde altijd als `SecretApiKey(***lastFour)`.
  - Alle foutmeldingen en logs van `reqwest` passeren een `redact_secret()`-helper die elke voorkomende instantie van de API-key vervangt door `[REDACTED]`.
  - De API-key wordt uitsluitend in de HTTP-header `x-goog-api-key` verzonden (nooit als `?key=` queryparameter).
- **Frontend-regel:** de frontend ontvangt alleen `hasApiKey: boolean` en `apiKeyLastFour: string | null`. Het invoerveld voor de API-key is een `type="password"` veld dat direct na opslaan weer wordt leeggemaakt in React-state.

### 3.3 Padvalidatie & behoud van data

- Elk pad dat voor interne opslag wordt opgebouwd gaat via `storage::resolve_project_path(data_dir, project_id, subdir, filename)` dat:
  - controleert op geldige UUID/bestandsnaam (geen `..`, `/`, `\`, null-bytes),
  - canonieke basispad-check uitvoert (`starts_with(&canonical_data_dir)`).
- Alleen `export_canvas_node` en `add_reference_assets` mogen buiten de datamap lezen/schrijven — uitsluitend voor het specifieke pad dat de gebruiker via de native Tauri `dialog` kiest.
- **Nooit overschrijven:** elke generatie en elke upscale krijgt een nieuw `asset_id` en nieuw `node_id`. Bestaande afbeeldingen en chatgeschiedenis worden alleen verwijderd na expliciete gebruikersactie met bevestiging.

### 3.4 Exact SQLite-schema (`kaartjes.db`)

Bij elke opstart zet Rust `PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` en draait idempotente schema-migraties via `schema_migrations`.

```sql
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    design_settings_json TEXT NOT NULL,
    viewport_x REAL NOT NULL DEFAULT 0,
    viewport_y REAL NOT NULL DEFAULT 0,
    viewport_zoom REAL NOT NULL DEFAULT 1.0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('reference', 'style_ref', 'generated', 'upscaled')),
    original_name TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    thumb_relative_path TEXT,
    mime_type TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_project_kind ON assets(project_id, kind);

CREATE TABLE IF NOT EXISTS canvas_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    batch_id TEXT,
    variant_index INTEGER NOT NULL DEFAULT 0,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    parent_node_id TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
    node_kind TEXT NOT NULL CHECK (node_kind IN ('generated', 'upscaled')),
    pos_x REAL NOT NULL,
    pos_y REAL NOT NULL,
    width REAL NOT NULL,
    height REAL NOT NULL,
    prompt_used TEXT NOT NULL,
    user_prompt TEXT NOT NULL,
    card_text TEXT NOT NULL DEFAULT '',
    format_id TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL,
    resolution TEXT NOT NULL CHECK (resolution IN ('1K', '2K', '4K')),
    occasion_id TEXT NOT NULL,
    style_id TEXT NOT NULL,
    model_name TEXT NOT NULL,
    reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
    style_asset_id TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nodes_project ON canvas_nodes(project_id);
CREATE INDEX IF NOT EXISTS idx_nodes_batch ON canvas_nodes(batch_id);

CREATE TABLE IF NOT EXISTS canvas_edges (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
    target_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
    relation TEXT NOT NULL CHECK (relation IN ('iteration', 'upscale')),
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_edges_project ON canvas_edges(project_id);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    mode TEXT NOT NULL CHECK (mode IN ('clarify', 'follow_up', 'note')),
    content TEXT NOT NULL,
    target_node_id TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
    batch_id TEXT,
    suggested_prompt TEXT,
    ready_to_generate INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_project ON chat_messages(project_id, created_at);

CREATE TABLE IF NOT EXISTS cached_models (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    supported_actions_json TEXT NOT NULL DEFAULT '[]',
    is_recommended_chat INTEGER NOT NULL DEFAULT 0,
    is_recommended_image INTEGER NOT NULL DEFAULT 0,
    prefers_interactions_api INTEGER NOT NULL DEFAULT 0,
    input_token_limit INTEGER,
    output_token_limit INTEGER,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
```

- `app_meta` bewaart o.a. `models_last_fetched_at` (ISO-8601 UTC string) en `last_opened_project_id`.
- `design_settings_json` in `projects` bevat een geserialiseerde `CardDesignSettings`.

---

## 4. Runtime kaart-skills (`skills/`)

### 4.1 Strikte scheiding

- **`skills/`** = **runtime kaart-skills** in het Nederlands die de **app zelf** inlaadt en als Tauri-resource meebundelt (`"resources": { "../skills/": "skills/" }`).
- **`.agents/skills/`** = universele coding-agent skills in het Engels; worden **nooit** gebundeld of door de app gelezen.

### 4.2 Exacte bestandsindeling van `skills/`

| Bestand                                         | Type     | Verantwoordelijkheid                                                                                                              |
| ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `skills/manifest.json`                          | JSON     | Centrale catalogus met versie, ID's, bestandspaden, categorieën, standaard actieve vlaggen en samenstellingsvolgorde (`order`).   |
| `skills/occasions.json`                         | JSON     | 30 gelegenheden (11 `feestdagen`, 18 `levensgebeurtenissen` en 1 `vrij`/`custom`).                                                |
| `skills/styles.json`                            | JSON     | 28 stijlen (27 visuele stijlen incl. `neon_cyberpunk` + `custom`) mét `face_adaptation`, `lighting_texture` en `avoid` per stijl. |
| `skills/references/person-face-preservation.md` | Markdown | Strikte instructies voor menselijke gezichtsherkenning en identiteitsbehoud (ook bij sterk gestileerde stijlen).                  |
| `skills/references/pet-preservation.md`         | Markdown | Behoud van herkenbare kenmerken van huisdieren (ras, vachtpatroon, kleur, bouw, ogen).                                            |
| `skills/references/style-reference.md`          | Markdown | Stijl-, kleur-, medium- en compositieoverdracht van uploadvak 2 (`In de stijl van`) **zonder** gezichten te vervormen.            |
| `skills/card-text.md`                           | Markdown | Exacte, foutloze weergave, leesbaarheid, contrast en typografische plaatsing van het aparte veld `card_text`.                     |
| `skills/composition-format.md`                  | Markdown | Kadering, veilige snij-/leesmarges, brandpunt en aanpassing per aspect ratio (incl. print-aliassen A4/A5/A6).                     |
| `skills/workflows/clarifying-questions.md`      | Markdown | Systeemprompt voor max. 2–3 korte verhelderende Nederlandse vragen vóór generatie.                                                |
| `skills/workflows/prompt-enhancer.md`           | Markdown | Systeemprompt om de prompt te verrijken zonder gebruikersintentie, gezichtsbehoud of `card_text` kwijt te raken.                  |
| `skills/workflows/follow-up-iterate.md`         | Markdown | Instructies voor opvolgvraag na generatie en gerichte bewerking van een geselecteerde afbeelding.                                 |
| `skills/workflows/ai-upscale.md`                | Markdown | Instructies voor 2K/4K hergeneratie met exact behoud van compositie, kaarttekst en gezichten.                                     |
| `skills/workflows/transcribe-audio.md`          | Markdown | Instructies voor schone Nederlandse spraaktranscriptie zonder verzinsels.                                                         |
| `skills/README.md`                              | Markdown | Overzicht van alle runtime skills en hun samenstellingsregels.                                                                    |

### 4.3 JSON-contracten voor `skills/`

- **`skills/manifest.json`:** bevat `schema_version` (`"1.0.0"`), `language` (`"nl"`), `catalogs` (`{ "occasions": "occasions.json", "styles": "styles.json" }`), `placeholders` (alle ondersteunde `{{placeholder}}`-namen), `skills[]` en `composition_order` per modus (`clarify`, `enhance`, `generate`, `iterate`, `upscale`, `transcribe`):
  ```json
  {
    "id": "person_face_preservation",
    "path": "references/person-face-preservation.md",
    "category": "references",
    "label": "Gezichtsbehoud (mensen)",
    "default_active": true,
    "condition": "has_reference_photos",
    "modes": ["generate", "iterate", "upscale"],
    "order": 10
  }
  ```
- **`skills/occasions.json`:** object met `schema_version` (`"1.0.0"`), `default_occasion` (`"verjaardag"`) en `occasions[]`:
  ```json
  {
    "id": "verjaardag",
    "label": "Verjaardag",
    "group": "levensgebeurtenissen",
    "mood": "warm, feestelijk, persoonlijk",
    "symbols": ["ballonnen", "taart", "kaarsjes", "confetti"],
    "prompt_instructions": "...",
    "avoid": ["..."]
  }
  ```
  (`group` heeft waarden `"feestdagen" | "levensgebeurtenissen" | "vrij"`.)
- **`skills/styles.json`:** object met `schema_version` (`"1.0.0"`), `default_style` (`"aquarel"`) en `styles[]`:
  ```json
  {
    "id": "aquarel",
    "label": "Aquarel",
    "group": "schilderkunst",
    "prompt_instructions": "...",
    "face_adaptation": "Schilder de gezichten met fijnere, gecontroleerde penseelstreken...",
    "lighting_texture": "Luchtige, heldere belichting op katoenpapier.",
    "avoid": ["..."]
  }
  ```
- **Template-placeholders in `.md`:** `{{aspect_ratio}}`, `{{card_text}}`, `{{format_alias}}`, `{{iteration_instruction}}`, `{{reference_summary}}`, `{{settings_summary}}`, `{{style_reference_attached}}`, `{{target_size}}`, `{{user_prompt}}`, `{{variant_count}}`. De Rust-loader (`skills_loader`) vervangt deze deterministisch en mapt `snake_case` JSON-velden uit `skills/*.json` naar `camelCase` structs in IPC (`StudioCatalog`).

### 4.4 Resolutiepad in Rust (`skills_loader`)

De loader zoekt de `skills/` map in deze volgorde:

1. Tauri resource map (`app.path().resource_dir()/skills`).
2. Development fallback: `<repo_root>/skills` (relatief aan `CARGO_MANIFEST_DIR/..`).

Bij opstarten valideert `skills_loader` dat alle paden uit `manifest.json` bestaan en dat `occasions.json` / `styles.json` geldig JSON zijn. Bij een fout keert de app een duidelijke `AppError` (`SKILLS_LOAD_FAILED`) uit in plaats van te crashen.

### 4.5 Deterministische promptsamenstelling per modus (conform `manifest.json` `composition_order`)

| Taakmodus    | Volgorde van geladen onderdelen                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clarify`    | `clarifying_questions` (met `settings_summary`, `reference_summary` en chatcontext).                                                                                                                        |
| `enhance`    | `prompt_enhancer` → `occasion` → `style` (+ `face_adaptation` indien referentiefoto's aanwezig).                                                                                                            |
| `generate`   | `person_face_preservation` → `pet_preservation` → `style_reference` → `occasion` → `style` → `composition_format` → `card_text` → `user_prompt` (conditionele skills alleen als actief).                    |
| `iterate`    | `person_face_preservation` → `pet_preservation` → `style_reference` → `follow_up_iterate` → `style` → `composition_format` → `card_text` → `iteration_instruction` (+ ouder-afbeelding als visuele invoer). |
| `upscale`    | `ai_upscale` → `person_face_preservation` → `card_text` (indien `preserveCardText`).                                                                                                                        |
| `transcribe` | `transcribe_audio` + inline audio payload.                                                                                                                                                                  |

---

## 5. Gemini API-integratie

Alle Gemini HTTP-aanroepen lopen **uitsluitend** vanuit `src-tauri/src/gemini/` via `reqwest` met `rustls-tls` en header:

```http
x-goog-api-key: <decrypted_key>
```

Standaard HTTP-timeouts: `15s` voor `models`, `60s` voor chat/prompt/transcriptie, `120s` voor beeldgeneratie en AI-upscale.

### 5.1 Live modellen ophalen & slim filteren

- **Endpoint:** `GET https://generativelanguage.googleapis.com/v1beta/models?pageSize=100` (volg `nextPageToken` tot leeg).
- **Cache:** opslaan in `cached_models` + tijdstip in `app_meta.models_last_fetched_at`. Bij openen van de app wordt cache gebruikt (tenzij leeg of gebruiker klikt op **Vernieuwen**).
- **Slimme classificatie per model:**
  - `is_recommended_chat`: ondersteunt `generateContent` en is **niet** primair embedding (`embed`), audio-only TTS (`tts`), of pure image-only (`imagen`).
  - `is_recommended_image`: naam/displayName/description of metadata duidt op beeldgeneratie/output (bijv. bevat `image`, `nano-banana`, `imagen`, of beeld-interactie).
  - `prefers_interactions_api`: `true` voor moderne Gemini beeldmodellen (`gemini-3*`, `nano-banana*`, `gemini-2.5-flash-image*` waar Interactions wordt ondersteund); anders `false` (fallback naar `generateContent`).
- **UI-dropdowns:**
  - **Chatmodel:** toont standaard `isRecommendedChat === true`.
  - **Beeldgeneratiemodel:** toont standaard `isRecommendedImage === true`.
  - **Schakelaar `Toon alle modellen`:** schakelt filter uit zodat alle opgehaalde modellen kiesbaar blijven (inclusief gloednieuwe modellen).
  - **Knop `Vernieuwen`:** forceert `list_gemini_models({ forceRefresh: true })`.

### 5.2 Beeldgeneratie (primair: Interactions API + fallback `generateContent`)

- **Primair endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/interactions`
- **Headers:**
  - `x-goog-api-key: <key>`
  - `Content-Type: application/json`
  - `Api-Revision: 2026-05-20`
- **Request body:**
  ```json
  {
    "model": "gemini-nano-banana-3",
    "input": [
      { "type": "text", "text": "<samengestelde prompt>" },
      { "type": "image", "mime_type": "image/jpeg", "data": "<base64 referentiefoto>" }
    ],
    "response_format": {
      "type": "image",
      "mime_type": "image/png",
      "aspect_ratio": "3:4",
      "image_size": "1K"
    }
  }
  ```
  - Strip eventueel voorloop-prefix `models/` indien de Interactions API een kale modelnaam verwacht.
  - Voeg bij **iteratie** eerst de geselecteerde ouder-afbeelding toe (gelabeld in de tekstinstructie als bronbeeld om te bewerken), daarna de referentiefoto's (`Referentiefoto's`), daarna optioneel `In de stijl van` (expliciet gescheiden rolbeschrijving in prompt).
  - **Response parsing:** haal base64-afbeeldingsdata robuust uit `output_image`, of anders uit het eerste beeldblok in `steps[].content[]` of `outputs[]`.
- **Fallback voor oudere/klassieke modellen (`generateContent`):**
  - Als `prefers_interactions_api` `false` is óf de Interactions API `404`/`400` ("unsupported endpoint/model") retourneert, valt de client automatisch éénmalig terug op:
    `POST https://generativelanguage.googleapis.com/v1beta/{model}:generateContent`
    met `contents[].parts` (`text` + `inlineData`) en `generationConfig: { responseModalities: ["IMAGE", "TEXT"], imageConfig: { aspectRatio, imageSize } }`.
  - Uitvoer wordt gelezen uit `candidates[].content.parts[].inlineData`.
- **1, 2 of 3 soortgelijke varianten:**
  - Omdat gebruikers 1–3 _soortgelijke_ afbeeldingen naast elkaar op het canvas willen kunnen vergelijken, voert de backend `variantCount` losse aanroepen uit (met kleine deterministische variatietoevoeging voor subtiele compositievariatie, met strikt identieke gezichten en kaarttekst).
  - Aanroepen lopen met begrensde gelijktijdigheid (max. `1` tegelijk bij retry/429, standaard maximaal `2` parallel) en zenden per voltooide variant een `generation://progress` event.
  - Gedeeltelijk succes blijft bewaard: als 2 van 3 varianten lukken, worden die 2 alsnog op het canvas geplaatst en krijgt de gebruiker voor variant 3 een duidelijke melding.

### 5.3 Chat, verhelderende vragen & opvolgvraag

- **Endpoint:** `POST https://generativelanguage.googleapis.com/v1beta/{model}:generateContent` (met het geselecteerde chatmodel).
- **Verhelderende vragen (`send_chat_message`):**
  - Gebruikt `skills/workflows/clarifying-questions.md` + laatste 10 chatberichten van het project + samenvatting van huidige dropdowns, kaarttekst, aantal referentiefoto's en geselecteerde afbeelding.
  - Vraagt maximaal 2–3 korte, concrete Nederlandse vragen om ontbrekende details (zoals sfeer, onderwerp, achtergrond, leeftijd/relatie indien relevant).
  - Vraagt JSON-gestructureerde uitvoer (`{ "reply": "...", "suggestedPrompt": "...|null", "readyToGenerate": true|false }`) via `responseMimeType: "application/json"`, met graceful fallback naar platte tekst als een ouder model geen JSON-modus volgt.
- **Direct genereren:** slaat chatvragen volledig over en start meteen `generate_card_batch` met de huidige invoer.
- **Opvolgvraag na generatie:** zodra een batch voltooid is, voegt de backend automatisch een kort `assistant`-bericht met `mode: "follow_up"` toe (bijv. _"Je kaartje staat op het canvas. Klik op een variant om verder te itereren, of vertel wat je wilt aanpassen."_) gekoppeld aan `batchId`.

### 5.4 Prompt-verbeteraar (`enhance_prompt`)

- Gebruikt het geselecteerde chatmodel + `skills/workflows/prompt-enhancer.md` + alle actieve instellingen (gelegenheid, stijl, formaat, kaarttekst, aantal foto's, stijlreferentie, geselecteerde iteratie-node).
- Retourneert één schone, verbeterde prompt in het promptveld van de gebruiker (kan door de gebruiker altijd nog worden aangepast of ongedaan gemaakt via `Ctrl+Z` / vorige prompt bewaren in componentstate).
- **Harde eis:** `card_text` en het verzoek om gezichtsbehoud mogen nooit verdwijnen of worden gewijzigd.

### 5.5 Spraakopname & transcriptie (`transcribe_audio`)

- De frontend neemt audio op via de standaard Web Audio / `MediaRecorder` API (geen browser Web Speech API).
- Bij stoppen (of max. 60 seconden / max. 10 MB) zet de frontend de blob om naar base64 en roept `transcribe_audio` aan.
- Rust stuurt `inlineData` (`mimeType`, `data`) + de instructie uit `skills/workflows/transcribe-audio.md` naar het geselecteerde Gemini-chatmodel (`generateContent`).
- De teruggekregen tekst wordt in het actieve invoerveld (prompt of chat) ingevoegd.

### 5.6 AI-upscale (`upscale_canvas_node`)

- Gebruikt het geselecteerde **beeldgeneratiemodel** met `image_size: "2K"` of `"4K"`, `aspect_ratio` gelijk aan de bron-node.
- Stuurt de afbeelding van de bron-node (+ eventuele opgeslagen referentiefoto's van die node voor maximaal gezichtsbehoud) + `skills/workflows/ai-upscale.md` + `card-text.md` (indien `preserveCardText`).
- **Nooit overschrijven:** het resultaat wordt opgeslagen in `upscaled/`, krijgt een nieuw `canvas_nodes` record (`node_kind = "upscaled"`, geplaatst rechts naast de bron-node) en een SVG-edge met `relation = "upscale"`.

---

## 6. Infinite canvas & zwevende UI/UX-flow

### 6.1 Eigen lichtgewicht infinite canvas

Geen React Flow, tldraw of Konva. De implementatie gebruikt:

- Volledig viewport-stage met pointer- en wheel-listeners.
- Wereldcontainer: `transform: translate3d(${x}px, ${y}px, 0) scale(${zoom})` met `transform-origin: 0 0`.
- Subtiel atelier-stippenraster op de achtergrond (licht en donker thema).
- **SVG-verbindingslaag** binnen dezelfde wereldcontainer voor vloeiende kubische Bézier-curves tussen ouder-node en kind-node (`iteration` = zachte doorlopende lijn, `upscale` = gestippelde accentlijn met badge `2K`/`4K`).
- **Coördinatenwiskunde** (geïsoleerd in `src/lib/canvasMath.ts`, getest met `vp test`):
  - `screenToWorld(point, viewport)`
  - `worldToScreen(point, viewport)`
  - `zoomAtPoint(viewport, cursorScreenPoint, nextZoom)` (punt onder cursor blijft stilstaan)
  - `clampZoom(zoom)` → bereik **`0.15` tot `3.0`**
  - `fitToContent(nodes, stageSize, padding)` → voor knop **Passend maken**.
- **Interacties:**
  - **Pannen:** middelste muisknop slepen, `Spatie` + slepen, of slepen op lege canvasruimte.
  - **Zoomen:** muiswiel rond de cursorpositie + zwevende knoppen (`-`, `%`, `+`, **Passend maken**).
  - **Node slepen:** met pointer capture & `stopPropagation()` zodat slepen nooit ongewenst pant. Posities worden gedebounced (300 ms) bewaard via `move_canvas_nodes`.
  - **Selecteren:** klikken op een afbeelding selecteert die node als actieve iteratiebron (duidelijke rand + badge `Bron voor iteratie`). Eén klik op leeg canvas deselecteert.
  - **Variantgroepen:** 2 of 3 varianten uit één `batchId` worden horizontaal naast elkaar geplaatst (vaste onderlinge ruimte, bijv. 28 px) met een subtiel groepslabel (`Batch · 3 varianten · 1K`).
  - **Performance:** gebruik `thumbs/` (max. 512 px WebP) op het canvas; laad `full` alleen bij volledig scherm of export. Vermijd dure CSS-`backdrop-blur` filters op individuele kaartnodes tijdens pannen/zoomen.

### 6.2 Zwevende paletten (Stitch-geïnspireerd)

1. **Compacte bovenbalk (`TopBar`):**
   - App-titel + projectwisselaar (opent `ProjectSwitcherModal` / overzicht).
   - Compacte modelstatus-indicator (toont actief chat- & beeldmodel of waarschuwing _Geen API-key_).
   - Thema-schakelaar (Licht / Donker; standaard **Licht atelier-thema**).
   - Tandwielknop **Instellingen** (`SettingsModal`: API-key, datamap, live modellen met **Vernieuwen** en **Toon alle modellen**, standaardresolutie, thema).
2. **Linker zwevend palet (`LeftControlsPalette`, inklapbaar):**
   - **Uploadvak 1 (vast):** `Referentiefoto's (mensen/dieren)` — meerdere afbeeldingen, drag-and-drop + klikken, thumbnails met verwijderknop, **geen** verplicht naam-/labelveld per foto. Toont micro-melding: _"Gezichten blijven herkenbaar."_
   - **Uploadvak 2 (vast):** `In de stijl van` (optioneel) — maximaal één afbeelding, drag-and-drop + klikken, voorbeeld + verwijderknop.
   - **Formaat-dropdown** (aspect ratios + print-aliassen A4/A5/A6).
   - **Gelegenheid-dropdown** (26+ + `Vrije keuze` tekstveld).
   - **Stijl-dropdown** (26+ + `Vrije keuze` tekstveld).
   - **Apart tekstveld:** `Tekst op het kaartje` (multiline/compact met tekenindicator).
   - **Variant-selector:** gesegmenteerde knop `1`, `2`, `3` (soortgelijke afbeeldingen).
   - **Resolutie-indicator:** standaard `1K` (uitleg: _Standaard 1K voor digitaal verzenden; 2K/4K via Exporteren / Upscalen_).
   - **Prompt-invoer + knop `Verbeter prompt`** (met undo-optie om originele prompt te herstellen).
   - **Microfoonknop** voor spraakinvoer (opnemen → transcriptie via Gemini chatmodel in Rust).
   - Primaire actieknoppen: **Direct genereren** en (indien chat open) **Stel vragen / Verfijn in chat**.
3. **Rechter/onderste zwevend chatpalet (`ChatPalette`, inklapbaar):**
   - Toont verhelderende vragen en opvolgberichten van het project.
   - Laat zien welke canvas-node momenteel actief is als iteratiebron (of _"Nieuw kaartje"_ als niets geselecteerd is).
   - Chat-invoerveld + microfoonknop + verstuurknop.
   - Altijd zichtbare knop **Direct genereren** om verhelderende vragen over te slaan.
4. **Contextuele selectiebalk (`SelectionToolbar`, boven/bij geselecteerde node):**
   - **Verder itereren** (opent/focust chat met deze afbeelding als bron)
   - **Volledig scherm** (opent `FullscreenPreviewModal` met echte afbeelding)
   - **Exporteren / Upscalen** (opent `ExportModal`)
   - **Verwijderen** (met Nederlandse bevestigingsdialoog).
5. **Zoombediening (`ZoomControls`, linksonder):** `-`, percentage, `+`, **Passend maken**.

### 6.3 Sneltoetsen

| Sneltoets           | Actie                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------- |
| `Esc`               | Sluit geopende dialoog/popover of deselecteert node                                         |
| `Ctrl+Enter`        | Verstuur chatbericht of start genereren (afhankelijk van focus)                             |
| `Spatie + slepen`   | Pan canvas                                                                                  |
| `Ctrl+0`            | Passend maken (`fitToContent`)                                                              |
| `Ctrl+=` / `Ctrl+-` | Inzoomen / uitzoomen                                                                        |
| `Delete`            | Opent verwijderbevestiging voor geselecteerde node (alleen als focus niet in tekstveld zit) |

### 6.4 Thema's

- **Standaard: Licht atelier-thema** — warme, rustige off-white/lichtgrijze canvasachtergrond (bijv. `#F6F5F2`) zodat kleuren van kaartjes eerlijk beoordeeld kunnen worden, subtiele witte zwevende paletten met zachte schaduw en donkere leisteentekst (`#1F2421`).
- **Donker thema** — diep rustig antraciet (`#17191C`), gedempte verhoogde panelen (`#202328`), contrastrijk leesbaar.

---

## 7. Dropdowns & vrije keuzes

### 7.1 Formaat-dropdown (`formats`)

Alle Gemini-ondersteunde beeldverhoudingen én gangbare printformaten (aliassen). Een print-alias stuurt de dichtstbijzijnde ondersteunde `aspect_ratio` naar Gemini en stelt automatisch de aanbevolen pixeldimensies voor bij export:

| `id`           | Label (NL)                           | Gemini `aspect_ratio` | Groep    | Aanbevolen export (300 DPI / 1K preview) |
| -------------- | ------------------------------------ | --------------------- | -------- | ---------------------------------------- |
| `1:1`          | Vierkant (1:1)                       | `1:1`                 | Digitaal | `1024×1024`                              |
| `4:5`          | Portret sociaal (4:5)                | `4:5`                 | Digitaal | `1080×1350`                              |
| `5:4`          | Liggend (5:4)                        | `5:4`                 | Digitaal | `1350×1080`                              |
| `3:4`          | Kaart staand (3:4)                   | `3:4`                 | Digitaal | `1024×1365`                              |
| `4:3`          | Kaart liggend (4:3)                  | `4:3`                 | Digitaal | `1365×1024`                              |
| `2:3`          | Foto staand (2:3)                    | `2:3`                 | Digitaal | `1024×1536`                              |
| `3:2`          | Foto liggend (3:2)                   | `3:2`                 | Digitaal | `1536×1024`                              |
| `9:16`         | Mobiel / Story (9:16)                | `9:16`                | Digitaal | `1080×1920`                              |
| `16:9`         | Breedbeeld (16:9)                    | `16:9`                | Digitaal | `1920×1080`                              |
| `a6_portrait`  | A6 kaart staand (105×148 mm)         | `2:3`                 | Print    | `1240×1748`                              |
| `a6_landscape` | A6 kaart liggend (148×105 mm)        | `3:2`                 | Print    | `1748×1240`                              |
| `a5_portrait`  | A5 kaart staand (148×210 mm)         | `2:3`                 | Print    | `1748×2480`                              |
| `a5_landscape` | A5 kaart liggend (210×148 mm)        | `3:2`                 | Print    | `2480×1748`                              |
| `a4_portrait`  | A4 poster/kaart staand (210×297 mm)  | `2:3`                 | Print    | `2480×3508`                              |
| `a4_landscape` | A4 poster/kaart liggend (297×210 mm) | `3:2`                 | Print    | `3508×2480`                              |

### 7.2 Gelegenheid-dropdown (`skills/occasions.json`)

**30 gelegenheden** (11 `feestdagen`, 18 `levensgebeurtenissen` en 1 `vrij` / `custom`). De bron van waarheid voor exacte ID's, labels, symboliek, sfeer en `avoid`-regels is `skills/occasions.json` (geladen via `get_catalog`).

- **Groep `feestdagen` (11):** o.a. Nieuwjaar, Kerstmis, Pasen, Sinterklaas, Valentijnsdag, Moederdag, Vaderdag, Halloween, Koningsdag, etc.
- **Groep `levensgebeurtenissen` (18):** o.a. Verjaardag, Bedankt, Innige deelneming (altijd ingetogen, respectvol), Beterschap, Gefeliciteerd, Geboorte, Huwelijk, Jubileum, Pensioen, Verhuis, Geslaagd, Uitnodiging, Welkom, Sorry, Zomaar, etc.
- **Groep `vrij` (1):** `custom` — toont direct het tekstveld _Eigen gelegenheid_.

### 7.3 Stijl-dropdown (`skills/styles.json`)

**28 stijlen** (27 distinctieve visuele stijlen + `custom` / **Vrije keuze**). Elke stijl in `skills/styles.json` bevat verplicht `face_adaptation`, `lighting_texture` en `avoid` zodat menselijke gezichten altijd duidelijk herkenbaar blijven (de bron van waarheid is `skills/styles.json` via `get_catalog`):

`realistisch`, `fotorealistisch`, `aquarel`, `olieverf`, `gouache`, `pentekening`, `potloodschets`, `houtskool`, `retro_vintage`, `art_deco`, `pop_art`, `klei_claymation`, `papier_cutout`, `origami`, `pixel_art`, `stripboek`, `anime_manga`, `minimalistisch_vector`, `botanische_illustratie`, `linosnede`, `glas_in_lood`, `pastelkrijt`, `3d_animatie`, `sprookjesboek`, `borduurwerk`, `risografie`, `neon_cyberpunk`, plus `custom` (**Vrije keuze** — toont tekstveld _Eigen stijl_).

---

## 8. Export, compressie & AI-upscale

### 8.1 Exportdialoog (`ExportModal`)

1. **Bestandsformaat:**
   - **WebP** — aanbevolen voor digitaal verzenden (klein bestand, scherp). Kwaliteitsschuif `1–100` (standaard `85`).
   - **JPG** — brede compatibiliteit. Kwaliteitsschuif `1–100` (standaard `88`). Eventuele transparantie wordt vlak gezet met `jpgBackgroundHex` (standaard `#FFFFFF`).
   - **PNG** — verliesvrij, geschikt voor print of doorbewerken (kwaliteitsschuif uitgeschakeld/verborgen).
2. **Afmetingen:**
   - Presets: _Origineel_, _Digitaal 1024px (langste zijde)_, _Sociaal 1600px_, _Print A6 (300 DPI)_, _Print A5 (300 DPI)_, _Print A4 (300 DPI)_, _Aangepast_.
   - Velden **Breedte (px)** en **Hoogte (px)** (`64–8192`) met schakelaar **Verhouding behouden** (standaard aan).
   - Rust gebruikt `image::imageops::FilterType::Lanczos3` voor hoogwaardige schaling.
   - Toont waarschuwing als de gekozen exportafmetingen groter zijn dan de werkelijke bronresolutie (_"Tip: gebruik AI-upscale voor een scherper resultaat."_).
3. **Opslaan:** opent de native Windows Save File Dialog met voorgestelde bestandsnaam (`<projecttitel>-<formaat>-<resolutie>.<ext>`).

### 8.2 Optionele AI-upscale in het exportpaneel

- Standaard worden kaartjes gegenereerd op **`1K`** om kosten en bestandsgrootte beperkt te houden.
- In het exportpaneel staat een aparte sectie **Optionele AI-upscale**:
  - Keuze: **`2K`** of **`4K`**.
  - Selectievakje: _Kaarttekst exact behouden_ (standaard aan).
  - Duidelijke kostenwaarschuwing (_"Maakt een nieuwe aanroep naar je Gemini-beeldmodel op 2K/4K."_).
  - Knop **Upscalen naar 2K / 4K** → roept `upscale_canvas_node` aan.
  - Na afloop verschijnt de geupscalede afbeelding direct als nieuwe node op het canvas (verbonden via SVG-lijn `upscale`) én schakelt de exportpreview over naar deze hogere resolutie voor directe download.

---

## 9. Foutafhandeling, kostenbewaking & randgevallen

### 9.1 Gestandaardiseerde foutcodes (`AppError.code`)

| Foutcode                | HTTP / Oorzaak                     | Gebruikersmelding (NL)                                                                           | `retryable` |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------ | ----------- |
| `API_KEY_MISSING`       | Geen API-key ingesteld             | "Stel eerst je Gemini API-key in bij Instellingen."                                              | `false`     |
| `API_KEY_INVALID`       | HTTP 401                           | "Je Gemini API-key lijkt ongeldig. Controleer de sleutel in Instellingen."                       | `false`     |
| `API_PERMISSION_DENIED` | HTTP 403 / billing                 | "Geen toegang of facturering niet actief voor dit Gemini-model."                                 | `false`     |
| `MODEL_NOT_FOUND`       | HTTP 404                           | "Het gekozen model is niet beschikbaar. Vernieuw de modellenlijst in Instellingen."              | `false`     |
| `RATE_LIMITED`          | HTTP 429                           | "Te veel aanvragen naar Gemini. Wacht even en probeer opnieuw."                                  | `true`      |
| `API_SERVER_ERROR`      | HTTP 5xx                           | "Gemini is tijdelijk niet beschikbaar. Probeer het zo nog eens."                                 | `true`      |
| `NETWORK_ERROR`         | Offline / DNS / timeout            | "Geen verbinding met de Gemini API. Controleer je internetverbinding."                           | `true`      |
| `CONTENT_BLOCKED`       | Safety / lege output               | "Gemini heeft geen afbeelding teruggegeven (mogelijk door inhoudsfilters). Pas je prompt aan."   | `false`     |
| `INVALID_IMAGE_INPUT`   | Corrupte/niet-ondersteunde upload  | "Deze afbeelding kon niet worden gelezen. Gebruik PNG, JPG of WebP."                             | `false`     |
| `AUDIO_TOO_LARGE`       | Audio > 10 MB                      | "De spraakopname is te groot (max. 10 MB). Maak een kortere opname."                             | `false`     |
| `PATH_FORBIDDEN`        | Pad buiten datamap                 | "Ongeldig bestandspad gedetecteerd."                                                             | `false`     |
| `DATA_DIR_UNAVAILABLE`  | Verwijderde/niet-beschrijfbare map | "De ingestelde datamap is niet bereikbaar. Kies een andere map in Instellingen."                 | `false`     |
| `SKILLS_LOAD_FAILED`    | Ontbrekende/corrupte `skills/`     | "De kaart-skills konden niet worden geladen. Herinstalleer de app of controleer de map skills/." | `false`     |
| `DB_ERROR`              | SQLite fout                        | "De lokale projectdatabase gaf een fout. Herstart de app."                                       | `false`     |
| `EXPORT_ERROR`          | Fout bij coderen/opslaan           | "Het exporteren is mislukt. Controleer of je schrijfrechten hebt in de gekozen map."             | `false`     |
| `NOT_FOUND`             | Project/node/asset bestaat niet    | "Het opgevraagde onderdeel bestaat niet meer."                                                   | `false`     |

### 9.2 Kostenbewaking

- Standaard resolutie is altijd **`1K`**.
- Bij keuze voor `2`, `3` varianten of `2K`/`4K` AI-upscale toont de UI compact hoeveel beeldgeneratie-aanroepen er verstuurd worden (bijv. _"Genereer 3 afbeeldingen (1K)"_ of _"Upscale (1× 4K aanroep)"_).
- De knop tijdens generatie wordt uitgeschakeld (`loading` staat) zodat dubbelklikken nooit dubbele API-kosten veroorzaakt.
- **Geen automatische stille retries** op beeldgeneratie bij `CONTENT_BLOCKED` of `400`. Alleen bij tijdelijke `429`/`5xx` maximaal 1 korte backoff-poging (of melding aan gebruiker met knop _Opnieuw proberen_).

### 9.3 Belangrijke randgevallen

- **Gedeeltelijk mislukte batch (bijv. 2 van 3 gelukt):** sla geslaagde varianten op en toon ze op het canvas; meld netjes welke variant mislukte.
- **Verwijderde ouder-node:** SQLite zet `parent_node_id = NULL` (`ON DELETE SET NULL`) en verwijdert bijbehorende edges via `ON DELETE CASCADE`; kind-afbeeldingen gaan dus **nooit** verloren.
- **Verwijderde of onbereikbare datamap (bijv. losgekoppelde USB-schijf):** app start alsnog op met duidelijke banner om een bestaande of nieuwe datamap te selecteren.
- **Lege/verouderde modelcache:** bij ontbrekende modellen haalt de app zodra er een API-key is automatisch één keer de live lijst op; zonder key blijft de UI bruikbaar met een duidelijke prompt om de sleutel in te stellen.
- **Geen microfoon of geweigerde permissie:** vriendelijke Nederlandse melding; typen blijft altijd beschikbaar.
- **Lange kaarttekst:** `card-text.md` instrueert leesbare typografie en rustig contrast; UI toont een subtiele tip boven ~120 tekens dat kortere teksten doorgaans scherper op een kaartje verschijnen.
- **Offline starten:** bestaande projecten, canvas, afbeeldingen en export werken volledig offline; alleen Gemini-aanroepen geven `NETWORK_ERROR`.

---

## 10. Bouwen, testen & Windows-packaging (`.exe` / `.msi`)

### 10.1 Toolchain & vaste poort

- **Frontend:** React + TypeScript + Tailwind CSS + Lucide Icons, beheerd met **Vite+** (`vp`).
  - `vp dev` → dev server op **`http://localhost:3652`** (`server.port: 3652`, `server.strictPort: true` in `vite.config.ts`).
  - `vp build` → productiebundle in `dist/`.
  - `vp test` → Vitest unit-/componenttests.
  - `vp check` → Oxfmt + Oxlint + TypeScript-controle.
- **Backend:** Tauri v2 + Rust (`src-tauri/`).
  - `src-tauri/tauri.conf.json`:
    - `"productName": "Kaartjes Studio"`
    - `"identifier": "nl.kaartjesstudio.app"`
    - `"build": { "devUrl": "http://localhost:3652", "beforeDevCommand": "vp dev", "beforeBuildCommand": "vp build", "frontendDist": "../dist" }`
    - `"bundle": { "active": true, "targets": ["nsis", "msi"], "resources": { "../skills/": "skills/" } }` (plaatst `skills/` direct onder `$RESOURCE/skills/` zonder `_up_`).
  - `Cargo.toml` kernkeuzes: `rusqlite` met feature `bundled` (geen externe SQLite DLL), `reqwest` met `rustls-tls` en `json` (geen OpenSSL op Windows), `image` met `png`, `jpeg`, `webp`, `aes-gcm` + `rand` + `sha2`, `serde`, `serde_json`, `tokio`, `base64`, `uuid`, `chrono`, `thiserror`.
  - Als `vp` niet globaal is geïnstalleerd: gebruik `npm run dev` / `npm run build` / `npm run test` / `npm run check` (of `npx vp ...`).
  - Capabilities (`src-tauri/capabilities/default.json`): minimaal (`core:default`, `dialog:default`).

### 10.2 Verificatie- & teststrategie

1. **Rust (`src-tauri/`):**
   - `cargo check` zonder fouten.
   - `cargo test` met unit tests voor:
     - encryptie/decryptie en secret-redactie (`security`),
     - padvalidatie en path-traversal afweer (`storage`),
     - SQLite schema-migraties en CRUD (`db`),
     - `skills_loader` manifest/JSON validatie & deterministische prompt-opbouw (`skills_loader`),
     - slimme Gemini-modelfiltering (`gemini::models_api`),
     - export resize + WebP/JPG/PNG encoding (`export`).
2. **Frontend:**
   - `vp check` zonder lint-, format- of typefouten.
   - `vp test` met Vitest tests voor `canvasMath.ts`, formaat-aliassen en relevante UI-state helpers.
   - `vp build` succesvol zonder waarschuwingen over missende imports.
3. **Eindcontrole op beveiliging & conventies:**
   - Bevestig dat `http://localhost:3652` gesynchroniseerd is in `vite.config.ts` en `src-tauri/tauri.conf.json`.
   - Bevestig dat de ruwe API-key nergens in frontend code, logs of `localStorage` voorkomt.
   - Bevestig dat `skills/` en `.agents/skills/` strikt gescheiden zijn en alleen `skills/` (`{ "../skills/": "skills/" }`) in Tauri resources zit.
   - Bevestig dat er geen React Flow / tldraw / Konva dependency in `package.json` staat.

### 10.3 Windows-installer bouwen

```bash
# Productiebuild voor eindgebruikers (.exe NSIS + .msi WiX)
npx tauri build
# Output:
# src-tauri/target/release/bundle/nsis/Kaartjes Studio_<version>_x64-setup.exe
# src-tauri/target/release/bundle/msi/Kaartjes Studio_<version>_x64_en-US.msi
```

Eindgebruikers installeren uitsluitend het `.exe`- of `.msi`-bestand; alle runtime-onderdelen (inclusief WebView2-bootstrapper van Tauri, SQLite, Rust-backend en `skills/`) worden meegeleverd.
