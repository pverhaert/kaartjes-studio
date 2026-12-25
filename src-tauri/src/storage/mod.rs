use std::fs;
use std::io::Cursor;
use std::path::{Component, Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::{DateTime, Local};
use image::imageops::FilterType;
use image::{ImageFormat, ImageReader};

use crate::error::{AppError, AppResult};
use crate::models::{AssetDataUrl, AssetKind, AssetVariant, ImageDimensions};

pub const MAX_THUMB_DIM: u32 = 512;
pub const MAX_AUDIO_BYTES: usize = 10 * 1024 * 1024;
const ALLOWED_SUBDIRS: &[&str] = &["style_ref", "generated", "upscaled", "thumbs"];

#[derive(Debug, Clone)]
pub struct SavedAssetFiles {
    pub relative_path: String,
    pub thumb_relative_path: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub file_size_bytes: u64,
}

/// Strips the Windows verbatim extended-length prefix (`\\?\`) so paths display cleanly in the UI.
pub fn clean_display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.into_owned()
    }
}

/// Ensures the configured data root, `projects/`, and shared `references/` directories exist and are writable.
pub fn ensure_data_root(data_dir: &Path) -> AppResult<PathBuf> {
    for sub in ["projects", "references", "references/thumbs"] {
        fs::create_dir_all(data_dir.join(sub)).map_err(|e| {
            AppError::data_dir_unavailable(format!(
                "Kan datamap niet aanmaken of bereiken ({}): {e}",
                data_dir.display()
            ))
        })?;
    }
    data_dir.canonicalize().map_err(|e| {
        AppError::data_dir_unavailable(format!(
            "Kan datamap niet oplossen ({}): {e}",
            data_dir.display()
        ))
    })
}

/// Validates a single safe identifier segment (project folder name, asset ID, or filename).
fn validate_segment(segment: &str) -> AppResult<()> {
    if segment.is_empty()
        || segment == "."
        || segment == ".."
        || segment.contains("..")
        || segment.contains('/')
        || segment.contains('\\')
        || segment.contains('\0')
        || segment.contains(':')
    {
        return Err(AppError::path_forbidden());
    }
    Ok(())
}

/// Sanitizes a human-readable project title so it can safely be used as part of a folder name
/// on Windows, macOS, and Linux.
pub fn sanitize_folder_title(title: &str) -> String {
    let mut cleaned = String::with_capacity(title.len());
    let mut last_was_underscore = false;

    for ch in title.trim().chars() {
        let is_invalid = ch.is_control()
            || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*');
        if is_invalid || ch.is_whitespace() {
            if !last_was_underscore && !cleaned.is_empty() {
                cleaned.push('_');
                last_was_underscore = true;
            }
        } else {
            cleaned.push(ch);
            last_was_underscore = ch == '_';
        }
    }

    let trimmed = cleaned.trim_matches(|c| c == '_' || c == '.');
    let truncated: String = trimmed.chars().take(80).collect();
    let final_name = truncated.trim_matches(|c| c == '_' || c == '.');

    if final_name.is_empty() {
        return "project".to_string();
    }

    let upper = final_name.to_ascii_uppercase();
    let is_windows_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );

    if is_windows_reserved {
        format!("{final_name}_project")
    } else {
        final_name.to_string()
    }
}

/// Returns a local `YYYY_MM_DD` date prefix from an RFC 3339 timestamp (or today if unparseable).
pub fn date_prefix_from_rfc3339(created_at: &str) -> String {
    if let Ok(dt) = DateTime::parse_from_rfc3339(created_at) {
        return dt.with_timezone(&Local).format("%Y_%m_%d").to_string();
    }
    Local::now().format("%Y_%m_%d").to_string()
}

/// Returns today's local `YYYY_MM_DD` date prefix.
pub fn today_date_prefix() -> String {
    Local::now().format("%Y_%m_%d").to_string()
}

