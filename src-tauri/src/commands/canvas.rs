use tauri::State;

use crate::commands::AppState;
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::{AssetKind, DeleteNodeResult, NodePositionUpdate, Viewport};
use crate::storage;

#[tauri::command]
pub async fn save_canvas_viewport(
    project_id: String,
    viewport: Viewport,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        queries::save_canvas_viewport(&conn, &project_id, viewport)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn move_canvas_nodes(
    project_id: String,
    positions: Vec<NodePositionUpdate>,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        queries::move_nodes(&conn, &project_id, &positions)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn delete_canvas_node(
    project_id: String,
    node_id: String,
    state: State<'_, AppState>,
) -> AppResult<DeleteNodeResult> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let (result, orphan_paths) = {
            let conn = st.db.lock()?;
            let node = queries::get_node(&conn, &project_id, &node_id)?;
            let asset_record = queries::get_asset_with_paths(&conn, &node.asset_id).ok();

            let delete_res = queries::delete_node(&conn, &project_id, &node_id)?;

            let mut paths_to_delete = Vec::new();
            if let Some(rec) = asset_record {
                let is_generated = matches!(rec.asset.kind, AssetKind::Generated | AssetKind::Upscaled);
                if is_generated {
                    let still_used = queries::count_nodes_using_asset(&conn, &rec.asset.id)? > 0;
                    if !still_used {
                        let _ = queries::delete_asset(&conn, &project_id, &rec.asset.id);
                        paths_to_delete.push(rec.relative_path);
                        if let Some(thumb) = rec.thumb_relative_path {
                            paths_to_delete.push(thumb);
                        }
                    }
                }
            }

            (delete_res, paths_to_delete)
        };

        for rel_path in orphan_paths {
            if let Ok(full_path) = storage::resolve_relative_asset_path(&st.data_dir, &rel_path) {
                let _ = storage::delete_file_if_exists(&full_path);
            }
        }

        Ok(result)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}
