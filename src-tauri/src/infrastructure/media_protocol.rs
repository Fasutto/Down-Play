use percent_encoding::{NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::sync::{OnceLock, RwLock};
use tauri::http::{Request, Response, StatusCode, header};

pub const MAX_CHUNK_SIZE: u64 = 2 * 1024 * 1024; // 2 MB per range chunk
const MAX_NON_RANGE_BYTES: u64 = 32 * 1024 * 1024; // 32 MB cap for non-Range responses

pub const VIDEO_EXTS: &[&str] = &["mp4", "m4v", "webm", "mkv", "mov", "avi"];
pub const AUDIO_EXTS: &[&str] = &["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus"];
pub const IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp"];
pub const SIDECAR_TEXT_EXTS: &[&str] = &["vtt", "lrc"];

pub fn is_video_ext(ext: &str) -> bool {
    VIDEO_EXTS.contains(&ext)
}

pub fn is_audio_ext(ext: &str) -> bool {
    AUDIO_EXTS.contains(&ext)
}

pub fn is_image_ext(ext: &str) -> bool {
    IMAGE_EXTS.contains(&ext)
}

pub const ALLOWED_ORIGINS: &[&str] = &[
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4000",
    "http://127.0.0.1:4000",
];

static ALLOWED_MEDIA_ROOTS: OnceLock<RwLock<Vec<PathBuf>>> = OnceLock::new();

fn allowed_roots() -> &'static RwLock<Vec<PathBuf>> {
    ALLOWED_MEDIA_ROOTS.get_or_init(|| RwLock::new(Vec::new()))
}

/// Rejects traversal components, non-disk UNC shares, hidden dot-directories, and OS system folders.
pub fn is_safe_user_dir(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() {
        return false;
    }

    // Reject network UNC paths (allow Rust's `\\?\C:\...` verbatim local disk prefix)
    if (raw.starts_with("\\\\") && !raw.starts_with("\\\\?\\")) || raw.starts_with("//") {
        return false;
    }
    if raw.starts_with("\\\\?\\UNC\\") || raw.starts_with("\\\\?\\unc\\") {
        return false;
    }

    let blocked_top_dirs = [
        "windows",
        "program files",
        "program files (x86)",
        "programdata",
        "system volume information",
        "$recycle.bin",
        "etc",
        "proc",
        "sys",
        "dev",
        "boot",
        "sbin",
    ];

    let mut normal_index = 0usize;
    for comp in path.components() {
        match comp {
            Component::ParentDir => return false,
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                let lower = s.to_lowercase();
                if s.starts_with('.') {
                    return false;
                }
                if lower == "appdata" {
                    return false;
                }
                if normal_index == 0 && blocked_top_dirs.contains(&lower.as_str()) {
                    return false;
                }
                normal_index += 1;
            }
            _ => {}
        }
    }

    normal_index > 0
}

pub fn register_existing_root(dir: &Path) -> Result<PathBuf, String> {
    if !is_safe_user_dir(dir) {
        return Err("Directorio no permitido por política de seguridad.".to_string());
    }
    let canonical = std::fs::canonicalize(dir)
        .map_err(|_| "El directorio seleccionado no existe o no es accesible.".to_string())?;
    if !canonical.is_dir() || !is_safe_user_dir(&canonical) {
        return Err("Directorio no permitido por política de seguridad.".to_string());
    }

    if let Ok(mut roots) = allowed_roots().write() {
        if !roots.iter().any(|r| canonical.starts_with(r)) {
            roots.push(canonical.clone());
        }
    }
    Ok(canonical)
}

pub fn ensure_and_register_root(dir: &Path) -> Result<PathBuf, String> {
    if !is_safe_user_dir(dir) {
        return Err("Directorio de destino no permitido por política de seguridad.".to_string());
    }
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("No se pudo crear la carpeta de destino: {e}"))?;
    register_existing_root(dir)
}