/// Computes a unique folder name in the format `YYYY_MM_DD_<projectName>` under
/// `<data_dir>/projects/`. If the target name already exists for another project, appends `_2`,
/// `_3`, etc.
pub fn build_unique_project_folder_name(
    data_dir: &Path,
    title: &str,
    date_prefix: &str,
    existing_folder: Option<&str>,
) -> AppResult<String> {
    let canonical_root = ensure_data_root(data_dir)?;
    let projects_root = canonical_root.join("projects");
    let safe_title = sanitize_folder_title(title);
    let base = format!("{date_prefix}_{safe_title}");
    validate_segment(&base)?;

    if existing_folder == Some(base.as_str()) {
        return Ok(base);
    }

    if !projects_root.join(&base).exists() {
        return Ok(base);
    }

    for suffix in 2..=10_000 {
        let candidate = format!("{base}_{suffix}");
        if existing_folder == Some(candidate.as_str()) || !projects_root.join(&candidate).exists() {
            return Ok(candidate);
        }
    }

    Err(AppError::data_dir_unavailable(
        "Kon geen unieke projectmapnaam bepalen.",
    ))
}

/// Renames a project directory strictly inside `<data_dir>/projects/`.
pub fn rename_project_dir(data_dir: &Path, old_folder: &str, new_folder: &str) -> AppResult<()> {
    validate_segment(old_folder)?;
    validate_segment(new_folder)?;
    if old_folder == new_folder {
        return Ok(());
    }

    let canonical_root = ensure_data_root(data_dir)?;
    let projects_root = canonical_root.join("projects");
    let old_path = projects_root.join(old_folder);
    let new_path = projects_root.join(new_folder);

    if !old_path.exists() {
        return Ok(());
    }

    let canonical_old = old_path
        .canonicalize()
        .map_err(|_| AppError::path_forbidden())?;
    if !canonical_old.starts_with(&projects_root) || canonical_old == projects_root {
        return Err(AppError::path_forbidden());
    }
    if new_path.exists() {
        return Err(AppError::data_dir_unavailable(format!(
            "Doelmap bestaat al ({new_folder})."
        )));
    }

    fs::rename(&canonical_old, &new_path).map_err(|e| {
        AppError::data_dir_unavailable(format!("Projectmap hernoemen mislukt: {e}"))
    })
}

/// Creates all required subdirectories for a project under `<data_dir>/projects/<folder_name>/`.
pub fn ensure_project_dirs(data_dir: &Path, project_folder: &str) -> AppResult<PathBuf> {
    validate_segment(project_folder)?;
    let canonical_root = ensure_data_root(data_dir)?;
    let project_dir = canonical_root.join("projects").join(project_folder);
    for subdir in ALLOWED_SUBDIRS {
        fs::create_dir_all(project_dir.join(subdir)).map_err(|e| {
            AppError::data_dir_unavailable(format!(
                "Kan projectmap niet aanmaken ({subdir}): {e}"
            ))
        })?;
    }
    let canonical_project = project_dir
        .canonicalize()
        .map_err(|_| AppError::path_forbidden())?;
    if !canonical_project.starts_with(&canonical_root) {
        return Err(AppError::path_forbidden());
    }
    Ok(canonical_project)
}

/// Resolves and validates `<data_dir>/projects/<project_id>/<subdir>/<filename>`.
/// Blocks directory traversal, absolute paths, drive letters, and unknown subdirectories.
pub fn resolve_project_path(
    data_dir: &Path,
    project_id: &str,
    subdir: &str,
    filename: &str,
) -> AppResult<PathBuf> {
    validate_segment(project_id)?;
    validate_segment(filename)?;
    if !ALLOWED_SUBDIRS.contains(&subdir) {
        return Err(AppError::path_forbidden());
    }

    let canonical_root = ensure_data_root(data_dir)?;
    let target = canonical_root
        .join("projects")
        .join(project_id)
        .join(subdir)
        .join(filename);

    // Ensure the parent directory exists and stays inside the canonical data root.
    let parent = target.parent().ok_or_else(AppError::path_forbidden)?;
    fs::create_dir_all(parent).map_err(|e| {
        AppError::data_dir_unavailable(format!("Kan projectsubmap niet aanmaken: {e}"))
    })?;
    let canonical_parent = parent
        .canonicalize()
        .map_err(|_| AppError::path_forbidden())?;
    if !canonical_parent.starts_with(&canonical_root) {
        return Err(AppError::path_forbidden());
    }

    let candidate = canonical_parent.join(filename);
    if candidate.exists() {
        let canonical_target = candidate
            .canonicalize()
            .map_err(|_| AppError::path_forbidden())?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(AppError::path_forbidden());
        }
        return Ok(canonical_target);
    }

    Ok(candidate)
}

