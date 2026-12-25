use std::path::PathBuf;
use std::sync::Arc;

use tauri::State;

use crate::commands::{ActiveStorage, AppState};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{PublicSettings, StudioCatalog, UpdateSettingsInput};
use crate::storage;

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> AppResult<PublicSettings> {
    state.public_settings()
}

#[tauri::command]
pub async fn save_api_key(
    api_key: String,
    state: State<'_, AppState>,
) -> AppResult<PublicSettings> {
    state.settings.save_api_key(&api_key)?;
    state.public_settings()
}

#[tauri::command]
pub async fn clear_api_key(state: State<'_, AppState>) -> AppResult<PublicSettings> {
    state.settings.clear_api_key()?;
    state.public_settings()
}

#[tauri::command]
pub async fn update_settings(
    input: UpdateSettingsInput,
    state: State<'_, AppState>,
) -> AppResult<PublicSettings> {
    state.settings.update_preferences(&input)?;
    state.public_settings()
}

#[tauri::command]
pub async fn set_data_directory(
    path: String,
    migrate_existing: bool,
    state: State<'_, AppState>,
) -> AppResult<PublicSettings> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation_error("Kies een geldige datamap."));
    }

    let target_dir = PathBuf::from(trimmed);
    let current = state.snapshot_storage()?;

    let next_storage = tokio::task::spawn_blocking(move || -> AppResult<ActiveStorage> {
        let canonical_target = storage::ensure_data_root(&target_dir)?;
        let canonical_current = current
            .data_dir
            .canonicalize()
            .unwrap_or_else(|_| current.data_dir.clone());

        if migrate_existing && canonical_target != canonical_current {
            // Checkpoint WAL so kaartjes.db contains all committed rows before copying.
            if let Ok(conn) = current.db.lock() {
                let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            }

            let src_db = canonical_current.join("kaartjes.db");
            let dst_db = canonical_target.join("kaartjes.db");
            if src_db.exists() && !dst_db.exists() {
                std::fs::copy(&src_db, &dst_db).map_err(|e| {
                    AppError::data_dir_unavailable(format!("Database kopiëren mislukt: {e}"))
                })?;
            }

            let src_projects = canonical_current.join("projects");
            let dst_projects = canonical_target.join("projects");
            if src_projects.exists() {
                storage::copy_dir_all(&src_projects, &dst_projects)?;
            }

            let src_references = canonical_current.join("references");
            let dst_references = canonical_target.join("references");
            if src_references.exists() {
                storage::copy_dir_all(&src_references, &dst_references)?;
            }
        }

        let db_path = canonical_target.join("kaartjes.db");
        let new_db = Arc::new(Database::open(&db_path)?);
        Ok(ActiveStorage {
            data_dir: canonical_target,
            db: new_db,
        })
    })
    .await
    .map_err(|e| AppError::data_dir_unavailable(format!("Interne taakfout: {e}")))??;

    state
        .settings
        .set_data_directory(Some(next_storage.data_dir.clone()))?;
    state.replace_storage(next_storage)?;
    state.public_settings()
}

#[tauri::command]
pub async fn reset_data_directory(state: State<'_, AppState>) -> AppResult<PublicSettings> {
    let default_dir = state.settings.default_data_dir().to_path_buf();

    let next_storage = tokio::task::spawn_blocking(move || -> AppResult<ActiveStorage> {
        let canonical_default = storage::ensure_data_root(&default_dir)?;
        let db_path = canonical_default.join("kaartjes.db");
        let new_db = Arc::new(Database::open(&db_path)?);
        Ok(ActiveStorage {
            data_dir: canonical_default,
            db: new_db,
        })
    })
    .await
    .map_err(|e| AppError::data_dir_unavailable(format!("Interne taakfout: {e}")))??;

    state.settings.set_data_directory(None)?;
    state.replace_storage(next_storage)?;
    state.public_settings()
}

#[tauri::command]
pub async fn get_catalog(state: State<'_, AppState>) -> AppResult<StudioCatalog> {
    Ok(state.catalog())
}
