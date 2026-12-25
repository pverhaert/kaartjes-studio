//! In-app recorded audio transcription via the selected Gemini chat model.

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use reqwest::Client;
use serde_json::json;

use crate::error::AppError;
use crate::gemini::chat::post_generate_content_text;
use crate::gemini::client::strip_data_url_prefix;

pub use crate::storage::MAX_AUDIO_BYTES;

/// Validate base64 audio bytes and normalize the MIME type for Gemini `inlineData`.
pub fn validate_audio_input(mime_type: &str, audio_base64: &str) -> Result<(String, String), AppError> {
    let (data_url_mime, clean_b64) = strip_data_url_prefix(audio_base64);
    let compact: String = clean_b64.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.is_empty() {
        return Err(AppError {
            code: "INVALID_AUDIO_INPUT".to_string(),
            message: "De spraakopname is leeg. Spreek eerst iets in en probeer opnieuw."
                .to_string(),
            retryable: false,
        });
    }

    let decoded = BASE64_STANDARD.decode(&compact).map_err(|_| AppError {
        code: "INVALID_AUDIO_INPUT".to_string(),
        message: "De spraakopname kon niet worden gelezen. Probeer opnieuw op te nemen."
            .to_string(),
        retryable: false,
    })?;

    if decoded.len() > MAX_AUDIO_BYTES {
        return Err(AppError::audio_too_large());
    }

    let raw_mime = data_url_mime
        .filter(|m| !m.trim().is_empty())
        .unwrap_or(mime_type)
        .trim();
    let normalized_mime = raw_mime
        .split(';')
        .next()
        .unwrap_or("audio/webm")
        .trim()
        .to_lowercase();

    let safe_mime = match normalized_mime.as_str() {
        "audio/webm" | "audio/wav" | "audio/x-wav" | "audio/ogg" | "audio/mp3" | "audio/mpeg"
        | "audio/mp4" | "audio/aac" | "audio/flac" | "audio/m4a" | "audio/x-m4a" => normalized_mime,
        other if other.starts_with("audio/") => other.to_string(),
        _ => "audio/webm".to_string(),
    };

    Ok((safe_mime, compact))
}

/// Send recorded audio inline to the selected Gemini chat model for Dutch transcription.
pub async fn transcribe_audio_clip(
    client: &Client,
    api_key: &str,
    model_id: &str,
    instruction_prompt: &str,
    mime_type: &str,
    audio_base64: &str,
) -> Result<String, AppError> {
    let (safe_mime, clean_b64) = validate_audio_input(mime_type, audio_base64)?;

    let payload = json!({
        "contents": [
            {
                "role": "user",
                "parts": [
                    { "text": instruction_prompt },
                    {
                        "inlineData": {
                            "mimeType": safe_mime,
                            "data": clean_b64,
                        }
                    }
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
        }
    });

    let transcript = post_generate_content_text(client, api_key, model_id, &payload).await?;
    Ok(transcript.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_audio_mime_with_codecs() {
        let b64 = BASE64_STANDARD.encode(b"fake-audio-bytes");
        let (mime, data) = validate_audio_input("audio/webm;codecs=opus", &b64).unwrap();
        assert_eq!(mime, "audio/webm");
        assert_eq!(data, b64);
    }

    #[test]
    fn rejects_empty_or_oversized_audio() {
        assert_eq!(
            validate_audio_input("audio/webm", "   ").unwrap_err().code,
            "INVALID_AUDIO_INPUT"
        );
        let huge = vec![0u8; MAX_AUDIO_BYTES + 1];
        let huge_b64 = BASE64_STANDARD.encode(&huge);
        assert_eq!(
            validate_audio_input("audio/wav", &huge_b64)
                .unwrap_err()
                .code,
            "AUDIO_TOO_LARGE"
        );
    }
}
