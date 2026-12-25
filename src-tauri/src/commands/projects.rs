use tauri::State;

use crate::commands::AppState;
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::models::{CreateProjectInput, ProjectDetail, ProjectSummary, UpdateProjectInput};
use crate::storage;

#[tauri::command]
pub async fn list_projects(
    include_archived: Option<bool>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ProjectSummary>> {
    let st = state.snapshot_storage()?;
    let include = include_archived.unwrap_or(false);
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        queries::list_projects(&conn, include)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn create_project(
    input: CreateProjectInput,
    state: State<'_, AppState>,
) -> AppResult<ProjectDetail> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let title = input.title.trim();
        if title.is_empty() {
            return Err(AppError::validation_error(
                "Geef het project een duidelijke titel.",
            ));
        }

        let date_prefix = storage::today_date_prefix();
        let folder_name =
            storage::build_unique_project_folder_name(&st.data_dir, title, &date_prefix, None)?;
        storage::ensure_project_dirs(&st.data_dir, &folder_name)?;

        let conn = st.db.lock()?;
        match queries::create_project(&conn, &input, &folder_name) {
            Ok(detail) => Ok(detail),
            Err(err) => {
                drop(conn);
                let _ = storage::delete_project_dir(&st.data_dir, &folder_name);
                Err(err)
            }
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn get_project_detail(
    project_id: String,
    state: State<'_, AppState>,
) -> AppResult<ProjectDetail> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let conn = st.db.lock()?;
        queries::get_project_detail(&conn, &project_id)
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn update_project(
    input: UpdateProjectInput,
    state: State<'_, AppState>,
) -> AppResult<ProjectSummary> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let maybe_rename = if let Some(ref raw_title) = input.title {
            let trimmed = raw_title.trim();
            if trimmed.is_empty() {
                return Err(AppError::validation_error(
                    "De projecttitel mag niet leeg zijn.",
                ));
            }
            let (old_folder, created_at) = {
                let conn = st.db.lock()?;
                queries::get_project_folder_and_created_at(&conn, &input.project_id)?
            };
            let date_prefix = storage::date_prefix_from_rfc3339(&created_at);
            let new_folder = storage::build_unique_project_folder_name(
                &st.data_dir,
                trimmed,
                &date_prefix,
                Some(&old_folder),
            )?;
            if new_folder != old_folder {
                Some((old_folder, new_folder))
            } else {
                None
            }
        } else {
            None
        };

        if let Some((ref old_folder, ref new_folder)) = maybe_rename {
            storage::rename_project_dir(&st.data_dir, old_folder, new_folder)?;
        }

        let conn = st.db.lock()?;
        if let Some((ref old_folder, ref new_folder)) = maybe_rename {
            if let Err(err) =
                queries::set_project_folder_name(&conn, &input.project_id, old_folder, new_folder)
            {
                drop(conn);
                let _ = storage::rename_project_dir(&st.data_dir, new_folder, old_folder);
                return Err(err);
            }
        }

        match queries::update_project(&conn, &input) {
            Ok(summary) => Ok(summary),
            Err(err) => {
                if let Some((ref old_folder, ref new_folder)) = maybe_rename {
                    let _ = queries::set_project_folder_name(
                        &conn,
                        &input.project_id,
                        new_folder,
                        old_folder,
                    );
                    drop(conn);
                    let _ = storage::rename_project_dir(&st.data_dir, new_folder, old_folder);
                }
                Err(err)
            }
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn duplicate_project(
    project_id: String,
    new_title: String,
    state: State<'_, AppState>,
) -> AppResult<ProjectDetail> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let trimmed_title = new_title.trim();
        if trimmed_title.is_empty() {
            return Err(AppError::validation_error(
                "Geef het gedupliceerde project een titel.",
            ));
        }

        let source_folder = {
            let conn = st.db.lock()?;
            queries::get_project_folder_name(&conn, &project_id)?
        };

        let new_project_id = uuid::Uuid::new_v4().to_string();
        let date_prefix = storage::today_date_prefix();
        let new_folder = storage::build_unique_project_folder_name(
            &st.data_dir,
            trimmed_title,
            &date_prefix,
            None,
        )?;
        let src_dir = st.data_dir.join("projects").join(&source_folder);
        let dst_dir = st.data_dir.join("projects").join(&new_folder);

        if src_dir.exists() {
            storage::copy_dir_all(&src_dir, &dst_dir)?;
        } else {
            storage::ensure_project_dirs(&st.data_dir, &new_folder)?;
        }

        let conn = st.db.lock()?;
        match queries::duplicate_project_records(
            &conn,
            &project_id,
            &new_project_id,
            &source_folder,
            &new_folder,
            trimmed_title,
        ) {
            Ok(detail) => Ok(detail),
            Err(err) => {
                drop(conn);
                let _ = storage::delete_project_dir(&st.data_dir, &new_folder);
                Err(err)
            }
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}

#[tauri::command]
pub async fn delete_project(
    project_id: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let st = state.snapshot_storage()?;
    tokio::task::spawn_blocking(move || {
        let folder_name = {
            let conn = st.db.lock()?;
            let folder = queries::get_project_folder_name(&conn, &project_id)?;
            queries::delete_project(&conn, &project_id)?;
            folder
        };
        storage::delete_project_dir(&st.data_dir, &folder_name)?;
        Ok(())
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?
}
