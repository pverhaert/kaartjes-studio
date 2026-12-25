use std::collections::HashMap;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::{AppError, AppResult};
use crate::models::{
    AssetKind, CanvasEdge, CanvasNode, CardDesignSettings, ChatMessage, ChatMode, ChatRole,
    CreateProjectInput, DeleteNodeResult, EdgeRelation, GeminiModelInfo, ImageResolution,
    NodeKind, NodePositionUpdate, ProjectAsset, ProjectDetail, ProjectSummary, UpdateProjectInput,
    Viewport,
};

/// Asset row including internal disk-relative paths (never sent straight to the frontend).
#[derive(Debug, Clone)]
pub struct AssetRecord {
    pub asset: ProjectAsset,
    pub relative_path: String,
    pub thumb_relative_path: Option<String>,
}

// ---------------------------------------------------------------------------
// app_meta
// ---------------------------------------------------------------------------

pub fn get_meta(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let val = conn
        .query_row(
            "SELECT value FROM app_meta WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(val)
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

// ---------------------------------------------------------------------------
// projects
// ---------------------------------------------------------------------------

pub fn list_projects(conn: &Connection, include_archived: bool) -> AppResult<Vec<ProjectSummary>> {
    let sql = if include_archived {
        "SELECT p.id, p.title, p.description, p.archived, p.created_at, p.updated_at,
                (SELECT COUNT(*) FROM canvas_nodes n WHERE n.project_id = p.id) AS node_count,
                (SELECT n.asset_id FROM canvas_nodes n WHERE n.project_id = p.id ORDER BY n.created_at DESC LIMIT 1) AS cover_asset_id
         FROM projects p
         ORDER BY p.updated_at DESC"
    } else {
        "SELECT p.id, p.title, p.description, p.archived, p.created_at, p.updated_at,
                (SELECT COUNT(*) FROM canvas_nodes n WHERE n.project_id = p.id) AS node_count,
                (SELECT n.asset_id FROM canvas_nodes n WHERE n.project_id = p.id ORDER BY n.created_at DESC LIMIT 1) AS cover_asset_id
         FROM projects p
         WHERE p.archived = 0
         ORDER BY p.updated_at DESC"
    };

    let mut stmt = conn.prepare(sql)?;
    let rows = stmt
        .query_map([], map_project_summary)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_project_summary(conn: &Connection, project_id: &str) -> AppResult<ProjectSummary> {
    conn.query_row(
        "SELECT p.id, p.title, p.description, p.archived, p.created_at, p.updated_at,
                (SELECT COUNT(*) FROM canvas_nodes n WHERE n.project_id = p.id) AS node_count,
                (SELECT n.asset_id FROM canvas_nodes n WHERE n.project_id = p.id ORDER BY n.created_at DESC LIMIT 1) AS cover_asset_id
         FROM projects p
         WHERE p.id = ?1",
        params![project_id],
        map_project_summary,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("project"))
}

pub fn get_project_detail(conn: &Connection, project_id: &str) -> AppResult<ProjectDetail> {
    let row: Option<(String, f64, f64, f64)> = conn
        .query_row(
            "SELECT design_settings_json, viewport_x, viewport_y, viewport_zoom
             FROM projects WHERE id = ?1",
            params![project_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;

    let (settings_json, vx, vy, vz) = row.ok_or_else(|| AppError::not_found("project"))?;
    let design_settings: CardDesignSettings =
        serde_json::from_str(&settings_json).unwrap_or_default();
    let viewport = Viewport {
        x: vx,
        y: vy,
        zoom: vz,
    }
    .clamped();

    let project = get_project_summary(conn, project_id)?;
    let assets = list_project_assets(conn, project_id)?;
    let nodes = list_project_nodes(conn, project_id)?;
    let edges = list_project_edges(conn, project_id)?;
    let messages = list_project_messages(conn, project_id)?;

    Ok(ProjectDetail {
        project,
        design_settings,
        viewport,
        assets,
        nodes,
        edges,
        messages,
    })
}

pub fn get_project_folder_name(conn: &Connection, project_id: &str) -> AppResult<String> {
    let folder: Option<String> = conn
        .query_row(
            "SELECT folder_name FROM projects WHERE id = ?1",
            params![project_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("project"))?;

    Ok(folder
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| project_id.to_string()))
}

pub fn get_project_folder_and_created_at(
    conn: &Connection,
    project_id: &str,
) -> AppResult<(String, String)> {
    let (folder, created_at): (Option<String>, String) = conn
        .query_row(
            "SELECT folder_name, created_at FROM projects WHERE id = ?1",
            params![project_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("project"))?;

    let resolved_folder = folder
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| project_id.to_string());
    Ok((resolved_folder, created_at))
}

pub fn set_project_folder_name(
    conn: &Connection,
    project_id: &str,
    old_folder: &str,
    new_folder: &str,
) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE projects SET folder_name = ?1 WHERE id = ?2",
        params![new_folder, project_id],
    )?;

    if old_folder != new_folder {
        let old_prefix = format!("projects/{old_folder}/");
        let new_prefix = format!("projects/{new_folder}/");

        let mut stmt = tx.prepare(
            "SELECT id, relative_path, thumb_relative_path FROM assets WHERE project_id = ?1",
        )?;
        let rows: Vec<(String, String, Option<String>)> = stmt
            .query_map(params![project_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        for (asset_id, rel, thumb) in rows {
            let next_rel = rel.replacen(&old_prefix, &new_prefix, 1);
            let next_thumb = thumb.map(|t| t.replacen(&old_prefix, &new_prefix, 1));
            tx.execute(
                "UPDATE assets SET relative_path = ?1, thumb_relative_path = ?2 WHERE id = ?3",
                params![next_rel, next_thumb, asset_id],
            )?;
        }
    }

    tx.commit()?;
    Ok(())
}

pub fn create_project(
    conn: &Connection,
    input: &CreateProjectInput,
    folder_name: &str,
) -> AppResult<ProjectDetail> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(AppError::validation_error(
            "Geef het project een duidelijke titel.",
        ));
    }

    let mut design_settings = CardDesignSettings::default();
    if let Some(ref partial) = input.design_settings {
        design_settings.apply_partial(partial.clone());
    }

    let id = uuid::Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let description = input.description.as_deref().unwrap_or("").trim().to_string();
    let settings_json = serde_json::to_string(&design_settings)?;

    conn.execute(
        "INSERT INTO projects
         (id, title, description, archived, design_settings_json, viewport_x, viewport_y, viewport_zoom, folder_name, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, 0.0, 0.0, 1.0, ?5, ?6, ?6)",
        params![id, title, description, settings_json, folder_name, now],
    )?;

    get_project_detail(conn, &id)
}

pub fn update_project(
    conn: &Connection,
    input: &UpdateProjectInput,
) -> AppResult<ProjectSummary> {
    let existing = conn
        .query_row(
            "SELECT title, description, archived, design_settings_json FROM projects WHERE id = ?1",
            params![input.project_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)? != 0,
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("project"))?;

    let title = match input.title {
        Some(ref t) => {
            let trimmed = t.trim();
            if trimmed.is_empty() {
                return Err(AppError::validation_error(
                    "De projecttitel mag niet leeg zijn.",
                ));
            }
            trimmed.to_string()
        }
        None => existing.0,
    };
    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .unwrap_or(&existing.1)
        .to_string();
    let archived = input.archived.unwrap_or(existing.2);
    let settings_json = match input.design_settings {
        Some(ref ds) => serde_json::to_string(ds)?,
        None => existing.3,
    };
    let now = Utc::now().to_rfc3339();

    conn.execute(
        "UPDATE projects
         SET title = ?1, description = ?2, archived = ?3, design_settings_json = ?4, updated_at = ?5
         WHERE id = ?6",
        params![
            title,
            description,
            i64::from(archived),
            settings_json,
            now,
            input.project_id
        ],
    )?;

    get_project_summary(conn, &input.project_id)
}

pub fn touch_project_updated_at(conn: &Connection, project_id: &str) -> AppResult<()> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE projects SET updated_at = ?1 WHERE id = ?2",
        params![now, project_id],
    )?;
    Ok(())
}

pub fn save_canvas_viewport(
    conn: &Connection,
    project_id: &str,
    viewport: Viewport,
) -> AppResult<()> {
    let clamped = viewport.clamped();
    let affected = conn.execute(
        "UPDATE projects SET viewport_x = ?1, viewport_y = ?2, viewport_zoom = ?3 WHERE id = ?4",
        params![clamped.x, clamped.y, clamped.zoom, project_id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("project"));
    }
    Ok(())
}

/// Clones all SQLite rows for a project using new UUIDs, updating relative paths from
/// `projects/<source_folder>/...` to `projects/<new_folder>/...`. Caller copies the directory on disk.
pub fn duplicate_project_records(
    conn: &Connection,
    source_project_id: &str,
    new_project_id: &str,
    source_folder: &str,
    new_folder: &str,
    new_title: &str,
) -> AppResult<ProjectDetail> {
    let trimmed_title = new_title.trim();
    if trimmed_title.is_empty() {
        return Err(AppError::validation_error(
            "Geef het gedupliceerde project een titel.",
        ));
    }

    let source = get_project_detail(conn, source_project_id)?;
    let now = Utc::now().to_rfc3339();
    let settings_json = serde_json::to_string(&source.design_settings)?;

    let tx = conn.unchecked_transaction()?;

    tx.execute(
        "INSERT INTO projects
         (id, title, description, archived, design_settings_json, viewport_x, viewport_y, viewport_zoom, folder_name, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            new_project_id,
            trimmed_title,
            source.project.description,
            settings_json,
            source.viewport.x,
            source.viewport.y,
            source.viewport.zoom,
            new_folder,
            now
        ],
    )?;

    // Copy assets keeping file names intact inside the new project directory.
    let mut asset_id_map: HashMap<String, String> = HashMap::new();
    let mut src_assets = Vec::new();
    {
        let mut stmt = tx.prepare(
            "SELECT id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at
             FROM assets WHERE project_id = ?1",
        )?;
        let rows = stmt.query_map(params![source_project_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, u32>(6)?,
                r.get::<_, u32>(7)?,
                r.get::<_, i64>(8)?,
                r.get::<_, i64>(9)?,
                r.get::<_, String>(10)?,
            ))
        })?;
        for row in rows {
            src_assets.push(row?);
        }
    }

    let old_prefix = format!("projects/{source_folder}/");
    let new_prefix = format!("projects/{new_folder}/");
    for row in src_assets {
        let new_asset_id = uuid::Uuid::new_v4().to_string();
        asset_id_map.insert(row.0, new_asset_id.clone());
        let new_rel = row.3.replacen(&old_prefix, &new_prefix, 1);
        let new_thumb = row.4.map(|t| t.replacen(&old_prefix, &new_prefix, 1));
        tx.execute(
            "INSERT INTO assets
             (id, project_id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                new_asset_id,
                new_project_id,
                row.1,
                row.2,
                new_rel,
                new_thumb,
                row.5,
                row.6,
                row.7,
                row.8,
                row.9,
                row.10
            ],
        )?;
    }

    let mut node_id_map: HashMap<String, String> = HashMap::new();
    for node in &source.nodes {
        node_id_map.insert(node.id.clone(), uuid::Uuid::new_v4().to_string());
    }

    for node in &source.nodes {
        let new_node_id = node_id_map
            .get(&node.id)
            .cloned()
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let new_asset_id = asset_id_map
            .get(&node.asset_id)
            .cloned()
            .ok_or_else(|| AppError::db_error("Ontbrekend gekoppeld asset bij dupliceren."))?;
        let new_parent_id = node
            .parent_node_id
            .as_ref()
            .and_then(|pid| node_id_map.get(pid).cloned());
        let new_ref_ids: Vec<String> = node
            .reference_asset_ids
            .iter()
            .filter_map(|id| asset_id_map.get(id).cloned())
            .collect();
        let new_style_asset_id = node
            .style_asset_id
            .as_ref()
            .and_then(|id| asset_id_map.get(id).cloned());
        let ref_json = serde_json::to_string(&new_ref_ids)?;

        tx.execute(
            "INSERT INTO canvas_nodes
             (id, project_id, batch_id, variant_index, asset_id, parent_node_id, node_kind, pos_x, pos_y, width, height,
              prompt_used, user_prompt, card_text, format_id, aspect_ratio, resolution, occasion_id, style_id, model_name,
              reference_asset_ids_json, style_asset_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
            params![
                new_node_id,
                new_project_id,
                node.batch_id,
                node.variant_index,
                new_asset_id,
                new_parent_id,
                node.node_kind.as_str(),
                node.pos_x,
                node.pos_y,
                node.width,
                node.height,
                node.prompt_used,
                node.user_prompt,
                node.card_text,
                node.format_id,
                node.aspect_ratio,
                node.resolution.as_str(),
                node.occasion_id,
                node.style_id,
                node.model_name,
                ref_json,
                new_style_asset_id,
                node.created_at
            ],
        )?;
    }

    for edge in &source.edges {
        if let (Some(src), Some(dst)) = (
            node_id_map.get(&edge.source_node_id),
            node_id_map.get(&edge.target_node_id),
        ) {
            tx.execute(
                "INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, relation, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    uuid::Uuid::new_v4().to_string(),
                    new_project_id,
                    src,
                    dst,
                    edge.relation.as_str(),
                    edge.created_at
                ],
            )?;
        }
    }

    for msg in &source.messages {
        let new_target = msg
            .target_node_id
            .as_ref()
            .and_then(|nid| node_id_map.get(nid).cloned());
        tx.execute(
            "INSERT INTO chat_messages
             (id, project_id, role, mode, content, target_node_id, batch_id, suggested_prompt, ready_to_generate, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                uuid::Uuid::new_v4().to_string(),
                new_project_id,
                msg.role.as_str(),
                msg.mode.as_str(),
                msg.content,
                new_target,
                msg.batch_id,
                msg.suggested_prompt,
                i64::from(msg.ready_to_generate),
                msg.created_at
            ],
        )?;
    }

    tx.commit()?;
    get_project_detail(conn, new_project_id)
}

