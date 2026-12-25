//! Shared HTTP client utilities, headers, timeouts, secret redaction, and error mapping
//! for all Gemini REST API calls.

use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE};
use reqwest::{Client, StatusCode};

use crate::error::AppError;
use crate::security::redact_secret as security_redact_secret;

pub const GEMINI_API_BASE: &str = "https://generativelanguage.googleapis.com/v1beta";
pub const INTERACTIONS_API_REVISION: &str = "2026-05-20";

pub const TIMEOUT_MODELS: Duration = Duration::from_secs(15);
pub const TIMEOUT_CHAT: Duration = Duration::from_secs(60);
pub const TIMEOUT_IMAGE: Duration = Duration::from_secs(120);
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// Build a reusable `reqwest::Client` backed by `rustls-tls` (no OpenSSL dependency).
pub fn build_http_client() -> Result<Client, AppError> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .user_agent("KaartjesStudio/0.1.0")
        .build()
        .map_err(|err| AppError {
            code: "NETWORK_ERROR".to_string(),
            message: format!(
                "De HTTP-client voor Gemini kon niet worden geïnitialiseerd: {}",
                err
            ),
            retryable: false,
        })
}

/// Build default Gemini REST API headers using `x-goog-api-key` (never URL query params).
pub fn build_headers(api_key: &str, api_revision: Option<&str>) -> Result<HeaderMap, AppError> {
    let mut headers = HeaderMap::new();

    let key_value = HeaderValue::from_str(api_key.trim()).map_err(|_| AppError {
        code: "API_KEY_INVALID".to_string(),
        message: "Je Gemini API-key bevat ongeldige tekens. Controleer de sleutel in Instellingen."
            .to_string(),
        retryable: false,
    })?;
    headers.insert("x-goog-api-key", key_value);
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

    if let Some(revision) = api_revision {
        let rev_value = HeaderValue::from_str(revision).map_err(|_| AppError {
            code: "NETWORK_ERROR".to_string(),
            message: "Ongeldige API-revisie header.".to_string(),
            retryable: false,
        })?;
        headers.insert("Api-Revision", rev_value);
    }

    Ok(headers)
}

/// Remove any occurrence of the secret API key from error details or log strings.
pub fn redact_secret(text: &str, api_key: &str) -> String {
    security_redact_secret(text, api_key)
}

/// Ensure a model ID uses the `models/<name>` form expected by `:generateContent`.
pub fn normalize_model_resource_name(model_id: &str) -> String {
    let trimmed = model_id.trim().trim_start_matches('/');
    if trimmed.starts_with("models/") {
        trimmed.to_string()
    } else {
        format!("models/{trimmed}")
    }
}

/// Strip a leading `models/` prefix for APIs like Interactions that expect bare model names.
pub fn strip_model_prefix(model_id: &str) -> String {
    let trimmed = model_id.trim().trim_start_matches('/');
    trimmed
        .strip_prefix("models/")
        .unwrap_or(trimmed)
        .to_string()
}

/// Map a transport-level `reqwest::Error` into a standardized `AppError` with secret redaction.
pub fn map_reqwest_error(err: &reqwest::Error, api_key: &str) -> AppError {
    let detail = redact_secret(&err.to_string(), api_key);
    let message = if err.is_timeout() {
        "De verbinding met Gemini duurde te lang (time-out). Probeer het zo opnieuw.".to_string()
    } else if err.is_connect() {
        "Geen verbinding met de Gemini API. Controleer je internetverbinding.".to_string()
    } else {
        format!(
            "Geen verbinding met de Gemini API. Controleer je internetverbinding. ({})",
            truncate_detail(&detail, 140)
        )
    };

    AppError {
        code: "NETWORK_ERROR".to_string(),
        message,
        retryable: true,
    }
}

/// Extract a short human-readable error message from a Gemini JSON error body, if present.
pub fn extract_api_error_message(body: &str, api_key: &str) -> Option<String> {
    let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
    let msg = parsed
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
        .or_else(|| parsed.get("message").and_then(|m| m.as_str()))?;
    let clean = redact_secret(msg.trim(), api_key);
    if clean.is_empty() {
        None
    } else {
        Some(truncate_detail(&clean, 240))
    }
}

/// Map a non-2xx HTTP status code and optional body from Gemini into a standardized `AppError`.
pub fn map_http_error(status: StatusCode, body: &str, api_key: &str) -> AppError {
    let api_detail = extract_api_error_message(body, api_key);

    match status.as_u16() {
        401 => AppError::api_key_invalid(),
        403 => AppError::api_permission_denied(),
        404 => AppError::model_not_found(),
        429 => AppError::rate_limited(),
        400 => {
            // Some invalid API keys return HTTP 400 with "API key not valid" in Gemini API.
            let lower = api_detail.as_deref().unwrap_or("").to_lowercase();
            if lower.contains("api key not valid") || lower.contains("api_key_invalid") {
                return AppError::api_key_invalid();
            }
            if lower.contains("billing") || lower.contains("permission") {
                return AppError::api_permission_denied();
            }
            let suffix = api_detail
                .map(|d| format!(" ({d})"))
                .unwrap_or_default();
            AppError {
                code: "API_BAD_REQUEST".to_string(),
                message: format!("Gemini kon dit verzoek niet verwerken.{suffix}"),
                retryable: false,
            }
        }
        500..=599 => AppError::api_server_error(),
        code => {
            let suffix = api_detail
                .map(|d| format!(" ({d})"))
                .unwrap_or_default();
            AppError {
                code: format!("HTTP_{code}"),
                message: format!("Onverwachte fout van Gemini (HTTP {code}).{suffix}"),
                retryable: false,
            }
        }
    }
}

