use serde::{Deserialize, Serialize};

use crate::error::AppError;

// ---------------------------------------------------------------------------
// Core enums (SPECS.md §2.7)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Light,
    Dark,
}

impl ThemeMode {
    pub fn as_str(self) -> &'static str {
        match self {
            ThemeMode::Light => "light",
            ThemeMode::Dark => "dark",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
pub enum ImageResolution {
    #[default]
    #[serde(rename = "1K")]
    R1k,
    #[serde(rename = "2K")]
    R2k,
    #[serde(rename = "4K")]
    R4k,
}

impl ImageResolution {
    pub fn as_str(self) -> &'static str {
        match self {
            ImageResolution::R1k => "1K",
            ImageResolution::R2k => "2K",
            ImageResolution::R4k => "4K",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "1K" => Ok(ImageResolution::R1k),
            "2K" => Ok(ImageResolution::R2k),
            "4K" => Ok(ImageResolution::R4k),
            other => Err(AppError::db_error(format!("Ongeldige resolutie: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AssetKind {
    Reference,
    StyleRef,
    Generated,
    Upscaled,
}

impl AssetKind {
    pub fn as_str(self) -> &'static str {
        match self {
            AssetKind::Reference => "reference",
            AssetKind::StyleRef => "style_ref",
            AssetKind::Generated => "generated",
            AssetKind::Upscaled => "upscaled",
        }
    }

    pub fn subdir(self) -> &'static str {
        match self {
            AssetKind::Reference => "references",
            AssetKind::StyleRef => "style_ref",
            AssetKind::Generated => "generated",
            AssetKind::Upscaled => "upscaled",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "reference" => Ok(AssetKind::Reference),
            "style_ref" => Ok(AssetKind::StyleRef),
            "generated" => Ok(AssetKind::Generated),
            "upscaled" => Ok(AssetKind::Upscaled),
            other => Err(AppError::db_error(format!("Ongeldig asset-type: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind {
    Generated,
    Upscaled,
}

impl NodeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeKind::Generated => "generated",
            NodeKind::Upscaled => "upscaled",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "generated" => Ok(NodeKind::Generated),
            "upscaled" => Ok(NodeKind::Upscaled),
            other => Err(AppError::db_error(format!("Ongeldig node-type: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Webp,
    Jpg,
    Png,
}

impl ExportFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            ExportFormat::Webp => "webp",
            ExportFormat::Jpg => "jpg",
            ExportFormat::Png => "png",
        }
    }

    pub fn extension(self) -> &'static str {
        self.as_str()
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EdgeRelation {
    Iteration,
    Upscale,
}

impl EdgeRelation {
    pub fn as_str(self) -> &'static str {
        match self {
            EdgeRelation::Iteration => "iteration",
            EdgeRelation::Upscale => "upscale",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "iteration" => Ok(EdgeRelation::Iteration),
            "upscale" => Ok(EdgeRelation::Upscale),
            other => Err(AppError::db_error(format!("Ongeldige edge-relatie: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ChatRole {
    User,
    Assistant,
    System,
}

impl ChatRole {
    pub fn as_str(self) -> &'static str {
        match self {
            ChatRole::User => "user",
            ChatRole::Assistant => "assistant",
            ChatRole::System => "system",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "user" => Ok(ChatRole::User),
            "assistant" => Ok(ChatRole::Assistant),
            "system" => Ok(ChatRole::System),
            other => Err(AppError::db_error(format!("Ongeldige chatrol: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChatMode {
    Clarify,
    FollowUp,
    Note,
}

impl ChatMode {
    pub fn as_str(self) -> &'static str {
        match self {
            ChatMode::Clarify => "clarify",
            ChatMode::FollowUp => "follow_up",
            ChatMode::Note => "note",
        }
    }

    pub fn from_db(value: &str) -> Result<Self, AppError> {
        match value {
            "clarify" => Ok(ChatMode::Clarify),
            "follow_up" => Ok(ChatMode::FollowUp),
            "note" => Ok(ChatMode::Note),
            other => Err(AppError::db_error(format!("Ongeldige chatmodus: {other}"))),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AssetVariant {
    Thumb,
    Full,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FormatGroup {
    Digital,
    Print,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OccasionGroup {
    Feestdagen,
    Levensgebeurtenissen,
    Vrij,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GenerationProgressStatus {
    Started,
    VariantCompleted,
    VariantFailed,
    Completed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UpscaleProgressStatus {
    Preparing,
    CallingApi,
    Saving,
    Done,
    Error,
}

// ---------------------------------------------------------------------------
// Settings DTOs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PublicSettings {
    pub has_api_key: bool,
    pub api_key_last_four: Option<String>,
    pub data_directory: String,
    pub is_default_data_directory: bool,
    pub theme: ThemeMode,
    pub accent_color: Option<String>,
    pub default_chat_model: Option<String>,
    pub default_image_model: Option<String>,
    pub default_resolution: ImageResolution,
    pub models_last_fetched_at: Option<String>,
    pub show_all_models_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsInput {
    pub theme: Option<ThemeMode>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub accent_color: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub default_chat_model: Option<Option<String>>,
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub default_image_model: Option<Option<String>>,
    pub default_resolution: Option<ImageResolution>,
    pub show_all_models_default: Option<bool>,
}

/// Distinguishes between an omitted JSON key (`None`), explicit `null` (`Some(None)`),
/// and a present string value (`Some(Some(s))`).
fn deserialize_double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

// ---------------------------------------------------------------------------
// Design settings & Viewport
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CardDesignSettings {
    pub format_id: String,
    pub occasion_id: String,
    #[serde(default)]
    pub custom_occasion: String,
    pub style_id: String,
    #[serde(default)]
    pub custom_style: String,
    #[serde(default)]
    pub card_text: String,
    pub variant_count: u8,
    pub resolution: ImageResolution,
}

impl Default for CardDesignSettings {
    fn default() -> Self {
        Self {
            format_id: "3:4".to_string(),
            occasion_id: "verjaardag".to_string(),
            custom_occasion: String::new(),
            style_id: "aquarel".to_string(),
            custom_style: String::new(),
            card_text: String::new(),
            variant_count: 3,
            resolution: ImageResolution::R1k,
        }
    }
}

impl CardDesignSettings {
    pub fn normalized_variant_count(&self) -> u8 {
        self.variant_count.clamp(1, 5)
    }

    pub fn apply_partial(&mut self, partial: PartialCardDesignSettings) {
        if let Some(v) = partial.format_id {
            self.format_id = v;
        }
        if let Some(v) = partial.occasion_id {
            self.occasion_id = v;
        }
        if let Some(v) = partial.custom_occasion {
            self.custom_occasion = v;
        }
        if let Some(v) = partial.style_id {
            self.style_id = v;
        }
        if let Some(v) = partial.custom_style {
            self.custom_style = v;
        }
        if let Some(v) = partial.card_text {
            self.card_text = v;
        }
        if let Some(v) = partial.variant_count {
            self.variant_count = v.clamp(1, 5);
        }
        if let Some(v) = partial.resolution {
            self.resolution = v;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PartialCardDesignSettings {
    pub format_id: Option<String>,
    pub occasion_id: Option<String>,
    pub custom_occasion: Option<String>,
    pub style_id: Option<String>,
    pub custom_style: Option<String>,
    pub card_text: Option<String>,
    pub variant_count: Option<u8>,
    pub resolution: Option<ImageResolution>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Viewport {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Default for Viewport {
    fn default() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            zoom: 1.0,
        }
    }
}

impl Viewport {
    pub fn clamped(self) -> Self {
        let zoom = if self.zoom.is_finite() {
            self.zoom.clamp(0.15, 3.0)
        } else {
            1.0
        };
        Self {
            x: if self.x.is_finite() { self.x } else { 0.0 },
            y: if self.y.is_finite() { self.y } else { 0.0 },
            zoom,
        }
    }
}

// ---------------------------------------------------------------------------
// Project / Asset / Canvas / Chat entities
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectInput {
    pub title: String,
    pub description: Option<String>,
    pub design_settings: Option<PartialCardDesignSettings>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectInput {
    pub project_id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub archived: Option<bool>,
    pub design_settings: Option<CardDesignSettings>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub title: String,
    pub description: String,
    pub archived: bool,
    pub node_count: u64,
    pub cover_asset_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectAsset {
    pub id: String,
    pub project_id: String,
    pub kind: AssetKind,
    pub original_name: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub file_size_bytes: u64,
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CanvasNode {
    pub id: String,
    pub project_id: String,
    pub batch_id: Option<String>,
    pub variant_index: u32,
    pub asset_id: String,
    pub parent_node_id: Option<String>,
    pub node_kind: NodeKind,
    pub pos_x: f64,
    pub pos_y: f64,
    pub width: f64,
    pub height: f64,
    pub prompt_used: String,
    pub user_prompt: String,
    pub card_text: String,
    pub format_id: String,
    pub aspect_ratio: String,
    pub resolution: ImageResolution,
    pub occasion_id: String,
    pub style_id: String,
    pub model_name: String,
    pub reference_asset_ids: Vec<String>,
    pub style_asset_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CanvasEdge {
    pub id: String,
    pub project_id: String,
    pub source_node_id: String,
    pub target_node_id: String,
    pub relation: EdgeRelation,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub project_id: String,
    pub role: ChatRole,
    pub mode: ChatMode,
    pub content: String,
    pub target_node_id: Option<String>,
    pub batch_id: Option<String>,
    pub suggested_prompt: Option<String>,
    pub ready_to_generate: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetail {
    pub project: ProjectSummary,
    pub design_settings: CardDesignSettings,
    pub viewport: Viewport,
    pub assets: Vec<ProjectAsset>,
    pub nodes: Vec<CanvasNode>,
    pub edges: Vec<CanvasEdge>,
    pub messages: Vec<ChatMessage>,
}

// ---------------------------------------------------------------------------
// Gemini models & operations
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelInfo {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub supported_actions: Vec<String>,
    pub is_recommended_chat: bool,
    pub is_recommended_image: bool,
    pub prefers_interactions_api: bool,
    pub input_token_limit: Option<u64>,
    pub output_token_limit: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GeminiModelList {
    pub models: Vec<GeminiModelInfo>,
    pub fetched_at: String,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateBatchInput {
    pub project_id: String,
    pub model_id: String,
    pub user_prompt: String,
    pub design_settings: CardDesignSettings,
    pub reference_asset_ids: Vec<String>,
    pub style_asset_id: Option<String>,
    pub parent_node_id: Option<String>,
    pub skip_clarification: bool,
    #[serde(default)]
    pub use_google_search: bool,
    pub anchor_world_x: Option<f64>,
    pub anchor_world_y: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FailedVariant {
    pub variant_index: u32,
    pub error: AppError,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateBatchResult {
    pub batch_id: String,
    pub nodes: Vec<CanvasNode>,
    pub edges: Vec<CanvasEdge>,
    pub failed_variants: Vec<FailedVariant>,
    pub follow_up_message: ChatMessage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendChatInput {
    pub project_id: String,
    pub model_id: String,
    pub user_message: String,
    pub design_settings: CardDesignSettings,
    pub reference_asset_ids: Vec<String>,
    pub style_asset_id: Option<String>,
    pub selected_node_id: Option<String>,
    #[serde(default)]
    pub use_google_search: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatTurnResult {
    pub user_message: ChatMessage,
    pub assistant_message: ChatMessage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnhancePromptInput {
    pub project_id: String,
    pub model_id: String,
    pub user_prompt: String,
    pub design_settings: CardDesignSettings,
    pub reference_count: usize,
    pub has_style_reference: bool,
    pub selected_node_id: Option<String>,
    #[serde(default)]
    pub use_google_search: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnhancePromptResult {
    pub enhanced_prompt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeAudioInput {
    pub project_id: String,
    pub model_id: String,
    pub mime_type: String,
    pub audio_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeAudioResult {
    pub transcript: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleNodeInput {
    pub project_id: String,
    pub source_node_id: String,
    pub model_id: String,
    pub target_size: ImageResolution,
    pub preserve_card_text: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleNodeResult {
    pub node: CanvasNode,
    pub edge: CanvasEdge,
}

// ---------------------------------------------------------------------------
// Export & Canvas helpers
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportNodeInput {
    pub project_id: String,
    pub node_id: String,
    pub target_path: String,
    pub format: ExportFormat,
    pub quality: u8,
    pub target_width: u32,
    pub target_height: u32,
    pub jpg_background_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportNodeResult {
    pub saved_path: String,
    pub format: ExportFormat,
    pub width: u32,
    pub height: u32,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageDimensions {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NodePositionUpdate {
    pub node_id: String,
    pub pos_x: f64,
    pub pos_y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteNodeResult {
    pub deleted_node_id: String,
    pub removed_edge_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AssetDataUrl {
    pub asset_id: String,
    pub variant: AssetVariant,
    pub mime_type: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

// ---------------------------------------------------------------------------
// Catalog DTOs (skills/)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FormatPreset {
    pub id: String,
    pub label: String,
    pub group: FormatGroup,
    pub aspect_ratio: String,
    pub recommended_width: u32,
    pub recommended_height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OccasionItem {
    pub id: String,
    pub label: String,
    pub group: OccasionGroup,
    pub mood: String,
    pub symbols: Vec<String>,
    pub prompt_instructions: String,
    pub avoid: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StyleItem {
    pub id: String,
    pub label: String,
    pub group: String,
    pub prompt_instructions: String,
    pub face_adaptation: String,
    pub lighting_texture: String,
    pub avoid: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StudioCatalog {
    pub skills_version: String,
    pub formats: Vec<FormatPreset>,
    pub occasions: Vec<OccasionItem>,
    pub styles: Vec<StyleItem>,
}

// ---------------------------------------------------------------------------
// Tauri Events (backend -> frontend)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationProgressEvent {
    pub project_id: String,
    pub batch_id: String,
    pub status: GenerationProgressStatus,
    pub completed_count: u32,
    pub total_count: u32,
    pub latest_node: Option<CanvasNode>,
    pub error: Option<AppError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleProgressEvent {
    pub project_id: String,
    pub source_node_id: String,
    pub status: UpscaleProgressStatus,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Format presets (SPECS.md §7.1)
// ---------------------------------------------------------------------------

pub fn default_formats() -> Vec<FormatPreset> {
    vec![
        FormatPreset {
            id: "1:1".to_string(),
            label: "Vierkant (1:1)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "1:1".to_string(),
            recommended_width: 1024,
            recommended_height: 1024,
        },
        FormatPreset {
            id: "4:5".to_string(),
            label: "Portret sociaal (4:5)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "4:5".to_string(),
            recommended_width: 1080,
            recommended_height: 1350,
        },
        FormatPreset {
            id: "5:4".to_string(),
            label: "Liggend (5:4)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "5:4".to_string(),
            recommended_width: 1350,
            recommended_height: 1080,
        },
        FormatPreset {
            id: "3:4".to_string(),
            label: "Kaart staand (3:4)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "3:4".to_string(),
            recommended_width: 1024,
            recommended_height: 1365,
        },
        FormatPreset {
            id: "4:3".to_string(),
            label: "Kaart liggend (4:3)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "4:3".to_string(),
            recommended_width: 1365,
            recommended_height: 1024,
        },
        FormatPreset {
            id: "2:3".to_string(),
            label: "Foto staand (2:3)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "2:3".to_string(),
            recommended_width: 1024,
            recommended_height: 1536,
        },
        FormatPreset {
            id: "3:2".to_string(),
            label: "Foto liggend (3:2)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "3:2".to_string(),
            recommended_width: 1536,
            recommended_height: 1024,
        },
        FormatPreset {
            id: "9:16".to_string(),
            label: "Mobiel / Story (9:16)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "9:16".to_string(),
            recommended_width: 1080,
            recommended_height: 1920,
        },
        FormatPreset {
            id: "16:9".to_string(),
            label: "Breedbeeld (16:9)".to_string(),
            group: FormatGroup::Digital,
            aspect_ratio: "16:9".to_string(),
            recommended_width: 1920,
            recommended_height: 1080,
        },
        FormatPreset {
            id: "a6_portrait".to_string(),
            label: "A6 kaart staand (105×148 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "2:3".to_string(),
            recommended_width: 1240,
            recommended_height: 1748,
        },
        FormatPreset {
            id: "a6_landscape".to_string(),
            label: "A6 kaart liggend (148×105 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "3:2".to_string(),
            recommended_width: 1748,
            recommended_height: 1240,
        },
        FormatPreset {
            id: "a5_portrait".to_string(),
            label: "A5 kaart staand (148×210 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "2:3".to_string(),
            recommended_width: 1748,
            recommended_height: 2480,
        },
        FormatPreset {
            id: "a5_landscape".to_string(),
            label: "A5 kaart liggend (210×148 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "3:2".to_string(),
            recommended_width: 2480,
            recommended_height: 1748,
        },
        FormatPreset {
            id: "a4_portrait".to_string(),
            label: "A4 poster/kaart staand (210×297 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "2:3".to_string(),
            recommended_width: 2480,
            recommended_height: 3508,
        },
        FormatPreset {
            id: "a4_landscape".to_string(),
            label: "A4 poster/kaart liggend (297×210 mm)".to_string(),
            group: FormatGroup::Print,
            aspect_ratio: "3:2".to_string(),
            recommended_width: 3508,
            recommended_height: 2480,
        },
    ]
}

pub fn resolve_format(format_id: &str) -> FormatPreset {
    let formats = default_formats();
    formats
        .iter()
        .find(|f| f.id == format_id)
        .cloned()
        .unwrap_or_else(|| {
            formats
                .into_iter()
                .find(|f| f.id == "3:4")
                .expect("3:4 preset must exist")
        })
}