pub fn delete_project(conn: &Connection, project_id: &str) -> AppResult<()> {
    let affected = conn.execute("DELETE FROM projects WHERE id = ?1", params![project_id])?;
    if affected == 0 {
        return Err(AppError::not_found("project"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// assets
// ---------------------------------------------------------------------------

pub fn insert_asset(
    conn: &Connection,
    asset: &ProjectAsset,
    relative_path: &str,
    thumb_relative_path: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO assets
         (id, project_id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        params![
            asset.id,
            asset.project_id,
            asset.kind.as_str(),
            asset.original_name,
            relative_path,
            thumb_relative_path,
            asset.mime_type,
            asset.width,
            asset.height,
            asset.file_size_bytes as i64,
            i64::from(asset.is_active),
            asset.created_at
        ],
    )?;
    touch_project_updated_at(conn, &asset.project_id)?;
    Ok(())
}

pub fn get_asset(conn: &Connection, asset_id: &str) -> AppResult<ProjectAsset> {
    get_asset_with_paths(conn, asset_id).map(|r| r.asset)
}

pub fn get_asset_with_paths(conn: &Connection, asset_id: &str) -> AppResult<AssetRecord> {
    conn.query_row(
        "SELECT id, project_id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at
         FROM assets WHERE id = ?1",
        params![asset_id],
        map_asset_record,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("asset"))
}

pub fn list_project_assets(conn: &Connection, project_id: &str) -> AppResult<Vec<ProjectAsset>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at
         FROM assets
         WHERE project_id = ?1
         ORDER BY created_at ASC",
    )?;
    let rows = stmt
        .query_map(params![project_id], map_asset_record)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows.into_iter().map(|r| r.asset).collect())
}

pub fn deactivate_active_style_refs(conn: &Connection, project_id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE assets SET is_active = 0 WHERE project_id = ?1 AND kind = 'style_ref' AND is_active = 1",
        params![project_id],
    )?;
    Ok(())
}

