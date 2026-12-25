//! Primary Gemini image generation & editing via the Interactions API
//! (`POST /v1beta/interactions` with `Api-Revision: 2026-05-20`).

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use reqwest::Client;
use serde_json::{json, Value};

use crate::error::AppError;
use crate::gemini::client::{
    build_headers, map_http_error, map_reqwest_error, strip_data_url_prefix, strip_model_prefix,
    GEMINI_API_BASE, INTERACTIONS_API_REVISION, TIMEOUT_IMAGE,
};
use crate::gemini::{GeneratedImagePayload, ImageGenerationRequest};

/// Determine whether an error returned by the Interactions API indicates the endpoint
/// or selected model does not support Interactions and should fall back to `generateContent`.
pub fn should_fallback_to_generate_content(status_code: u16, body: &str) -> bool {
    if matches!(status_code, 404 | 405 | 501) {
        return true;
    }
    if status_code == 400 {
        let lower = body.to_lowercase();
        return lower.contains("interaction")
            || lower.contains("unsupported")
            || lower.contains("not supported")
            || lower.contains("unknown field")
            || lower.contains("response_format")
            || lower.contains("model not found");
    }
    false
}

/// Build the JSON payload for `POST /v1beta/interactions`.
pub fn build_interactions_payload(req: &ImageGenerationRequest) -> Value {
    let mut input_blocks = Vec::with_capacity(1 + req.images.len());
    input_blocks.push(json!({
        "type": "text",
        "text": req.prompt,
    }));

    for img in &req.images {
        input_blocks.push(json!({
            "type": "image",
            "mime_type": img.mime_type,
            "data": img.data_base64,
        }));
    }

    let mut payload = json!({
        "model": strip_model_prefix(&req.model_id),
        "input": input_blocks,
        "response_format": {
            "type": "image",
            "mime_type": "image/png",
            "aspect_ratio": req.aspect_ratio,
            "image_size": req.image_size,
        }
    });
    if req.use_google_search {
        payload["tools"] = json!([{ "type": "google_search" }]);
    }
    payload
}

/// Outcome of calling the Interactions API.
pub enum InteractionsOutcome {
    Success(GeneratedImagePayload),
    FallbackRecommended(AppError),
}

/// Call `POST /v1beta/interactions` once for image generation, editing, or AI upscale.
pub async fn generate_via_interactions(
    client: &Client,
    api_key: &str,
    req: &ImageGenerationRequest,
) -> Result<InteractionsOutcome, AppError> {
    let url = format!("{GEMINI_API_BASE}/interactions");
    let headers = build_headers(api_key, Some(INTERACTIONS_API_REVISION))?;
    let payload = build_interactions_payload(req);

    let response = client
        .post(&url)
        .headers(headers)
        .json(&payload)
        .timeout(TIMEOUT_IMAGE)
        .send()
        .await
        .map_err(|err| map_reqwest_error(&err, api_key))?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|err| map_reqwest_error(&err, api_key))?;

    if !status.is_success() {
        let err = map_http_error(status, &body, api_key);
        if should_fallback_to_generate_content(status.as_u16(), &body) {
            return Ok(InteractionsOutcome::FallbackRecommended(err));
        }
        return Err(err);
    }

    let parsed: Value = serde_json::from_str(&body).map_err(|err| AppError {
        code: "API_PARSE_ERROR".to_string(),
        message: format!("Het antwoord van Gemini kon niet worden gelezen: {err}"),
        retryable: false,
    })?;

    match parse_interactions_image(&parsed) {
        Some(image) => Ok(InteractionsOutcome::Success(image)),
        None => Err(AppError::content_blocked()),
    }
}

/// Robustly extract image bytes from Interactions API JSON responses.
/// Supports `output_image`, `outputs[]`, and `steps[].content[]`.
pub fn parse_interactions_image(value: &Value) -> Option<GeneratedImagePayload> {
    // 1. Direct `output_image` object or base64 string.
    if let Some(output_img) = value.get("output_image") {
        if let Some(payload) = extract_image_from_node(output_img) {
            return Some(payload);
        }
    }

    // 2. Top-level `outputs[]` array.
    if let Some(outputs) = value.get("outputs").and_then(|v| v.as_array()) {
        for item in outputs {
            if let Some(payload) = extract_image_from_node(item) {
                return Some(payload);
            }
        }
    }

    // 3. `steps[].content[]` nested blocks.
    if let Some(steps) = value.get("steps").and_then(|v| v.as_array()) {
        for step in steps {
            if let Some(content) = step.get("content").and_then(|v| v.as_array()) {
                for block in content {
                    if let Some(payload) = extract_image_from_node(block) {
                        return Some(payload);
                    }
                }
            }
            if let Some(payload) = extract_image_from_node(step) {
                return Some(payload);
            }
        }
    }

    None
}

