pub mod queries;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use chrono::Utc;
use rusqlite::Connection;

use crate::error::{AppError, AppResult};

const CURRENT_SCHEMA_VERSION: i64 = 2;

const SCHEMA_V1: &str = r#"
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    design_settings_json TEXT NOT NULL,
    viewport_x REAL NOT NULL DEFAULT 0,
    viewport_y REAL NOT NULL DEFAULT 0,
    viewport_zoom REAL NOT NULL DEFAULT 1.0,
    folder_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('reference', 'style_ref', 'generated', 'upscaled')),
    original_name TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    thumb_relative_path TEXT,
    mime_type TEXT NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_project_kind ON assets(project_id, kind);

CREATE TABLE IF NOT EXISTS canvas_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    batch_id TEXT,
    variant_index INTEGER NOT NULL DEFAULT 0,
    asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    parent_node_id TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
    node_kind TEXT NOT NULL CHECK (node_kind IN ('generated', 'upscaled')),
    pos_x REAL NOT NULL,
    pos_y REAL NOT NULL,
    width REAL NOT NULL,
    height REAL NOT NULL,
    prompt_used TEXT NOT NULL,
    user_prompt TEXT NOT NULL,
    card_text TEXT NOT NULL DEFAULT '',
    format_id TEXT NOT NULL,
    aspect_ratio TEXT NOT NULL,
    resolution TEXT NOT NULL CHECK (resolution IN ('1K', '2K', '4K')),
    occasion_id TEXT NOT NULL,
    style_id TEXT NOT NULL,
    model_name TEXT NOT NULL,
    reference_asset_ids_json TEXT NOT NULL DEFAULT '[]',
    style_asset_id TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_nodes_project ON canvas_nodes(project_id);
CREATE INDEX IF NOT EXISTS idx_nodes_batch ON canvas_nodes(batch_id);

CREATE TABLE IF NOT EXISTS canvas_edges (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
    target_node_id TEXT NOT NULL REFERENCES canvas_nodes(id) ON DELETE CASCADE,
    relation TEXT NOT NULL CHECK (relation IN ('iteration', 'upscale')),
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_edges_project ON canvas_edges(project_id);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    mode TEXT NOT NULL CHECK (mode IN ('clarify', 'follow_up', 'note')),
    content TEXT NOT NULL,
    target_node_id TEXT REFERENCES canvas_nodes(id) ON DELETE SET NULL,
    batch_id TEXT,
    suggested_prompt TEXT,
    ready_to_generate INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_project ON chat_messages(project_id, created_at);

CREATE TABLE IF NOT EXISTS cached_models (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    supported_actions_json TEXT NOT NULL DEFAULT '[]',
    is_recommended_chat INTEGER NOT NULL DEFAULT 0,
    is_recommended_image INTEGER NOT NULL DEFAULT 0,
    prefers_interactions_api INTEGER NOT NULL DEFAULT 0,
    input_token_limit INTEGER,
    output_token_limit INTEGER,
    fetched_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"#;

/// Thread-safe handle to the bundled SQLite database.
pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(db_path: &Path) -> AppResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                AppError::data_dir_unavailable(format!(
                    "Kan databasemap niet aanmaken ({}): {e}",
                    parent.display()
                ))
            })?;
        }
        let conn = Connection::open(db_path)?;
        configure_and_migrate(&conn, true)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        configure_and_migrate(&conn, false)?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn lock(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::db_error("Database-mutex vergrendeling mislukt."))
    }
}