/// Registers an application-owned internal cache directory (e.g. thumbnail cache under AppData).
pub fn register_trusted_internal_root(dir: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("No se pudo crear el directorio de caché interno: {e}"))?;
    let canonical = std::fs::canonicalize(dir)
        .map_err(|e| format!("No se pudo resolver el directorio de caché interno: {e}"))?;
    if let Ok(mut roots) = allowed_roots().write() {
        if !roots.iter().any(|r| canonical.starts_with(r)) {
            roots.push(canonical.clone());
        }
    }
    Ok(canonical)
}

pub fn canonicalize_within_allowed_roots(file_path: &Path) -> Option<PathBuf> {
    let canonical = std::fs::canonicalize(file_path).ok()?;
    let roots = allowed_roots().read().ok()?;
    if roots.iter().any(|root| canonical.starts_with(root)) {
        Some(canonical)
    } else {
        None
    }
}

pub fn to_local_media_url(file_path: &Path) -> String {
    let encoded = utf8_percent_encode(&file_path.to_string_lossy(), NON_ALPHANUMERIC).to_string();
    #[cfg(target_os = "windows")]
    {
        format!("http://local-media.localhost/file/{encoded}")
    }
    #[cfg(not(target_os = "windows"))]
    {
        format!("local-media://file/{encoded}")
    }
}

pub fn is_playable_media_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .as_deref()
        .is_some_and(|ext| is_video_ext(ext) || is_audio_ext(ext))
}

fn is_image_path_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .as_deref()
        .is_some_and(is_image_ext)
}

fn is_sidecar_text_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .as_deref()
        .is_some_and(|ext| SIDECAR_TEXT_EXTS.contains(&ext))
}

pub fn is_allowed_media_ext(path: &Path) -> bool {
    is_playable_media_ext(path) || is_image_path_ext(path) || is_sidecar_text_ext(path)
}

pub fn mime_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .as_deref()
    {
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("mov") => "video/quicktime",
        Some("avi") => "video/x-msvideo",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        Some("ogg" | "opus") => "audio/ogg",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("vtt") => "text/vtt; charset=utf-8",
        Some("lrc") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn extract_file_path(uri: &tauri::http::Uri) -> Option<PathBuf> {
    let path = uri.path().trim_start_matches('/');
    let encoded_path = path.strip_prefix("file/").unwrap_or(path);
    let decoded = percent_decode_str(encoded_path).decode_utf8().ok()?;
    Some(PathBuf::from(decoded.as_ref()))
}

pub fn parse_range(range_header: &str, total: u64) -> Option<(u64, u64)> {
    let spec = range_header.strip_prefix("bytes=")?;
    let (start_str, end_str) = spec.split_once('-')?;

    if start_str.is_empty() {
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix.min(MAX_CHUNK_SIZE));
        return Some((start, total.saturating_sub(1)));
    }

    let start: u64 = start_str.parse().ok()?;
    let end: u64 = if end_str.is_empty() {
        (start + MAX_CHUNK_SIZE - 1).min(total.saturating_sub(1))
    } else {
        end_str
            .parse::<u64>()
            .ok()?
            .min(total.saturating_sub(1))
            .min(start + MAX_CHUNK_SIZE - 1)
    };

    if start >= total || start > end {
        return None;
    }
    Some((start, end))
}

fn resolve_allowed_origin(request: &Request<Vec<u8>>) -> Result<&'static str, ()> {
    let Some(raw_origin) = request
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
    else {
        return Ok("http://tauri.localhost");
    };

    ALLOWED_ORIGINS
        .iter()
        .copied()
        .find(|allowed| *allowed == raw_origin)
        .ok_or(())
}

fn cors_builder(status: StatusCode, allowed_origin: &'static str) -> tauri::http::response::Builder {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, allowed_origin)
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::VARY, "Origin")
}

