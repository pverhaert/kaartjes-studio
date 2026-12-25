pub mod commands;
pub mod db;
pub mod error;
pub mod export;
pub mod gemini;
pub mod models;
pub mod security;
pub mod skills_loader;
pub mod storage;

use std::sync::{Arc, RwLock};

use tauri::Manager;

use crate::commands::{ActiveStorage, AppState};
use crate::db::Database;
use crate::security::SettingsStore;
use crate::skills_loader::SkillsLoader;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_config_dir = app
                .path()
                .app_config_dir()
                .map_err(|e| format!("Kan app_config_dir niet bepalen: {e}"))?;
            let app_fallback_data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Kan app_data_dir niet bepalen: {e}"))?
                .join("data");
            let default_data_dir = if cfg!(windows) {
                std::path::PathBuf::from(r"C:\kaartjes-studio")
            } else {
                app_fallback_data_dir.clone()
            };

            let settings = SettingsStore::open(app_config_dir, default_data_dir.clone())
                .map_err(|e| e.to_string())?;

            let effective_data_dir = settings
                .effective_data_dir()
                .unwrap_or_else(|_| default_data_dir.clone());

            // Try configured data dir; if temporarily unavailable (e.g. unplugged USB drive
            // or non-writable root), fall back cleanly so Settings can still open.
            let (active_data_dir, db) = match storage::ensure_data_root(&effective_data_dir)
                .and_then(|root| {
                    let db_path = root.join("kaartjes.db");
                    let db = Database::open(&db_path)?;
                    Ok((root, db))
                }) {
                Ok(pair) => pair,
                Err(_) => {
                    let fallback_root = storage::ensure_data_root(&app_fallback_data_dir)
                        .map_err(|e| e.to_string())?;
                    let db_path = fallback_root.join("kaartjes.db");
                    let db = Database::open(&db_path).map_err(|e| e.to_string())?;
                    (fallback_root, db)
                }
            };

            let resource_dir = app.path().resource_dir().ok();
            let skills = SkillsLoader::load_default(resource_dir.as_deref())
                .map_err(|e| e.to_string())?;

            let http_client = gemini::client::build_http_client().map_err(|e| e.to_string())?;

            app.manage(AppState {
                settings,
                storage: RwLock::new(ActiveStorage {
                    data_dir: active_data_dir,
                    db: Arc::new(db),
                }),
                skills,
                http_client,
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Settings & catalog (7)
            commands::settings::get_settings,
            commands::settings::save_api_key,
            commands::settings::clear_api_key,
            commands::settings::update_settings,
            commands::settings::set_data_directory,
            commands::settings::reset_data_directory,
            commands::settings::get_catalog,
            // Projects (6)
            commands::projects::list_projects,
            commands::projects::create_project,
            commands::projects::get_project_detail,
            commands::projects::update_project,
            commands::projects::duplicate_project,
            commands::projects::delete_project,
            // Canvas (3)
            commands::canvas::save_canvas_viewport,
            commands::canvas::move_canvas_nodes,
            commands::canvas::delete_canvas_node,
            // Assets (7)
            commands::assets::add_reference_assets,
            commands::assets::add_reference_asset_bytes,
            commands::assets::remove_project_asset,
            commands::assets::list_reusable_references,
            commands::assets::attach_reusable_reference,
            commands::assets::delete_reusable_reference,
            commands::assets::get_asset_data_url,
            // Gemini models / chat / prompt / audio / image / upscale (6)
            commands::gemini::list_gemini_models,
            commands::gemini::send_chat_message,
            commands::gemini::enhance_prompt,
            commands::gemini::transcribe_audio,
            commands::gemini::generate_card_batch,
            commands::gemini::upscale_canvas_node,
            // Export (2)
            commands::export::export_canvas_node,
            commands::export::get_image_dimensions,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kaartjes Studio");
}
