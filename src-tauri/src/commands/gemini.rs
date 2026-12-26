use std::sync::Arc;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use tauri::{AppHandle, State};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

use crate::commands::{emit_event, now_iso, AppState};
use crate::db::queries;
use crate::error::{AppError, AppResult};
use crate::gemini::chat::{enhance_prompt_text, send_clarifying_chat, ChatHistoryEntry};
use crate::gemini::models_api::{classify_model, fetch_live_models};
use crate::gemini::transcribe::transcribe_audio_clip;
use crate::gemini::{generate_image_with_fallback, ImageGenerationRequest, InlineImage};
use crate::models::{
    resolve_format, AssetKind, CanvasEdge, CanvasNode, ChatMessage, ChatMode, ChatRole,
    ChatTurnResult, EdgeRelation, EnhancePromptInput, EnhancePromptResult, FailedVariant,
    GeminiModelList, GenerateBatchInput, GenerateBatchResult, GenerationProgressEvent,
    GenerationProgressStatus, ImageResolution, NodeKind, ProjectAsset, SendChatInput,
    TranscribeAudioInput, TranscribeAudioResult, UpscaleNodeInput, UpscaleNodeResult,
    UpscaleProgressEvent, UpscaleProgressStatus,
};
use crate::skills_loader::{PromptContext, SkillMode};
use crate::storage;

const GENERATION_PROGRESS_EVENT: &str = "generation://progress";
const UPSCALE_PROGRESS_EVENT: &str = "upscale://progress";
const VARIANT_GAP_PX: f64 = 28.0;
const UPSCALE_GAP_PX: f64 = 48.0;
const BATCH_VERTICAL_GAP_PX: f64 = 120.0;
const COLLISION_MARGIN_PX: f64 = 24.0;
const COLLISION_PUSH_GAP_PX: f64 = 96.0;
const MAX_PARALLEL_VARIANTS: usize = 2;

