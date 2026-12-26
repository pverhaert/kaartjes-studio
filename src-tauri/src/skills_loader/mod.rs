use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::models::{
    default_formats, resolve_format, CardDesignSettings, ImageResolution, OccasionGroup,
    OccasionItem, StudioCatalog, StyleItem,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkillMode {
    Clarify,
    Enhance,
    Generate,
    Iterate,
    Upscale,
    Transcribe,
}

impl SkillMode {
    pub fn as_key(self) -> &'static str {
        match self {
            SkillMode::Clarify => "clarify",
            SkillMode::Enhance => "enhance",
            SkillMode::Generate => "generate",
            SkillMode::Iterate => "iterate",
            SkillMode::Upscale => "upscale",
            SkillMode::Transcribe => "transcribe",
        }
    }
}

#[derive(Debug, Clone)]
pub struct PromptContext {
    pub mode: SkillMode,
    pub user_prompt: String,
    pub iteration_instruction: String,
    pub design_settings: CardDesignSettings,
    pub reference_count: usize,
    pub has_style_reference: bool,
    pub target_size: ImageResolution,
    pub variant_count: u8,
    pub preserve_card_text: bool,
    pub selected_node_summary: Option<String>,
}

impl Default for PromptContext {
    fn default() -> Self {
        Self {
            mode: SkillMode::Generate,
            user_prompt: String::new(),
            iteration_instruction: String::new(),
            design_settings: CardDesignSettings::default(),
            reference_count: 0,
            has_style_reference: false,
            target_size: ImageResolution::R1k,
            variant_count: 1,
            preserve_card_text: true,
            selected_node_summary: None,
        }
    }
}

// Raw JSON shapes inside skills/*.json (snake_case on disk)
#[derive(Debug, Deserialize)]
struct RawManifest {
    schema_version: String,
    catalogs: RawCatalogs,
    skills: Vec<RawSkillEntry>,
    composition_order: HashMap<String, Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct RawCatalogs {
    occasions: String,
    styles: String,
}

#[derive(Debug, Deserialize)]
struct RawSkillEntry {
    id: String,
    path: String,
}

#[derive(Debug, Deserialize)]
struct RawOccasionsFile {
    occasions: Vec<RawOccasionItem>,
}

#[derive(Debug, Deserialize)]
struct RawOccasionItem {
    id: String,
    label: String,
    group: OccasionGroup,
    mood: String,
    #[serde(default)]
    symbols: Vec<String>,
    prompt_instructions: String,
    #[serde(default)]
    avoid: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct RawStylesFile {
    styles: Vec<RawStyleItem>,
}

#[derive(Debug, Deserialize)]
struct RawStyleItem {
    id: String,
    label: String,
    group: String,
    prompt_instructions: String,
    face_adaptation: String,
    lighting_texture: String,
    #[serde(default)]
    avoid: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct SkillsLoader {
    skills_version: String,
    occasions: Vec<OccasionItem>,
    styles: Vec<StyleItem>,
    markdown_skills: HashMap<String, String>,
    composition_order: HashMap<String, Vec<String>>,
}

impl SkillsLoader {
    /// Resolves `skills/` from Tauri resource dir first, falling back to `<repo_root>/skills/` in dev.
    pub fn load_default(resource_dir: Option<&Path>) -> AppResult<Self> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(res) = resource_dir {
            candidates.push(res.join("skills"));
        }
        // Development workspace fallback relative to src-tauri/Cargo.toml
        let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("skills");
        candidates.push(dev_path);

        let mut last_err = None;
        for candidate in candidates {
            if candidate.join("manifest.json").exists() {
                match Self::load_from_dir(&candidate) {
                    Ok(loader) => return Ok(loader),
                    Err(e) => last_err = Some(e),
                }
            }
        }

        Err(last_err.unwrap_or_else(|| {
            AppError::skills_load_failed("Map skills/ met manifest.json niet gevonden.")
        }))
    }

