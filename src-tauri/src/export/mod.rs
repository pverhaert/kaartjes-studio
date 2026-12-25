use std::io::Cursor;
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageFormat, ImageReader, Rgb, RgbImage};

use crate::error::{AppError, AppResult};
use crate::models::{ExportFormat, ExportNodeInput, ExportNodeResult};
use crate::storage;

const MIN_DIM: u32 = 64;
const MAX_DIM: u32 = 8192;

/// Decodes `source_bytes`, resizes with Lanczos3 if dimensions differ, and encodes to WebP/JPG/PNG.
/// For WebP, uses lossy encoding via `libwebp` when `quality < 100` and lossless when `quality == 100`.
pub fn export_image_bytes(
    source_bytes: &[u8],
    format: ExportFormat,
    quality: u8,
    target_width: u32,
    target_height: u32,
    jpg_background_hex: Option<&str>,
) -> AppResult<Vec<u8>> {
    if !(MIN_DIM..=MAX_DIM).contains(&target_width) || !(MIN_DIM..=MAX_DIM).contains(&target_height)
    {
        return Err(AppError::validation_error(format!(
            "Exportafmetingen moeten tussen {MIN_DIM} en {MAX_DIM} pixels liggen."
        )));
    }

    let decoded = ImageReader::new(Cursor::new(source_bytes))
        .with_guessed_format()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?
        .decode()
        .map_err(|e| AppError::invalid_image_input(e.to_string()))?;

    let resized = if decoded.width() != target_width || decoded.height() != target_height {
        decoded.resize_exact(target_width, target_height, FilterType::Lanczos3)
    } else {
        decoded
    };

    let clamped_quality = quality.clamp(1, 100);

    match format {
        ExportFormat::Png => {
            let mut out = Vec::new();
            resized
                .write_to(&mut Cursor::new(&mut out), ImageFormat::Png)
                .map_err(|e| AppError::export_error(format!("PNG-codering mislukt: {e}")))?;
            Ok(out)
        }
        ExportFormat::Jpg => {
            let bg = parse_hex_rgb(jpg_background_hex.unwrap_or("#FFFFFF"));
            let rgb = flatten_to_rgb(&resized, bg);
            let mut out = Vec::new();
            let mut encoder = JpegEncoder::new_with_quality(&mut out, clamped_quality);
            encoder
                .encode_image(&DynamicImage::ImageRgb8(rgb))
                .map_err(|e| AppError::export_error(format!("JPG-codering mislukt: {e}")))?;
            Ok(out)
        }
        ExportFormat::Webp => encode_webp(&resized, clamped_quality),
    }
}

fn encode_webp(img: &DynamicImage, quality: u8) -> AppResult<Vec<u8>> {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let encoder = webp::Encoder::from_rgba(rgba.as_raw(), w, h);
    let encoded = if quality >= 100 {
        encoder.encode_simple(true, 100.0)
    } else {
        encoder.encode_simple(false, quality as f32)
    }
    .map_err(|e| AppError::export_error(format!("WebP-codering mislukt: {e:?}")))?;
    Ok(encoded.to_vec())
}

/// Reads an internal canvas image from `source_path`, encodes it per `input`,
/// and writes atomically to `input.target_path` (chosen by the user via native Save dialog).
pub fn export_image_file(source_path: &Path, input: &ExportNodeInput) -> AppResult<ExportNodeResult> {
    let target_path = Path::new(input.target_path.trim());
    if input.target_path.trim().is_empty() {
        return Err(AppError::validation_error("Geen opslagpad opgegeven."));
    }

    let source_bytes = std::fs::read(source_path)
        .map_err(|e| AppError::export_error(format!("Kan bronafbeelding niet lezen: {e}")))?;

    let encoded = export_image_bytes(
        &source_bytes,
        input.format,
        input.quality,
        input.target_width,
        input.target_height,
        input.jpg_background_hex.as_deref(),
    )?;

    storage::atomic_write(target_path, &encoded)?;

    Ok(ExportNodeResult {
        saved_path: target_path.to_string_lossy().to_string(),
        format: input.format,
        width: input.target_width,
        height: input.target_height,
        file_size_bytes: encoded.len() as u64,
    })
}