pub fn set_asset_active(
    conn: &Connection,
    project_id: &str,
    asset_id: &str,
    is_active: bool,
) -> AppResult<()> {
    let affected = conn.execute(
        "UPDATE assets SET is_active = ?1 WHERE id = ?2 AND project_id = ?3",
        params![i64::from(is_active), asset_id, project_id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("asset"));
    }
    touch_project_updated_at(conn, project_id)?;
    Ok(())
}

pub fn delete_asset(conn: &Connection, project_id: &str, asset_id: &str) -> AppResult<()> {
    let affected = conn.execute(
        "DELETE FROM assets WHERE id = ?1 AND project_id = ?2",
        params![asset_id, project_id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("asset"));
    }
    touch_project_updated_at(conn, project_id)?;
    Ok(())
}

pub fn count_nodes_using_asset(conn: &Connection, asset_id: &str) -> AppResult<i64> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM canvas_nodes WHERE asset_id = ?1",
        params![asset_id],
        |row| row.get(0),
    )?;
    Ok(count)
}

/// Lists unique reusable reference photos across all projects (deduplicated by `relative_path`),
/// newest first.
pub fn list_reusable_references(conn: &Connection) -> AppResult<Vec<ProjectAsset>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, kind, original_name, relative_path, thumb_relative_path, mime_type, width, height, file_size_bytes, is_active, created_at
         FROM assets
         WHERE kind = 'reference'
         ORDER BY created_at DESC",
    )?;
    let rows = stmt
        .query_map([], map_asset_record)?
        .collect::<Result<Vec<_>, _>>()?;

    let mut seen = std::collections::HashSet::new();
    let mut unique = Vec::new();
    for rec in rows {
        if seen.insert(rec.relative_path) {
            unique.push(rec.asset);
        }
    }
    Ok(unique)
}

