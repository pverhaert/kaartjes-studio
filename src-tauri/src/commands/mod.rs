pub mod assets;
pub mod canvas;
pub mod export;
pub mod gemini;
pub mod projects;
pub mod settings;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use chrono::Utc;
use tauri::{AppHandle, Emitter};

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{PublicSettings, StudioCatalog};
use crate::security::SettingsStore;
use crate::skills_loader::SkillsLoader;

#[derive(Clone)]
pub struct ActiveStorage {
    pub data_dir: PathBuf,
    pub db: Arc<Database>,
}

/// Shared Tauri application state managed across all IPC commands.
pub struct AppState {
    pub settings: SettingsStore,
    pub storage: RwLock<ActiveStorage>,
    pub skills: SkillsLoader,
    pub http_client: reqwest::Client,
}

impl AppState {
    pub fn snapshot_storage(&self) -> AppResult<ActiveStorage> {
        self.storage
            .read()
            .map(|guard| guard.clone())
            .map_err(|_| AppError::db_error("Opslagstatus is tijdelijk niet beschikbaar."))
    }

    pub fn replace_storage(&self, next: ActiveStorage) -> AppResult<()> {
        let mut guard = self
            .storage
            .write()
            .map_err(|_| AppError::db_error("Opslagstatus kon niet worden bijgewerkt."))?;
        *guard = next;
        Ok(())
    }

    pub fn catalog(&self) -> StudioCatalog {
        self.skills.catalog()
    }

    pub fn public_settings(&self) -> AppResult<PublicSettings> {
        let models_last_fetched_at = self
            .snapshot_storage()
            .ok()
            .and_then(|st| st.db.lock().ok().and_then(|conn| crate::db::queries::get_meta(&conn, "models_last_fetched_at").ok().flatten()));
        self.settings.load_public_settings(models_last_fetched_at)
    }
}

pub fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

pub fn emit_event<T: serde::Serialize + Clone>(app: &AppHandle, event: &str, payload: T) {
    let _ = app.emit(event, payload);
}