fn flatten_to_rgb(img: &DynamicImage, bg: [u8; 3]) -> RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    RgbImage::from_fn(w, h, |x, y| {
        let p = rgba.get_pixel(x, y);
        let alpha = p[3] as f32 / 255.0;
        let inv = 1.0 - alpha;
        let r = (p[0] as f32 * alpha + bg[0] as f32 * inv).round().clamp(0.0, 255.0) as u8;
        let g = (p[1] as f32 * alpha + bg[1] as f32 * inv).round().clamp(0.0, 255.0) as u8;
        let b = (p[2] as f32 * alpha + bg[2] as f32 * inv).round().clamp(0.0, 255.0) as u8;
        Rgb([r, g, b])
    })
}

fn parse_hex_rgb(hex: &str) -> [u8; 3] {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&clean[0..2], 16),
            u8::from_str_radix(&clean[2..4], 16),
            u8::from_str_radix(&clean[4..6], 16),
        ) {
            return [r, g, b];
        }
    }
    [255, 255, 255]
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn sample_png_with_alpha(w: u32, h: u32) -> Vec<u8> {
        let img = RgbaImage::from_fn(w, h, |x, y| {
            let alpha = if x < w / 2 { 128 } else { 255 };
            Rgba([
                ((x * 7 + y * 3) % 256) as u8,
                ((x * 2 + y * 11) % 256) as u8,
                ((x * 5 + y * 5) % 256) as u8,
                alpha,
            ])
        });
        let mut buf = Vec::new();
        img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn exports_png_jpg_and_webp_with_resize() {
        let src = sample_png_with_alpha(400, 300);

        let png = export_image_bytes(&src, ExportFormat::Png, 90, 200, 150, None).unwrap();
        let png_dims = storage::read_image_dimensions(&png).unwrap();
        assert_eq!((png_dims.width, png_dims.height), (200, 150));

        let jpg_low =
            export_image_bytes(&src, ExportFormat::Jpg, 20, 200, 150, Some("#FFFFFF")).unwrap();
        let jpg_high =
            export_image_bytes(&src, ExportFormat::Jpg, 95, 200, 150, Some("#FFFFFF")).unwrap();
        assert!(jpg_high.len() > jpg_low.len());
        let jpg_dims = storage::read_image_dimensions(&jpg_high).unwrap();
        assert_eq!((jpg_dims.width, jpg_dims.height), (200, 150));

        let webp_low = export_image_bytes(&src, ExportFormat::Webp, 20, 200, 150, None).unwrap();
        let webp_high = export_image_bytes(&src, ExportFormat::Webp, 95, 200, 150, None).unwrap();
        let webp_dims = storage::read_image_dimensions(&webp_high).unwrap();
        assert_eq!((webp_dims.width, webp_dims.height), (200, 150));
        assert!(webp_high.len() >= webp_low.len());

        let webp_lossless =
            export_image_bytes(&src, ExportFormat::Webp, 100, 200, 150, None).unwrap();
        assert!(!webp_lossless.is_empty());
    }

    #[test]
    fn rejects_out_of_range_dimensions() {
        let src = sample_png_with_alpha(128, 128);
        assert!(export_image_bytes(&src, ExportFormat::Png, 85, 32, 128, None).is_err());
        assert!(export_image_bytes(&src, ExportFormat::Png, 85, 128, 9000, None).is_err());
    }

    #[test]
    fn parse_hex_rgb_defaults_to_white() {
        assert_eq!(parse_hex_rgb("#1F2421"), [0x1F, 0x24, 0x21]);
        assert_eq!(parse_hex_rgb("invalid"), [255, 255, 255]);
    }
}