/// Safely resolves a stored relative asset path (e.g. `projects/<id>/generated/<asset>.png`)
/// strictly inside `data_dir`.
pub fn resolve_relative_asset_path(data_dir: &Path, relative_path: &str) -> AppResult<PathBuf> {
    if relative_path.is_empty() || relative_path.contains('\0') {
        return Err(AppError::path_forbidden());
    }

    let normalized = relative_path.replace('\\', "/");
    let rel = Path::new(&normalized);
    if rel.is_absolute() {
        return Err(AppError::path_forbidden());
    }

    for component in rel.components() {
        match component {
            Component::Normal(part) => {
                let s = part.to_string_lossy();
                if s.contains(':') || s.contains('\0') {
                    return Err(AppError::path_forbidden());
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::path_forbidden());
            }
        }
    }

    let canonical_root = ensure_data_root(data_dir)?;
    let joined = canonical_root.join(rel);
    if joined.exists() {
        let canonical = joined
            .canonicalize()
            .map_err(|_| AppError::path_forbidden())?;
        if !canonical.starts_with(&canonical_root) {
            return Err(AppError::path_forbidden());
        }
        Ok(canonical)
    } else {
        // Still validate parent stays within root if file isn't created yet.
        let mut cursor = joined.clone();
        while !cursor.exists() {
            if !cursor.pop() {
                return Err(AppError::path_forbidden());
            }
        }
        let canonical_ancestor = cursor
            .canonicalize()
            .map_err(|_| AppError::path_forbidden())?;
        if !canonical_ancestor.starts_with(&canonical_root) {
            return Err(AppError::path_forbidden());
        }
        Ok(joined)
    }
}

/// Writes bytes atomically via a temporary sibling file and rename.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path.parent().ok_or_else(AppError::path_forbidden)?;
    fs::create_dir_all(parent)
        .map_err(|e| AppError::export_error(format!("Kan doelmap niet aanmaken: {e}")))?;

    let tmp_name = format!(
        ".{}.{}.tmp",
        path.file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("asset"),
        uuid::Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    fs::write(&tmp_path, bytes)
        .map_err(|e| AppError::export_error(format!("Schrijven van bestand mislukt: {e}")))?;

    if let Err(err) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::export_error(format!(
            "Atomair opslaan mislukt: {err}"
        )));
    }
    Ok(())
}

/// Detects MIME type and file extension from image bytes (falling back to filename only if needed).
pub fn detect_image_mime_and_ext(
    bytes: &[u8],
    fallback_name: Option<&str>,
) -> AppResult<(&'static str, &'static str)> {
    if let Ok(format) = image::guess_format(bytes) {
        return match format {
            ImageFormat::Png => Ok(("image/png", "png")),
            ImageFormat::Jpeg => Ok(("image/jpeg", "jpg")),
            ImageFormat::WebP => Ok(("image/webp", "webp")),
            ImageFormat::Gif => Ok(("image/gif", "gif")),
            ImageFormat::Bmp => Ok(("image/bmp", "bmp")),
            _ => Err(AppError::invalid_image_input(
                "Niet-ondersteund afbeeldingsformaat.",
            )),
        };
    }

    if let Some(name) = fallback_name {
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".png") {
            return Ok(("image/png", "png"));
        } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
            return Ok(("image/jpeg", "jpg"));
        } else if lower.ends_with(".webp") {
            return Ok(("image/webp", "webp"));
        }
    }

    Err(AppError::invalid_image_input(
        "Bestandsformaat niet herkend.",
    ))
}

/// Reads pixel dimensions from image bytes.
pub fn read_image_dimensions(bytes: &[u8]) -> AppResult<ImageDimensions> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;
    Ok(ImageDimensions { width, height })
}