/// Percent-encode a query parameter value without pulling an extra crate.
pub fn encode_query_component(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// Strip an optional `data:<mime>;base64,` prefix from base64 data.
pub fn strip_data_url_prefix(input: &str) -> (Option<&str>, &str) {
    let trimmed = input.trim();
    if let Some(rest) = trimmed.strip_prefix("data:") {
        if let Some((meta, data)) = rest.split_once(',') {
            let mime = meta.split(';').next().filter(|m| !m.is_empty());
            return (mime, data.trim());
        }
    }
    (None, trimmed)
}

/// Truncate a diagnostic detail string cleanly on a UTF-8 char boundary.
fn truncate_detail(value: &str, max_chars: usize) -> String {
    let mut chars = value.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{collected}…")
    } else {
        collected
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_secret_from_text() {
        let key = "AIzaSySecretTestKey123456";
        let raw = format!("request failed for key {key} in upstream trace ({key})");
        let safe = redact_secret(&raw, key);
        assert!(!safe.contains(key));
        assert_eq!(
            safe,
            "request failed for key [REDACTED] in upstream trace ([REDACTED])"
        );
    }

    #[test]
    fn normalizes_and_strips_model_prefix() {
        assert_eq!(
            normalize_model_resource_name("gemini-2.5-flash"),
            "models/gemini-2.5-flash"
        );
        assert_eq!(
            normalize_model_resource_name("models/gemini-2.5-flash"),
            "models/gemini-2.5-flash"
        );
        assert_eq!(
            strip_model_prefix("models/gemini-3-pro-image"),
            "gemini-3-pro-image"
        );
        assert_eq!(strip_model_prefix("gemini-3-pro-image"), "gemini-3-pro-image");
    }

    #[test]
    fn maps_http_error_statuses_with_dutch_messages() {
        let key = "AIzaTestKey999";
        let e401 = map_http_error(StatusCode::UNAUTHORIZED, "", key);
        assert_eq!(e401.code, "API_KEY_INVALID");
        assert!(!e401.retryable);

        let e403 = map_http_error(StatusCode::FORBIDDEN, "", key);
        assert_eq!(e403.code, "API_PERMISSION_DENIED");
        assert!(!e403.retryable);

        let e404 = map_http_error(StatusCode::NOT_FOUND, "", key);
        assert_eq!(e404.code, "MODEL_NOT_FOUND");
        assert!(!e404.retryable);

        let e429 = map_http_error(StatusCode::TOO_MANY_REQUESTS, "", key);
        assert_eq!(e429.code, "RATE_LIMITED");
        assert!(e429.retryable);

        let e503 = map_http_error(StatusCode::SERVICE_UNAVAILABLE, "", key);
        assert_eq!(e503.code, "API_SERVER_ERROR");
        assert!(e503.retryable);

        let leaked_body = format!(r#"{{"error":{{"message":"Bad request with {key}"}}}}"#);
        let e400 = map_http_error(StatusCode::BAD_REQUEST, &leaked_body, key);
        assert!(!e400.message.contains(key));
        assert!(e400.message.contains("[REDACTED]"));
    }

    #[test]
    fn detects_api_key_invalid_on_400() {
        let body = r#"{"error":{"message":"API key not valid. Please pass a valid API key."}}"#;
        let err = map_http_error(StatusCode::BAD_REQUEST, body, "bad");
        assert_eq!(err.code, "API_KEY_INVALID");
        assert!(!err.retryable);
    }

    #[test]
    fn builds_headers_with_x_goog_api_key_and_revision() {
        let headers = build_headers("test-key", Some(INTERACTIONS_API_REVISION)).unwrap();
        assert_eq!(headers.get("x-goog-api-key").unwrap(), "test-key");
        assert_eq!(headers.get("Api-Revision").unwrap(), "2026-05-20");
    }

    #[test]
    fn encodes_query_component_safely() {
        assert_eq!(encode_query_component("abc+123/=="), "abc%2B123%2F%3D%3D");
    }

    #[test]
    fn strips_data_url_prefix() {
        let (mime, b64) = strip_data_url_prefix("data:image/webp;base64,AAAA");
        assert_eq!(mime, Some("image/webp"));
        assert_eq!(b64, "AAAA");

        let (mime2, b642) = strip_data_url_prefix("BBBB");
        assert_eq!(mime2, None);
        assert_eq!(b642, "BBBB");
    }
}