fn extract_image_from_node(node: &Value) -> Option<GeneratedImagePayload> {
    if let Some(raw_str) = node.as_str() {
        return decode_base64_image(raw_str, None);
    }

    let obj = node.as_object()?;
    let node_type = obj.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let mime_hint = obj
        .get("mime_type")
        .or_else(|| obj.get("mimeType"))
        .and_then(|m| m.as_str());

    // Handle direct `{ type: "image", data: "...", mime_type: "image/png" }`
    if let Some(data) = obj.get("data").and_then(|d| d.as_str()) {
        let is_image_like = node_type.is_empty()
            || node_type.eq_ignore_ascii_case("image")
            || mime_hint
                .map(|m| m.to_lowercase().starts_with("image/"))
                .unwrap_or(false);
        if is_image_like {
            if let Some(decoded) = decode_base64_image(data, mime_hint) {
                return Some(decoded);
            }
        }
    }

    // Handle `{ inlineData: { data, mimeType } }` or `{ inline_data: ... }`
    if let Some(inline) = obj.get("inlineData").or_else(|| obj.get("inline_data")) {
        if let Some(decoded) = extract_image_from_node(inline) {
            return Some(decoded);
        }
    }

    // Handle `{ image: { ... } }`
    if let Some(nested) = obj.get("image") {
        if let Some(decoded) = extract_image_from_node(nested) {
            return Some(decoded);
        }
    }

    None
}

fn decode_base64_image(raw: &str, mime_hint: Option<&str>) -> Option<GeneratedImagePayload> {
    let (data_url_mime, clean_b64) = strip_data_url_prefix(raw);
    if clean_b64.is_empty() {
        return None;
    }
    // Strip embedded whitespace/newlines that some encoders produce.
    let compact: String = clean_b64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = BASE64_STANDARD.decode(&compact).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let mime_type = data_url_mime
        .or(mime_hint)
        .filter(|m| !m.trim().is_empty())
        .map(|m| m.to_string())
        .unwrap_or_else(|| detect_image_mime(&bytes).to_string());

    Some(GeneratedImagePayload {
        bytes,
        mime_type,
        used_fallback: false,
    })
}

/// Infer image MIME type from magic bytes when a response omits `mime_type`.
pub fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else {
        "image/png"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gemini::InlineImage;

    const SAMPLE_PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];

    #[test]
    fn builds_interactions_payload_without_models_prefix() {
        let req = ImageGenerationRequest {
            model_id: "models/gemini-nano-banana-3".to_string(),
            prompt: "Verjaardagskaart".to_string(),
            images: vec![InlineImage {
                mime_type: "image/jpeg".to_string(),
                data_base64: "AAAA".to_string(),
            }],
            aspect_ratio: "3:4".to_string(),
            image_size: "1K".to_string(),
            use_google_search: false,
        };
        let payload = build_interactions_payload(&req);
        assert_eq!(payload["model"], "gemini-nano-banana-3");
        assert!(payload.get("tools").is_none());
        assert_eq!(payload["response_format"]["type"], "image");
        assert_eq!(payload["response_format"]["aspect_ratio"], "3:4");
        assert_eq!(payload["response_format"]["image_size"], "1K");
        assert_eq!(payload["input"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn parses_output_image_outputs_and_steps() {
        let b64 = BASE64_STANDARD.encode(SAMPLE_PNG);

        let v1 = json!({ "output_image": { "mime_type": "image/png", "data": b64 } });
        assert_eq!(parse_interactions_image(&v1).unwrap().bytes, SAMPLE_PNG);

        let v2 = json!({
            "outputs": [
                { "type": "text", "text": "Klaar" },
                { "type": "image", "mime_type": "image/png", "data": b64 }
            ]
        });
        assert_eq!(parse_interactions_image(&v2).unwrap().bytes, SAMPLE_PNG);

        let v3 = json!({
            "steps": [
                {
                    "content": [
                        { "type": "image", "data": format!("data:image/png;base64,{b64}") }
                    ]
                }
            ]
        });
        let parsed = parse_interactions_image(&v3).unwrap();
        assert_eq!(parsed.bytes, SAMPLE_PNG);
        assert_eq!(parsed.mime_type, "image/png");
    }

    #[test]
    fn detects_fallback_eligible_responses() {
        assert!(should_fallback_to_generate_content(404, "Not found"));
        assert!(should_fallback_to_generate_content(
            400,
            "Unknown field response_format"
        ));
        assert!(!should_fallback_to_generate_content(401, "Unauthorized"));
        assert!(!should_fallback_to_generate_content(429, "Rate limit"));
    }
}