/// Attaches an existing shared reference photo to `project_id` without duplicating the file on disk.
/// If the project already has a row pointing to the same `relative_path`, it is simply reactivated.
/// Deletes all `reference` asset records sharing the same `relative_path` as `source_asset_id`
/// and returns `(relative_path, thumb_relative_path)` so the caller can remove the files on disk.
pub fn delete_reusable_reference(
    conn: &Connection,
    source_asset_id: &str,
) -> AppResult<(String, Option<String>)> {
    let source = get_asset_with_paths(conn, source_asset_id)?;
    if source.asset.kind != AssetKind::Reference {
        return Err(AppError::validation_error(
            "Alleen referentiefoto's kunnen uit de bibliotheek worden verwijderd.",
        ));
    }

    conn.execute(
        "DELETE FROM assets WHERE kind = 'reference' AND relative_path = ?1",
        params![source.relative_path],
    )?;

    Ok((source.relative_path, source.thumb_relative_path))
}

pub fn attach_reusable_reference(
    conn: &Connection,
    project_id: &str,
    source_asset_id: &str,
    now_iso: &str,
) -> AppResult<ProjectAsset> {
    // Ensure target project exists.
    get_project_summary(conn, project_id)?;

    let source = get_asset_with_paths(conn, source_asset_id)?;
    if source.asset.kind != AssetKind::Reference {
        return Err(AppError::validation_error(
            "Alleen referentiefoto's kunnen tussen projecten worden hergebruikt.",
        ));
    }

    let existing_id: Option<String> = conn
        .query_row(
            "SELECT id FROM assets WHERE project_id = ?1 AND kind = 'reference' AND relative_path = ?2 LIMIT 1",
            params![project_id, source.relative_path],
            |r| r.get(0),
        )
        .optional()?;

    if let Some(id) = existing_id {
        set_asset_active(conn, project_id, &id, true)?;
        return get_asset(conn, &id);
    }

    let asset = ProjectAsset {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: project_id.to_string(),
        kind: AssetKind::Reference,
        original_name: source.asset.original_name,
        mime_type: source.asset.mime_type,
        width: source.asset.width,
        height: source.asset.height,
        file_size_bytes: source.asset.file_size_bytes,
        is_active: true,
        created_at: now_iso.to_string(),
    };
    insert_asset(
        conn,
        &asset,
        &source.relative_path,
        source.thumb_relative_path.as_deref(),
    )?;
    Ok(asset)
}

