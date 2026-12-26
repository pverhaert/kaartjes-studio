//! Gemini chat calls for concise Dutch clarifying questions and prompt enhancement
//! via `POST /v1beta/{model}:generateContent`.

use reqwest::Client;
use serde_json::{json, Value};

use crate::error::AppError;
use crate::gemini::client::{
    build_headers, map_http_error, map_reqwest_error, normalize_model_resource_name,
    GEMINI_API_BASE, TIMEOUT_CHAT,
};
use crate::gemini::InlineImage;

#[derive(Debug, Clone)]
pub struct ChatHistoryEntry {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClarifyChatResponse {
    pub reply: String,
    pub suggested_prompt: Option<String>,
    pub ready_to_generate: bool,
}

const CLARIFY_JSON_FORMAT_RULE: &str = "\n\n## Verplicht JSON-uitvoerformaat\nRetourneer uitsluitend één geldig JSON-object met exact deze sleutels (gebruik geen andere sleutels zoals inleiding, vragen of afsluiting):\n{\"reply\": \"<korte Nederlandse reactie met eventuele genummerde vragen>\", \"suggestedPrompt\": \"<optionele kant-en-klare prompt of null>\", \"readyToGenerate\": <true|false>}";

/// Call the selected Gemini chat model for concise Dutch clarifying questions or iteration advice.
/// Uses JSON output mode with an explicit `responseSchema` and graceful fallback for older models.
pub async fn send_clarifying_chat(
    client: &Client,
    api_key: &str,
    model_id: &str,
    system_instruction: &str,
    history: &[ChatHistoryEntry],
    user_message: &str,
    selected_image: Option<&InlineImage>,
    use_google_search: bool,
) -> Result<ClarifyChatResponse, AppError> {
    let mut contents = Vec::with_capacity(history.len() + 1);
    for entry in history {
        let gemini_role = if entry.role.eq_ignore_ascii_case("assistant") {
            "model"
        } else {
            "user"
        };
        contents.push(json!({
            "role": gemini_role,
            "parts": [{ "text": entry.content }],
        }));
    }

    let mut user_parts = Vec::with_capacity(if selected_image.is_some() { 2 } else { 1 });
    if let Some(img) = selected_image {
        user_parts.push(json!({
            "inlineData": {
                "mimeType": img.mime_type,
                "data": img.data_base64,
            }
        }));
    }
    user_parts.push(json!({ "text": user_message }));

    contents.push(json!({
        "role": "user",
        "parts": user_parts,
    }));

    let full_system_instruction = format!("{system_instruction}{CLARIFY_JSON_FORMAT_RULE}");

    let mut json_payload = json!({
        "systemInstruction": {
            "parts": [{ "text": full_system_instruction }],
        },
        "contents": contents,
        "generationConfig": {
            "temperature": 0.4,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "reply": { "type": "STRING" },
                    "suggestedPrompt": { "type": "STRING", "nullable": true },
                    "readyToGenerate": { "type": "BOOLEAN" }
                },
                "required": ["reply", "readyToGenerate"]
            }
        }
    });
    if use_google_search {
        json_payload["tools"] = json!([{ "google_search": {} }]);
    }

    let raw_text = match post_generate_content_text(client, api_key, model_id, &json_payload).await {
        Ok(text) => text,
        Err(err) if err.code == "API_BAD_REQUEST" && use_google_search => {
            // Some models reject combining `google_search` with `responseSchema`/`responseMimeType`.
            let mut search_plain = json!({
                "systemInstruction": {
                    "parts": [{ "text": system_instruction }],
                },
                "contents": json_payload["contents"],
                "tools": [{ "google_search": {} }],
                "generationConfig": {
                    "temperature": 0.4,
                }
            });
            match post_generate_content_text(client, api_key, model_id, &search_plain).await {
                Ok(text) => text,
                Err(err2) if err2.code == "API_BAD_REQUEST" => {
                    // Fallback without tools if the selected model does not support Google Search grounding.
                    search_plain.as_object_mut().map(|m| m.remove("tools"));
                    post_generate_content_text(client, api_key, model_id, &search_plain).await?
                }
                Err(err2) => return Err(err2),
            }
        }
        Err(err) if err.code == "API_BAD_REQUEST" => {
            // Older models may reject `responseSchema` or `responseMimeType: "application/json"`.
            let plain_payload = json!({
                "systemInstruction": {
                    "parts": [{ "text": system_instruction }],
                },
                "contents": json_payload["contents"],
                "generationConfig": {
                    "temperature": 0.4,
                }
            });
            post_generate_content_text(client, api_key, model_id, &plain_payload).await?
        }
        Err(err) => return Err(err),
    };

    Ok(parse_clarify_response(&raw_text))
}