    pub fn load_from_dir(dir: &Path) -> AppResult<Self> {
        let manifest_path = dir.join("manifest.json");
        let manifest_raw = fs::read_to_string(&manifest_path).map_err(|e| {
            AppError::skills_load_failed(format!(
                "Kan manifest.json niet lezen ({}): {e}",
                manifest_path.display()
            ))
        })?;
        let manifest: RawManifest = serde_json::from_str(&manifest_raw).map_err(|e| {
            AppError::skills_load_failed(format!("Ongeldig manifest.json: {e}"))
        })?;

        let occasions_path = dir.join(&manifest.catalogs.occasions);
        let occasions_raw = fs::read_to_string(&occasions_path).map_err(|e| {
            AppError::skills_load_failed(format!("Kan occasions.json niet lezen: {e}"))
        })?;
        let occasions_file: RawOccasionsFile = serde_json::from_str(&occasions_raw)
            .map_err(|e| AppError::skills_load_failed(format!("Ongeldig occasions.json: {e}")))?;

        let styles_path = dir.join(&manifest.catalogs.styles);
        let styles_raw = fs::read_to_string(&styles_path)
            .map_err(|e| AppError::skills_load_failed(format!("Kan styles.json niet lezen: {e}")))?;
        let styles_file: RawStylesFile = serde_json::from_str(&styles_raw)
            .map_err(|e| AppError::skills_load_failed(format!("Ongeldig styles.json: {e}")))?;

        let mut markdown_skills = HashMap::new();
        for entry in manifest.skills {
            let skill_path = dir.join(&entry.path);
            let content = fs::read_to_string(&skill_path).map_err(|e| {
                AppError::skills_load_failed(format!(
                    "Skill-bestand ontbreekt ({}): {e}",
                    entry.path
                ))
            })?;
            markdown_skills.insert(entry.id, content);
        }

        let occasions = occasions_file
            .occasions
            .into_iter()
            .map(|o| OccasionItem {
                id: o.id,
                label: o.label,
                group: o.group,
                mood: o.mood,
                symbols: o.symbols,
                prompt_instructions: o.prompt_instructions,
                avoid: o.avoid,
            })
            .collect();

        let styles = styles_file
            .styles
            .into_iter()
            .map(|s| StyleItem {
                id: s.id,
                label: s.label,
                group: s.group,
                prompt_instructions: s.prompt_instructions,
                face_adaptation: s.face_adaptation,
                lighting_texture: s.lighting_texture,
                avoid: s.avoid,
            })
            .collect();

        Ok(Self {
            skills_version: manifest.schema_version,
            occasions,
            styles,
            markdown_skills,
            composition_order: manifest.composition_order,
        })
    }

    pub fn catalog(&self) -> StudioCatalog {
        StudioCatalog {
            skills_version: self.skills_version.clone(),
            formats: default_formats(),
            occasions: self.occasions.clone(),
            styles: self.styles.clone(),
        }
    }

    pub fn occasion_by_id(&self, id: &str) -> Option<&OccasionItem> {
        self.occasions.iter().find(|o| o.id == id)
    }

    pub fn style_by_id(&self, id: &str) -> Option<&StyleItem> {
        self.styles.iter().find(|s| s.id == id)
    }

    pub fn settings_summary(&self, settings: &CardDesignSettings) -> String {
        let format = resolve_format(&settings.format_id);
        let occasion_label = if settings.occasion_id == "custom" {
            let custom = settings.custom_occasion.trim();
            if custom.is_empty() {
                "Vrije keuze".to_string()
            } else {
                format!("Vrije keuze ({custom})")
            }
        } else {
            self.occasion_by_id(&settings.occasion_id)
                .map(|o| o.label.clone())
                .unwrap_or_else(|| settings.occasion_id.clone())
        };

        let style_label = if settings.style_id == "custom" {
            let custom = settings.custom_style.trim();
            if custom.is_empty() {
                "Vrije keuze".to_string()
            } else {
                format!("Vrije keuze ({custom})")
            }
        } else {
            self.style_by_id(&settings.style_id)
                .map(|s| s.label.clone())
                .unwrap_or_else(|| settings.style_id.clone())
        };

        let text_info = if settings.card_text.trim().is_empty() {
            "Geen kaarttekst".to_string()
        } else {
            format!("Kaarttekst: \"{}\"", settings.card_text.trim())
        };

        format!(
            "Formaat: {} (aspect ratio {}), Gelegenheid: {}, Stijl: {}, Varianten: {}, Resolutie: {}, {}",
            format.label,
            format.aspect_ratio,
            occasion_label,
            style_label,
            settings.normalized_variant_count(),
            settings.resolution.as_str(),
            text_info
        )
    }

