# AGENTS.md — Kaartjes Studio

Dit bestand bevat bindende instructies, architectuurbeslissingen en conventies voor alle AI-coding-agents en ontwikkelaars die aan **Kaartjes Studio** werken.

> **Let op:** `SPECS.md` is bewust nog een placeholder. Werk geen functies blind uit voordat de relevante specificaties in `SPECS.md` zijn vastgelegd of expliciet door de gebruiker zijn gevraagd.

## 1. Projectoverzicht

**Kaartjes Studio** is een Windows-desktopapplicatie (Tauri v2 / Rust) waarmee gebruikers gepersonaliseerde kaartjes ontwerpen via de Gemini API op een oneindig canvas met zwevende paletten.

- **Eindgebruiker:** installeert alleen het Windows `.exe` / `.msi`-bestand. Rust, Node.js en SQLite worden meegecompileerd en mogen nooit vereist zijn op het systeem van de eindgebruiker.
- **Taalconventie:**
  - **UI-teksten, labels, foutmeldingen voor de gebruiker:** Nederlands.
  - **Broncode, types, Tauri-commands, Rust-modules, databasekolommen, commits:** Engels.
  - **Projectdocs (`README.md`, `AGENTS.md`, `SPECS.md`, `skills/`):** Nederlands.
  - **Coding-agent skills (`.agents/skills/`):** Engels.

## 2. Vastgestelde Tech Stack

- **Desktop & Backend:** Tauri v2 + Rust
- **Frontend:** React + TypeScript + Tailwind CSS + Lucide Icons
- **Toolchain:** **Vite+** (`vite-plus`, CLI: `vp`) — bundelt Vite, Vitest, Rolldown, Oxlint en Oxfmt
  - Gebruik `vp dev`, `vp build`, `vp test`, `vp check` (in plaats van losse ESLint/Prettier/Vitest-configs)
  - Configureer toolchain en dev-server centraal in `vite.config.ts`
- **Dev server poort:** **`3652`** (vast — houd `vite.config.ts` en `src-tauri/tauri.conf.json` `devUrl` synchroon op `http://localhost:3652`)
- **Opslag:** SQLite (`rusqlite` met `bundled` feature) voor metadata, projecten, nodes/edges en chatgeschiedenis + losse bestanden op schijf voor referentiefoto's en gegenereerde afbeeldingen
- **Gemini API:** alle HTTP-aanroepen lopen via de **Rust-backend** (`reqwest`), nooit rechtstreeks vanuit de WebView
- **Beeldverwerking & export:** in de Rust-backend (PNG, JPG, WebP, compressiekwaliteit, resize)
- **Thema:** licht + donker thema, standaard een rustig licht atelier-thema

## 3. Beveiliging & Lokale Opslagregels

1. **API-key opslag:** de (betalende) Gemini API-key wordt lokaal opgeslagen/versleuteld in het eigen instellingenbestand van de app (**app-scoped**). Bewaar de key **niet** in Windows Credential Manager en stuur hem nooit terug in plain logs of ongefilterde foutmeldingen.
2. **Geen API-key in de frontend:** stuur de key niet naar React-state om API-calls in de WebView te doen. De frontend vraagt instellingen op als gemaskeerde status (bijv. ingesteld / laatste 4 tekens) en laat Rust de Gemini API aanroepen.
3. **Configureerbare datamap:** standaard in de app-data map, maar aanpasbaar in Settings zodat de app portable-vriendelijk blijft.
4. **Volledig lokaal:** alle geüploade referentiefoto's, stijlreferenties, gegenereerde afbeeldingen en chatgeschiedenis blijven lokaal op de laptop.

## 4. Kernarchitectuur & UX-beslissingen

- **Oneindig canvas:** één canvas per project (met projectenoverzicht). Gebruik een **eigen lichtgewicht pan/zoom-canvas** met CSS transforms en SVG-verbindingslijnen tussen iteraties (geen zware externe canvas-dependency zoals React Flow of tldraw).
- **Zwevende paletten:** geïnspireerd door `stitch.google.com` — overzichtelijk, inklapbaar waar zinvol, niet overweldigend.
- **Uploadvakken:** precies **twee vaste uploadvakken**:
  1. `Referentiefoto's (mensen/dieren)` — zonder verplicht label/naam per foto.
  2. `In de stijl van` (optioneel) — visuele stijlreferentie.
