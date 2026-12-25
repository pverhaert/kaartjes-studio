# Kaartjes Studio

Een Windows-desktopapp (gebouwd met **Tauri v2 / Rust**) om gepersonaliseerde kaartjes te ontwerpen en iteratief te verfijnen met de **Gemini API**, op een rustig oneindig canvas met verplaatsbare, zwevende paletten.

## Downloaden & Installeren (Windows)

Eindgebruikers hoeven **geen** Rust, Node.js of SQLite te installeren:

1. Ga naar de [**Releases**](../../releases/latest)-pagina van deze repository.
2. Download één van de installers:
   - **`Kaartjes Studio_<versie>_x64-setup.exe`** (aanbevolen, NSIS-installer)
   - **`Kaartjes Studio_<versie>_x64_nl-NL.msi`** (MSI-installer voor systeembeheer / bedrijfslaptops)
3. Start de installer en volg de stappen.
4. Open **Instellingen** in de app en vul je eigen (betalende) **Gemini API-key** in.

> **Let op:** Omdat de installer niet met een commercieel certificaat is ondertekend, kan Windows SmartScreen een melding tonen. Klik op _Meer informatie_ → _Toch uitvoeren_.

## Belangrijkste functies

- **Eigen Gemini API-key** lokaal en versleuteld opgeslagen in het eigen app-instellingenbestand (AES-256-GCM, _niet_ in Windows Credential Manager) en uitsluitend aangeroepen vanuit de Rust-backend.
- **Live Gemini-modellen** ophalen via `GET /v1beta/models` met cache, knop **Vernieuwen**, slim filter per taak (chat vs. beeldgeneratie) en automatische waarschuwingsmodal wanneer een gekozen model niet meer beschikbaar is.
- **Twee vaste uploadvakken**:
  - **Referentiefoto’s (mensen/dieren)** — worden opgeslagen in de gedeelde map `references/` zodat je ze via de bibliotheek-modal in elk project kunt hergebruiken (en ook met bevestiging kunt verwijderen). Alleen gezichten worden herkenbaar overgenomen; kleding en achtergrond worden aangepast aan het kaartje.
  - **In de stijl van** (optioneel) — visuele stijlreferentie voor nieuwe generaties.
- **Ontwerpopties & AI-hulp**:
  - Formaat, gelegenheid en stijl (inclusief **Vrije keuze**)
  - Apart tekstveld voor de **tekst op het kaartje**
  - Keuze uit **1 t/m 5 varianten** per generatie (duidelijk geaccentueerd)
  - **Prompt-verbeteraar**, **spraakinvoer** (transcriptie via Gemini) en **opt-in Google Search** (standaard _uit_, alleen aanzetten als actuele/feitelijke info nodig is)
- **Oneindig canvas & iteratieflow**:
  - Eén canvas per project met projectenoverzicht
  - Lichtgewicht pan/zoom-canvas met CSS transforms en SVG-iteratielijnen
  - **Verplaatsbare en verschaalbare panelen** (**Kaart ontwerpen** en **Atelier-chat**), begrensd binnen het venster en met geheugen via `localStorage` (dubbelklik op de kopbalk om terug te zetten)
  - Bij verwijderen van een gegenereerde afbeelding op het canvas worden ook de bestanden in `generated/` en `thumbs/` opgeschoond
- **Personalisatie**:
  - Licht & donker thema (standaard rustig licht atelier-thema)
  - **Basiskleur / accentkiezer** in Instellingen met 8 presets + eigen kleurkiezer
  - Gethematiseerde tooltips door de hele app
- **Volledig lokale, draagbare opslag**:
  - Standaard datamap op Windows: **`C:\kaartjes-studio`** (aanpasbaar in Instellingen)
  - Alles staat samen in één root-SQLite-database (`kaartjes.db`), plus `references\` en `projects\` — kopieer die ene map om je volledige werk naar een andere laptop over te zetten.
- **Export & AI-upscale**:
  - Export naar **WebP**, **JPG** of **PNG** met kwaliteit en afmetingen
  - Optionele **AI-upscale** naar 2K/4K via het geselecteerde Gemini-beeldmodel

## Tech Stack

| Laag                    | Keuze                                                                  |
| ----------------------- | ---------------------------------------------------------------------- |
| Desktop shell & backend | **Tauri v2** (Rust)                                                    |
| Frontend                | **React 19** + **TypeScript** + **Tailwind CSS v4** + **Lucide Icons** |
| Build & tooling         | **Vite+** (`vite-plus`, CLI `vp`)                                      |
| Dev server poort        | `3652`                                                                 |
| Lokale opslag           | SQLite (`rusqlite`, bundled) + losse afbeeldingsbestanden op schijf    |
| HTTP & Gemini API       | Rust `reqwest` (API-key blijft buiten de WebView)                      |
| Beeldexport             | Rust `image` / WebP encoding                                           |

## Zelf ontwikkelen & bouwen

### Vereisten

- [Node.js](https://nodejs.org/) (LTS)
- [Rust](https://www.rust-lang.org/) + Visual Studio Build Tools (C++ workload) voor Windows

### Commando’s

```bash
# Dependencies installeren
npm install

# Desktopapp starten in ontwikkelmodus (dev server op poort 3652)
npm run tauri:dev

# Lint, formatting & tests controleren
npm run check
npm run test

# Release-installers (.exe & .msi) bouwen en kopiëren naar releases/
npm run tauri:build
```

De gebouwde installers verschijnen in `releases/`:

- `releases/Kaartjes Studio_<versie>_x64-setup.exe`
- `releases/Kaartjes Studio_<versie>_x64_nl-NL.msi`

## Repository-structuur

```text
kaartjes/
├── README.md          # Dit overzicht
├── AGENTS.md          # Werkregels en architectuurbeslissingen voor AI-agents
├── SPECS.md           # Functionele & technische specificaties
├── scripts/           # Hulpscripts (o.a. copy-bundles.mjs voor releases/)
├── skills/            # Runtime kaart-skills die de app zelf laadt per setting/type
├── .agents/skills/    # Universele AI-coding-agent skills
├── src/               # React + TypeScript frontend
└── src-tauri/         # Rust + Tauri v2 backend & app-iconen
```

## Taalconventie

- **Gebruikersinterface (UI):** Nederlands
- **Code, identifiers en commit-berichten:** Engels
- **Projectdocumentatie (`README.md`, `AGENTS.md`, `SPECS.md`, `skills/`):** Nederlands
- **Coding-agent skills (`.agents/skills/`):** Engels (universele agent-standaard)