/// Reads pixel dimensions directly from a file on disk without full pixel decoding.
pub fn read_image_dimensions_from_path(path: &Path) -> AppResult<ImageDimensions> {
    let reader = ImageReader::open(path)
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?
        .with_guessed_format()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;
    Ok(ImageDimensions { width, height })
}

/// Saves a shared reference image into the root `<data_dir>/references/` folder and generates a
/// WebP thumbnail in `<data_dir>/references/thumbs/`.
pub fn save_shared_reference_and_thumb(
    data_dir: &Path,
    asset_id: &str,
    bytes: &[u8],
    fallback_name: Option<&str>,
) -> AppResult<SavedAssetFiles> {
    validate_segment(asset_id)?;

    let (mime_type, ext) = detect_image_mime_and_ext(bytes, fallback_name)?;
    let decoded = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?
        .decode()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;

    let width = decoded.width();
    let height = decoded.height();

    let canonical_root = ensure_data_root(data_dir)?;
    let filename = format!("{asset_id}.{ext}");
    let full_path = canonical_root.join("references").join(&filename);
    atomic_write(&full_path, bytes)?;

    let thumb_img = if width > MAX_THUMB_DIM || height > MAX_THUMB_DIM {
        decoded.resize(MAX_THUMB_DIM, MAX_THUMB_DIM, FilterType::Lanczos3)
    } else {
        decoded
    };

    let mut thumb_bytes = Vec::new();
    thumb_img
        .write_to(&mut Cursor::new(&mut thumb_bytes), ImageFormat::WebP)
        .map_err(|e| AppError::export_error(format!("Thumbnail aanmaken mislukt: {e}")))?;

    let thumb_filename = format!("{asset_id}.webp");
    let thumb_path = canonical_root
        .join("references")
        .join("thumbs")
        .join(&thumb_filename);
    atomic_write(&thumb_path, &thumb_bytes)?;

    Ok(SavedAssetFiles {
        relative_path: format!("references/{filename}"),
        thumb_relative_path: format!("references/thumbs/{thumb_filename}"),
        mime_type: mime_type.to_string(),
        width,
        height,
        file_size_bytes: bytes.len() as u64,
    })
}

/// Saves the original image into the appropriate location (shared root `references/` for
/// reference photos, or the project subdirectory for other asset kinds) and generates a WebP
/// thumbnail (max `MAX_THUMB_DIM` px on the longest side) in `thumbs/`.
pub fn save_asset_and_thumb(
    data_dir: &Path,
    project_id: &str,
    asset_id: &str,
    kind: AssetKind,
    bytes: &[u8],
    fallback_name: Option<&str>,
) -> AppResult<SavedAssetFiles> {
    if kind == AssetKind::Reference {
        return save_shared_reference_and_thumb(data_dir, asset_id, bytes, fallback_name);
    }

    validate_segment(project_id)?;
    validate_segment(asset_id)?;

    let (mime_type, ext) = detect_image_mime_and_ext(bytes, fallback_name)?;
    let decoded = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?
        .decode()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;

    let width = decoded.width();
    let height = decoded.height();

    ensure_project_dirs(data_dir, project_id)?;

    let subdir = kind.subdir();
    let filename = format!("{asset_id}.{ext}");
    let full_path = resolve_project_path(data_dir, project_id, subdir, &filename)?;
    atomic_write(&full_path, bytes)?;

    let thumb_img = if width > MAX_THUMB_DIM || height > MAX_THUMB_DIM {
        decoded.resize(MAX_THUMB_DIM, MAX_THUMB_DIM, FilterType::Lanczos3)
    } else {
        decoded
    };

    let mut thumb_bytes = Vec::new();
    thumb_img
        .write_to(&mut Cursor::new(&mut thumb_bytes), ImageFormat::WebP)
        .map_err(|e| AppError::export_error(format!("Thumbnail aanmaken mislukt: {e}")))?;

    let thumb_filename = format!("{asset_id}.webp");
    let thumb_path = resolve_project_path(data_dir, project_id, "thumbs", &thumb_filename)?;
    atomic_write(&thumb_path, &thumb_bytes)?;

    Ok(SavedAssetFiles {
        relative_path: format!("projects/{project_id}/{subdir}/{filename}"),
        thumb_relative_path: format!("projects/{project_id}/thumbs/{thumb_filename}"),
        mime_type: mime_type.to_string(),
        width,
        height,
        file_size_bytes: bytes.len() as u64,
    })
}