// ---------------------------------------------------------------------------
// canvas_nodes
// ---------------------------------------------------------------------------

pub fn insert_node(conn: &Connection, node: &CanvasNode) -> AppResult<()> {
    let ref_json = serde_json::to_string(&node.reference_asset_ids)?;
    conn.execute(
        "INSERT INTO canvas_nodes
         (id, project_id, batch_id, variant_index, asset_id, parent_node_id, node_kind, pos_x, pos_y, width, height,
          prompt_used, user_prompt, card_text, format_id, aspect_ratio, resolution, occasion_id, style_id, model_name,
          reference_asset_ids_json, style_asset_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23)",
        params![
            node.id,
            node.project_id,
            node.batch_id,
            node.variant_index,
            node.asset_id,
            node.parent_node_id,
            node.node_kind.as_str(),
            node.pos_x,
            node.pos_y,
            node.width,
            node.height,
            node.prompt_used,
            node.user_prompt,
            node.card_text,
            node.format_id,
            node.aspect_ratio,
            node.resolution.as_str(),
            node.occasion_id,
            node.style_id,
            node.model_name,
            ref_json,
            node.style_asset_id,
            node.created_at
        ],
    )?;
    touch_project_updated_at(conn, &node.project_id)?;
    Ok(())
}

pub fn get_node(conn: &Connection, project_id: &str, node_id: &str) -> AppResult<CanvasNode> {
    conn.query_row(
        "SELECT id, project_id, batch_id, variant_index, asset_id, parent_node_id, node_kind, pos_x, pos_y, width, height,
                prompt_used, user_prompt, card_text, format_id, aspect_ratio, resolution, occasion_id, style_id, model_name,
                reference_asset_ids_json, style_asset_id, created_at
         FROM canvas_nodes
         WHERE id = ?1 AND project_id = ?2",
        params![node_id, project_id],
        map_canvas_node,
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("canvas-afbeelding"))
}

