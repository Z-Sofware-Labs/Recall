use std::fs::File;
use std::io::{Cursor, Read};
use std::path::Path;
use base64::Engine as _;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::imageops::FilterType;
use image::{ColorType, DynamicImage, GenericImageView, ImageEncoder};
use rayon::prelude::*;
use sha2::{Digest, Sha256};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaMetadata {
    pub hash: String,
    pub size_bytes: u64,
    pub mime_type: String,
    pub extension: String,
    pub file_name: String,
}

pub fn strip_file_prefix(path_str: &str) -> &str {
    if path_str.starts_with("file:///") {
        &path_str[8..]
    } else if path_str.starts_with("file://") {
        &path_str[7..]
    } else {
        path_str
    }
}

pub fn mime_type_from_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "ogg" | "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "aac" => "audio/aac",
        "m4a" => "audio/mp4",
        _ => "application/octet-stream",
    }
}

#[tauri::command]
pub async fn get_media_metadata(file_path: String) -> Result<MediaMetadata, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let clean = strip_file_prefix(&file_path);
        let path = Path::new(clean);
        if !path.exists() {
            return Err(format!("File does not exist: {}", clean));
        }

        let metadata = std::fs::metadata(path).map_err(|e| format!("Failed to read metadata: {}", e))?;
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
        let mime = mime_type_from_ext(&ext);

        // Compute SHA-256 in chunks to avoid allocating entire file in RAM for large videos
        let mut file = File::open(path).map_err(|e| format!("Failed to open file '{}': {}", clean, e))?;
        let mut hasher = Sha256::new();
        let mut buffer = [0u8; 65536];

        loop {
            let count = file.read(&mut buffer).map_err(|e| format!("Failed to stream file for hashing: {}", e))?;
            if count == 0 {
                break;
            }
            hasher.update(&buffer[..count]);
        }

        let hash_result = format!("{:x}", hasher.finalize());
        let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("media").to_string();

        Ok(MediaMetadata {
            hash: hash_result,
            size_bytes: metadata.len(),
            mime_type: mime.to_string(),
            extension: ext,
            file_name,
        })
    })
    .await
    .map_err(|e| format!("Task execution failed: {}", e))?
}