/// Reads an asset file into raw bytes after path-escape validation.
pub fn read_asset_bytes(data_dir: &Path, relative_path: &str) -> AppResult<Vec<u8>> {
    let full_path = resolve_relative_asset_path(data_dir, relative_path)?;
    if !full_path.exists() {
        return Err(AppError::not_found("afbeeldingsbestand"));
    }
    fs::read(&full_path)
        .map_err(|e| AppError::data_dir_unavailable(format!("Kan afbeelding niet lezen: {e}")))
}

/// Reads either the cached thumbnail or full image and returns it as a base64 data URL.
#[allow(clippy::too_many_arguments)]
pub fn read_asset_data_url(
    data_dir: &Path,
    asset_id: &str,
    variant: AssetVariant,
    relative_path: &str,
    thumb_relative_path: Option<&str>,
    mime_type: &str,
    fallback_width: u32,
    fallback_height: u32,
) -> AppResult<AssetDataUrl> {
    let (chosen_rel, chosen_mime) = match variant {
        AssetVariant::Thumb => {
            if let Some(thumb_rel) = thumb_relative_path {
                let candidate = resolve_relative_asset_path(data_dir, thumb_rel)?;
                if candidate.exists() {
                    (thumb_rel, "image/webp")
                } else {
                    (relative_path, mime_type)
                }
            } else {
                (relative_path, mime_type)
            }
        }
        AssetVariant::Full => (relative_path, mime_type),
    };

    let bytes = read_asset_bytes(data_dir, chosen_rel)?;
    let (width, height) = match read_image_dimensions(&bytes) {
        Ok(dims) => (dims.width, dims.height),
        Err(_) => (fallback_width, fallback_height),
    };

    let encoded = BASE64.encode(&bytes);
    Ok(AssetDataUrl {
        asset_id: asset_id.to_string(),
        variant,
        mime_type: chosen_mime.to_string(),
        data_url: format!("data:{chosen_mime};base64,{encoded}"),
        width,
        height,
    })
}

/// Recursively copies a directory tree (used for project duplication and data dir migration).
pub fn copy_dir_all(src: &Path, dst: &Path) -> AppResult<()> {
    if !src.exists() {
        return Ok(());
    }
    fs::create_dir_all(dst)
        .map_err(|e| AppError::data_dir_unavailable(format!("Kan map niet aanmaken: {e}")))?;

    for entry in fs::read_dir(src)
        .map_err(|e| AppError::data_dir_unavailable(format!("Kan map niet lezen: {e}")))?
    {
        let entry =
            entry.map_err(|e| AppError::data_dir_unavailable(format!("Mapfout: {e}")))?;
        let file_type = entry
            .file_type()
            .map_err(|e| AppError::data_dir_unavailable(format!("Bestandstypefout: {e}")))?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_all(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target).map_err(|e| {
                AppError::data_dir_unavailable(format!("Bestand kopiëren mislukt: {e}"))
            })?;
        }
    }
    Ok(())
}

/// Deletes an entire project directory after verifying it resides strictly inside `data_dir/projects/`.
pub fn delete_project_dir(data_dir: &Path, project_folder: &str) -> AppResult<()> {
    validate_segment(project_folder)?;
    let canonical_root = ensure_data_root(data_dir)?;
    let projects_root = canonical_root.join("projects");
    let target = projects_root.join(project_folder);
    if !target.exists() {
        return Ok(());
    }
    let canonical_target = target
        .canonicalize()
        .map_err(|_| AppError::path_forbidden())?;
    if !canonical_target.starts_with(&projects_root) || canonical_target == projects_root {
        return Err(AppError::path_forbidden());
    }
    fs::remove_dir_all(&canonical_target)
        .map_err(|e| AppError::data_dir_unavailable(format!("Projectmap verwijderen mislukt: {e}")))
}