pub fn list_project_nodes(conn: &Connection, project_id: &str) -> AppResult<Vec<CanvasNode>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, batch_id, variant_index, asset_id, parent_node_id, node_kind, pos_x, pos_y, width, height,
                prompt_used, user_prompt, card_text, format_id, aspect_ratio, resolution, occasion_id, style_id, model_name,
                reference_asset_ids_json, style_asset_id, created_at
         FROM canvas_nodes
         WHERE project_id = ?1
         ORDER BY created_at ASC, variant_index ASC",
    )?;
    let rows = stmt
        .query_map(params![project_id], map_canvas_node)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn move_nodes(
    conn: &Connection,
    project_id: &str,
    positions: &[NodePositionUpdate],
) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    for update in positions {
        if !update.pos_x.is_finite() || !update.pos_y.is_finite() {
            continue;
        }
        tx.execute(
            "UPDATE canvas_nodes SET pos_x = ?1, pos_y = ?2 WHERE id = ?3 AND project_id = ?4",
            params![update.pos_x, update.pos_y, update.node_id, project_id],
        )?;
    }
    tx.commit()?;
    touch_project_updated_at(conn, project_id)?;
    Ok(())
}

pub fn delete_node(
    conn: &Connection,
    project_id: &str,
    node_id: &str,
) -> AppResult<DeleteNodeResult> {
    let mut stmt = conn.prepare(
        "SELECT id FROM canvas_edges WHERE project_id = ?1 AND (source_node_id = ?2 OR target_node_id = ?2)",
    )?;
    let removed_edge_ids: Vec<String> = stmt
        .query_map(params![project_id, node_id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    let affected = conn.execute(
        "DELETE FROM canvas_nodes WHERE id = ?1 AND project_id = ?2",
        params![node_id, project_id],
    )?;
    if affected == 0 {
        return Err(AppError::not_found("canvas-afbeelding"));
    }
    touch_project_updated_at(conn, project_id)?;
    Ok(DeleteNodeResult {
        deleted_node_id: node_id.to_string(),
        removed_edge_ids,
    })
}

// ---------------------------------------------------------------------------
// canvas_edges
// ---------------------------------------------------------------------------

pub fn insert_edge(conn: &Connection, edge: &CanvasEdge) -> AppResult<()> {
    conn.execute(
        "INSERT INTO canvas_edges (id, project_id, source_node_id, target_node_id, relation, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            edge.id,
            edge.project_id,
            edge.source_node_id,
            edge.target_node_id,
            edge.relation.as_str(),
            edge.created_at
        ],
    )?;
    Ok(())
}

pub fn list_project_edges(conn: &Connection, project_id: &str) -> AppResult<Vec<CanvasEdge>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, source_node_id, target_node_id, relation, created_at
         FROM canvas_edges
         WHERE project_id = ?1
         ORDER BY created_at ASC",
    )?;
    let rows = stmt
        .query_map(params![project_id], map_canvas_edge)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

