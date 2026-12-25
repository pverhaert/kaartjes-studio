use serde::{Deserialize, Serialize};
use std::fmt;

/// Uniform error object returned by all Tauri IPC commands (see SPECS.md §2.4 & §9.1).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message: String,
    pub retryable: bool,
}

pub type AppResult<T> = Result<T, AppError>;

impl AppError {
    pub fn new(code: impl Into<String>, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            retryable,
        }
    }

    pub fn api_key_missing() -> Self {
        Self::new(
            "API_KEY_MISSING",
            "Stel eerst je Gemini API-key in bij Instellingen.",
            false,
        )
    }

    pub fn api_key_invalid() -> Self {
        Self::new(
            "API_KEY_INVALID",
            "Je Gemini API-key lijkt ongeldig. Controleer de sleutel in Instellingen.",
            false,
        )
    }

    pub fn api_permission_denied() -> Self {
        Self::new(
            "API_PERMISSION_DENIED",
            "Geen toegang of facturering niet actief voor dit Gemini-model.",
            false,
        )
    }

    pub fn model_not_found() -> Self {
        Self::new(
            "MODEL_NOT_FOUND",
            "Het gekozen model is niet beschikbaar. Vernieuw de modellenlijst in Instellingen.",
            false,
        )
    }

    pub fn rate_limited() -> Self {
        Self::new(
            "RATE_LIMITED",
            "Te veel aanvragen naar Gemini. Wacht even en probeer opnieuw.",
            true,
        )
    }

    pub fn api_server_error() -> Self {
        Self::new(
            "API_SERVER_ERROR",
            "Gemini is tijdelijk niet beschikbaar. Probeer het zo nog eens.",
            true,
        )
    }

    pub fn network_error(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "Geen verbinding met de Gemini API. Controleer je internetverbinding.".to_string()
        } else {
            format!("Geen verbinding met de Gemini API. Controleer je internetverbinding. ({d})")
        };
        Self::new("NETWORK_ERROR", message, true)
    }

    pub fn content_blocked() -> Self {
        Self::new(
            "CONTENT_BLOCKED",
            "Gemini heeft geen afbeelding teruggegeven (mogelijk door inhoudsfilters). Pas je prompt aan.",
            false,
        )
    }

    pub fn invalid_image_input(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "Deze afbeelding kon niet worden gelezen. Gebruik PNG, JPG of WebP.".to_string()
        } else {
            format!("Deze afbeelding kon niet worden gelezen. Gebruik PNG, JPG of WebP. ({d})")
        };
        Self::new("INVALID_IMAGE_INPUT", message, false)
    }

    pub fn audio_too_large() -> Self {
        Self::new(
            "AUDIO_TOO_LARGE",
            "De spraakopname is te groot (max. 10 MB). Maak een kortere opname.",
            false,
        )
    }

    pub fn path_forbidden() -> Self {
        Self::new(
            "PATH_FORBIDDEN",
            "Ongeldig bestandspad gedetecteerd.",
            false,
        )
    }

    pub fn data_dir_unavailable(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "De ingestelde datamap is niet bereikbaar. Kies een andere map in Instellingen."
                .to_string()
        } else {
            format!(
                "De ingestelde datamap is niet bereikbaar. Kies een andere map in Instellingen. ({d})"
            )
        };
        Self::new("DATA_DIR_UNAVAILABLE", message, false)
    }

    pub fn skills_load_failed(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "De kaart-skills konden niet worden geladen. Herinstalleer de app of controleer de map skills/."
                .to_string()
        } else {
            format!(
                "De kaart-skills konden niet worden geladen. Herinstalleer de app of controleer de map skills/. ({d})"
            )
        };
        Self::new("SKILLS_LOAD_FAILED", message, false)
    }

    pub fn db_error(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "De lokale projectdatabase gaf een fout. Herstart de app.".to_string()
        } else {
            format!("De lokale projectdatabase gaf een fout. Herstart de app. ({d})")
        };
        Self::new("DB_ERROR", message, false)
    }

    pub fn export_error(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "Het exporteren is mislukt. Controleer of je schrijfrechten hebt in de gekozen map."
                .to_string()
        } else {
            format!(
                "Het exporteren is mislukt. Controleer of je schrijfrechten hebt in de gekozen map. ({d})"
            )
        };
        Self::new("EXPORT_ERROR", message, false)
    }

    pub fn not_found(what: impl Into<String>) -> Self {
        let w = what.into();
        let message = if w.trim().is_empty() {
            "Het opgevraagde onderdeel bestaat niet meer.".to_string()
        } else {
            format!("Het opgevraagde onderdeel bestaat niet meer ({w}).")
        };
        Self::new("NOT_FOUND", message, false)
    }

    pub fn validation_error(message: impl Into<String>) -> Self {
        Self::new("VALIDATION_ERROR", message, false)
    }

    pub fn security_error(detail: impl Into<String>) -> Self {
        let d = detail.into();
        let message = if d.trim().is_empty() {
            "De lokale beveiligde instellingen konden niet worden gelezen of opgeslagen."
                .to_string()
        } else {
            format!(
                "De lokale beveiligde instellingen konden niet worden gelezen of opgeslagen. ({d})"
            )
        };
        Self::new("SECURITY_ERROR", message, false)
    }

    pub fn with_redacted_message(mut self, secret: Option<&str>) -> Self {
        if let Some(key) = secret {
            self.message = crate::security::redact_secret(&self.message, key);
        }
        self
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        AppError::db_error(err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        AppError::validation_error(format!("Ongeldig JSON-gegevensformaat: {err}"))
    }
}