/// Copies an external media file into the project's local media directory without Base64 encoding.
#[tauri::command]
pub fn copy_media_file_to_project(source_path: String, project_media_dir: String, target_file_name: String) -> Result<String, String> {
    let clean_src = strip_file_prefix(&source_path);
    let src_path = Path::new(clean_src);
    if !src_path.exists() {
        return Err(format!("Source media file does not exist: {}", clean_src));
    }

    let dest_dir = Path::new(&project_media_dir);
    if !dest_dir.exists() {
        std::fs::create_dir_all(dest_dir).map_err(|e| format!("Failed to create destination media directory: {}", e))?;
    }

    let dest_path = dest_dir.join(&target_file_name);
    std::fs::copy(src_path, &dest_path).map_err(|e| format!("Failed to copy media file: {}", e))?;

    Ok(dest_path.to_string_lossy().to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizeImageRequest {
    pub id: String,
    pub input: String, // Either a local file path or a data:image/... URL
    pub max_width: Option<u32>,
    pub max_height: Option<u32>,
    pub quality: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizeImageResult {
    pub id: String,
    pub data_url: String,
    pub optimized: bool,
}

fn has_transparent_pixels(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    let rgba = img.to_rgba8();
    let total_pixels = (rgba.width() as usize) * (rgba.height() as usize);
    let step = if total_pixels > 500_000 { 4 } else { 1 };
    let raw = rgba.as_raw();
    let mut i = 3;
    while i < raw.len() {
        if raw[i] < 250 {
            return true;
        }
        i += 4 * step;
    }
    false
}

fn optimize_image_bytes(
    bytes: &[u8],
    original_mime: &str,
    max_width: u32,
    max_height: u32,
    quality: u8,
) -> Option<(Vec<u8>, &'static str)> {
    // Preserve vector SVGs and animated GIFs
    if original_mime.contains("svg") || original_mime.contains("gif") {
        return None;
    }
    // Skip already compact images (< 120 KB)
    if bytes.len() < 122_880 {
        return None;
    }

    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }

    let resized = if w > max_width || h > max_height {
        img.resize(max_width, max_height, FilterType::Triangle)
    } else {
        img
    };

    let is_transparent = has_transparent_pixels(&resized);

    if is_transparent {
        let rgba = resized.to_rgba8();
        let mut out = Vec::new();
        let encoder = PngEncoder::new(&mut out);
        if encoder
            .write_image(rgba.as_raw(), rgba.width(), rgba.height(), ColorType::Rgba8.into())
            .is_ok()
            && out.len() < bytes.len()
        {
            return Some((out, "image/png"));
        }
        return None;
    }

    let rgb = resized.to_rgb8();
    let mut out = Cursor::new(Vec::new());
    let mut encoder = JpegEncoder::new_with_quality(&mut out, quality.clamp(10, 100));
    if encoder
        .encode(rgb.as_raw(), rgb.width(), rgb.height(), ColorType::Rgb8.into())
        .is_ok()
    {
        let encoded = out.into_inner();
        if encoded.len() < bytes.len() {
            return Some((encoded, "image/jpeg"));
        }
    }

    None
}

fn optimize_single_data_url(data_url: &str, max_width: u32, max_height: u32, quality: u8) -> (String, bool) {
    if !data_url.starts_with("data:image/") {
        return (data_url.to_string(), false);
    }
    let Some(comma_idx) = data_url.find(',') else {
        return (data_url.to_string(), false);
    };
    let header = &data_url[..comma_idx];
    if !header.contains(";base64") {
        return (data_url.to_string(), false);
    }
    let mime = header
        .strip_prefix("data:")
        .and_then(|s| s.split(';').next())
        .unwrap_or("image/png");

    let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(&data_url[comma_idx + 1..]) else {
        return (data_url.to_string(), false);
    };

    if let Some((out_bytes, out_mime)) = optimize_image_bytes(&bytes, mime, max_width, max_height, quality) {
        let b64 = base64::engine::general_purpose::STANDARD.encode(&out_bytes);
        return (format!("data:{};base64,{}", out_mime, b64), true);
    }

    (data_url.to_string(), false)
}

fn optimize_single_file(file_path: &str, max_width: u32, max_height: u32, quality: u8) -> Result<(String, bool), String> {
    let clean = strip_file_prefix(file_path);
    let path = Path::new(clean);
    let bytes = std::fs::read(path).map_err(|e| format!("Failed to read image '{}': {}", clean, e))?;
    let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    let mime = mime_type_from_ext(&ext);

    if let Some((out_bytes, out_mime)) = optimize_image_bytes(&bytes, mime, max_width, max_height, quality) {
        let b64 = base64::engine::general_purpose::STANDARD.encode(&out_bytes);
        return Ok((format!("data:{};base64,{}", out_mime, b64), true));
    }

    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok((format!("data:{};base64,{}", mime, b64), false))
}

#[tauri::command]
pub async fn optimize_image_data_url(
    data_url: String,
    max_width: Option<u32>,
    max_height: Option<u32>,
    quality: Option<u8>,
) -> Result<String, String> {
    let mw = max_width.unwrap_or(1920);
    let mh = max_height.unwrap_or(1080);
    let q = quality.unwrap_or(82);

    tauri::async_runtime::spawn_blocking(move || {
        let (result, _) = optimize_single_data_url(&data_url, mw, mh, q);
        result
    })
    .await
    .map_err(|e| format!("Image optimization task failed: {}", e))
}

#[tauri::command]
pub async fn optimize_image_file(
    file_path: String,
    max_width: Option<u32>,
    max_height: Option<u32>,
    quality: Option<u8>,
) -> Result<String, String> {
    let mw = max_width.unwrap_or(1920);
    let mh = max_height.unwrap_or(1080);
    let q = quality.unwrap_or(82);

    tauri::async_runtime::spawn_blocking(move || {
        let (result, _) = optimize_single_file(&file_path, mw, mh, q)?;
        Ok(result)
    })
    .await
    .map_err(|e| format!("Image file optimization task failed: {}", e))?
}

#[tauri::command]
pub async fn optimize_images_batch(
    items: Vec<OptimizeImageRequest>,
) -> Result<Vec<OptimizeImageResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Bound parallel image decoding to at most 3 threads to prevent RAM spikes
        // from decoding many uncompressed 4K RGBA bitmaps simultaneously on 4GB machines.
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(3)
            .build()
            .ok();

        let process = || {
            items
                .into_par_iter()
                .map(|item| {
                    let mw = item.max_width.unwrap_or(1920);
                    let mh = item.max_height.unwrap_or(1080);
                    let q = item.quality.unwrap_or(82);
                    if item.input.starts_with("data:image/") {
                        let (data_url, optimized) = optimize_single_data_url(&item.input, mw, mh, q);
                        OptimizeImageResult { id: item.id, data_url, optimized }
                    } else {
                        match optimize_single_file(&item.input, mw, mh, q) {
                            Ok((data_url, optimized)) => OptimizeImageResult { id: item.id, data_url, optimized },
                            Err(_) => OptimizeImageResult { id: item.id, data_url: item.input, optimized: false },
                        }
                    }
                })
                .collect::<Vec<_>>()
        };

        if let Some(p) = pool {
            p.install(process)
        } else {
            process()
        }
    })
    .await
    .map_err(|e| format!("Batch image optimization failed: {}", e))
}