fn configure_and_migrate(conn: &Connection, enable_wal: bool) -> AppResult<()> {
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")?;
    if enable_wal {
        conn.execute_batch("PRAGMA journal_mode = WAL;")?;
    }

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at TEXT NOT NULL
        );",
    )?;

    let current_version: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0);

    if current_version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (1, ?1)",
            rusqlite::params![now],
        )?;
    }

    if current_version < 2 {
        let mut stmt = conn.prepare("PRAGMA table_info(projects)")?;
        let has_folder_name = stmt
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(Result::ok)
            .any(|col| col == "folder_name");
        drop(stmt);
        if !has_folder_name {
            conn.execute_batch("ALTER TABLE projects ADD COLUMN folder_name TEXT;")?;
        }
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
            rusqlite::params![CURRENT_SCHEMA_VERSION, now],
        )?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{
        AssetKind, CardDesignSettings, ChatMode, ChatRole, CreateProjectInput, EdgeRelation,
        ImageResolution, NodeKind, NodePositionUpdate, ProjectAsset, CanvasEdge, CanvasNode,
        ChatMessage, GeminiModelInfo, UpdateProjectInput, Viewport,
    };

    #[test]
    fn migrations_are_idempotent_and_create_all_8_tables() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();
        // Run migration a second time to verify idempotency.
        configure_and_migrate(&conn, false).unwrap();

        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap();
        let tables: Vec<String> = stmt
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();

        for expected in [
            "app_meta",
            "cached_models",
            "canvas_edges",
            "canvas_nodes",
            "chat_messages",
            "projects",
            "schema_migrations",
            "assets",
        ] {
            assert!(
                tables.iter().any(|t| t == expected),
                "Missing table {expected} in {tables:?}"
            );
        }
    }

    #[test]
    fn full_crud_and_foreign_key_behavior() {
        let db = Database::open_in_memory().unwrap();
        let conn = db.lock().unwrap();

        // app_meta
        queries::set_meta(&conn, "models_last_fetched_at", "2026-12-21T08:00:00Z").unwrap();
        assert_eq!(
            queries::get_meta(&conn, "models_last_fetched_at").unwrap().as_deref(),
            Some("2026-12-21T08:00:00Z")
        );

        // create project
        let detail = queries::create_project(
            &conn,
            &CreateProjectInput {
                title: "Verjaardag Oma".to_string(),
                description: Some("Kaartje voor haar 80e".to_string()),
                design_settings: None,
            },
            "2026_12_23_Verjaardag_Oma",
        )
        .unwrap();
        let pid = detail.project.id.clone();

        // update project & viewport
        let updated = queries::update_project(
            &conn,
            &UpdateProjectInput {
                project_id: pid.clone(),
                title: Some("80e verjaardag Oma".to_string()),
                description: None,
                archived: Some(false),
                design_settings: Some(CardDesignSettings {
                    card_text: "Gefeliciteerd Oma!".to_string(),
                    ..Default::default()
                }),
            },
        )
        .unwrap();
        assert_eq!(updated.title, "80e verjaardag Oma");
        queries::save_canvas_viewport(&conn, &pid, Viewport { x: 120.0, y: -40.0, zoom: 1.5 })
            .unwrap();

        // insert assets
        let asset_parent = ProjectAsset {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            kind: AssetKind::Generated,
            original_name: "gen1.png".to_string(),
            mime_type: "image/png".to_string(),
            width: 1024,
            height: 1365,
            file_size_bytes: 12345,
            is_active: true,
            created_at: Utc::now().to_rfc3339(),
        };
        let asset_child = ProjectAsset {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            kind: AssetKind::Generated,
            original_name: "gen2.png".to_string(),
            mime_type: "image/png".to_string(),
            width: 1024,
            height: 1365,
            file_size_bytes: 23456,
            is_active: true,
            created_at: Utc::now().to_rfc3339(),
        };
        queries::insert_asset(
            &conn,
            &asset_parent,
            "projects/p/generated/1.png",
            Some("projects/p/thumbs/1.webp"),
        )
        .unwrap();
        queries::insert_asset(
            &conn,
            &asset_child,
            "projects/p/generated/2.png",
            Some("projects/p/thumbs/2.webp"),
        )
        .unwrap();

        // insert parent & child nodes + edge
        let n1 = CanvasNode {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            batch_id: Some("batch-1".to_string()),
            variant_index: 0,
            asset_id: asset_parent.id.clone(),
            parent_node_id: None,
            node_kind: NodeKind::Generated,
            pos_x: 0.0,
            pos_y: 0.0,
            width: 320.0,
            height: 426.0,
            prompt_used: "composed prompt".to_string(),
            user_prompt: "aquarel bloemen".to_string(),
            card_text: "Gefeliciteerd Oma!".to_string(),
            format_id: "3:4".to_string(),
            aspect_ratio: "3:4".to_string(),
            resolution: ImageResolution::R1k,
            occasion_id: "verjaardag".to_string(),
            style_id: "aquarel".to_string(),
            model_name: "models/nano-banana".to_string(),
            reference_asset_ids: vec![],
            style_asset_id: None,
            created_at: Utc::now().to_rfc3339(),
        };
        let n2 = CanvasNode {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            batch_id: Some("batch-2".to_string()),
            variant_index: 0,
            asset_id: asset_child.id.clone(),
            parent_node_id: Some(n1.id.clone()),
            node_kind: NodeKind::Generated,
            pos_x: 400.0,
            pos_y: 0.0,
            width: 320.0,
            height: 426.0,
            prompt_used: "iteration prompt".to_string(),
            user_prompt: "warmere kleuren".to_string(),
            card_text: "Gefeliciteerd Oma!".to_string(),
            format_id: "3:4".to_string(),
            aspect_ratio: "3:4".to_string(),
            resolution: ImageResolution::R1k,
            occasion_id: "verjaardag".to_string(),
            style_id: "aquarel".to_string(),
            model_name: "models/nano-banana".to_string(),
            reference_asset_ids: vec![],
            style_asset_id: None,
            created_at: Utc::now().to_rfc3339(),
        };
        queries::insert_node(&conn, &n1).unwrap();
        queries::insert_node(&conn, &n2).unwrap();

        let edge = CanvasEdge {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            source_node_id: n1.id.clone(),
            target_node_id: n2.id.clone(),
            relation: EdgeRelation::Iteration,
            created_at: Utc::now().to_rfc3339(),
        };
        queries::insert_edge(&conn, &edge).unwrap();

        // move node
        queries::move_nodes(
            &conn,
            &pid,
            &[NodePositionUpdate {
                node_id: n2.id.clone(),
                pos_x: 520.0,
                pos_y: 40.0,
            }],
        )
        .unwrap();
        let moved = queries::get_node(&conn, &pid, &n2.id).unwrap();
        assert_eq!(moved.pos_x, 520.0);

        // chat messages
        let msg = ChatMessage {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: pid.clone(),
            role: ChatRole::Assistant,
            mode: ChatMode::Clarify,
            content: "Welke kleuren vindt oma mooi?".to_string(),
            target_node_id: None,
            batch_id: None,
            suggested_prompt: Some("Warme pasteltinten".to_string()),
            ready_to_generate: false,
            created_at: Utc::now().to_rfc3339(),
        };
        queries::insert_message(&conn, &msg).unwrap();
        assert_eq!(queries::list_recent_messages(&conn, &pid, 10).unwrap().len(), 1);

        // Deleting parent node MUST remove edge via CASCADE and keep child with parent_node_id = NULL!
        let del_res = queries::delete_node(&conn, &pid, &n1.id).unwrap();
        assert_eq!(del_res.deleted_node_id, n1.id);
        assert_eq!(del_res.removed_edge_ids, vec![edge.id]);

        let child_after = queries::get_node(&conn, &pid, &n2.id).unwrap();
        assert_eq!(child_after.parent_node_id, None);

        // cached_models
        queries::replace_cached_models(
            &conn,
            &[GeminiModelInfo {
                id: "models/gemini-2.5-flash".to_string(),
                display_name: "Gemini 2.5 Flash".to_string(),
                description: "Snel chatmodel".to_string(),
                supported_actions: vec!["generateContent".to_string()],
                is_recommended_chat: true,
                is_recommended_image: false,
                prefers_interactions_api: false,
                input_token_limit: Some(1048576),
                output_token_limit: Some(8192),
            }],
            "2026-12-21T08:00:00Z",
        )
        .unwrap();
        let cached = queries::list_cached_models(&conn).unwrap();
        assert_eq!(cached.len(), 1);
        assert_eq!(cached[0].id, "models/gemini-2.5-flash");

        // list & delete project
        let projects = queries::list_projects(&conn, true).unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].node_count, 1);

        queries::delete_project(&conn, &pid).unwrap();
        assert!(queries::list_projects(&conn, true).unwrap().is_empty());
    }
}
