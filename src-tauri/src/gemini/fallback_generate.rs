//! Fallback image generation & editing via classic `POST /v1beta/{model}:generateContent`
//! for models that do not support the Interactions API.

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use reqwest::Client;
use serde_json::{json, Value};

use crate::error::AppError;
use crate::gemini::client::{
    build_headers, map_http_error, map_reqwest_error, normalize_model_resource_name,
    strip_data_url_prefix, GEMINI_API_BASE, TIMEOUT_IMAGE,
};
use crate::gemini::interactions::detect_image_mime;
use crate::gemini::{GeneratedImagePayload, ImageGenerationRequest};

/// Build the JSON request body for classic `generateContent` image output.
pub fn build_generate_content_image_payload(req: &ImageGenerationRequest) -> Value {
    let mut parts = Vec::with_capacity(1 + req.images.len());
    parts.push(json!({ "text": req.prompt }));

    for img in &req.images {
        parts.push(json!({
            "inlineData": {
                "mimeType": img.mime_type,
                "data": img.data_base64,
            }
        }));
    }

    let mut payload = json!({
        "contents": [
            {
                "role": "user",
                "parts": parts,
            }
        ],
        "generationConfig": {
            "responseModalities": ["IMAGE", "TEXT"],
            "imageConfig": {
                "aspectRatio": req.aspect_ratio,
                "imageSize": req.image_size,
            }
        }
    });
    if req.use_google_search {
        payload["tools"] = json!([{ "google_search": {} }]);
    }
    payload
}

/// Execute image generation via `POST /v1beta/{model}:generateContent`.
pub async fn generate_via_generate_content(
    client: &Client,
    api_key: &str,
    req: &ImageGenerationRequest,
) -> Result<GeneratedImagePayload, AppError> {
    let model_resource = normalize_model_resource_name(&req.model_id);
    let url = format!("{GEMINI_API_BASE}/{model_resource}:generateContent");
    let headers = build_headers(api_key, None)?;
    let payload = build_generate_content_image_payload(req);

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
        return Err(map_http_error(status, &body, api_key));
    }

    let parsed: Value = serde_json::from_str(&body).map_err(|err| AppError {
        code: "API_PARSE_ERROR".to_string(),
        message: format!("Het antwoord van Gemini kon niet worden gelezen: {err}"),
        retryable: false,
    })?;

    parse_generate_content_image(&parsed)
}

/// Parse `candidates[].content.parts[].inlineData` and map safety/empty responses to `CONTENT_BLOCKED`.
pub fn parse_generate_content_image(value: &Value) -> Result<GeneratedImagePayload, AppError> {
    if let Some(candidates) = value.get("candidates").and_then(|c| c.as_array()) {
        for candidate in candidates {
            if let Some(parts) = candidate
                .get("content")
                .and_then(|c| c.get("parts"))
                .and_then(|p| p.as_array())
            {
                for part in parts {
                    if let Some(inline) =
                        part.get("inlineData").or_else(|| part.get("inline_data"))
                    {
                        let mime_hint = inline
                            .get("mimeType")
                            .or_else(|| inline.get("mime_type"))
                            .and_then(|m| m.as_str());
                        if let Some(raw_data) = inline.get("data").and_then(|d| d.as_str()) {
                            let (data_url_mime, clean_b64) = strip_data_url_prefix(raw_data);
                            let compact: String =
                                clean_b64.chars().filter(|c| !c.is_whitespace()).collect();
                            if let Ok(bytes) = BASE64_STANDARD.decode(&compact) {
                                if !bytes.is_empty() {
                                    let mime_type = data_url_mime
                                        .or(mime_hint)
                                        .filter(|m| !m.trim().is_empty())
                                        .map(|m| m.to_string())
                                        .unwrap_or_else(|| detect_image_mime(&bytes).to_string());
                                    return Ok(GeneratedImagePayload {
                                        bytes,
                                        mime_type,
                                        used_fallback: true,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let blocked_reason = value
        .get("promptFeedback")
        .and_then(|pf| pf.get("blockReason"))
        .and_then(|r| r.as_str())
        .or_else(|| {
            value
                .get("candidates")
                .and_then(|c| c.as_array())
                .and_then(|arr| arr.first())
                .and_then(|cand| cand.get("finishReason"))
                .and_then(|r| r.as_str())
                .filter(|r| !r.eq_ignore_ascii_case("STOP"))
        });

    let detail = blocked_reason
        .map(|r| format!(" ({r})"))
        .unwrap_or_default();

    Err(AppError {
        code: "CONTENT_BLOCKED".to_string(),
        message: format!(
            "Gemini heeft geen afbeelding teruggegeven (mogelijk door inhoudsfilters){detail}. Pas je prompt aan."
        ),
        retryable: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gemini::InlineImage;

    const SAMPLE_PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 9, 8, 7, 6];

    #[test]
    fn builds_generate_content_payload() {
        let req = ImageGenerationRequest {
            model_id: "gemini-2.0-flash-exp".to_string(),
            prompt: "Kaartje".to_string(),
            images: vec![InlineImage {
                mime_type: "image/png".to_string(),
                data_base64: "BBBB".to_string(),
            }],
            aspect_ratio: "2:3".to_string(),
            image_size: "2K".to_string(),
            use_google_search: false,
        };
        let payload = build_generate_content_image_payload(&req);
        assert!(payload.get("tools").is_none());
        assert_eq!(
            payload["generationConfig"]["responseModalities"],
            json!(["IMAGE", "TEXT"])
        );
        assert_eq!(
            payload["generationConfig"]["imageConfig"]["aspectRatio"],
            "2:3"
        );
        assert_eq!(
            payload["generationConfig"]["imageConfig"]["imageSize"],
            "2K"
        );
    }

    #[test]
    fn parses_inline_data_and_blocks_empty_response() {
        let b64 = BASE64_STANDARD.encode(SAMPLE_PNG);
        let ok = json!({
            "candidates": [{
                "content": {
                    "parts": [
                        { "text": "Alstublieft" },
                        { "inlineData": { "mimeType": "image/png", "data": b64 } }
                    ]
                }
            }]
        });
        let parsed = parse_generate_content_image(&ok).unwrap();
        assert_eq!(parsed.bytes, SAMPLE_PNG);
        assert!(parsed.used_fallback);

        let blocked = json!({
            "promptFeedback": { "blockReason": "SAFETY" }
        });
        let err = parse_generate_content_image(&blocked).unwrap_err();
        assert_eq!(err.code, "CONTENT_BLOCKED");
    }
}