/// Downloads a remote HTTP(S) media asset natively via reqwest (bypassing WebView CORS)
/// and optionally optimizes it if it is an image, returning a Data URL.
#[tauri::command]
pub async fn download_remote_media_as_data_url(
    url: String,
    timeout_ms: Option<u64>,
    optimize: Option<bool>,
    max_width: Option<u32>,
    max_height: Option<u32>,
    quality: Option<u8>,
) -> Result<String, String> {
    let timeout = std::time::Duration::from_millis(timeout_ms.unwrap_or(15_000));
    let should_optimize = optimize.unwrap_or(true);
    let mw = max_width.unwrap_or(1920);
    let mh = max_height.unwrap_or(1080);
    let q = quality.unwrap_or(82);

    tauri::async_runtime::spawn_blocking(move || {
        let client = reqwest::blocking::Client::builder()
            .timeout(timeout)
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {}", e))?;

        let response = client
            .get(&url)
            .send()
            .map_err(|e| format!("Failed to fetch '{}': {}", url, e))?;

        if !response.status().is_success() {
            return Err(format!("HTTP {} for '{}'", response.status(), url));
        }

        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.split(';').next().unwrap_or(s).trim().to_string())
            .unwrap_or_else(|| "application/octet-stream".to_string());

        let bytes = response
            .bytes()
            .map_err(|e| format!("Failed to read response body: {}", e))?;

        if should_optimize && content_type.starts_with("image/") {
            if let Some((out_bytes, out_mime)) = optimize_image_bytes(&bytes, &content_type, mw, mh, q) {
                let b64 = base64::engine::general_purpose::STANDARD.encode(&out_bytes);
                return Ok(format!("data:{};base64,{}", out_mime, b64));
            }
        }

        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        Ok(format!("data:{};base64,{}", content_type, b64))
    })
    .await
    .map_err(|e| format!("Download task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use std::io::Write;

    #[test]
    fn test_get_media_metadata_computes_sha256() {
        let dir = tempdir().unwrap();
        let file_path = dir.path().join("sample.mp4");
        {
            let mut f = File::create(&file_path).unwrap();
            f.write_all(b"recall video stream content test").unwrap();
        }

        let meta = tauri::async_runtime::block_on(get_media_metadata(file_path.to_string_lossy().to_string())).unwrap();
        assert_eq!(meta.extension, "mp4");
        assert_eq!(meta.mime_type, "video/mp4");
        assert_eq!(meta.size_bytes, 32);
        assert!(!meta.hash.is_empty());
    }

    #[test]
    fn test_copy_media_file_to_project() {
        let dir = tempdir().unwrap();
        let src_file = dir.path().join("source.png");
        let dest_dir = dir.path().join("project_media");

        {
            let mut f = File::create(&src_file).unwrap();
            f.write_all(b"image bytes").unwrap();
        }

        let copied_path = copy_media_file_to_project(
            src_file.to_string_lossy().to_string(),
            dest_dir.to_string_lossy().to_string(),
            "asset_1.png".to_string(),
        ).unwrap();

        assert!(Path::new(&copied_path).exists());
        assert_eq!(std::fs::read(&copied_path).unwrap(), b"image bytes");
    }
}