pub fn delete_file_if_exists(path: &Path) -> AppResult<()> {
    if path.exists() {
        fs::remove_file(path)
            .map_err(|e| AppError::data_dir_unavailable(format!("Bestand verwijderen mislukt: {e}")))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn make_png(w: u32, h: u32) -> Vec<u8> {
        let img = RgbaImage::from_fn(w, h, |x, y| Rgba([(x % 255) as u8, (y % 255) as u8, 180, 255]));
        let mut buf = Vec::new();
        img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .unwrap();
        buf
    }

    fn temp_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kaartjes-store-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitizes_project_folder_titles() {
        assert_eq!(sanitize_folder_title("Kerstkaart Oma"), "Kerstkaart_Oma");
        assert_eq!(
            sanitize_folder_title("  Mijn: eerste / kaart? *test*  "),
            "Mijn_eerste_kaart_test"
        );
        assert_eq!(sanitize_folder_title("   "), "project");
        assert_eq!(sanitize_folder_title("CON"), "CON_project");
    }

    #[test]
    fn blocks_path_traversal_attempts() {
        let root = temp_root("traversal");
        let pid = uuid::Uuid::new_v4().to_string();

        assert!(resolve_project_path(&root, "../escape", "generated", "a.png").is_err());
        assert!(resolve_project_path(&root, &pid, "../escape", "a.png").is_err());
        assert!(resolve_project_path(&root, &pid, "unknown", "a.png").is_err());
        assert!(resolve_project_path(&root, &pid, "generated", "../secret.json").is_err());
        assert!(resolve_project_path(&root, &pid, "generated", "sub/a.png").is_err());
        assert!(resolve_project_path(&root, &pid, "generated", "a\\b.png").is_err());

        assert!(resolve_relative_asset_path(&root, "../app_settings.json").is_err());
        assert!(resolve_relative_asset_path(&root, "projects/../../secret").is_err());
        assert!(resolve_relative_asset_path(&root, "/etc/passwd").is_err());
        assert!(resolve_relative_asset_path(&root, "C:\\Windows\\System32").is_err());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn saves_asset_generates_thumb_and_reads_data_url() {
        let root = temp_root("asset");
        let pid = uuid::Uuid::new_v4().to_string();
        let aid = uuid::Uuid::new_v4().to_string();
        let png = make_png(800, 600);

        let saved =
            save_asset_and_thumb(&root, &pid, &aid, AssetKind::Generated, &png, Some("card.png"))
                .unwrap();
        assert_eq!(saved.mime_type, "image/png");
        assert_eq!(saved.width, 800);
        assert_eq!(saved.height, 600);
        assert!(saved.relative_path.starts_with(&format!("projects/{pid}/generated/")));
        assert!(saved.thumb_relative_path.ends_with(".webp"));

        let thumb_bytes = read_asset_bytes(&root, &saved.thumb_relative_path).unwrap();
        let thumb_dims = read_image_dimensions(&thumb_bytes).unwrap();
        assert!(thumb_dims.width <= MAX_THUMB_DIM);
        assert!(thumb_dims.height <= MAX_THUMB_DIM);
        assert_eq!(thumb_dims.width, 512);
        assert_eq!(thumb_dims.height, 384);

        let url = read_asset_data_url(
            &root,
            &aid,
            AssetVariant::Thumb,
            &saved.relative_path,
            Some(&saved.thumb_relative_path),
            &saved.mime_type,
            saved.width,
            saved.height,
        )
        .unwrap();
        assert!(url.data_url.starts_with("data:image/webp;base64,"));
        assert_eq!(url.width, 512);

        let full_url = read_asset_data_url(
            &root,
            &aid,
            AssetVariant::Full,
            &saved.relative_path,
            Some(&saved.thumb_relative_path),
            &saved.mime_type,
            saved.width,
            saved.height,
        )
        .unwrap();
        assert!(full_url.data_url.starts_with("data:image/png;base64,"));
        assert_eq!(full_url.width, 800);

        delete_project_dir(&root, &pid).unwrap();
        assert!(!root.join("projects").join(&pid).exists());

        let _ = fs::remove_dir_all(root);
    }
}