/// Enhance the user's card prompt via the selected Gemini chat model.
/// Google Search grounding is only attached when `use_google_search` is explicitly `true`.
pub async fn enhance_prompt_text(
    client: &Client,
    api_key: &str,
    model_id: &str,
    system_instruction: &str,
    user_prompt: &str,
    use_google_search: bool,
) -> Result<String, AppError> {
    let mut payload = json!({
        "systemInstruction": {
            "parts": [{ "text": system_instruction }],
        },
        "contents": [
            {
                "role": "user",
                "parts": [{ "text": user_prompt }],
            }
        ],
        "generationConfig": {
            "temperature": 0.5,
        }
    });
    if use_google_search {
        payload["tools"] = json!([{ "google_search": {} }]);
    }

    let raw_text = match post_generate_content_text(client, api_key, model_id, &payload).await {
        Ok(text) => text,
        Err(err) if err.code == "API_BAD_REQUEST" && use_google_search => {
            // Fallback without tools if the selected model rejects `google_search`.
            let mut plain = payload.clone();
            if let Some(obj) = plain.as_object_mut() {
                obj.remove("tools");
            }
            post_generate_content_text(client, api_key, model_id, &plain).await?
        }
        Err(err) => return Err(err),
    };
    let cleaned = clean_enhanced_prompt(&raw_text);
    if cleaned.is_empty() {
        return Err(AppError {
            code: "CONTENT_BLOCKED".to_string(),
            message: "Gemini gaf geen verbeterde prompt terug. Probeer het opnieuw.".to_string(),
            retryable: false,
        });
    }
    Ok(cleaned)
}

/// Shared helper for text-returning `generateContent` calls.
pub async fn post_generate_content_text(
    client: &Client,
    api_key: &str,
    model_id: &str,
    payload: &Value,
) -> Result<String, AppError> {
    let model_resource = normalize_model_resource_name(model_id);
    let url = format!("{GEMINI_API_BASE}/{model_resource}:generateContent");
    let headers = build_headers(api_key, None)?;

    let response = client
        .post(&url)
        .headers(headers)
        .json(payload)
        .timeout(TIMEOUT_CHAT)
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

    extract_text_from_generate_content(&parsed)
}

/// Extract concatenated text parts from a `generateContent` response.
pub fn extract_text_from_generate_content(value: &Value) -> Result<String, AppError> {
    let mut chunks = Vec::new();
    if let Some(candidates) = value.get("candidates").and_then(|c| c.as_array()) {
        if let Some(parts) = candidates
            .first()
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(|p| p.as_array())
        {
            for part in parts {
                if let Some(text) = part.get("text").and_then(|t| t.as_str()) {
                    chunks.push(text);
                }
            }
        }
    }

    let joined = chunks.join("").trim().to_string();
    if joined.is_empty() {
        return Err(AppError {
            code: "CONTENT_BLOCKED".to_string(),
            message: "Gemini heeft geen tekst teruggegeven. Pas je bericht aan en probeer opnieuw."
                .to_string(),
            retryable: false,
        });
    }
    Ok(joined)
}