    pub fn reference_summary(&self, reference_count: usize, has_style_reference: bool) -> String {
        let refs = match reference_count {
            0 => "Geen referentiefoto's (mensen/dieren) bijgevoegd.".to_string(),
            1 => "1 referentiefoto (A, mens/dier) bijgevoegd: behoud gezicht/dier strikt herkenbaar.".to_string(),
            n => {
                let labels = (0..n)
                    .map(|idx| {
                        let mut x = idx;
                        let mut label = String::new();
                        loop {
                            label.insert(0, (b'A' + (x % 26) as u8) as char);
                            if x < 26 {
                                break;
                            }
                            x = x / 26 - 1;
                        }
                        label
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                format!(
                    "{n} referentiefoto's ({labels}, mensen/dieren) bijgevoegd: behoud alle gezichten/dieren strikt herkenbaar zonder te vermengen en volg eventuele verwijzingen naar deze letters exact."
                )
            }
        };
        let style_ref = if has_style_reference {
            "Stijlreferentie ('In de stijl van'): JA, neem kleurenpalet, medium en textuur over zonder gezichten te vervormen."
        } else {
            "Stijlreferentie ('In de stijl van'): NEE."
        };
        format!("{refs} {style_ref}")
    }

    /// Deterministically composes the full runtime prompt following `manifest.json`'s `composition_order`.
    pub fn compose_prompt(&self, ctx: &PromptContext) -> AppResult<String> {
        let mode_key = ctx.mode.as_key();
        let order = self.composition_order.get(mode_key).ok_or_else(|| {
            AppError::skills_load_failed(format!("Onbekende skill-modus: {mode_key}"))
        })?;

        let format = resolve_format(&ctx.design_settings.format_id);
        let settings_summary = self.settings_summary(&ctx.design_settings);
        let reference_summary =
            self.reference_summary(ctx.reference_count, ctx.has_style_reference);

        let placeholders: HashMap<&str, String> = HashMap::from([
            ("card_text", ctx.design_settings.card_text.clone()),
            ("aspect_ratio", format.aspect_ratio.clone()),
            ("format_alias", format.id.clone()),
            ("target_size", ctx.target_size.as_str().to_string()),
            ("variant_count", ctx.variant_count.clamp(1, 5).to_string()),
            ("user_prompt", ctx.user_prompt.clone()),
            ("settings_summary", settings_summary),
            ("reference_summary", reference_summary),
            (
                "style_reference_attached",
                if ctx.has_style_reference { "ja" } else { "nee" }.to_string(),
            ),
            (
                "iteration_instruction",
                ctx.iteration_instruction.clone(),
            ),
        ]);

        let mut sections: Vec<String> = Vec::new();

        for step in order {
            match step.as_str() {
                "person_face_preservation" | "pet_preservation" => {
                    if ctx.reference_count > 0 {
                        if let Some(md) = self.markdown_skills.get(step) {
                            sections.push(substitute_placeholders(md, &placeholders));
                        }
                    }
                }
                "style_reference" => {
                    if ctx.has_style_reference {
                        if let Some(md) = self.markdown_skills.get(step) {
                            sections.push(substitute_placeholders(md, &placeholders));
                        }
                    }
                }
                "card_text" => {
                    let include = match ctx.mode {
                        SkillMode::Upscale => ctx.preserve_card_text,
                        _ => true, // Always include verbatim or explicit empty guard
                    };
                    if include {
                        if let Some(md) = self.markdown_skills.get(step) {
                            sections.push(substitute_placeholders(md, &placeholders));
                        }
                    }
                }
                "occasion" => {
                    if let Some(block) = self.render_occasion_section(&ctx.design_settings) {
                        sections.push(block);
                    }
                }
                "style" => {
                    if let Some(block) =
                        self.render_style_section(&ctx.design_settings, ctx.reference_count > 0)
                    {
                        sections.push(block);
                    }
                }
                "user_prompt" => {
                    let trimmed = ctx.user_prompt.trim();
                    if !trimmed.is_empty() {
                        sections.push(format!("# Opdracht van de gebruiker\n{trimmed}"));
                    }
                }
                "iteration_instruction" => {
                    let trimmed = ctx.iteration_instruction.trim();
                    if !trimmed.is_empty() {
                        sections.push(format!("# Specifieke iteratie-opdracht\n{trimmed}"));
                    }
                }
                other => {
                    if let Some(md) = self.markdown_skills.get(other) {
                        sections.push(substitute_placeholders(md, &placeholders));
                    }
                }
            }
        }

        if let Some(ref summary) = ctx.selected_node_summary {
            if !summary.trim().is_empty() {
                sections.push(format!("# Geselecteerde bron-afbeelding\n{}", summary.trim()));
            }
        }

        Ok(sections.join("\n\n---\n\n"))
    }

    fn render_occasion_section(&self, settings: &CardDesignSettings) -> Option<String> {
        if settings.occasion_id == "custom" {
            let custom = settings.custom_occasion.trim();
            if custom.is_empty() {
                return None;
            }
            return Some(format!(
                "# Gelegenheid (Vrije keuze)\nOntwerp een kaartje passend bij: {custom}."
            ));
        }

        let item = self.occasion_by_id(&settings.occasion_id)?;
        let mut lines = vec![
            format!("# Gelegenheid: {}", item.label),
            format!("- **Sfeer:** {}", item.mood),
            item.prompt_instructions.clone(),
        ];
        if !item.symbols.is_empty() {
            lines.push(format!(
                "- **Passende symbolen/elementen:** {}",
                item.symbols.join(", ")
            ));
        }
        if !item.avoid.is_empty() {
            lines.push(format!("- **Vermijd:** {}", item.avoid.join("; ")));
        }
        Some(lines.join("\n"))
    }

    fn render_style_section(
        &self,
        settings: &CardDesignSettings,
        has_references: bool,
    ) -> Option<String> {
        if settings.style_id == "custom" {
            let custom = settings.custom_style.trim();
            if custom.is_empty() {
                return None;
            }
            let mut block = format!(
                "# Visuele stijl (Vrije keuze)\nVoer het kaartje uit in deze stijl: {custom}."
            );
            if has_references {
                block.push_str(
                    "\n- **Gezichtsaanpassing:** Vertaal gezichten getrouw naar deze stijl zodat elke persoon uit de referentiefoto's duidelijk herkenbaar blijft.",
                );
            }
            return Some(block);
        }

        let item = self.style_by_id(&settings.style_id)?;
        let mut lines = vec![
            format!("# Visuele stijl: {}", item.label),
            item.prompt_instructions.clone(),
            format!("- **Licht & textuur:** {}", item.lighting_texture),
        ];
        if has_references {
            lines.push(format!(
                "- **Gezichtsaanpassing (verplicht):** {}",
                item.face_adaptation
            ));
        }
        if !item.avoid.is_empty() {
            lines.push(format!("- **Vermijd:** {}", item.avoid.join("; ")));
        }
        Some(lines.join("\n"))
    }
}

fn substitute_placeholders(template: &str, values: &HashMap<&str, String>) -> String {
    let mut result = template.to_string();
    for (key, value) in values {
        let token = format!("{{{{{key}}}}}");
        result = result.replace(&token, value);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_workspace_skills_and_catalog() {
        let loader = SkillsLoader::load_default(None).unwrap();
        let catalog = loader.catalog();
        assert_eq!(catalog.formats.len(), 15);
        assert!(catalog.occasions.len() >= 30);
        assert!(catalog.styles.len() >= 28);
        assert!(catalog.occasions.iter().any(|o| o.id == "custom"));
        assert!(catalog.styles.iter().any(|s| s.id == "custom"));
        assert!(catalog.occasions.iter().any(|o| o.id == "innige_deelneming"));
    }

    #[test]
    fn generate_prompt_includes_face_preservation_and_verbatim_card_text() {
        let loader = SkillsLoader::load_default(None).unwrap();
        let ctx = PromptContext {
            mode: SkillMode::Generate,
            user_prompt: "Een vrolijke picknick in het park".to_string(),
            design_settings: CardDesignSettings {
                format_id: "a5_portrait".to_string(),
                occasion_id: "verjaardag".to_string(),
                style_id: "aquarel".to_string(),
                card_text: "Gefeliciteerd Sofía, 50 jaar!".to_string(),
                variant_count: 2,
                resolution: ImageResolution::R1k,
                ..Default::default()
            },
            reference_count: 2,
            has_style_reference: true,
            target_size: ImageResolution::R1k,
            variant_count: 2,
            ..Default::default()
        };

        let prompt = loader.compose_prompt(&ctx).unwrap();
        assert!(prompt.contains("Gezichtsbehoud"));
        assert!(prompt.contains("Dierenbehoud"));
        assert!(prompt.contains("Stijlreferentie"));
        assert!(prompt.contains("Gefeliciteerd Sofía, 50 jaar!"));
        assert!(prompt.contains("a5_portrait"));
        assert!(prompt.contains("2:3"));
        assert!(prompt.contains("Gezichtsaanpassing (verplicht)"));
        assert!(!prompt.contains("{{card_text}}"));
        assert!(!prompt.contains("{{aspect_ratio}}"));
        assert!(!prompt.contains("{{format_alias}}"));
    }

    #[test]
    fn generate_prompt_omits_conditional_reference_skills_when_no_uploads() {
        let loader = SkillsLoader::load_default(None).unwrap();
        let ctx = PromptContext {
            mode: SkillMode::Generate,
            user_prompt: "Winterlandschap".to_string(),
            design_settings: CardDesignSettings {
                format_id: "3:4".to_string(),
                occasion_id: "kerstmis".to_string(),
                style_id: "pentekening".to_string(),
                card_text: String::new(),
                ..Default::default()
            },
            reference_count: 0,
            has_style_reference: false,
            ..Default::default()
        };

        let prompt = loader.compose_prompt(&ctx).unwrap();
        assert!(!prompt.contains("# Gezichtsbehoud & Identiteit"));
        assert!(!prompt.contains("# Stijlreferentie (\"In de stijl van\")"));
        assert!(prompt.contains("Kerstmis"));
        assert!(prompt.contains("Pentekening"));
        assert!(prompt.contains("Kaarttekst"));
    }

    #[test]
    fn iterate_upscale_clarify_enhance_transcribe_modes_work() {
        let loader = SkillsLoader::load_default(None).unwrap();
        for mode in [
            SkillMode::Clarify,
            SkillMode::Enhance,
            SkillMode::Iterate,
            SkillMode::Upscale,
            SkillMode::Transcribe,
        ] {
            let prompt = loader
                .compose_prompt(&PromptContext {
                    mode,
                    user_prompt: "Test prompt".to_string(),
                    iteration_instruction: "Warmere kleuren".to_string(),
                    reference_count: 1,
                    target_size: ImageResolution::R4k,
                    ..Default::default()
                })
                .unwrap();
            assert!(!prompt.is_empty(), "Empty prompt for mode {mode:?}");
            assert!(!prompt.contains("{{"), "Unreplaced placeholder in mode {mode:?}: {prompt}");
        }
    }

    #[test]
    fn iterate_prompt_prioritizes_user_instruction_over_stale_card_text_and_style() {
        let loader = SkillsLoader::load_default(None).unwrap();
        let prompt = loader
            .compose_prompt(&PromptContext {
                mode: SkillMode::Iterate,
                user_prompt: r#"Vervang enkel de tekst "Beste wensen voor 2027" door "Prettig kerstfeest"."#.to_string(),
                iteration_instruction: r#"Vervang enkel de tekst "Beste wensen voor 2027" door "Prettig kerstfeest"."#.to_string(),
                design_settings: CardDesignSettings {
                    format_id: "3:4".to_string(),
                    occasion_id: "kerstmis".to_string(),
                    style_id: "aquarel".to_string(),
                    card_text: "Beste wensen voor 2027".to_string(),
                    ..Default::default()
                },
                reference_count: 0,
                has_style_reference: false,
                ..Default::default()
            })
            .unwrap();

        assert!(prompt.contains("Prettig kerstfeest"));
        assert!(prompt.contains("absolute voorrang"));
        assert!(
            !prompt.contains("# Kaarttekst (Exacte Weergave & Typografie)"),
            "Stale card-text skill must not override iteration instructions"
        );
        assert!(
            !prompt.contains("# Visuele stijl:"),
            "Style skill must not override iteration instructions"
        );
        assert!(
            !prompt.contains("# Formaat, Kadering & Compositie"),
            "Composition skill must not override iteration instructions"
        );
    }
}
