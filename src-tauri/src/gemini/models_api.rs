//! Live Gemini model listing (`GET /v1beta/models`) with pagination and smart classification
//! for the Chat and Image dropdowns.

use reqwest::Client;
use serde::Deserialize;

use crate::error::AppError;
use crate::gemini::client::{
    build_headers, encode_query_component, map_http_error, map_reqwest_error, GEMINI_API_BASE,
    TIMEOUT_MODELS,
};
use crate::models::GeminiModelInfo;

const PAGE_SIZE: usize = 100;
const MAX_PAGES: usize = 20;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelsListResponse {
    #[serde(default)]
    models: Vec<RawGeminiModel>,
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawGeminiModel {
    name: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    supported_generation_methods: Vec<String>,
    #[serde(default)]
    actions: Vec<String>,
    #[serde(default)]
    input_token_limit: Option<u64>,
    #[serde(default)]
    output_token_limit: Option<u64>,
}

/// Fetch all live Gemini models using `pageSize=100` and `pageToken` pagination.
pub async fn fetch_live_models(
    client: &Client,
    api_key: &str,
) -> Result<Vec<GeminiModelInfo>, AppError> {
    let headers = build_headers(api_key, None)?;
    let mut collected = Vec::new();
    let mut page_token: Option<String> = None;

    for _ in 0..MAX_PAGES {
        let mut url = format!("{GEMINI_API_BASE}/models?pageSize={PAGE_SIZE}");
        if let Some(token) = page_token.as_deref() {
            if !token.is_empty() {
                url.push_str("&pageToken=");
                url.push_str(&encode_query_component(token));
            }
        }

        let response = client
            .get(&url)
            .headers(headers.clone())
            .timeout(TIMEOUT_MODELS)
            .send()
            .await
            .map_err(|err| map_reqwest_error(&err, api_key))?;

        let status = response.status();
        let body = response
            .text()
            .await
            .map_err(|err| map_reqwest_error(&err, api_key))?;

        if !status.is_success() {
            return Err(map_http_error(status, &body, api_key));
        }

        let parsed: ModelsListResponse = serde_json::from_str(&body).map_err(|err| AppError {
            code: "API_PARSE_ERROR".to_string(),
            message: format!("De modellenlijst van Gemini kon niet worden gelezen: {err}"),
            retryable: false,
        })?;

        for raw in parsed.models {
            collected.push(classify_raw_model(raw));
        }

        match parsed.next_page_token {
            Some(next) if !next.trim().is_empty() => page_token = Some(next),
            _ => break,
        }
    }

    // Deduplicate by ID while preserving order, then sort alphabetically by display name.
    collected.sort_by(|a, b| {
        a.display_name
            .to_lowercase()
            .cmp(&b.display_name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    collected.dedup_by(|a, b| a.id == b.id);

    Ok(collected)
}

/// Classify a raw Gemini model entry into dropdown recommendation flags:
/// `(is_recommended_chat, is_recommended_image, prefers_interactions_api)`.
pub fn classify_model(
    id: &str,
    display_name: &str,
    description: &str,
    supported_actions: &[String],
) -> (bool, bool, bool) {
    let id_lower = id.to_lowercase();
    let display_lower = display_name.to_lowercase();
    let desc_lower = description.to_lowercase();
    let id_and_display = format!("{id_lower} {display_lower}");
    let combined = format!("{id_and_display} {desc_lower}");

    let supports_generate_content = supported_actions
        .iter()
        .any(|a| a.eq_ignore_ascii_case("generateContent"));
    let supports_interactions = supported_actions.iter().any(|a| {
        let lower = a.to_lowercase();
        lower.contains("interaction")
    });
    let supports_image_action = supported_actions.iter().any(|a| {
        let lower = a.to_lowercase();
        lower.contains("image") || lower.contains("predict")
    });

    let is_embedding = id_and_display.contains("embed")
        || has_token(&id_and_display, "aqa")
        || desc_lower.contains("text embeddings")
        || desc_lower.contains("vector embeddings");
    let is_tts = has_token(&id_and_display, "tts")
        || id_and_display.contains("text-to-speech")
        || desc_lower.contains("text-to-speech");
    let is_transcribe = id_and_display.contains("whisper")
        || id_and_display.contains("transcribe")
        || id_and_display.contains("transcription")
        || id_and_display.contains("speech-to-text")
        || desc_lower.contains("speech-to-text");
    let is_music_or_audio_only = id_and_display.contains("lyria")
        || id_and_display.contains("music")
        || id_and_display.contains("native-audio")
        || has_token(&id_and_display, "audio")
        || desc_lower.contains("music generation")
        || desc_lower.contains("audio generation")
        || desc_lower.contains("audio-only");
    let is_video_or_world = has_token(&id_and_display, "veo")
        || has_token(&id_and_display, "omni")
        || has_token(&id_and_display, "genie")
        || combined.contains("video generation")
        || combined.contains("world generation");
    let is_robotics = combined.contains("robotics");
    let is_live_or_streaming = has_token(&id_and_display, "live")
        || id_and_display.contains("realtime")
        || has_token(&id_and_display, "bidi")
        || id_and_display.contains("streaming");
    let is_specialized_endpoint = id_and_display.contains("computer-use")
        || id_and_display.contains("computer use")
        || id_and_display.contains("deep-research")
        || id_and_display.contains("deep research");

    let is_excluded = is_embedding
        || is_tts
        || is_transcribe
        || is_music_or_audio_only
        || is_video_or_world
        || is_robotics
        || is_live_or_streaming
        || is_specialized_endpoint;

    let is_imagen = id_and_display.contains("imagen");
    let is_nano_banana = id_lower.contains("nano-banana") || display_lower.contains("nano banana");
    let is_image_named = is_nano_banana
        || id_lower.contains("image")
        || display_lower.contains("image generation");
    let desc_mentions_image_gen = desc_lower.contains("image generation")
        || desc_lower.contains("generate images")
        || desc_lower.contains("text-to-image")
        || desc_lower.contains("image output")
        || desc_lower.contains("images from text");

    let is_recommended_image = !is_excluded
        && (is_imagen || is_image_named || desc_mentions_image_gen || supports_image_action);

    let is_recommended_chat = supports_generate_content
        && !is_excluded
        && !is_recommended_image
        && !is_imagen
        && !is_image_named
        && !combined.contains("image-generation");

    // Modern Gemini image models prefer the Interactions API; classic Imagen / older models
    // use `generateContent` fallback.
    let prefers_interactions_api = is_recommended_image
        && !is_imagen
        && (supports_interactions
            || id_lower.contains("gemini-3")
            || id_lower.contains("nano-banana")
            || id_lower.contains("gemini-2.5-flash-image"));

    (
        is_recommended_chat,
        is_recommended_image,
        prefers_interactions_api,
    )
}

/// Match an exact alphanumeric token bounded by non-alphanumeric separators
/// (e.g. `live` matches `gemini-4-live` and `Live 1`, but not `delivery`).
fn has_token(text: &str, token: &str) -> bool {
    text.split(|c: char| !c.is_ascii_alphanumeric())
        .any(|part| part == token)
}

fn classify_raw_model(raw: RawGeminiModel) -> GeminiModelInfo {
    let mut supported_actions = raw.supported_generation_methods;
    for action in raw.actions {
        if !supported_actions
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(&action))
        {
            supported_actions.push(action);
        }
    }

    let display_name = raw
        .display_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            raw.name
                .strip_prefix("models/")
                .unwrap_or(&raw.name)
                .to_string()
        });
    let description = raw.description.unwrap_or_default();

    let (is_recommended_chat, is_recommended_image, prefers_interactions_api) =
        classify_model(&raw.name, &display_name, &description, &supported_actions);

    GeminiModelInfo {
        id: raw.name,
        display_name,
        description,
        supported_actions,
        is_recommended_chat,
        is_recommended_image,
        prefers_interactions_api,
        input_token_limit: raw.input_token_limit,
        output_token_limit: raw.output_token_limit,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acts(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn classifies_standard_chat_model() {
        let (chat, image, interactions) = classify_model(
            "models/gemini-2.5-flash",
            "Gemini 2.5 Flash",
            "Fast multimodal model for text and reasoning.",
            &acts(&["generateContent", "countTokens"]),
        );
        assert!(chat);
        assert!(!image);
        assert!(!interactions);
    }

    #[test]
    fn classifies_modern_image_models_for_interactions_api() {
        let (chat, image, interactions) = classify_model(
            "models/gemini-2.5-flash-image-preview",
            "Gemini 2.5 Flash Image Preview",
            "Native image generation model.",
            &acts(&["generateContent"]),
        );
        assert!(!chat);
        assert!(image);
        assert!(interactions);

        let (chat2, image2, interactions2) = classify_model(
            "models/gemini-nano-banana-3",
            "Nano Banana 3",
            "Creative card image generator.",
            &acts(&["generateContent", "createInteraction"]),
        );
        assert!(!chat2);
        assert!(image2);
        assert!(interactions2);
    }

    #[test]
    fn excludes_embedding_tts_and_video_models() {
        let (chat, image, _) = classify_model(
            "models/text-embedding-004",
            "Text Embedding 004",
            "Generates vector embeddings.",
            &acts(&["embedContent"]),
        );
        assert!(!chat);
        assert!(!image);

        let (chat_tts, image_tts, _) = classify_model(
            "models/gemini-2.5-flash-preview-tts",
            "Gemini 2.5 Flash TTS",
            "Text-to-speech model.",
            &acts(&["generateContent"]),
        );
        assert!(!chat_tts);
        assert!(!image_tts);

        let (chat_veo, image_veo, _) = classify_model(
            "models/veo-2.0-generate-001",
            "Veo 2",
            "Video generation model.",
            &acts(&["predictLongRunning"]),
        );
        assert!(!chat_veo);
        assert!(!image_veo);
    }

    #[test]
    fn classifies_imagen_as_image_without_interactions_preference() {
        let (chat, image, interactions) = classify_model(
            "models/imagen-3.0-generate-002",
            "Imagen 3",
            "High quality image generation.",
            &acts(&["predict"]),
        );
        assert!(!chat);
        assert!(image);
        assert!(!interactions);
    }

    #[test]
    fn classifies_live_catalog_models_strictly() {
        let chat_only = [
            ("models/gemini-helium", "Gemini Helium"),
            ("models/gemini-pro-latest", "Gemini Pro Latest"),
            ("models/gemma-4-26b-a4b-it", "Gemma 4 26B A4B IT"),
            ("models/gemma-4-31b-it", "Gemma 4 31B IT"),
        ];
        for (id, name) in chat_only {
            let (chat, image, interactions) = classify_model(
                id,
                name,
                "Multimodal model supporting text, images, and audio input.",
                &acts(&["generateContent"]),
            );
            assert!(chat, "expected chat=true for {name} ({id})");
            assert!(!image, "expected image=false for {name} ({id})");
            assert!(!interactions, "expected interactions=false for {name} ({id})");
        }

        let image_only = [
            ("models/gemini-nano-banana-3", "Nano Banana 3", true),
            ("models/gemini-nano-banana-2.1", "Nano Banana 2.1", true),
            ("models/gemini-2.5-flash-image", "Gemini 2.5 Flash Image", true),
            ("models/imagen-3.0-generate-002", "Imagen 3", false),
        ];
        for (id, name, expected_interactions) in image_only {
            let (chat, image, interactions) =
                classify_model(id, name, "", &acts(&["generateContent"]));
            assert!(!chat, "expected chat=false for {name} ({id})");
            assert!(image, "expected image=true for {name} ({id})");
            assert_eq!(
                interactions, expected_interactions,
                "unexpected interactions flag for {name} ({id})"
            );
        }

        let excluded = [
            ("models/gemini-omni-flash-preview", "Gemini Omni Flash Preview"),
            ("models/gemini-robotics-er-2-preview", "Gemini Robotics-ER 2 Preview"),
            (
                "models/gemini-robotics-er-2-streaming-preview",
                "Gemini Robotics-ER 2 Streaming Preview",
            ),
            ("models/gemini-transcribe-1", "Gemini Transcribe 1"),
            ("models/gemini-transcribe-live-1", "Gemini Transcribe Live 1"),
            ("models/genie-4", "Genie 4"),
            ("models/lyria-3-clip-preview", "Lyria 3 Clip Preview"),
            ("models/lyria-3-pro-preview", "Lyria 3 Pro Preview"),
            ("models/lyria-3.5", "Lyria 3.5"),
            ("models/lyria-4", "Lyria 4"),
        ];
        for (id, name) in excluded {
            let (chat, image, _) =
                classify_model(id, name, "", &acts(&["generateContent"]));
            assert!(!chat, "expected chat=false for excluded {name} ({id})");
            assert!(!image, "expected image=false for excluded {name} ({id})");
        }
    }
}