// ---------------------------------------------------------------------------
// chat_messages
// ---------------------------------------------------------------------------

pub fn insert_message(conn: &Connection, msg: &ChatMessage) -> AppResult<()> {
    conn.execute(
        "INSERT INTO chat_messages
         (id, project_id, role, mode, content, target_node_id, batch_id, suggested_prompt, ready_to_generate, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            msg.id,
            msg.project_id,
            msg.role.as_str(),
            msg.mode.as_str(),
            msg.content,
            msg.target_node_id,
            msg.batch_id,
            msg.suggested_prompt,
            i64::from(msg.ready_to_generate),
            msg.created_at
        ],
    )?;
    touch_project_updated_at(conn, &msg.project_id)?;
    Ok(())
}

pub fn list_project_messages(conn: &Connection, project_id: &str) -> AppResult<Vec<ChatMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, role, mode, content, target_node_id, batch_id, suggested_prompt, ready_to_generate, created_at
         FROM chat_messages
         WHERE project_id = ?1
         ORDER BY created_at ASC",
    )?;
    let rows = stmt
        .query_map(params![project_id], map_chat_message)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn list_recent_messages(
    conn: &Connection,
    project_id: &str,
    limit: usize,
) -> AppResult<Vec<ChatMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, role, mode, content, target_node_id, batch_id, suggested_prompt, ready_to_generate, created_at
         FROM chat_messages
         WHERE project_id = ?1
         ORDER BY created_at DESC
         LIMIT ?2",
    )?;
    let mut rows = stmt
        .query_map(params![project_id, limit as i64], map_chat_message)?
        .collect::<Result<Vec<_>, _>>()?;
    rows.reverse();
    Ok(rows)
}

// ---------------------------------------------------------------------------
// cached_models
// ---------------------------------------------------------------------------

pub fn replace_cached_models(
    conn: &Connection,
    models: &[GeminiModelInfo],
    fetched_at: &str,
) -> AppResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("DELETE FROM cached_models", [])?;
    for m in models {
        let actions_json = serde_json::to_string(&m.supported_actions)?;
        tx.execute(
            "INSERT INTO cached_models
             (id, display_name, description, supported_actions_json, is_recommended_chat, is_recommended_image, prefers_interactions_api, input_token_limit, output_token_limit, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                m.id,
                m.display_name,
                m.description,
                actions_json,
                i64::from(m.is_recommended_chat),
                i64::from(m.is_recommended_image),
                i64::from(m.prefers_interactions_api),
                m.input_token_limit.map(|v| v as i64),
                m.output_token_limit.map(|v| v as i64),
                fetched_at
            ],
        )?;
    }
    tx.execute(
        "INSERT INTO app_meta (key, value) VALUES ('models_last_fetched_at', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![fetched_at],
    )?;
    tx.commit()?;
    Ok(())
}