/// Parse a clarifying-questions response, accepting strict JSON, fenced JSON,
/// alternate Dutch/English Q&A JSON shapes, or plain text — never exposing raw JSON to the UI.
pub fn parse_clarify_response(raw_text: &str) -> ClarifyChatResponse {
    let stripped = strip_markdown_code_fence(raw_text);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&stripped) {
        let suggested_prompt = map
            .get("suggestedPrompt")
            .or_else(|| map.get("suggested_prompt"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let ready_to_generate = map
            .get("readyToGenerate")
            .or_else(|| map.get("ready_to_generate"))
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        // 1. Preferred schema: `{ reply, suggestedPrompt?, readyToGenerate }`.
        if let Some(reply) = first_non_empty_str(&map, &["reply"]) {
            return ClarifyChatResponse {
                reply: strip_fancy_dashes(&reply),
                suggested_prompt: suggested_prompt.map(|s| strip_fancy_dashes(&s)),
                ready_to_generate,
            };
        }

        // 2. Alternate structured Q&A shape: `{ inleiding/intro/greeting, vragen/questions, afsluiting/outro/closing }`.
        let intro = first_non_empty_str(&map, &["inleiding", "intro", "greeting", "opening", "samenvatting"]);
        let questions = extract_questions_list(&map);
        let closing = first_non_empty_str(&map, &["afsluiting", "outro", "closing", "slot"]);
        if intro.is_some() || !questions.is_empty() || closing.is_some() {
            let mut sections = Vec::new();
            if let Some(text) = intro {
                sections.push(text);
            }
            if !questions.is_empty() {
                let numbered = questions
                    .iter()
                    .enumerate()
                    .map(|(i, q)| format!("{}. {}", i + 1, q))
                    .collect::<Vec<_>>()
                    .join("\n");
                sections.push(numbered);
            }
            if let Some(text) = closing {
                sections.push(text);
            }
            return ClarifyChatResponse {
                reply: strip_fancy_dashes(&sections.join("\n\n")),
                suggested_prompt: suggested_prompt.map(|s| strip_fancy_dashes(&s)),
                ready_to_generate,
            };
        }

        // 3. Alternate single-message keys.
        if let Some(reply) =
            first_non_empty_str(&map, &["message", "text", "response", "antwoord", "output", "content"])
        {
            return ClarifyChatResponse {
                reply: strip_fancy_dashes(&reply),
                suggested_prompt: suggested_prompt.map(|s| strip_fancy_dashes(&s)),
                ready_to_generate,
            };
        }

        // 4. Last-resort safe extraction so raw JSON braces/keys never reach the chat UI.
        let mut fallback_parts = Vec::new();
        for value in map.values() {
            if let Some(s) = value.as_str().map(str::trim).filter(|s| !s.is_empty()) {
                fallback_parts.push(s.to_string());
            } else if let Some(arr) = value.as_array() {
                for item in arr {
                    if let Some(q) = extract_question_text(item) {
                        fallback_parts.push(format!("- {q}"));
                    }
                }
            }
        }
        let reply = if fallback_parts.is_empty() {
            "Vertel gerust nog iets meer over wat je wilt aanpassen, of klik op Direct genereren.".to_string()
        } else {
            fallback_parts.join("\n\n")
        };
        return ClarifyChatResponse {
            reply: strip_fancy_dashes(&reply),
            suggested_prompt: suggested_prompt.map(|s| strip_fancy_dashes(&s)),
            ready_to_generate,
        };
    }

    ClarifyChatResponse {
        reply: strip_fancy_dashes(raw_text.trim()),
        suggested_prompt: None,
        ready_to_generate: false,
    }
}

fn first_non_empty_str(map: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    for key in keys {
        if let Some(s) = map.get(*key).and_then(|v| v.as_str()) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn extract_questions_list(map: &serde_json::Map<String, Value>) -> Vec<String> {
    let Some(arr) = map
        .get("vragen")
        .or_else(|| map.get("questions"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };
    arr.iter().filter_map(extract_question_text).collect()
}

fn extract_question_text(value: &Value) -> Option<String> {
    if let Some(s) = value.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(obj) = value.as_object() {
        return first_non_empty_str(obj, &["vraag", "question", "text", "label", "content"]);
    }
    None
}

fn strip_fancy_dashes(input: &str) -> String {
    input
        .replace(" \u{2014} ", ", ")
        .replace('\u{2014}', ", ")
        .replace('\u{2013}', "-")
}

fn clean_enhanced_prompt(raw: &str) -> String {
    let unfenced = strip_markdown_code_fence(raw);
    let trimmed = unfenced.trim();
    let stripped = if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed[1..trimmed.len() - 1].trim()
    } else {
        trimmed
    };
    strip_fancy_dashes(stripped)
}

fn strip_markdown_code_fence(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest
            .split_once('\n')
            .map(|(_, body)| body)
            .unwrap_or(rest);
        after_lang
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim()
            .to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_strict_and_fenced_clarify_json() {
        let strict =
            r#"{"reply":"Welke sfeer wil je?","suggestedPrompt":"Warme aquarel kaart","readyToGenerate":true}"#;
        let r1 = parse_clarify_response(strict);
        assert_eq!(r1.reply, "Welke sfeer wil je?");
        assert_eq!(r1.suggested_prompt.as_deref(), Some("Warme aquarel kaart"));
        assert!(r1.ready_to_generate);

        let fenced = "```json\n{\"reply\":\"Vertel meer over de achtergrond.\",\"suggestedPrompt\":null,\"readyToGenerate\":false}\n```";
        let r2 = parse_clarify_response(fenced);
        assert_eq!(r2.reply, "Vertel meer over de achtergrond.");
        assert_eq!(r2.suggested_prompt, None);
        assert!(!r2.ready_to_generate);
    }

    #[test]
    fn falls_back_to_plain_text_reply() {
        let raw = "Leuk idee! Zal ik er een rustige tuinachtergrond bij doen?";
        let parsed = parse_clarify_response(raw);
        assert_eq!(parsed.reply, raw);
        assert!(!parsed.ready_to_generate);
    }

    #[test]
    fn cleans_enhanced_prompt_quotes_and_fences() {
        assert_eq!(
            clean_enhanced_prompt("\"Feestelijk aquarel kaartje met zachte ballonnen\""),
            "Feestelijk aquarel kaartje met zachte ballonnen"
        );
        assert_eq!(
            clean_enhanced_prompt("```\nWarme kerstkaart in gouache\n```"),
            "Warme kerstkaart in gouache"
        );
    }

    #[test]
    fn formats_dutch_inleiding_vragen_afsluiting_json_as_readable_prose() {
        let raw = r#"{
  "inleiding": "Leuk idee voor het geselecteerde kaartje!",
  "vragen": [
    "Waar wil je het rendier precies plaatsen?",
    "Moet het rendier realistisch of juist in dezelfde tekenstijl blijven?"
  ],
  "afsluiting": "Laat het maar weten of klik op Direct genereren."
}"#;
        let parsed = parse_clarify_response(raw);
        assert!(!parsed.reply.contains('{'));
        assert!(!parsed.reply.contains('}'));
        assert!(!parsed.reply.contains("inleiding"));
        assert!(!parsed.reply.contains("vragen"));
        assert!(!parsed.reply.contains("afsluiting"));
        assert!(parsed.reply.contains("Leuk idee voor het geselecteerde kaartje!"));
        assert!(parsed.reply.contains("1. Waar wil je het rendier precies plaatsen?"));
        assert!(parsed.reply.contains("2. Moet het rendier realistisch of juist in dezelfde tekenstijl blijven?"));
        assert!(parsed.reply.contains("Laat het maar weten of klik op Direct genereren."));

        let fenced_obj_questions = "```json\n{\"intro\":\"Prima!\",\"questions\":[{\"vraag\":\"Welke kleur lichtjes?\"}],\"closing\":\"Zeg het maar.\"}\n```";
        let parsed2 = parse_clarify_response(fenced_obj_questions);
        assert!(!parsed2.reply.contains('{'));
        assert!(!parsed2.reply.contains('}'));
        assert!(parsed2.reply.contains("1. Welke kleur lichtjes?"));
    }

    #[test]
    fn extracts_alternate_reply_keys_without_raw_json() {
        let raw = r#"{"antwoord":"Ik houd het rendier subtiel op de achtergrond."}"#;
        let parsed = parse_clarify_response(raw);
        assert_eq!(parsed.reply, "Ik houd het rendier subtiel op de achtergrond.");
        assert!(!parsed.reply.contains('{'));
    }
}
