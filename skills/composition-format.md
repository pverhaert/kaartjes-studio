# Formaat, Kadering & Compositie

## Doel

Stem de compositie, beelduitsnede en veilige marges precies af op het gekozen beeldformaat zodat het kaartje zowel digitaal (standaard `1K`) als bij drukwerk (`2K`/`4K` of export-resize) gebalanceerd overkomt.

## Actieve parameters

- **Gemini beeldverhouding (`aspect_ratio`):** `{{aspect_ratio}}`
- **Gekozen formaatalias (`format_alias`):** `{{format_alias}}`
- **Beeldgrootte (`image_size`):** `{{target_size}}`

## Formaat-aliases & doelverhoudingen

| Alias          | Omschrijving                    | Gemini `aspect_ratio` | Aandachtspunt voor compositie                                                           |
| -------------- | ------------------------------- | --------------------- | --------------------------------------------------------------------------------------- |
| `1:1`          | Vierkant (Instagram / WhatsApp) | `1:1`                 | Centrale of gebalanceerde compositie; gelijke marges rondom.                            |
| `4:5`          | Staand sociaal                  | `4:5`                 | Hoofdonderwerp iets lager of midden; ruimte boven/onder voor tekst.                     |
| `5:4`          | Liggend klassiek                | `5:4`                 | Brede ademruimte links en rechts; geschikt voor koppels/groepen.                        |
| `3:4`          | Staand kaartje                  | `3:4`                 | Klassieke wenskaart-verhouding; rustig tekstvlak boven of onder.                        |
| `4:3`          | Liggend kaartje                 | `4:3`                 | Fijn voor groepsfoto's of landschapsscènes met zijtekstvlak.                            |
| `2:3`          | Staand fotoformaat (10×15 cm)   | `2:3`                 | Langgerekt verticaal ritme; ideaal voor portretten met banner.                          |
| `3:2`          | Liggend fotoformaat (15×10 cm)  | `3:2`                 | Postkaart-gevoel; verdeel scène en tekst asymmetrisch of gecentreerd.                   |
| `9:16`         | Staand scherm / Story           | `9:16`                | Extra ruime boven- en ondermarge voor telefoonschermen (`12%` top/bottom).              |
| `16:9`         | Breedbeeld / Header             | `16:9`                | Cinematische horizontale compositie; onderwerp in regel van derden.                     |
| `a4_portrait`  | A4 staand (210×297 mm)          | `2:3`                 | DIN 1:√2; houd **10% veilige marge** rondom zodat bijsnijden naar A4 niets afsnijdt.    |
| `a5_portrait`  | A5 staand (148×210 mm)          | `2:3`                 | Zelfde ratio als A4; kies duidelijke grote elementen die op handformaat scherp blijven. |
| `a6_portrait`  | A6 staand (105×148 mm)          | `2:3`                 | Klassiek ansichtkaartformaat; houd tekst extra groot en achtergrond rustig.             |
| `a4_landscape` | A4 liggend (297×210 mm)         | `3:2`                 | DIN 1:√2 liggend; **10% veilige marge** voor snijverlies / afloop.                      |
| `a5_landscape` | A5 liggend (210×148 mm)         | `3:2`                 | Liggend vouwkaartje; evenwichtige verdeling links/rechts.                               |
| `a6_landscape` | A6 liggend (148×105 mm)         | `3:2`                 | Compacte liggende kaart; beperk fijne microdetails in de achtergrond.                   |

## Algemene compositieregels

1. **Duidelijk brandpunt:** Eén helder hoofdpunt (bij voorkeur de persoon/personen of het dier, of het centrale symbool van de gelegenheid). Laat decoraties het onderwerp omlijsten, niet overwoekeren.
2. **Veilige marges:**
   - Standaard digitaal: houd minstens **8% veilige marge** aan alle zijden vrij van tekst, gezichten en cruciale details.
   - Drukwerk-aliases (`A4`, `A5`, `A6`): houd minstens **10% veilige marge** vrij en laat de achtergrond naadloos doorlopen tot aan de rand (geen ongewenste witte randjes, tenzij bewust als kaartkader gevraagd).
3. **Ademruimte voor tekst:** Als `card_text` is ingevuld, plan vooraf een rustige, egale of zacht onscherpe zone met voldoende ruimte zodat de typografie natuurlijk past binnen `{{aspect_ratio}}`.
4. **Geen harde randafsnijding:** Snijd hoofden, oren, kin, handen of belangrijke symbolen niet ongelukkig af bij de rand van het beeld.
5. **Leesbaarheid op klein formaat:** Een kaartje wordt vaak eerst op een telefoonscherm bekeken. Zorg voor sterk figuur-achtergrondcontrast en duidelijke silhouetten.
6. **Geen mockups:** Genereer het **platte kaartontwerp zelf** dat het volledige beeldvlak vult — geen gefotografeerde tafel, enveloppe, handen die een kaart vasthouden of 3D-schaduwmockup (tenzij de gebruiker er expliciet om vraagt).