pub fn handle_request<R: tauri::Runtime>(
    _ctx: tauri::UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let Ok(allowed_origin) = resolve_allowed_origin(&request) else {
        return Response::builder()
            .status(StatusCode::FORBIDDEN)
            .body(b"Forbidden origin".to_vec())
            .unwrap_or_default();
    };

    if request.method() == tauri::http::Method::OPTIONS {
        return cors_builder(StatusCode::NO_CONTENT, allowed_origin)
            .body(Vec::new())
            .unwrap_or_default();
    }

    let Some(raw_file_path) = extract_file_path(request.uri()) else {
        return cors_builder(StatusCode::BAD_REQUEST, allowed_origin)
            .body(b"Invalid path".to_vec())
            .unwrap_or_default();
    };

    if !is_allowed_media_ext(&raw_file_path) {
        return cors_builder(StatusCode::FORBIDDEN, allowed_origin)
            .body(b"Forbidden file type".to_vec())
            .unwrap_or_default();
    }

    let Some(file_path) = canonicalize_within_allowed_roots(&raw_file_path) else {
        return cors_builder(StatusCode::FORBIDDEN, allowed_origin)
            .body(b"Path outside allowed media directories".to_vec())
            .unwrap_or_default();
    };

    let Ok(mut file) = File::open(&file_path) else {
        return cors_builder(StatusCode::NOT_FOUND, allowed_origin)
            .body(b"Not found".to_vec())
            .unwrap_or_default();
    };

    let Ok(meta) = file.metadata() else {
        return cors_builder(StatusCode::NOT_FOUND, allowed_origin)
            .body(b"Not found".to_vec())
            .unwrap_or_default();
    };

    if !meta.is_file() {
        return cors_builder(StatusCode::NOT_FOUND, allowed_origin)
            .body(b"Not a file".to_vec())
            .unwrap_or_default();
    }

    let total = meta.len();
    let content_type = mime_type_for(&file_path);

    if request.method() == tauri::http::Method::HEAD {
        return cors_builder(StatusCode::OK, allowed_origin)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CONTENT_LENGTH, total.to_string())
            .header(header::ACCEPT_RANGES, "bytes")
            .body(Vec::new())
            .unwrap_or_default();
    }

    if let Some(range_val) = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
    {
        let Some((start, end)) = parse_range(range_val, total) else {
            return cors_builder(StatusCode::RANGE_NOT_SATISFIABLE, allowed_origin)
                .header(header::CONTENT_RANGE, format!("bytes */{total}"))
                .body(Vec::new())
                .unwrap_or_default();
        };

        let len = (end - start + 1) as usize;
        let mut buf = vec![0u8; len];
        if file.seek(SeekFrom::Start(start)).is_err() || file.read_exact(&mut buf).is_err() {
            return cors_builder(StatusCode::INTERNAL_SERVER_ERROR, allowed_origin)
                .body(Vec::new())
                .unwrap_or_default();
        }

        return cors_builder(StatusCode::PARTIAL_CONTENT, allowed_origin)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CONTENT_LENGTH, len.to_string())
            .header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{total}"),
            )
            .header(header::ACCEPT_RANGES, "bytes")
            .body(buf)
            .unwrap_or_default();
    }

    if total > MAX_NON_RANGE_BYTES {
        let end = MAX_CHUNK_SIZE.min(total).saturating_sub(1);
        let len = (end + 1) as usize;
        let mut buf = vec![0u8; len];
        if file.read_exact(&mut buf).is_err() {
            return cors_builder(StatusCode::INTERNAL_SERVER_ERROR, allowed_origin)
                .body(Vec::new())
                .unwrap_or_default();
        }
        return cors_builder(StatusCode::PARTIAL_CONTENT, allowed_origin)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CONTENT_LENGTH, len.to_string())
            .header(header::CONTENT_RANGE, format!("bytes 0-{end}/{total}"))
            .header(header::ACCEPT_RANGES, "bytes")
            .body(buf)
            .unwrap_or_default();
    }

    let mut buf = Vec::with_capacity(total as usize);
    if file.read_to_end(&mut buf).is_err() {
        return cors_builder(StatusCode::INTERNAL_SERVER_ERROR, allowed_origin)
            .body(Vec::new())
            .unwrap_or_default();
    }

    cors_builder(StatusCode::OK, allowed_origin)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, total.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .body(buf)
        .unwrap_or_default()
}

fn move_single_file(src: &Path, dst: &Path) -> Result<(), String> {
    if std::fs::rename(src, dst).is_ok() {
        return Ok(());
    }
    std::fs::copy(src, dst).map_err(|e| format!("No se pudo copiar el archivo: {e}"))?;
    std::fs::remove_file(src).map_err(|e| format!("No se pudo eliminar el archivo original: {e}"))?;
    Ok(())
}

