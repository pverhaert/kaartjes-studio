# Runtime Kaart-skills (`skills/`)

Deze map bevat de modulaire **runtime skills** die de **Kaartjes Studio-app zelf** (via de Rust-backend) dynamisch laadt en combineert om voor elke setting, gelegenheid, stijl en taakmodus consistente, doeltreffende prompts op te bouwen.

> **Let op:** Houd deze map strikt gescheiden van `.agents/skills/`.
>
> - **`skills/`** → runtime instructies in het **Nederlands** voor het ontwerpen, bespreken, verbeteren, transcriberen, itereren en upscalen van kaartjes in de app.
> - **`.agents/skills/`** → universele AI-coding-agent skills in het **Engels** voor het ontwikkelen van de codebase.

## Bestandsinventaris

| Bestand                                                                              | Type           | Verantwoordelijkheid                                                                                                                                            |
| ------------------------------------------------------------------------------------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`manifest.json`](./manifest.json)                                                   | JSON-catalogus | Machine-leesbare index met ID's, paden, categorieën, activatiecondities, taakmodi, placeholders en vaste samenstelvolgorde (`composition_order`).               |
| [`occasions.json`](./occasions.json)                                                 | JSON-catalogus | 30 gelegenheden (11 feestdagen, 18 levensgebeurtenissen en `custom` / _Vrije keuze_) met `label`, `group`, `mood`, `prompt_instructions`, `symbols` en `avoid`. |
| [`styles.json`](./styles.json)                                                       | JSON-catalogus | 28 stijlen (27 visuele stijlen + `custom` / _Vrije keuze_) met `label`, `group`, `prompt_instructions`, `face_adaptation` en `lighting_texture`.                |
| [`references/person-face-preservation.md`](./references/person-face-preservation.md) | Markdown-skill | Strikte gezichtsherkenning en identiteitsbehoud van mensen, ook binnen artistieke stijlen.                                                                      |
| [`references/pet-preservation.md`](./references/pet-preservation.md)                 | Markdown-skill | Behoud van herkenbare dierenkenmerken (ras, vacht, aftekeningen, ogen, accessoires).                                                                            |
| [`references/style-reference.md`](./references/style-reference.md)                   | Markdown-skill | Stijl-, kleur-, licht- en textuur-overdracht uit **In de stijl van** zonder gezichten te vervormen of oude tekst over te nemen.                                 |
| [`card-text.md`](./card-text.md)                                                     | Markdown-skill | Letterlijke (verbatim) overname, Nederlandse spelling, contrast en plaatsing van `card_text` (of tekstvrij verbod wanneer leeg).                                |
| [`composition-format.md`](./composition-format.md)                                   | Markdown-skill | Kadering, veilige marges (`8%` digitaal / `10%` drukwerk), brandpunt en vertaling van alle formaat-aliases (incl. A4/A5/A6).                                    |
| [`workflows/clarifying-questions.md`](./workflows/clarifying-questions.md)           | Markdown-skill | Korte Nederlandse verhelderende vragen (max. 2–3) vóór generatie; respecteert al ingevulde keuzes en noemt **Direct genereren**.                                |
| [`workflows/prompt-enhancer.md`](./workflows/prompt-enhancer.md)                     | Markdown-skill | Verrijkt de gebruikersprompt zonder intentie, kaarttekst of referentie-eisen te verliezen.                                                                      |
| [`workflows/follow-up-iterate.md`](./workflows/follow-up-iterate.md)                 | Markdown-skill | Korte opvolgvraag na generatie én gerichte bewerkingsregels voor itereren op een geselecteerde canvas-afbeelding.                                               |
| [`workflows/ai-upscale.md`](./workflows/ai-upscale.md)                               | Markdown-skill | Hoge-resolutie hergeneratie (`2K`/`4K`) met exact behoud van compositie, kaarttekst en gezichten.                                                               |
| [`workflows/transcribe-audio.md`](./workflows/transcribe-audio.md)                   | Markdown-skill | Schone Nederlandse transcriptie van opgenomen spraak via het geselecteerde Gemini-chatmodel.                                                                    |

## Samenstelregels (voor `skills_loader` in Rust)

1. **Bron van waarheid:** Lees eerst `manifest.json` om beschikbare skills, catalogussen, volgorde en activatieregels deterministisch in te laden.
2. **Activatie op basis van context:**
   - `person_face_preservation` en `pet_preservation` worden actief zodra er minstens één afbeelding in **Referentiefoto's (mensen/dieren)** aanwezig is.
   - `style_reference` wordt alleen actief wanneer het optionele uploadvak **In de stijl van** gevuld is.
   - `card_text` wordt altijd meegenomen bij beeldgeneratie/iteratie/upscale: bij gevulde tekst voor letterlijke weergave, bij lege tekst als expliciet verbod op verzonnen tekst.
   - Bij `occasion_id` en `style_id` injecteert Rust het bijbehorende object uit `occasions.json` / `styles.json`. Let erop dat `style.face_adaptation` altijd expliciet wordt meegestuurd wanneer er referentiefoto's zijn.
3. **Vaste volgorde per taakmodus:** Volg `composition_order[mode]` uit `manifest.json` voor `clarify`, `enhance`, `generate`, `iterate`, `upscale` en `transcribe`.
4. **Template-placeholders:** Vervang placeholders in het formaat `{{naam}}` (gedocumenteerd in `manifest.json` onder `placeholders`). Laat nooit onopgeloste `{{...}}`-tokens per ongeluk achter in het uiteindelijke modelverzoek.
5. **Tauri-bundeling:** `src-tauri/tauri.conf.json` bundelt `../skills/**/*` mee als resource zodat de geïnstalleerde Windows `.exe`/`.msi` de skills altijd lokaal kan laden.