- **Tekst op het kaartje:** altijd in een **apart tekstveld**.
- **Gezichtsherkenning:** gezichten van mensen uit referentiefoto's moeten altijd **duidelijk herkenbaar** blijven in de gegenereerde afbeelding (ook bij artistieke stijlen).
- **Live Gemini modellen:** ophalen via `GET /v1beta/models` met cache, knop **Vernieuwen**, slim filter per dropdown (chat vs. beeldgeneratie) en schakelaar **Toon alle modellen**.
- **Spraakinvoer:** microfoonopname in de app + transcriptie via het geselecteerde Gemini-chatmodel in Rust (niet afhankelijk van browser Web Speech API).
- **Chat & iteratieflow:**
  - Korte verhelderende vragen in het zwevende chatpaneel vóór generatie.
  - Knop **Direct genereren** om extra vragen over te slaan.
  - Keuze uit **1, 2 of 3 soortgelijke afbeeldingen** per generatie.
  - Na generatie volgt een opvolgvraag voor aanpassingen.
  - Itereren vertrekt vanaf de op het canvas geselecteerde afbeelding en verbindt het nieuwe resultaat visueel via een SVG-lijn.
- **Export & upscale:** WebP, JPG of PNG met compressiefactor en afmetingen. Standaard 1K (digitaal verzenden). Optionele **AI-upscale** verloopt via het geselecteerde Gemini-beeldmodel in het exportpaneel.

## 5. Scheiding van Skills (`skills/` vs. `.agents/skills/`)

Houd deze twee mappen **strikt gescheiden**:

- **`skills/`** — **Runtime kaart-skills** die de **Kaartjes Studio-app zelf** laadt en combineert bij het opbouwen van prompts per setting/type (gezichten, dieren, stijlreferentie, gelegenheden, stijlen, kaarttekst, prompt-verbeteraar, verhelderende vragen, upscale).
- **`.agents/skills/`** — **Universele AI-coding-agent skills** (Agent Skills-standaard met `SKILL.md` + YAML frontmatter) die AI-agents gebruiken tijdens het ontwikkelen van deze codebase.

## 6. Beschikbare Coding-Agent Skills

Lees de relevante skill voordat je aan een onderdeel werkt:

- [`.agents/skills/tauri-rust-backend/SKILL.md`](./.agents/skills/tauri-rust-backend/SKILL.md) — Tauri v2 commands, SQLite (`bundled`), lokale bestandsopslag, app-scoped key-opslag en beeldexport in Rust.
- [`.agents/skills/react-vite-plus-ui/SKILL.md`](./.agents/skills/react-vite-plus-ui/SKILL.md) — React, TypeScript, Vite+ (`vp`), poort `3652`, Tailwind CSS, Lucide Icons en thema-richtlijnen.
- [`.agents/skills/gemini-api-rust/SKILL.md`](./.agents/skills/gemini-api-rust/SKILL.md) — Live modellen ophalen, chat/prompt-enhancement, audio-transcriptie, beeldgeneratie met referentiefoto's en AI-upscale via Rust `reqwest`.
- [`.agents/skills/infinite-canvas-ui/SKILL.md`](./.agents/skills/infinite-canvas-ui/SKILL.md) — Eigen lichtgewicht pan/zoom-canvas met CSS transforms, SVG-iteratielijnen, selectie en zwevende paletten.

## 7. Werkwijze voor Agents

1. Lees `SPECS.md` (zodra uitgewerkt) en de relevante skill in `.agents/skills/`.
2. Houd Rust-commands klein, getypeerd en fouttolerant (geef begrijpelijke Nederlandse foutmeldingen aan de UI via gestructureerde error-codes/berichten).
3. Verwijder geen gebruikersdata en overschrijf nooit ongewenst opgeslagen afbeeldingen of chatgeschiedenis — elke iteratie bewaart het vorige resultaat op het canvas.
4. Valideer frontend-wijzigingen met `vp check` (en `vp test` zodra tests aanwezig zijn) en Rust-wijzigingen met `cargo check` / `cargo test` in `src-tauri/`.
5. Controleer altijd dat `devUrl` en Vite+ dev server op poort **`3652`** staan.