pub fn list_cached_models(conn: &Connection) -> AppResult<Vec<GeminiModelInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, display_name, description, supported_actions_json, is_recommended_chat, is_recommended_image, prefers_interactions_api, input_token_limit, output_token_limit
         FROM cached_models
         ORDER BY display_name ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let actions_json: String = r.get(3)?;
            let supported_actions: Vec<String> =
                serde_json::from_str(&actions_json).unwrap_or_default();
            Ok(GeminiModelInfo {
                id: r.get(0)?,
                display_name: r.get(1)?,
                description: r.get(2)?,
                supported_actions,
                is_recommended_chat: r.get::<_, i64>(4)? != 0,
                is_recommended_image: r.get::<_, i64>(5)? != 0,
                prefers_interactions_api: r.get::<_, i64>(6)? != 0,
                input_token_limit: r.get::<_, Option<i64>>(7)?.map(|v| v.max(0) as u64),
                output_token_limit: r.get::<_, Option<i64>>(8)?.map(|v| v.max(0) as u64),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

fn map_project_summary(r: &Row<'_>) -> rusqlite::Result<ProjectSummary> {
    Ok(ProjectSummary {
        id: r.get(0)?,
        title: r.get(1)?,
        description: r.get(2)?,
        archived: r.get::<_, i64>(3)? != 0,
        created_at: r.get(4)?,
        updated_at: r.get(5)?,
        node_count: r.get::<_, i64>(6)?.max(0) as u64,
        cover_asset_id: r.get(7)?,
    })
}

fn map_asset_record(r: &Row<'_>) -> rusqlite::Result<AssetRecord> {
    let kind_str: String = r.get(2)?;
    let kind = AssetKind::from_db(&kind_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let relative_path: String = r.get(4)?;
    let thumb_relative_path: Option<String> = r.get(5)?;
    Ok(AssetRecord {
        asset: ProjectAsset {
            id: r.get(0)?,
            project_id: r.get(1)?,
            kind,
            original_name: r.get(3)?,
            mime_type: r.get(6)?,
            width: r.get(7)?,
            height: r.get(8)?,
            file_size_bytes: r.get::<_, i64>(9)?.max(0) as u64,
            is_active: r.get::<_, i64>(10)? != 0,
            created_at: r.get(11)?,
        },
        relative_path,
        thumb_relative_path,
    })
}

fn map_canvas_node(r: &Row<'_>) -> rusqlite::Result<CanvasNode> {
    let kind_str: String = r.get(6)?;
    let node_kind = NodeKind::from_db(&kind_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let res_str: String = r.get(16)?;
    let resolution = ImageResolution::from_db(&res_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(16, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let refs_json: String = r.get(20)?;
    let reference_asset_ids: Vec<String> = serde_json::from_str(&refs_json).unwrap_or_default();

    Ok(CanvasNode {
        id: r.get(0)?,
        project_id: r.get(1)?,
        batch_id: r.get(2)?,
        variant_index: r.get(3)?,
        asset_id: r.get(4)?,
        parent_node_id: r.get(5)?,
        node_kind,
        pos_x: r.get(7)?,
        pos_y: r.get(8)?,
        width: r.get(9)?,
        height: r.get(10)?,
        prompt_used: r.get(11)?,
        user_prompt: r.get(12)?,
        card_text: r.get(13)?,
        format_id: r.get(14)?,
        aspect_ratio: r.get(15)?,
        resolution,
        occasion_id: r.get(17)?,
        style_id: r.get(18)?,
        model_name: r.get(19)?,
        reference_asset_ids,
        style_asset_id: r.get(21)?,
        created_at: r.get(22)?,
    })
}

fn map_canvas_edge(r: &Row<'_>) -> rusqlite::Result<CanvasEdge> {
    let rel_str: String = r.get(4)?;
    let relation = EdgeRelation::from_db(&rel_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(4, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(CanvasEdge {
        id: r.get(0)?,
        project_id: r.get(1)?,
        source_node_id: r.get(2)?,
        target_node_id: r.get(3)?,
        relation,
        created_at: r.get(5)?,
    })
}

fn map_chat_message(r: &Row<'_>) -> rusqlite::Result<ChatMessage> {
    let role_str: String = r.get(2)?;
    let role = ChatRole::from_db(&role_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(2, rusqlite::types::Type::Text, Box::new(e))
    })?;
    let mode_str: String = r.get(3)?;
    let mode = ChatMode::from_db(&mode_str).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e))
    })?;
    Ok(ChatMessage {
        id: r.get(0)?,
        project_id: r.get(1)?,
        role,
        mode,
        content: r.get(4)?,
        target_node_id: r.get(5)?,
        batch_id: r.get(6)?,
        suggested_prompt: r.get(7)?,
        ready_to_generate: r.get::<_, i64>(8)? != 0,
        created_at: r.get(9)?,
    })
}