/// Moves a media file (and matching `.lrc` / thumbnail sidecars) into `dest_dir`, avoiding overwrites.
pub fn move_media_file_to_dir(src_file: &Path, dest_dir: &Path) -> Result<PathBuf, String> {
    if !src_file.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    if !dest_dir.is_dir() {
        return Err("La carpeta de destino no existe.".to_string());
    }
    if src_file.parent() == Some(dest_dir) {
        return Ok(src_file.to_path_buf());
    }
    let file_name = src_file
        .file_name()
        .ok_or_else(|| "Nombre de archivo inválido.".to_string())?;
    let stem = src_file
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("media");
    let ext = src_file
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");

    let mut dest_file = dest_dir.join(file_name);
    let mut counter = 1u32;
    while dest_file.exists() {
        let candidate = if ext.is_empty() {
            format!("{stem} ({counter})")
        } else {
            format!("{stem} ({counter}).{ext}")
        };
        dest_file = dest_dir.join(candidate);
        counter += 1;
    }

    move_single_file(src_file, &dest_file)?;

    for sidecar_ext in ["lrc", "jpg", "jpeg", "png", "webp"] {
        let sidecar_src = src_file.with_extension(sidecar_ext);
        if sidecar_src.is_file() {
            let sidecar_dst = dest_file.with_extension(sidecar_ext);
            let _ = move_single_file(&sidecar_src, &sidecar_dst);
        }
    }

    Ok(dest_file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playable_media_ext_accepts_video_and_audio_only() {
        assert!(is_playable_media_ext(Path::new("video.mp4")));
        assert!(is_playable_media_ext(Path::new("clip.MKV")));
        assert!(is_playable_media_ext(Path::new("track.mp3")));
        assert!(is_playable_media_ext(Path::new("audio.opus")));

        assert!(!is_playable_media_ext(Path::new("thumb.jpg")));
        assert!(!is_playable_media_ext(Path::new("app.exe")));
        assert!(!is_playable_media_ext(Path::new("script.bat")));
        assert!(!is_playable_media_ext(Path::new("notes.txt")));
    }

    #[test]
    fn safe_user_dir_rejects_traversal_unc_system_and_hidden_dirs() {
        assert!(!is_safe_user_dir(Path::new("\\\\evil-server\\share\\videos")));
        assert!(!is_safe_user_dir(Path::new("C:\\Users\\user\\..\\Windows")));
        assert!(!is_safe_user_dir(Path::new("C:\\Windows\\System32")));
        assert!(!is_safe_user_dir(Path::new("C:\\Users\\user\\.ssh")));
        assert!(!is_safe_user_dir(Path::new("C:\\Users\\user\\AppData\\Local")));
        assert!(is_safe_user_dir(Path::new("C:\\Users\\user\\Downloads")));
        assert!(is_safe_user_dir(Path::new("D:\\Media\\Playlists")));
    }

    #[test]
    fn move_media_file_to_dir_moves_media_and_lrc_and_avoids_overwrite() {
        let base = std::env::temp_dir().join(format!("downplay_move_test_{}", std::process::id()));
        let dir_a = base.join("a");
        let dir_b = base.join("b");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&dir_a).unwrap();
        std::fs::create_dir_all(&dir_b).unwrap();

        let src = dir_a.join("song.mp3");
        let src_lrc = dir_a.join("song.lrc");
        let existing = dir_b.join("song.mp3");
        std::fs::write(&src, b"audio").unwrap();
        std::fs::write(&src_lrc, b"[00:01.00] hi").unwrap();
        std::fs::write(&existing, b"old").unwrap();

        let moved = move_media_file_to_dir(&src, &dir_b).expect("move succeeds");
        assert_eq!(moved, dir_b.join("song (1).mp3"));
        assert!(moved.is_file());
        assert!(dir_b.join("song (1).lrc").is_file());
        assert!(!src.exists());
        assert!(!src_lrc.exists());
        assert!(existing.is_file());

        let _ = std::fs::remove_dir_all(&base);
    }
}
