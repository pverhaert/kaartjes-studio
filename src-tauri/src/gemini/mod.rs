//! Gemini REST API client module (all HTTP calls stay strictly in Rust).

pub mod chat;
pub mod client;
pub mod fallback_generate;
pub mod interactions;
pub mod models_api;
pub mod transcribe;

use std::time::Duration;

use reqwest::Client;

use crate::error::AppError;
use crate::gemini::fallback_generate::generate_via_generate_content;
use crate::gemini::interactions::{generate_via_interactions, InteractionsOutcome};

/// Inline image attachment sent to Gemini image generation/editing endpoints.
#[derive(Debug, Clone)]
pub struct InlineImage {
    pub mime_type: String,
    pub data_base64: String,
}

/// Request payload shared by the Interactions API and classic `generateContent` fallback.
#[derive(Debug, Clone)]
pub struct ImageGenerationRequest {
    pub model_id: String,
    pub prompt: String,
    pub images: Vec<InlineImage>,
    pub aspect_ratio: String,
    pub image_size: String, // "1K", "2K", or "4K"
    pub use_google_search: bool,
}

/// Decoded generated/upscaled image returned by Gemini.
#[derive(Debug, Clone)]
pub struct GeneratedImagePayload {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub used_fallback: bool,
}

/// Generate a single image using the preferred API (`interactions` or `generateContent`),
/// falling back cleanly once when Interactions rejects the model/endpoint, and performing
/// at most one short backoff retry on transient `429`/`5xx` responses.
pub async fn generate_image_with_fallback(
    client: &Client,
    api_key: &str,
    req: &ImageGenerationRequest,
    prefer_interactions: bool,
) -> Result<GeneratedImagePayload, AppError> {
    let mut last_err: Option<AppError> = None;

    for attempt in 0..=1 {
        let result = if prefer_interactions {
            match generate_via_interactions(client, api_key, req).await? {
                InteractionsOutcome::Success(img) => Ok(img),
                InteractionsOutcome::FallbackRecommended(_) => {
                    generate_via_generate_content(client, api_key, req).await
                }
            }
        } else {
            generate_via_generate_content(client, api_key, req).await
        };

        match result {
            Ok(img) => return Ok(img),
            Err(err) => {
                let can_retry = attempt == 0
                    && err.retryable
                    && matches!(err.code.as_str(), "RATE_LIMITED" | "API_SERVER_ERROR");
                if can_retry {
                    tokio::time::sleep(Duration::from_millis(1200)).await;
                    last_err = Some(err);
                    continue;
                }
                return Err(err);
            }
        }
    }

    Err(last_err.unwrap_or_else(AppError::api_server_error))
}
