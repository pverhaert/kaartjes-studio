use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use tauri::State;

use crate::commands::{now_iso, AppState};
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::gemini::client::strip_data_url_prefix;
use crate::models::{AssetDataUrl, AssetKind, AssetVariant, ProjectAsset};
use crate::storage;

const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024; // 25 MB per image

fn validate_upload_kind(kind: AssetKind) -> AppResult<()> {
    match kind {
        AssetKind::Reference | AssetKind::StyleRef => Ok(()),
        _ => Err(AppError::validation_error(
            "Ongeldig uploadtype. Gebruik 'reference' of 'style_ref'.",
        )),
    }
}

#[tauri::command]
pub async fn add_reference_assets(
    project_id: String,
    kind: AssetKind,
    file_paths: Vec<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ProjectAsset>> {
    validate_upload_kind(kind)?;
    if file_paths.is_empty() {
        return Ok(Vec::new());
    }

    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let mut added = Vec::new();

        for raw_path in file_paths {
            let src_path = Path::new(&raw_path);
            let bytes = std::fs::read(src_path).map_err(|e| {
                AppError::invalid_image_input(format!("Kon bestand niet lezen: {e}"))
            })?;
            if bytes.len() > MAX_UPLOAD_BYTES {
                return Err(AppError::invalid_image_input(
                    "Afbeelding is groter dan 25 MB.",
                ));
            }
            let original_name = src_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("afbeelding.png")
                .to_string();

            let asset = save_and_insert_asset(&st, &project_id, kind, &original_name, &bytes)?;
            added.push(asset);
        }

        Ok(added)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn add_reference_asset_bytes(
    project_id: String,
    kind: AssetKind,
    file_name: String,
    mime_type: String,
    bytes_base64: String,
    state: State<'_, AppState>,
) -> AppResult<ProjectAsset> {
    validate_upload_kind(kind)?;
    let _ = mime_type; // MIME type is reliably detected from bytes with filename fallback.

    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let (_, clean_b64) = strip_data_url_prefix(&bytes_base64);
        let compact: String = clean_b64.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = BASE64_STANDARD
            .decode(&compact)
            .map_err(|_| AppError::invalid_image_input("Ongeldige base64-afbeeldingsdata."))?;
        if bytes.is_empty() {
            return Err(AppError::invalid_image_input("De afbeelding is leeg."));
        }
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err(AppError::invalid_image_input(
                "Afbeelding is groter dan 25 MB.",
            ));
        }

        let safe_name = if file_name.trim().is_empty() {
            "upload.png".to_string()
        } else {
            file_name.trim().to_string()
        };

        save_and_insert_asset(&st, &project_id, kind, &safe_name, &bytes)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

fn save_and_insert_asset(
    st: &crate::commands::ActiveStorage,
    project_id: &str,
    kind: AssetKind,
    original_name: &str,
    bytes: &[u8],
) -> AppResult<ProjectAsset> {
    // Ensure project exists and resolve its folder name before writing files to disk.
    let folder_name = {
        let conn = st.db.lock()?;
        queries::get_project_folder_name(&conn, project_id)?
    };

    let asset_id = uuid::Uuid::new_v4().to_string();
    let saved = storage::save_asset_and_thumb(
        &st.data_dir,
        &folder_name,
        &asset_id,
        kind,
        bytes,
        Some(original_name),
    )?;

    let asset = ProjectAsset {
        id: asset_id,
        project_id: project_id.to_string(),
        kind,
        original_name: original_name.to_string(),
        mime_type: saved.mime_type,
        width: saved.width,
        height: saved.height,
        file_size_bytes: saved.file_size_bytes,
        is_active: true,
        created_at: now_iso(),
    };

    let conn = st.db.lock()?;
    if kind == AssetKind::StyleRef {
        // Keep previous style_ref files intact for older generated batches; only deactivate.
        queries::deactivate_active_style_refs(&conn, project_id)?;
    }
    queries::insert_asset(
        &conn,
        &asset,
        &saved.relative_path,
        Some(&saved.thumb_relative_path),
    )?;
    Ok(asset)
}

#[tauri::command]
pub async fn remove_project_asset(
    project_id: String,
    asset_id: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        // Deactivate instead of hard-deleting so previous generated cards keep their lineage.
        queries::set_asset_active(&conn, &project_id, &asset_id, false)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn list_reusable_references(state: State<'_, AppState>) -> AppResult<Vec<ProjectAsset>> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        let refs = queries::list_reusable_references(&conn)?;
        let mut existing = Vec::with_capacity(refs.len());
        for asset in refs {
            if let Ok(rec) = queries::get_asset_with_paths(&conn, &asset.id) {
                if let Ok(path) = storage::resolve_relative_asset_path(&st.data_dir, &rec.relative_path) {
                    if path.exists() {
                        existing.push(asset);
                    }
                }
            }
        }
        Ok(existing)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn attach_reusable_reference(
    project_id: String,
    source_asset_id: String,
    state: State<'_, AppState>,
) -> AppResult<ProjectAsset> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        queries::attach_reusable_reference(&conn, &project_id, &source_asset_id, &now_iso())
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn delete_reusable_reference(
    source_asset_id: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let (rel_path, thumb_rel) = {
            let conn = st.db.lock()?;
            queries::delete_reusable_reference(&conn, &source_asset_id)?
        };
        if let Ok(full_path) = storage::resolve_relative_asset_path(&st.data_dir, &rel_path) {
            let _ = storage::delete_file_if_exists(&full_path);
        }
        if let Some(thumb) = thumb_rel {
            if let Ok(thumb_path) = storage::resolve_relative_asset_path(&st.data_dir, &thumb) {
                let _ = storage::delete_file_if_exists(&thumb_path);
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn get_asset_data_url(
    asset_id: String,
    variant: AssetVariant,
    state: State<'_, AppState>,
) -> AppResult<AssetDataUrl> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let record = {
            let conn = st.db.lock()?;
            queries::get_asset_with_paths(&conn, &asset_id)?
        };
        storage::read_asset_data_url(
            &st.data_dir,
            &record.asset.id,
            variant,
            &record.relative_path,
            record.thumb_relative_path.as_deref(),
            &record.asset.mime_type,
            record.asset.width,
            record.asset.height,
        )
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}