#[tauri::command]
pub async fn list_gemini_models(
    force_refresh: Option<bool>,
    state: State<'_, AppState>,
) -> AppResult<GeminiModelList> {
    let force = force_refresh.unwrap_or(false);
    let st = state.snapshot_storage()?;

    if !force {
        let cached = tokio::task::spawn_blocking({
            let st = st.clone();
            move || -> AppResult<Option<(Vec<crate::models::GeminiModelInfo>, String)>> {
                let conn = st.db.lock()?;
                let models = queries::list_cached_models(&conn)?;
                let fetched_at = queries::get_meta(&conn, "models_last_fetched_at")?;
                if !models.is_empty() {
                    Ok(Some((models, fetched_at.unwrap_or_else(now_iso))))
                } else {
                    Ok(None)
                }
            }
        })
        .await
        .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

        if let Some((mut models, fetched_at)) = cached {
            for model in &mut models {
                let (is_chat, is_image, prefers_interactions) = classify_model(
                    &model.id,
                    &model.display_name,
                    &model.description,
                    &model.supported_actions,
                );
                model.is_recommended_chat = is_chat;
                model.is_recommended_image = is_image;
                model.prefers_interactions_api = prefers_interactions;
            }
            return Ok(GeminiModelList {
                models,
                fetched_at,
                from_cache: true,
            });
        }
    }

    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    let models = fetch_live_models(&state.http_client, api_key.expose()).await?;
    let fetched_at = now_iso();

    tokio::task::spawn_blocking({
        let models = models.clone();
        let fetched_at = fetched_at.clone();
        move || {
            let conn = st.db.lock()?;
            queries::replace_cached_models(&conn, &models, &fetched_at)
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    Ok(GeminiModelList {
        models,
        fetched_at,
        from_cache: false,
    })
}

#[tauri::command]
pub async fn send_chat_message(
    input: SendChatInput,
    state: State<'_, AppState>,
) -> AppResult<ChatTurnResult> {
    let trimmed = input.user_message.trim();
    if trimmed.is_empty() {
        return Err(AppError::validation_error(
            "Typ eerst een bericht of wens voor je kaartje.",
        ));
    }

    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    let st = state.snapshot_storage()?;
    let (recent_messages, selected_node_summary, selected_image) = tokio::task::spawn_blocking({
        let st = st.clone();
        let project_id = input.project_id.clone();
        let selected_node_id = input.selected_node_id.clone();
        move || -> AppResult<(Vec<ChatMessage>, Option<String>, Option<InlineImage>)> {
            let (history, selected_node_and_asset) = {
                let conn = st.db.lock()?;
                queries::get_project_summary(&conn, &project_id)?;
                let history = queries::list_recent_messages(&conn, &project_id, 10)?;
                let selected = match selected_node_id {
                    Some(ref nid) => {
                        if let Ok(node) = queries::get_node(&conn, &project_id, nid) {
                            let asset = queries::get_asset_with_paths(&conn, &node.asset_id).ok();
                            Some((node, asset))
                        } else {
                            None
                        }
                    }
                    None => None,
                };
                (history, selected)
            };

            let (node_summary, inline_img) = match selected_node_and_asset {
                Some((node, maybe_asset)) => {
                    let img = match maybe_asset {
                        Some(rec) => storage::read_asset_bytes(&st.data_dir, &rec.relative_path)
                            .ok()
                            .map(|bytes| InlineImage {
                                mime_type: rec.asset.mime_type,
                                data_base64: BASE64_STANDARD.encode(&bytes),
                            }),
                        None => None,
                    };
                    let summary = format!(
                        "Actieve iteratie (geselecteerd kaartje {}, {}): de gebruiker wil UITSLUITEND de bijgevoegde geselecteerde canvas-afbeelding aanpassen (niet de andere varianten en geen nieuw ontwerp op basis van losse referentiefoto's). Stel eventuele vragen uitsluitend over deze geselecteerde afbeelding.",
                        node.format_id,
                        node.resolution.as_str()
                    );
                    (Some(summary), img)
                }
                None => (None, None),
            };

            Ok((history, node_summary, inline_img))
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    let is_selected_iteration = selected_image.is_some() || selected_node_summary.is_some();
    let ref_count = input.reference_asset_ids.len();
    let selected_node_summary = selected_node_summary.map(|mut summary| {
        if ref_count > 0 {
            let labels = (0..ref_count)
                .map(reference_label_for_index)
                .collect::<Vec<_>>()
                .join(", ");
            summary.push_str(&format!(
                " Beschikbare referentiefoto's voor gerichte verwijzing in opvolgprompts: {labels}."
            ));
        }
        summary
    });

    let system_instruction = state.skills.compose_prompt(&PromptContext {
        mode: SkillMode::Clarify,
        user_prompt: trimmed.to_string(),
        iteration_instruction: String::new(),
        design_settings: input.design_settings.clone(),
        reference_count: ref_count,
        has_style_reference: if is_selected_iteration {
            false
        } else {
            input.style_asset_id.is_some()
        },
        target_size: input.design_settings.resolution,
        variant_count: input.design_settings.normalized_variant_count(),
        preserve_card_text: true,
        selected_node_summary,
    })?;

    let history_entries: Vec<ChatHistoryEntry> = recent_messages
        .iter()
        .map(|m| ChatHistoryEntry {
            role: m.role.as_str().to_string(),
            content: m.content.clone(),
        })
        .collect();

    let reply = send_clarifying_chat(
        &state.http_client,
        api_key.expose(),
        &input.model_id,
        &system_instruction,
        &history_entries,
        trimmed,
        selected_image.as_ref(),
        input.use_google_search,
    )
    .await?;

    let user_msg = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: input.project_id.clone(),
        role: ChatRole::User,
        mode: ChatMode::Clarify,
        content: trimmed.to_string(),
        target_node_id: input.selected_node_id.clone(),
        batch_id: None,
        suggested_prompt: None,
        ready_to_generate: false,
        created_at: now_iso(),
    };

    let assistant_msg = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: input.project_id,
        role: ChatRole::Assistant,
        mode: ChatMode::Clarify,
        content: reply.reply,
        target_node_id: input.selected_node_id,
        batch_id: None,
        suggested_prompt: reply.suggested_prompt,
        ready_to_generate: reply.ready_to_generate,
        created_at: now_iso(),
    };

    tokio::task::spawn_blocking({
        let user_msg = user_msg.clone();
        let assistant_msg = assistant_msg.clone();
        move || {
            let conn = st.db.lock()?;
            queries::insert_message(&conn, &user_msg)?;
            queries::insert_message(&conn, &assistant_msg)?;
            Ok::<(), AppError>(())
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    Ok(ChatTurnResult {
        user_message: user_msg,
        assistant_message: assistant_msg,
    })
}

#[tauri::command]
pub async fn enhance_prompt(
    input: EnhancePromptInput,
    state: State<'_, AppState>,
) -> AppResult<EnhancePromptResult> {
    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    let user_prompt = if input.user_prompt.trim().is_empty() {
        "Ontwerp een passend, verzorgd en persoonlijk kaartje op basis van de gekozen instellingen."
            .to_string()
    } else {
        input.user_prompt.trim().to_string()
    };

    let system_instruction = state.skills.compose_prompt(&PromptContext {
        mode: SkillMode::Enhance,
        user_prompt: user_prompt.clone(),
        iteration_instruction: String::new(),
        design_settings: input.design_settings,
        reference_count: input.reference_count,
        has_style_reference: input.has_style_reference,
        target_size: ImageResolution::R1k,
        variant_count: 1,
        preserve_card_text: true,
        selected_node_summary: input
            .selected_node_id
            .map(|_| "Iteratie op een geselecteerd kaartje.".to_string()),
    })?;

    let enhanced_prompt = enhance_prompt_text(
        &state.http_client,
        api_key.expose(),
        &input.model_id,
        &system_instruction,
        &user_prompt,
        input.use_google_search,
    )
    .await?;

    Ok(EnhancePromptResult { enhanced_prompt })
}

#[tauri::command]
pub async fn transcribe_audio(
    input: TranscribeAudioInput,
    state: State<'_, AppState>,
) -> AppResult<TranscribeAudioResult> {
    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    let instruction = state.skills.compose_prompt(&PromptContext {
        mode: SkillMode::Transcribe,
        ..PromptContext::default()
    })?;

    let transcript = transcribe_audio_clip(
        &state.http_client,
        api_key.expose(),
        &input.model_id,
        &instruction,
        &input.mime_type,
        &input.audio_base64,
    )
    .await?;

    Ok(TranscribeAudioResult { transcript })
}

#[tauri::command]
pub async fn generate_card_batch(
    app: AppHandle,
    input: GenerateBatchInput,
    state: State<'_, AppState>,
) -> AppResult<GenerateBatchResult> {
    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    let variant_count = input.design_settings.normalized_variant_count();
    let format_preset = resolve_format(&input.design_settings.format_id);
    let aspect_ratio = format_preset.aspect_ratio.clone();
    let image_size = input.design_settings.resolution.as_str().to_string();
    let batch_id = uuid::Uuid::new_v4().to_string();
    let is_iteration = input.parent_node_id.is_some();

    let st = state.snapshot_storage()?;

    // Load parent image (if iterating), reference photos, style reference, layout anchor,
    // and preferred API mode from SQLite/disk in one blocking pass.
    let prep = tokio::task::spawn_blocking({
        let st = st.clone();
        let project_id = input.project_id.clone();
        let model_id = input.model_id.clone();
        let parent_node_id = input.parent_node_id.clone();
        let reference_asset_ids = input.reference_asset_ids.clone();
        let style_asset_id = input.style_asset_id.clone();
        let anchor_x = input.anchor_world_x;
        let anchor_y = input.anchor_world_y;
        let ar = aspect_ratio.clone();
        move || -> AppResult<BatchPrep> {
            let (parent_node, existing_nodes, cached_models, ref_records, style_record, parent_record) = {
                let conn = st.db.lock()?;
                queries::get_project_summary(&conn, &project_id)?;
                let existing = queries::list_project_nodes(&conn, &project_id)?;
                let cached = queries::list_cached_models(&conn)?;

                let p_node = match parent_node_id {
                    Some(ref pid) => Some(queries::get_node(&conn, &project_id, pid)?),
                    None => None,
                };
                let p_rec = match p_node {
                    Some(ref pn) => Some(queries::get_asset_with_paths(&conn, &pn.asset_id)?),
                    None => None,
                };

                // Always load active reference photos (labeled A, B, ...) so follow-up / iteration
                // prompts in the Atelier-chat can still refer to them by letter. Style reference is
                // only attached for new generations.
                let mut refs = Vec::new();
                for aid in &reference_asset_ids {
                    if let Ok(rec) = queries::get_asset_with_paths(&conn, aid) {
                        refs.push(rec);
                    }
                }
                let style_rec = if p_node.is_some() {
                    None
                } else {
                    match style_asset_id {
                        Some(ref sid) => queries::get_asset_with_paths(&conn, sid).ok(),
                        None => None,
                    }
                };

                (p_node, existing, cached, refs, style_rec, p_rec)
            };

            let prefer_interactions = cached_models
                .iter()
                .find(|m| m.id == model_id)
                .map(|m| m.prefers_interactions_api)
                .unwrap_or_else(|| {
                    let lower = model_id.to_lowercase();
                    lower.contains("gemini-3")
                        || lower.contains("nano-banana")
                        || lower.contains("gemini-2.5-flash-image")
                });

            let parent_img = match parent_record {
                Some(ref rec) => {
                    let bytes = storage::read_asset_bytes(&st.data_dir, &rec.relative_path)?;
                    Some(InlineImage {
                        mime_type: rec.asset.mime_type.clone(),
                        data_base64: BASE64_STANDARD.encode(&bytes),
                    })
                }
                None => None,
            };

            let mut ref_imgs = Vec::new();
            for rec in &ref_records {
                let bytes = storage::read_asset_bytes(&st.data_dir, &rec.relative_path)?;
                ref_imgs.push(InlineImage {
                    mime_type: rec.asset.mime_type.clone(),
                    data_base64: BASE64_STANDARD.encode(&bytes),
                });
            }
            let mut style_img = None;
            if parent_img.is_none() {
                if let Some(ref rec) = style_record {
                    let bytes = storage::read_asset_bytes(&st.data_dir, &rec.relative_path)?;
                    style_img = Some(InlineImage {
                        mime_type: rec.asset.mime_type.clone(),
                        data_base64: BASE64_STANDARD.encode(&bytes),
                    });
                }
            }

            let selected_inputs = select_batch_images(parent_img, ref_imgs, style_img);
            let images = selected_inputs.images;
            let loaded_ref_count = selected_inputs.loaded_ref_count;
            let has_style_ref = selected_inputs.has_style_ref;
            let image_role_notes = selected_inputs.image_role_notes;

            let (card_w, card_h) = logical_card_size(&ar);
            let (origin_x, origin_y) = compute_batch_origin(
                parent_node.as_ref(),
                &existing_nodes,
                anchor_x,
                anchor_y,
                card_w,
                card_h,
                variant_count,
            );

            Ok(BatchPrep {
                prefer_interactions,
                images,
                image_role_notes,
                loaded_ref_count,
                has_style_ref,
                card_w,
                card_h,
                origin_x,
                origin_y,
            })
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    let base_prompt = state.skills.compose_prompt(&PromptContext {
        mode: if is_iteration {
            SkillMode::Iterate
        } else {
            SkillMode::Generate
        },
        user_prompt: input.user_prompt.clone(),
        iteration_instruction: if is_iteration {
            input.user_prompt.clone()
        } else {
            String::new()
        },
        design_settings: input.design_settings.clone(),
        reference_count: prep.loaded_ref_count,
        has_style_reference: prep.has_style_ref,
        target_size: input.design_settings.resolution,
        variant_count,
        preserve_card_text: true,
        selected_node_summary: input
            .parent_node_id
            .as_ref()
            .map(|_| "Bewerking vanaf geselecteerde canvas-afbeelding.".to_string()),
    })?;

    let full_base_prompt = if prep.image_role_notes.is_empty() {
        base_prompt
    } else {
        format!(
            "## Bijgevoegde afbeeldingen (in volgorde)\n{}\n\n{}",
            prep.image_role_notes.join("\n"),
            base_prompt
        )
    };

    emit_event(
        &app,
        GENERATION_PROGRESS_EVENT,
        GenerationProgressEvent {
            project_id: input.project_id.clone(),
            batch_id: batch_id.clone(),
            status: GenerationProgressStatus::Started,
            completed_count: 0,
            total_count: u32::from(variant_count),
            latest_node: None,
            error: None,
        },
    );

    let semaphore = Arc::new(Semaphore::new(MAX_PARALLEL_VARIANTS));
    let mut join_set = JoinSet::new();

    for idx in 0..u32::from(variant_count) {
        let sem = semaphore.clone();
        let client = state.http_client.clone();
        let key = api_key.expose().to_string();
        let prompt = build_variant_prompt(&full_base_prompt, idx, variant_count, is_iteration);
        let req = ImageGenerationRequest {
            model_id: input.model_id.clone(),
            prompt: prompt.clone(),
            images: prep.images.clone(),
            aspect_ratio: aspect_ratio.clone(),
            image_size: image_size.clone(),
            use_google_search: input.use_google_search,
        };
        let prefer_interactions = prep.prefer_interactions;

        join_set.spawn(async move {
            let _permit = sem
                .acquire_owned()
                .await
                .map_err(|_| AppError::api_server_error())?;
            let res = generate_image_with_fallback(&client, &key, &req, prefer_interactions).await;
            Ok::<(u32, String, AppResult<crate::gemini::GeneratedImagePayload>), AppError>((
                idx, prompt, res,
            ))
        });
    }

    let mut nodes: Vec<CanvasNode> = Vec::new();
    let mut edges: Vec<CanvasEdge> = Vec::new();
    let mut failed_variants: Vec<FailedVariant> = Vec::new();
    let mut completed_count: u32 = 0;

    while let Some(joined) = join_set.join_next().await {
        let (variant_index, prompt_used, gen_result) = match joined {
            Ok(Ok(tuple)) => tuple,
            Ok(Err(err)) => {
                completed_count += 1;
                failed_variants.push(FailedVariant {
                    variant_index: completed_count.saturating_sub(1),
                    error: err.clone(),
                });
                emit_event(
                    &app,
                    GENERATION_PROGRESS_EVENT,
                    GenerationProgressEvent {
                        project_id: input.project_id.clone(),
                        batch_id: batch_id.clone(),
                        status: GenerationProgressStatus::VariantFailed,
                        completed_count,
                        total_count: u32::from(variant_count),
                        latest_node: None,
                        error: Some(err),
                    },
                );
                continue;
            }
            Err(join_err) => {
                completed_count += 1;
                let err = AppError::api_server_error();
                let _ = join_err;
                failed_variants.push(FailedVariant {
                    variant_index: completed_count.saturating_sub(1),
                    error: err.clone(),
                });
                emit_event(
                    &app,
                    GENERATION_PROGRESS_EVENT,
                    GenerationProgressEvent {
                        project_id: input.project_id.clone(),
                        batch_id: batch_id.clone(),
                        status: GenerationProgressStatus::VariantFailed,
                        completed_count,
                        total_count: u32::from(variant_count),
                        latest_node: None,
                        error: Some(err),
                    },
                );
                continue;
            }
        };

        completed_count += 1;
        match gen_result {
            Ok(img) => {
                let save_res = tokio::task::spawn_blocking({
                    let st = st.clone();
                    let project_id = input.project_id.clone();
                    let batch_id = batch_id.clone();
                    let parent_node_id = input.parent_node_id.clone();
                    let user_prompt = input.user_prompt.clone();
                    let card_text = input.design_settings.card_text.clone();
                    let format_id = input.design_settings.format_id.clone();
                    let aspect_ratio = aspect_ratio.clone();
                    let resolution = input.design_settings.resolution;
                    let occasion_id = input.design_settings.occasion_id.clone();
                    let style_id = input.design_settings.style_id.clone();
                    let model_name = input.model_id.clone();
                    let reference_asset_ids = input.reference_asset_ids.clone();
                    let style_asset_id = input.style_asset_id.clone();
                    let pos_x = prep.origin_x + f64::from(variant_index) * (prep.card_w + VARIANT_GAP_PX);
                    let pos_y = prep.origin_y;
                    let width = prep.card_w;
                    let height = prep.card_h;
                    move || -> AppResult<(CanvasNode, Option<CanvasEdge>)> {
                        let asset_id = uuid::Uuid::new_v4().to_string();
                        let ext = match img.mime_type.as_str() {
                            "image/jpeg" => "jpg",
                            "image/webp" => "webp",
                            _ => "png",
                        };
                        let fallback_name = format!("kaartje-{}.{}", variant_index + 1, ext);
                        let folder_name = {
                            let conn = st.db.lock()?;
                            queries::get_project_folder_name(&conn, &project_id)?
                        };
                        let saved = storage::save_asset_and_thumb(
                            &st.data_dir,
                            &folder_name,
                            &asset_id,
                            AssetKind::Generated,
                            &img.bytes,
                            Some(&fallback_name),
                        )?;

                        let created_at = now_iso();
                        let asset = ProjectAsset {
                            id: asset_id.clone(),
                            project_id: project_id.clone(),
                            kind: AssetKind::Generated,
                            original_name: fallback_name,
                            mime_type: saved.mime_type,
                            width: saved.width,
                            height: saved.height,
                            file_size_bytes: saved.file_size_bytes,
                            is_active: false,
                            created_at: created_at.clone(),
                        };

                        let node = CanvasNode {
                            id: uuid::Uuid::new_v4().to_string(),
                            project_id: project_id.clone(),
                            batch_id: Some(batch_id),
                            variant_index,
                            asset_id,
                            parent_node_id: parent_node_id.clone(),
                            node_kind: NodeKind::Generated,
                            pos_x,
                            pos_y,
                            width,
                            height,
                            prompt_used,
                            user_prompt,
                            card_text,
                            format_id,
                            aspect_ratio,
                            resolution,
                            occasion_id,
                            style_id,
                            model_name,
                            reference_asset_ids,
                            style_asset_id,
                            created_at: created_at.clone(),
                        };

                        let edge = parent_node_id.map(|source_node_id| CanvasEdge {
                            id: uuid::Uuid::new_v4().to_string(),
                            project_id: project_id.clone(),
                            source_node_id,
                            target_node_id: node.id.clone(),
                            relation: EdgeRelation::Iteration,
                            created_at,
                        });

                        let conn = st.db.lock()?;
                        queries::insert_asset(
                            &conn,
                            &asset,
                            &saved.relative_path,
                            Some(&saved.thumb_relative_path),
                        )?;
                        queries::insert_node(&conn, &node)?;
                        if let Some(ref e) = edge {
                            queries::insert_edge(&conn, e)?;
                        }
                        Ok((node, edge))
                    }
                })
                .await
                .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))?;

                match save_res {
                    Ok((node, maybe_edge)) => {
                        if let Some(edge) = maybe_edge {
                            edges.push(edge);
                        }
                        emit_event(
                            &app,
                            GENERATION_PROGRESS_EVENT,
                            GenerationProgressEvent {
                                project_id: input.project_id.clone(),
                                batch_id: batch_id.clone(),
                                status: GenerationProgressStatus::VariantCompleted,
                                completed_count,
                                total_count: u32::from(variant_count),
                                latest_node: Some(node.clone()),
                                error: None,
                            },
                        );
                        nodes.push(node);
                    }
                    Err(err) => {
                        failed_variants.push(FailedVariant {
                            variant_index,
                            error: err.clone(),
                        });
                        emit_event(
                            &app,
                            GENERATION_PROGRESS_EVENT,
                            GenerationProgressEvent {
                                project_id: input.project_id.clone(),
                                batch_id: batch_id.clone(),
                                status: GenerationProgressStatus::VariantFailed,
                                completed_count,
                                total_count: u32::from(variant_count),
                                latest_node: None,
                                error: Some(err),
                            },
                        );
                    }
                }
            }
            Err(err) => {
                failed_variants.push(FailedVariant {
                    variant_index,
                    error: err.clone(),
                });
                emit_event(
                    &app,
                    GENERATION_PROGRESS_EVENT,
                    GenerationProgressEvent {
                        project_id: input.project_id.clone(),
                        batch_id: batch_id.clone(),
                        status: GenerationProgressStatus::VariantFailed,
                        completed_count,
                        total_count: u32::from(variant_count),
                        latest_node: None,
                        error: Some(err),
                    },
                );
            }
        }
    }

    nodes.sort_by_key(|n| n.variant_index);

    let follow_up_text = if nodes.is_empty() {
        "Het lukte niet om een afbeelding te genereren. Pas je prompt of instellingen aan en probeer het opnieuw.".to_string()
    } else if !failed_variants.is_empty() {
        format!(
            "{} van de {} kaartjes staan op het canvas. Klik op een variant om verder te itereren of vertel wat je wilt aanpassen.",
            nodes.len(),
            variant_count
        )
    } else if nodes.len() == 1 {
        "Je kaartje staat op het canvas. Klik erop om verder te itereren, of vertel wat je nog wilt aanpassen (bijv. kleur, achtergrond of tekstplaatsing).".to_string()
    } else {
        format!(
            "Je {} varianten staan naast elkaar op het canvas. Kies je favoriet om verder te itereren, of vertel wat je wilt verfijnen.",
            nodes.len()
        )
    };

    let follow_up_message = ChatMessage {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: input.project_id.clone(),
        role: ChatRole::Assistant,
        mode: ChatMode::FollowUp,
        content: follow_up_text,
        target_node_id: nodes.first().map(|n| n.id.clone()),
        batch_id: Some(batch_id.clone()),
        suggested_prompt: None,
        ready_to_generate: false,
        created_at: now_iso(),
    };

    tokio::task::spawn_blocking({
        let st = st.clone();
        let msg = follow_up_message.clone();
        move || {
            let conn = st.db.lock()?;
            queries::insert_message(&conn, &msg)
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    emit_event(
        &app,
        GENERATION_PROGRESS_EVENT,
        GenerationProgressEvent {
            project_id: input.project_id,
            batch_id: batch_id.clone(),
            status: GenerationProgressStatus::Completed,
            completed_count: u32::from(variant_count),
            total_count: u32::from(variant_count),
            latest_node: nodes.last().cloned(),
            error: None,
        },
    );

    Ok(GenerateBatchResult {
        batch_id,
        nodes,
        edges,
        failed_variants,
        follow_up_message,
    })
}

#[tauri::command]
pub async fn upscale_canvas_node(
    app: AppHandle,
    input: UpscaleNodeInput,
    state: State<'_, AppState>,
) -> AppResult<UpscaleNodeResult> {
    if !matches!(input.target_size, ImageResolution::R2k | ImageResolution::R4k) {
        return Err(AppError::validation_error(
            "Kies 2K of 4K als doelresolutie voor AI-upscale.",
        ));
    }

    let api_key = state
        .settings
        .load_api_key()?
        .ok_or_else(AppError::api_key_missing)?;

    emit_event(
        &app,
        UPSCALE_PROGRESS_EVENT,
        UpscaleProgressEvent {
            project_id: input.project_id.clone(),
            source_node_id: input.source_node_id.clone(),
            status: UpscaleProgressStatus::Preparing,
            message: "Bronafbeelding en referentiefoto's worden voorbereid…".to_string(),
        },
    );

    let st = state.snapshot_storage()?;

    let prep = tokio::task::spawn_blocking({
        let st = st.clone();
        let project_id = input.project_id.clone();
        let source_node_id = input.source_node_id.clone();
        let model_id = input.model_id.clone();
        move || -> AppResult<UpscalePrep> {
            let (source_node, source_asset, ref_records, cached_models) = {
                let conn = st.db.lock()?;
                let node = queries::get_node(&conn, &project_id, &source_node_id)?;
                let asset = queries::get_asset_with_paths(&conn, &node.asset_id)?;
                let mut refs = Vec::new();
                for aid in &node.reference_asset_ids {
                    if let Ok(rec) = queries::get_asset_with_paths(&conn, aid) {
                        refs.push(rec);
                    }
                }
                let cached = queries::list_cached_models(&conn)?;
                (node, asset, refs, cached)
            };

            let prefer_interactions = cached_models
                .iter()
                .find(|m| m.id == model_id)
                .map(|m| m.prefers_interactions_api)
                .unwrap_or_else(|| {
                    let lower = model_id.to_lowercase();
                    lower.contains("gemini-3")
                        || lower.contains("nano-banana")
                        || lower.contains("gemini-2.5-flash-image")
                });

            let mut images = Vec::new();
            let src_bytes = storage::read_asset_bytes(&st.data_dir, &source_asset.relative_path)?;
            images.push(InlineImage {
                mime_type: source_asset.asset.mime_type.clone(),
                data_base64: BASE64_STANDARD.encode(&src_bytes),
            });

            let mut ref_count = 0usize;
            for rec in &ref_records {
                if let Ok(bytes) = storage::read_asset_bytes(&st.data_dir, &rec.relative_path) {
                    images.push(InlineImage {
                        mime_type: rec.asset.mime_type.clone(),
                        data_base64: BASE64_STANDARD.encode(&bytes),
                    });
                    ref_count += 1;
                }
            }

            Ok(UpscalePrep {
                source_node,
                images,
                ref_count,
                prefer_interactions,
            })
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    let design_settings = crate::models::CardDesignSettings {
        format_id: prep.source_node.format_id.clone(),
        occasion_id: prep.source_node.occasion_id.clone(),
        custom_occasion: String::new(),
        style_id: prep.source_node.style_id.clone(),
        custom_style: String::new(),
        card_text: if input.preserve_card_text {
            prep.source_node.card_text.clone()
        } else {
            String::new()
        },
        variant_count: 1,
        resolution: input.target_size,
    };

    let prompt = state.skills.compose_prompt(&PromptContext {
        mode: SkillMode::Upscale,
        user_prompt: prep.source_node.user_prompt.clone(),
        iteration_instruction: String::new(),
        design_settings,
        reference_count: prep.ref_count,
        has_style_reference: false,
        target_size: input.target_size,
        variant_count: 1,
        preserve_card_text: input.preserve_card_text,
        selected_node_summary: None,
    })?;

    emit_event(
        &app,
        UPSCALE_PROGRESS_EVENT,
        UpscaleProgressEvent {
            project_id: input.project_id.clone(),
            source_node_id: input.source_node_id.clone(),
            status: UpscaleProgressStatus::CallingApi,
            message: format!(
                "AI-upscale naar {} wordt uitgevoerd via Gemini…",
                input.target_size.as_str()
            ),
        },
    );

    let req = ImageGenerationRequest {
        model_id: input.model_id.clone(),
        prompt: prompt.clone(),
        images: prep.images,
        aspect_ratio: prep.source_node.aspect_ratio.clone(),
        image_size: input.target_size.as_str().to_string(),
        use_google_search: false,
    };

    let generated = match generate_image_with_fallback(
        &state.http_client,
        api_key.expose(),
        &req,
        prep.prefer_interactions,
    )
    .await
    {
        Ok(img) => img,
        Err(err) => {
            emit_event(
                &app,
                UPSCALE_PROGRESS_EVENT,
                UpscaleProgressEvent {
                    project_id: input.project_id.clone(),
                    source_node_id: input.source_node_id.clone(),
                    status: UpscaleProgressStatus::Error,
                    message: err.message.clone(),
                },
            );
            return Err(err);
        }
    };

    emit_event(
        &app,
        UPSCALE_PROGRESS_EVENT,
        UpscaleProgressEvent {
            project_id: input.project_id.clone(),
            source_node_id: input.source_node_id.clone(),
            status: UpscaleProgressStatus::Saving,
            message: "Geupscalede afbeelding wordt lokaal opgeslagen…".to_string(),
        },
    );

    let result = tokio::task::spawn_blocking({
        let st = st.clone();
        let src = prep.source_node;
        let model_id = input.model_id;
        let target_size = input.target_size;
        move || -> AppResult<UpscaleNodeResult> {
            let asset_id = uuid::Uuid::new_v4().to_string();
            let ext = match generated.mime_type.as_str() {
                "image/jpeg" => "jpg",
                "image/webp" => "webp",
                _ => "png",
            };
            let fallback_name = format!("upscale-{}.{ext}", target_size.as_str().to_lowercase());
            let folder_name = {
                let conn = st.db.lock()?;
                queries::get_project_folder_name(&conn, &src.project_id)?
            };
            let saved = storage::save_asset_and_thumb(
                &st.data_dir,
                &folder_name,
                &asset_id,
                AssetKind::Upscaled,
                &generated.bytes,
                Some(&fallback_name),
            )?;

            let created_at = now_iso();
            let asset = ProjectAsset {
                id: asset_id.clone(),
                project_id: src.project_id.clone(),
                kind: AssetKind::Upscaled,
                original_name: fallback_name,
                mime_type: saved.mime_type,
                width: saved.width,
                height: saved.height,
                file_size_bytes: saved.file_size_bytes,
                is_active: false,
                created_at: created_at.clone(),
            };

            let node = CanvasNode {
                id: uuid::Uuid::new_v4().to_string(),
                project_id: src.project_id.clone(),
                batch_id: None,
                variant_index: 0,
                asset_id,
                parent_node_id: Some(src.id.clone()),
                node_kind: NodeKind::Upscaled,
                pos_x: src.pos_x + src.width + UPSCALE_GAP_PX,
                pos_y: src.pos_y,
                width: src.width,
                height: src.height,
                prompt_used: prompt,
                user_prompt: src.user_prompt,
                card_text: src.card_text,
                format_id: src.format_id,
                aspect_ratio: src.aspect_ratio,
                resolution: target_size,
                occasion_id: src.occasion_id,
                style_id: src.style_id,
                model_name: model_id,
                reference_asset_ids: src.reference_asset_ids,
                style_asset_id: src.style_asset_id,
                created_at: created_at.clone(),
            };

            let edge = CanvasEdge {
                id: uuid::Uuid::new_v4().to_string(),
                project_id: src.project_id.clone(),
                source_node_id: src.id,
                target_node_id: node.id.clone(),
                relation: EdgeRelation::Upscale,
                created_at,
            };

            let conn = st.db.lock()?;
            queries::insert_asset(
                &conn,
                &asset,
                &saved.relative_path,
                Some(&saved.thumb_relative_path),
            )?;
            queries::insert_node(&conn, &node)?;
            queries::insert_edge(&conn, &edge)?;
            Ok(UpscaleNodeResult { node, edge })
        }
    })
    .await
    .map_err(|e| AppError::db_error(format!("Taakfout: {e}")))??;

    emit_event(
        &app,
        UPSCALE_PROGRESS_EVENT,
        UpscaleProgressEvent {
            project_id: input.project_id,
            source_node_id: input.source_node_id,
            status: UpscaleProgressStatus::Done,
            message: format!("Klaar! Opgeslagen op {} resolutie.", input.target_size.as_str()),
        },
    );

    Ok(result)
}

struct BatchPrep {
    prefer_interactions: bool,
    images: Vec<InlineImage>,
    image_role_notes: Vec<String>,
    loaded_ref_count: usize,
    has_style_ref: bool,
    card_w: f64,
    card_h: f64,
    origin_x: f64,
    origin_y: f64,
}

struct UpscalePrep {
    source_node: CanvasNode,
    images: Vec<InlineImage>,
    ref_count: usize,
    prefer_interactions: bool,
}

struct SelectedBatchInputs<T> {
    images: Vec<T>,
    loaded_ref_count: usize,
    has_style_ref: bool,
    image_role_notes: Vec<String>,
}

/// Converts a 0-based index into spreadsheet-style letters: 0 -> A, 1 -> B, ..., 26 -> AA.
fn reference_label_for_index(index: usize) -> String {
    let mut n = index;
    let mut label = String::new();
    loop {
        let ch = (b'A' + (n % 26) as u8) as char;
        label.insert(0, ch);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    label
}

/// Select the parent canvas image plus labeled reference photos (`A`, `B`, ...) when iterating,
/// or labeled reference photos plus optional style reference when generating a new card.
fn select_batch_images<T>(
    parent: Option<T>,
    references: Vec<T>,
    style_ref: Option<T>,
) -> SelectedBatchInputs<T> {
    if let Some(parent_image) = parent {
        let mut images = Vec::with_capacity(1 + references.len());
        let mut image_role_notes = Vec::with_capacity(1 + references.len());
        images.push(parent_image);
        image_role_notes.push(
            "Afbeelding 1: BASISAFBEELDING (het geselecteerde kaartje). Bewerk uitsluitend wat de gebruiker vraagt en houd al het overige exact identiek.".to_string(),
        );

        for (idx, img) in references.into_iter().enumerate() {
            let label = reference_label_for_index(idx);
            images.push(img);
            image_role_notes.push(format!(
                "Afbeelding {}: Referentiefoto {} (mens/dier). Beschikbaar voor gerichte verwijzing in de opdracht (bijv. \"{}\", \"persoon {}\", \"dier {}\" of \"foto {}\"). Gebruik deze foto alleen als de gebruiker ernaar verwijst.",
                images.len(),
                label,
                label,
                label,
                label,
                label
            ));
        }

        return SelectedBatchInputs {
            images,
            loaded_ref_count: 0,
            has_style_ref: false,
            image_role_notes,
        };
    }

    let mut images = Vec::with_capacity(references.len() + usize::from(style_ref.is_some()));
    let mut image_role_notes = Vec::with_capacity(references.len() + usize::from(style_ref.is_some()));

    let loaded_ref_count = references.len();
    for (idx, img) in references.into_iter().enumerate() {
        let label = reference_label_for_index(idx);
        images.push(img);
        image_role_notes.push(format!(
            "Afbeelding {}: Referentiefoto {} (mens/dier). Neem uitsluitend het gezicht/hoofd (en bij dieren het dier zelf) duidelijk herkenbaar over. Neem de kleding, pose en achtergrond uit deze foto niet over; geef personen nieuwe kleding en een nieuwe achtergrond die passen bij het kaartje (tenzij de gebruiker expliciet anders vraagt).",
            images.len(),
            label
        ));
    }

    let has_style_ref = if let Some(style_image) = style_ref {
        images.push(style_image);
        image_role_notes.push(format!(
            "Afbeelding {}: Stijlreferentie ('In de stijl van'): neem sfeer, stijl en textuur over, vervorm geen gezichten.",
            images.len()
        ));
        true
    } else {
        false
    };

    SelectedBatchInputs {
        images,
        loaded_ref_count,
        has_style_ref,
        image_role_notes,
    }
}

fn build_variant_prompt(
    full_base_prompt: &str,
    idx: u32,
    variant_count: u8,
    is_iteration: bool,
) -> String {
    if variant_count <= 1 {
        return full_base_prompt.to_string();
    }
    if is_iteration {
        format!(
            "{full_base_prompt}\n\n## Variant {} van {}\nVoer de gevraagde wijziging nauwkeurig uit en houd al het overige exact hetzelfde als in de bronafbeelding. De opdracht van de gebruiker heeft altijd voorrang.",
            idx + 1,
            variant_count
        )
    } else {
        format!(
            "{full_base_prompt}\n\n## Variant {} van {}\nMaak een soortgelijke, hoogwaardige variant met een subtiel andere compositie of lichtval. Houd alle gezichten en exacte kaarttekst strikt identiek.",
            idx + 1,
            variant_count
        )
    }
}

fn logical_card_size(aspect_ratio: &str) -> (f64, f64) {
    let base_max = 320.0;
    let (rw, rh) = aspect_ratio
        .split_once(':')
        .and_then(|(w, h)| Some((w.parse::<f64>().ok()?, h.parse::<f64>().ok()?)))
        .filter(|(w, h)| *w > 0.0 && *h > 0.0)
        .unwrap_or((3.0, 4.0));

    if rw >= rh {
        (base_max, (base_max * rh / rw).round())
    } else {
        ((base_max * rw / rh).round(), base_max)
    }
}

fn compute_batch_origin(
    parent: Option<&CanvasNode>,
    existing: &[CanvasNode],
    anchor_x: Option<f64>,
    anchor_y: Option<f64>,
    card_w: f64,
    card_h: f64,
    variant_count: u8,
) -> (f64, f64) {
    let count = f64::from(variant_count.max(1));
    let total_width = count * card_w + (count - 1.0) * VARIANT_GAP_PX;

    let (center_x, mut start_y) = match (anchor_x, anchor_y) {
        (Some(x), Some(y)) if x.is_finite() && y.is_finite() => (x, y),
        _ => {
            if let Some(p) = parent {
                (p.pos_x + p.width / 2.0, p.pos_y + p.height + BATCH_VERTICAL_GAP_PX)
            } else if let Some(max_y) = existing
                .iter()
                .map(|n| n.pos_y + n.height)
                .fold(None, |acc: Option<f64>, y| {
                    Some(acc.map_or(y, |prev| prev.max(y)))
                })
            {
                (0.0, max_y + BATCH_VERTICAL_GAP_PX)
            } else {
                (0.0, -card_h / 2.0)
            }
        }
    };

    let start_x = center_x - total_width / 2.0;

    // Push the batch downward whenever its bounding box collides with existing nodes.
    let max_iterations = existing.len() + 1;
    for _ in 0..max_iterations {
        let mut max_colliding_bottom: Option<f64> = None;
        for node in existing {
            let overlaps_x = start_x < node.pos_x + node.width + COLLISION_MARGIN_PX
                && start_x + total_width + COLLISION_MARGIN_PX > node.pos_x;
            let overlaps_y = start_y < node.pos_y + node.height + COLLISION_MARGIN_PX
                && start_y + card_h + COLLISION_MARGIN_PX > node.pos_y;
            if overlaps_x && overlaps_y {
                let bottom = node.pos_y + node.height;
                max_colliding_bottom = Some(max_colliding_bottom.map_or(bottom, |b| b.max(bottom)));
            }
        }

        match max_colliding_bottom {
            Some(bottom) => {
                start_y = bottom + COLLISION_PUSH_GAP_PX;
            }
            None => break,
        }
    }

    (start_x, start_y)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_node(id: &str, pos_x: f64, pos_y: f64, width: f64, height: f64) -> CanvasNode {
        CanvasNode {
            id: id.to_string(),
            project_id: "proj".to_string(),
            batch_id: None,
            variant_index: 0,
            asset_id: "asset".to_string(),
            parent_node_id: None,
            node_kind: NodeKind::Generated,
            pos_x,
            pos_y,
            width,
            height,
            prompt_used: String::new(),
            user_prompt: String::new(),
            card_text: String::new(),
            format_id: "3:4".to_string(),
            aspect_ratio: "3:4".to_string(),
            resolution: ImageResolution::R1k,
            occasion_id: "verjaardag".to_string(),
            style_id: "aquarel".to_string(),
            model_name: "model".to_string(),
            reference_asset_ids: vec![],
            style_asset_id: None,
            created_at: String::new(),
        }
    }

    #[test]
    fn centers_first_batch_around_world_origin_for_1_2_3_variants() {
        let (w, h) = (240.0, 320.0);

        let (x1, y1) = compute_batch_origin(None, &[], None, None, w, h, 1);
        assert_eq!(x1, -120.0);
        assert_eq!(y1, -160.0);
        assert_eq!(x1 + w / 2.0, 0.0);

        let (x2, y2) = compute_batch_origin(None, &[], None, None, w, h, 2);
        let total2 = 2.0 * w + VARIANT_GAP_PX;
        assert_eq!(x2, -total2 / 2.0);
        assert_eq!(y2, -160.0);
        assert_eq!(x2 + total2 / 2.0, 0.0);

        let (x3, y3) = compute_batch_origin(None, &[], None, None, w, h, 3);
        let total3 = 3.0 * w + 2.0 * VARIANT_GAP_PX;
        assert_eq!(x3, -total3 / 2.0);
        assert_eq!(y3, -160.0);
        // Middle card (variant_index = 1) should sit dead-center on x = 0.
        let mid_center_x = x3 + (w + VARIANT_GAP_PX) + w / 2.0;
        assert!((mid_center_x - 0.0).abs() < 1e-6);
    }

    #[test]
    fn centers_iteration_batch_under_parent_node() {
        let parent = dummy_node("p", 100.0, -160.0, 240.0, 320.0);
        let existing = vec![parent.clone()];
        let (w, h) = (240.0, 320.0);

        let (x, y) = compute_batch_origin(Some(&parent), &existing, None, None, w, h, 3);
        let total_w = 3.0 * w + 2.0 * VARIANT_GAP_PX;
        let parent_center_x = parent.pos_x + parent.width / 2.0;
        assert!((x + total_w / 2.0 - parent_center_x).abs() < 1e-6);
        assert_eq!(y, parent.pos_y + parent.height + BATCH_VERTICAL_GAP_PX);
    }

    #[test]
    fn pushes_colliding_repeated_iterations_below_existing_nodes() {
        let parent = dummy_node("p", -120.0, -160.0, 240.0, 320.0);
        let child_row_1_y = parent.pos_y + parent.height + BATCH_VERTICAL_GAP_PX;
        let child_row_1 = dummy_node("c1", -120.0, child_row_1_y, 240.0, 320.0);
        let child_row_2_y = child_row_1_y + 320.0 + COLLISION_PUSH_GAP_PX;
        let child_row_2 = dummy_node("c2", -120.0, child_row_2_y, 240.0, 320.0);
        let existing = vec![parent.clone(), child_row_1, child_row_2.clone()];

        let (x, y) = compute_batch_origin(Some(&parent), &existing, None, None, 240.0, 320.0, 2);
        let total_w = 2.0 * 240.0 + VARIANT_GAP_PX;
        assert!((x + total_w / 2.0 - 0.0).abs() < 1e-6);
        assert_eq!(y, child_row_2.pos_y + child_row_2.height + COLLISION_PUSH_GAP_PX);
    }

    #[test]
    fn ignores_distant_non_colliding_nodes_for_iteration() {
        let parent = dummy_node("p", -120.0, -160.0, 240.0, 320.0);
        let far = dummy_node("far", 2000.0, 280.0, 240.0, 320.0);
        let existing = vec![parent.clone(), far];

        let (_, y) = compute_batch_origin(Some(&parent), &existing, None, None, 240.0, 320.0, 1);
        assert_eq!(y, parent.pos_y + parent.height + BATCH_VERTICAL_GAP_PX);
    }

    #[test]
    fn places_new_root_batch_centered_below_existing_nodes() {
        let existing = vec![
            dummy_node("a", -400.0, -160.0, 240.0, 320.0),
            dummy_node("b", 100.0, 50.0, 240.0, 400.0),
        ];
        let (x, y) = compute_batch_origin(None, &existing, None, None, 240.0, 320.0, 2);
        let total_w = 2.0 * 240.0 + VARIANT_GAP_PX;
        assert!((x + total_w / 2.0 - 0.0).abs() < 1e-6);
        assert_eq!(y, 450.0 + BATCH_VERTICAL_GAP_PX);
    }

    #[test]
    fn iteration_includes_parent_plus_labeled_refs_and_excludes_style() {
        let selected = select_batch_images(
            Some("selected-parent"),
            vec!["ref-1", "ref-2"],
            Some("style-1"),
        );
        assert_eq!(selected.images, vec!["selected-parent", "ref-1", "ref-2"]);
        assert_eq!(selected.loaded_ref_count, 0);
        assert!(!selected.has_style_ref);
        assert_eq!(selected.image_role_notes.len(), 3);
        assert!(selected.image_role_notes[0].contains("BASISAFBEELDING"));
        assert!(selected.image_role_notes[1].contains("Referentiefoto A"));
        assert!(selected.image_role_notes[2].contains("Referentiefoto B"));
    }

    #[test]
    fn new_generation_includes_labeled_reference_photos_and_optional_style_reference() {
        let selected = select_batch_images(None, vec!["ref-1", "ref-2"], Some("style-1"));
        assert_eq!(selected.images, vec!["ref-1", "ref-2", "style-1"]);
        assert_eq!(selected.loaded_ref_count, 2);
        assert!(selected.has_style_ref);
        assert_eq!(selected.image_role_notes.len(), 3);
        assert!(selected.image_role_notes[0].starts_with("Afbeelding 1: Referentiefoto A"));
        assert!(selected.image_role_notes[1].starts_with("Afbeelding 2: Referentiefoto B"));
        assert!(selected.image_role_notes[2].starts_with("Afbeelding 3: Stijlreferentie"));
    }

    #[test]
    fn reference_label_for_index_handles_a_to_z_and_beyond() {
        assert_eq!(reference_label_for_index(0), "A");
        assert_eq!(reference_label_for_index(1), "B");
        assert_eq!(reference_label_for_index(25), "Z");
        assert_eq!(reference_label_for_index(26), "AA");
    }

    #[test]
    fn iteration_variant_prompt_does_not_freeze_card_text_or_alter_composition() {
        let prompt = build_variant_prompt("BASE", 0, 2, true);
        assert!(prompt.contains("Variant 1 van 2"));
        assert!(prompt.contains("exact hetzelfde"));
        assert!(prompt.contains("heeft altijd voorrang"));
        assert!(!prompt.contains("exacte kaarttekst strikt identiek"));
        assert!(!prompt.contains("subtiel andere compositie of lichtval"));

        let single = build_variant_prompt("BASE", 0, 1, true);
        assert_eq!(single, "BASE");

        let new_gen = build_variant_prompt("BASE", 1, 2, false);
        assert!(new_gen.contains("Variant 2 van 2"));
        assert!(new_gen.contains("subtiel andere compositie of lichtval"));
    }
}
