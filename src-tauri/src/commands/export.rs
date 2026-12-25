use tauri::State;

use crate::commands::AppState;
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::export;
use crate::models::{ExportNodeInput, ExportNodeResult, ImageDimensions};
use crate::storage;

#[tauri::command]
pub async fn export_canvas_node(
    input: ExportNodeInput,
    state: State<'_, AppState>,
) -> AppResult<ExportNodeResult> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let asset_record = {
            let conn = st.db.lock()?;
            let node = queries::get_node(&conn, &input.project_id, &input.node_id)?;
            queries::get_asset_with_paths(&conn, &node.asset_id)?
        };
        let source_path =
            storage::resolve_relative_asset_path(&st.data_dir, &asset_record.relative_path)?;
        export::export_image_file(&source_path, &input)
    })
    .await
    .map_err(|e| AppError::export_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn get_image_dimensions(
    asset_id: String,
    state: State<'_, AppState>,
) -> AppResult<ImageDimensions> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let asset_record = {
            let conn = st.db.lock()?;
            queries::get_asset_with_paths(&conn, &asset_id)?
        };
        let full_path =
            storage::resolve_relative_asset_path(&st.data_dir, &asset_record.relative_path)?;
        storage::read_image_dimensions_from_path(&full_path)
    })
    .await
    .map_err(|e| AppError::invalid_image_input(format!("Taakfout: {e}")))?
}
