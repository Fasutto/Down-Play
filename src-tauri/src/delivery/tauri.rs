use crate::application::{downloader, lyrics, playlist_import};
use crate::infrastructure::{cookies, media_protocol, webview as webview_import};

use downloader::{CachedThumbStatus, DownloadOptions, EngineStatus, VideoMetadata};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LibraryThumbUpdate {
    pub file_path: String,
    pub thumbnail: String,
}

static THUMB_JOB_GENERATION: AtomicU64 = AtomicU64::new(0);

fn artist_cache() -> &'static Mutex<HashMap<(String, u64, u64), Option<String>>> {
    static CACHE: OnceLock<Mutex<HashMap<(String, u64, u64), Option<String>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_cached_audio_artist(path: &Path, clean_title: &str, size_bytes: u64, created_at: u64) -> Option<String> {
    let key = (path.to_string_lossy().to_string(), size_bytes, created_at);
    if let Ok(guard) = artist_cache().lock() {
        if let Some(cached) = guard.get(&key) {
            return cached.clone();
        }
    }
    let resolved = lyrics::read_mp3_id3_artist(path)
        .or_else(|| lyrics::infer_artist_from_stem(clean_title));
    if let Ok(mut guard) = artist_cache().lock() {
        if guard.len() > 8192 {
            guard.clear();
        }
        guard.insert(key, resolved.clone());
    }
    resolved
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryScanItem {
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub file_path: String,
    pub thumbnail: String,
    pub format: String,
    pub quality: String,
    pub ext: String,
    pub size_bytes: u64,
    pub created_at: u64,
    pub folder_name: Option<String>,
    pub artist: Option<String>,
    pub playlist_index: Option<u32>,
    pub has_lyrics: Option<bool>,
}

#[tauri::command]
async fn get_video_info(
    app: AppHandle,
    url: String,
    no_playlist: Option<bool>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> Result<VideoMetadata, String> {
    downloader::fetch_info(
        &app,
        &url,
        no_playlist.unwrap_or(false),
        cookies_browser.as_deref(),
        cookies_file.as_deref(),
    )
    .await
}

#[tauri::command]
async fn start_download(
    app: AppHandle,
    options: DownloadOptions,
) -> Result<serde_json::Value, String> {
    downloader::validate_http_url(&options.url)?;
    downloader::start_download(app, options);
    Ok(serde_json::json!({ "success": true }))
}

#[tauri::command]
async fn cancel_download(task_id: String) -> Result<serde_json::Value, String> {
    let killed = downloader::cancel_download_task(&task_id);
    Ok(serde_json::json!({ "cancelled": true, "killedProcess": killed }))
}

#[tauri::command]
fn pause_download(task_id: String) -> bool {
    downloader::pause_download_task(&task_id)
}

#[tauri::command]
async fn get_engine_status(app: AppHandle) -> Result<EngineStatus, String> {
    Ok(downloader::get_engine_status(&app).await)
}

#[tauri::command]
async fn test_cookies(
    app: AppHandle,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> Result<downloader::CookieTestResult, String> {
    Ok(downloader::test_cookies(&app, cookies_browser.as_deref(), cookies_file.as_deref()).await)
}

#[tauri::command]
fn get_default_dir(app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .download_dir()
        .map_err(|e| format!("No se pudo obtener la carpeta de descargas: {e}"))?;
    let _ = media_protocol::register_existing_root(&dir);
    Ok(dir.to_string_lossy().to_string())
}

struct PendingThumbJob {
    index: usize,
    path: PathBuf,
    is_video: bool,
    size_bytes: u64,
    created_at: u64,
}

fn collect_media_from_dir(
    dir: &Path,
    items: &mut Vec<LibraryScanItem>,
    thumb_jobs: &mut Vec<PendingThumbJob>,
    recurse_subdirs: bool,
    subfolder_name: Option<&str>,
    lyrics_cache_dir: Option<&Path>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    let mut image_stems: std::collections::HashMap<String, (u8, PathBuf)> =
        std::collections::HashMap::new();
    let mut lrc_stems: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut media_entries: Vec<(PathBuf, std::fs::DirEntry, bool, String)> = Vec::new();

    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let path = entry.path();
        if file_type.is_dir() && recurse_subdirs {
            if media_protocol::is_safe_user_dir(&path) {
                let child_folder = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_string());
                collect_media_from_dir(
                    &path,
                    items,
                    thumb_jobs,
                    false,
                    child_folder.as_deref(),
                    lyrics_cache_dir,
                );
            }
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(downloader::is_temp_media_file)
        {
            continue;
        }
        let ext_lower = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();

        if ext_lower == "lrc" {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                lrc_stems.insert(stem.to_string());
            }
            continue;
        }

        if let Some(rank) = match ext_lower.as_str() {
            "jpg" => Some(0u8),
            "jpeg" => Some(1),
            "png" => Some(2),
            "webp" => Some(3),
            _ => None,
        } {
            if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                let key = stem.to_string();
                let replace = image_stems.get(&key).map(|(r, _)| rank < *r).unwrap_or(true);
                if replace {
                    image_stems.insert(key, (rank, path));
                }
            }
            continue;
        }

        let is_video = media_protocol::is_video_ext(&ext_lower);
        let is_audio = media_protocol::is_audio_ext(&ext_lower);
        if !is_video && !is_audio {
            continue;
        }
        media_entries.push((path, entry, is_video, ext_lower));
    }

    let order_map = downloader::load_playlist_order_map(dir);
    for (path, entry, is_video, ext_lower) in media_entries {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let created_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let clean_title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();
        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_string();

        let thumb_url = image_stems
            .get(&clean_title)
            .map(|(_, img_path)| media_protocol::to_local_media_url(img_path))
            .unwrap_or_default();

        let needs_thumb = thumb_url.is_empty();
        let item_idx = items.len();

        let ext_upper = ext_lower.to_uppercase();
        let size_bytes = meta.len();
        let artist = if !is_video {
            get_cached_audio_artist(&path, &clean_title, size_bytes, created_at)
        } else {
            None
        };
        let playlist_index = order_map.get(&file_name.to_lowercase()).copied();
        let has_lyrics = if is_video {
            None
        } else {
            let canonical_opt = std::fs::canonicalize(&path).ok();
            let found = lrc_stems.contains(&clean_title)
                || lyrics_cache_dir
                    .and_then(|d| {
                        canonical_opt
                            .as_deref()
                            .and_then(|c| lyrics::read_cached_lrc_path(d, c))
                            .or_else(|| lyrics::read_cached_lrc_path(d, &path))
                    })
                    .is_some()
                || lyrics::has_embedded_mp3_lyrics(&path);
            Some(found)
        };
        items.push(LibraryScanItem {
            id: format!("local_{created_at}_{item_idx}"),
            title: clean_title,
            file_name,
            file_path: path.to_string_lossy().to_string(),
            thumbnail: thumb_url,
            format: if is_video { "video" } else { "audio" }.to_string(),
            quality: if is_video {
                ext_upper.clone()
            } else {
                "Audio".to_string()
            },
            ext: ext_upper,
            size_bytes: meta.len(),
            created_at,
            folder_name: subfolder_name.map(|s| s.to_string()),
            artist,
            playlist_index,
            has_lyrics,
        });
        if needs_thumb {
            thumb_jobs.push(PendingThumbJob {
                index: item_idx,
                path,
                is_video,
                size_bytes: meta.len(),
                created_at,
            });
        }
    }
}

#[tauri::command]
async fn get_playlist_order_json(dir_path: String) -> Result<String, String> {
    let trimmed = dir_path.trim();
    if trimmed.is_empty() {
        return Err("Missing directory path".to_string());
    }
    let dir = Path::new(trimmed);
    if !dir.is_dir() {
        return Err("Directory not found".to_string());
    }
    let manifest_path = dir.join(downloader::PLAYLIST_ORDER_FILE);
    match std::fs::read_to_string(&manifest_path) {
        Ok(content) => Ok(content),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("{\n}\n".to_string()),
        Err(e) => Err(format!("Failed to read playlist order: {}", e)),
    }
}

#[tauri::command]
async fn save_playlist_order_json(dir_path: String, json: String) -> Result<(), String> {
    let trimmed = dir_path.trim();
    if trimmed.is_empty() {
        return Err("Missing directory path".to_string());
    }
    let dir = Path::new(trimmed);
    if !dir.is_dir() {
        return Err("Directory not found".to_string());
    }
    let parsed: std::collections::HashMap<String, u32> = serde_json::from_str(&json)
        .map_err(|e| format!("Invalid JSON (expected {{\"filename\": number}}): {}", e))?;
    let mut entries: Vec<(String, u32)> = parsed
        .into_iter()
        .map(|(k, v)| (k.to_lowercase(), v))
        .collect();
    entries.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    let mut out = String::from("{\n");
    for (i, (k, v)) in entries.iter().enumerate() {
        let escaped_k = serde_json::to_string(k).map_err(|e| e.to_string())?;
        out.push_str("  ");
        out.push_str(&escaped_k);
        out.push_str(": ");
        out.push_str(&v.to_string());
        if i + 1 < entries.len() {
            out.push(',');
        }
        out.push('\n');
    }
    out.push_str("}\n");
    let manifest_path = dir.join(downloader::PLAYLIST_ORDER_FILE);
    let tmp_path = dir.join(".downplay-order.json.tmp");
    std::fs::write(&tmp_path, out).map_err(|e| format!("Failed to write temp file: {}", e))?;
    std::fs::rename(&tmp_path, &manifest_path)
        .map_err(|e| format!("Failed to save playlist order: {}", e))?;
    Ok(())
}

fn persistent_lyrics_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .or_else(|_| app.path().app_cache_dir())
        .ok()
        .map(|d| d.join("lyrics"))
}

fn legacy_lyrics_cache_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("lyrics"))
}

#[tauri::command]
async fn scan_library_folder(app: AppHandle, dir_path: String) -> Vec<LibraryScanItem> {
    if dir_path.trim().is_empty() {
        return Vec::new();
    }
    let Ok(_canonical_root) = media_protocol::register_existing_root(Path::new(&dir_path)) else {
        return Vec::new();
    };
    let ffmpeg = downloader::resolve_binary_path(&app, "ffmpeg");
    let thumbs_cache_dir: Option<PathBuf> = app
        .path()
        .app_cache_dir()
        .ok()
        .map(|d| d.join("thumbs"))
        .and_then(|d| media_protocol::register_trusted_internal_root(&d).ok());

    let lyrics_cache_dir = persistent_lyrics_dir(&app);

    let app_for_bg = app.clone();
    tokio::task::spawn_blocking(move || {
        let dir = Path::new(&dir_path);
        let mut items = Vec::new();
        let mut thumb_jobs = Vec::new();
        collect_media_from_dir(dir, &mut items, &mut thumb_jobs, true, None, lyrics_cache_dir.as_deref());

        let mut missing_jobs = Vec::new();
        if let Some(cache_dir) = thumbs_cache_dir.as_deref() {
            for job in thumb_jobs {
                match downloader::check_cached_thumbnail(
                    &job.path,
                    cache_dir,
                    job.is_video,
                    job.size_bytes,
                    job.created_at,
                ) {
                    CachedThumbStatus::Hit(jpg_path) => {
                        if let Some(item) = items.get_mut(job.index) {
                            item.thumbnail = media_protocol::to_local_media_url(&jpg_path);
                        }
                    }
                    CachedThumbStatus::Miss => {}
                    CachedThumbStatus::NeedsExtract => {
                        if let Some(item) = items.get(job.index) {
                            missing_jobs.push((
                                item.file_path.clone(),
                                job.path,
                                job.is_video,
                                job.size_bytes,
                                job.created_at,
                            ));
                        }
                    }
                }
            }
        }

        if !missing_jobs.is_empty() {
            if let (Some(cache_dir), Some(ff_bin)) = (thumbs_cache_dir, ffmpeg) {
                let gen_id = THUMB_JOB_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
                tokio::task::spawn_blocking(move || {
                    let worker_count = missing_jobs.len().min(2).max(1);
                    let chunk_size = missing_jobs.len().div_ceil(worker_count);
                    let ff_ref = Some(ff_bin.as_path());
                    let cache_ref = cache_dir.as_path();
                    let app_ref = &app_for_bg;
                    std::thread::scope(|s| {
                        for chunk in missing_jobs.chunks(chunk_size) {
                            s.spawn(move || {
                                let mut batch: Vec<LibraryThumbUpdate> = Vec::with_capacity(4);
                                for (file_path, path, is_video, size_bytes, created_at) in chunk {
                                    if THUMB_JOB_GENERATION.load(Ordering::SeqCst) != gen_id {
                                        break;
                                    }
                                    if let Some(extracted) =
                                        downloader::extract_or_get_cached_thumbnail(
                                            ff_ref,
                                            path,
                                            cache_ref,
                                            *is_video,
                                            *size_bytes,
                                            *created_at,
                                        )
                                    {
                                        batch.push(LibraryThumbUpdate {
                                            file_path: file_path.clone(),
                                            thumbnail: media_protocol::to_local_media_url(&extracted),
                                        });
                                        if batch.len() >= 4 {
                                            let _ = app_ref.emit(
                                                "library-thumbs-ready",
                                                std::mem::take(&mut batch),
                                            );
                                        }
                                    }
                                }
                                if !batch.is_empty()
                                    && THUMB_JOB_GENERATION.load(Ordering::SeqCst) == gen_id
                                {
                                    let _ = app_ref.emit("library-thumbs-ready", batch);
                                }
                            });
                        }
                    });
                });
            }
        }

        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        items
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
async fn update_yt_dlp(app: tauri::AppHandle) -> Result<String, String> {
    downloader::update_yt_dlp(&app).await
}

#[tauri::command]
fn open_media_file(app: AppHandle, path: String) -> Result<(), String> {
    let p = Path::new(&path);
    if !media_protocol::is_playable_media_ext(p) {
        return Err("Tipo de archivo no permitido para reproducción externa.".to_string());
    }
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(p) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| format!("No se pudo abrir el archivo con el reproductor del sistema: {e}"))
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SidecarSubtitleItem {
    lang: String,
    url: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SidecarMediaInfo {
    subtitles: Vec<SidecarSubtitleItem>,
    lrc_url: Option<String>,
}

#[tauri::command]
async fn find_sidecar_media(app: AppHandle, file_path: String) -> Result<SidecarMediaInfo, String> {
    let p = Path::new(&file_path);
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(p) else {
        return Ok(SidecarMediaInfo {
            subtitles: Vec::new(),
            lrc_url: None,
        });
    };
    let discovered = lyrics::discover_sidecars(&canonical);
    let mut subtitles: Vec<SidecarSubtitleItem> = discovered
        .subtitles
        .into_iter()
        .map(|(lang, sub_path)| SidecarSubtitleItem {
            lang,
            url: media_protocol::to_local_media_url(&sub_path),
        })
        .collect();
    let mut lrc_path_opt = discovered.lrc;

    let ext_lower = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let is_video = matches!(ext_lower.as_str(), "mp4" | "mkv" | "webm" | "avi" | "mov");
    let is_audio = matches!(ext_lower.as_str(), "mp3" | "m4a" | "wav" | "flac" | "aac" | "ogg");

    if subtitles.is_empty() && is_video {
        if let (Some(ffmpeg), Ok(cache_dir)) = (
            downloader::resolve_binary_path(&app, "ffmpeg"),
            app.path().app_cache_dir(),
        ) {
            let subs_cache = cache_dir.join("subs");
            let canonical_clone = canonical.clone();
            if let Ok(extracted) = tokio::task::spawn_blocking(move || {
                lyrics::extract_embedded_subtitles_to_cache(&ffmpeg, &canonical_clone, &subs_cache)
            })
            .await
            {
                subtitles = extracted
                    .into_iter()
                    .map(|(lang, sub_path)| SidecarSubtitleItem {
                        lang,
                        url: media_protocol::to_local_media_url(&sub_path),
                    })
                    .collect();
            }
        }
    }

    if lrc_path_opt.is_none() && (is_audio || is_video) {
        let persistent_dir = persistent_lyrics_dir(&app);
        let legacy_dir = legacy_lyrics_cache_dir(&app);
        if let Some(ref pdir) = persistent_dir {
            if let Some(cached) = lyrics::read_cached_lrc_path(pdir, &canonical) {
                lrc_path_opt = Some(cached);
            }
        }
        if lrc_path_opt.is_none() {
            if let Some(ref ldir) = legacy_dir {
                if let Some(cached) = lyrics::read_cached_lrc_path(ldir, &canonical) {
                    lrc_path_opt = Some(cached);
                }
            }
        }
        if lrc_path_opt.is_none() && is_audio {
            if let (Some(ffmpeg), Some(ref write_dir)) = (
                downloader::resolve_binary_path(&app, "ffmpeg"),
                persistent_dir.as_ref().or(legacy_dir.as_ref()),
            ) {
                let canonical_clone = canonical.clone();
                if let Ok(Some(lrc_text)) = tokio::task::spawn_blocking(move || {
                    lyrics::read_embedded_audio_lyrics(Some(&ffmpeg), &canonical_clone)
                })
                .await
                {
                    let _ = std::fs::create_dir_all(write_dir);
                    let _ = media_protocol::register_trusted_internal_root(write_dir);
                    lrc_path_opt = lyrics::write_cached_lrc(write_dir, &canonical, &lrc_text);
                }
            }
        }
    }

    let lrc_url = lrc_path_opt.map(|lrc_path| media_protocol::to_local_media_url(&lrc_path));
    Ok(SidecarMediaInfo { subtitles, lrc_url })
}

#[tauri::command]
async fn prepare_audio_pip_video(
    app: AppHandle,
    file_path: String,
    duration_secs: Option<f64>,
) -> Result<Option<String>, String> {
    let raw = Path::new(&file_path);
    if !media_protocol::is_allowed_media_ext(raw) {
        return Err("Tipo de archivo no permitido.".to_string());
    }
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(raw) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("thumbs");
    let _ = std::fs::create_dir_all(&cache_dir);
    let _ = media_protocol::register_trusted_internal_root(&cache_dir);
    let ffmpeg = downloader::resolve_binary_path(&app, "ffmpeg");
    let meta = canonical.metadata().map_err(|e| e.to_string())?;
    let size_bytes = meta.len();
    let created_at = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let out = tokio::task::spawn_blocking(move || {
        downloader::prepare_or_get_cached_audio_pip_video(
            ffmpeg.as_deref(),
            &canonical,
            &cache_dir,
            size_bytes,
            created_at,
            duration_secs,
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(out.map(|p| media_protocol::to_local_media_url(&p)))
}

#[tauri::command]
async fn move_media_file(file_path: String, target_folder: String) -> Result<String, String> {
    let raw_file = Path::new(&file_path);
    if !media_protocol::is_allowed_media_ext(raw_file) {
        return Err("Tipo de archivo no permitido.".to_string());
    }
    let Some(src_canonical) = media_protocol::canonicalize_within_allowed_roots(raw_file) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    let Some(dest_canonical) = media_protocol::canonicalize_within_allowed_roots(Path::new(&target_folder)) else {
        return Err("La carpeta de destino está fuera de las rutas multimedia autorizadas o no existe.".to_string());
    };
    tokio::task::spawn_blocking(move || {
        let moved = media_protocol::move_media_file_to_dir(&src_canonical, &dest_canonical)?;
        downloader::remove_playlist_order_entry(&src_canonical);
        Ok(moved.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Error moviendo archivo: {e}"))?
}

#[tauri::command]
async fn delete_media_file(file_path: String) -> Result<(), String> {
    let raw = Path::new(&file_path);
    if !media_protocol::is_allowed_media_ext(raw) {
        return Err("Tipo de archivo no permitido.".to_string());
    }
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(raw) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let mut to_trash = vec![canonical.clone()];
        let lrc = canonical.with_extension("lrc");
        if lrc.is_file() {
            to_trash.push(lrc);
        }
        trash::delete_all(&to_trash)
            .map_err(|e| format!("No se pudo mover a la papelera: {e}"))?;
        downloader::remove_playlist_order_entry(&canonical);
        Ok(())
    })
    .await
    .map_err(|e| format!("Error eliminando archivo: {e}"))?
}

#[tauri::command]
async fn delete_media_folder(folder_path: String) -> Result<(), String> {
    let raw = Path::new(&folder_path);
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(raw) else {
        return Err("La carpeta está fuera de las rutas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_dir() {
        return Err("La carpeta no existe.".to_string());
    }
    // Safety: only allow deleting subfolders inside an authorized root, never the root itself
    let has_allowed_parent = canonical
        .parent()
        .and_then(media_protocol::canonicalize_within_allowed_roots)
        .is_some();
    if !has_allowed_parent {
        return Err("No se puede eliminar la carpeta raíz de descargas.".to_string());
    }
    tokio::task::spawn_blocking(move || {
        trash::delete(&canonical)
            .map_err(|e| format!("No se pudo mover la carpeta a la papelera: {e}"))
    })
    .await
    .map_err(|e| format!("Error eliminando carpeta: {e}"))?
}

#[tauri::command]
fn focus_main_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_always_on_top(true);
        let _ = win.set_focus();
        let _ = win.set_always_on_top(false);
    }
}

#[tauri::command]
async fn search_lyrics_candidates(
    query: String,
    artist: Option<String>,
) -> Result<Vec<lyrics::LyricsSearchCandidate>, String> {
    lyrics::search_lrclib_candidates(&query, artist.as_deref()).await
}

#[tauri::command]
async fn translate_lyrics(lines: Vec<String>, target_lang: String) -> Result<Vec<String>, String> {
    lyrics::translate_lyrics_lines(&lines, &target_lang).await
}

#[tauri::command]
async fn save_manual_lyrics_for_file(
    app: AppHandle,
    file_path: String,
    lrc_content: String,
) -> Result<Option<String>, String> {
    let p = Path::new(&file_path);
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(p) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    let ffmpeg = downloader::resolve_binary_path(&app, "ffmpeg");
    let lyrics_cache_dir = persistent_lyrics_dir(&app);
    if let Some(ref cache_dir) = lyrics_cache_dir {
        let _ = std::fs::create_dir_all(cache_dir);
        let _ = media_protocol::register_trusted_internal_root(cache_dir);
    }

    let saved = tokio::task::spawn_blocking(move || {
        lyrics::save_manual_lyrics_for_file(
            &canonical,
            &lrc_content,
            ffmpeg.as_deref(),
            lyrics_cache_dir.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(saved.map(|p| media_protocol::to_local_media_url(&p)))
}

#[tauri::command]
fn set_media_nav_shortcuts_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    let prev = Shortcut::new(None, Code::MediaTrackPrevious);
    let next = Shortcut::new(None, Code::MediaTrackNext);
    let manager = app.global_shortcut();
    if enabled {
        let mut errors = Vec::new();
        if !manager.is_registered(prev) {
            if let Err(err) = manager.register(prev) {
                errors.push(format!("prev: {err}"));
            }
        }
        if !manager.is_registered(next) {
            if let Err(err) = manager.register(next) {
                errors.push(format!("next: {err}"));
            }
        }
        if !errors.is_empty() {
            return Err(errors.join("; "));
        }
    } else {
        if manager.is_registered(prev) {
            let _ = manager.unregister(prev);
        }
        if manager.is_registered(next) {
            let _ = manager.unregister(next);
        }
    }
    Ok(())
}

#[tauri::command]
async fn fetch_lyrics_for_file(
    app: tauri::AppHandle,
    file_path: String,
    track: Option<String>,
    artist: Option<String>,
    duration: Option<f64>,
) -> Result<Option<String>, String> {
    let p = Path::new(&file_path);
    let Some(canonical) = media_protocol::canonicalize_within_allowed_roots(p) else {
        return Err("El archivo está fuera de las carpetas multimedia autorizadas o no existe.".to_string());
    };
    if !canonical.is_file() {
        return Err("El archivo no existe.".to_string());
    }
    let lrc_existing = canonical.with_extension("lrc");
    if lrc_existing.is_file() {
        return Ok(Some(media_protocol::to_local_media_url(&lrc_existing)));
    }

    let ext_lower = canonical
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    let is_audio = media_protocol::is_audio_ext(&ext_lower);

    let ffmpeg = downloader::resolve_binary_path(&app, "ffmpeg");
    let lyrics_cache_dir = persistent_lyrics_dir(&app);
    let legacy_cache_dir = legacy_lyrics_cache_dir(&app);
    let mut embedded_meta: Option<lyrics::EmbeddedAudioMetadata> = None;
    if let Some(ref cache_dir) = lyrics_cache_dir {
        let _ = std::fs::create_dir_all(cache_dir);
        let _ = media_protocol::register_trusted_internal_root(cache_dir);
        if let Some(cached) = lyrics::read_cached_lrc_path(cache_dir, &canonical) {
            return Ok(Some(media_protocol::to_local_media_url(&cached)));
        }
    }
    if let Some(ref legacy_dir) = legacy_cache_dir {
        if let Some(cached) = lyrics::read_cached_lrc_path(legacy_dir, &canonical) {
            return Ok(Some(media_protocol::to_local_media_url(&cached)));
        }
    }
    if let Some(ref cache_dir) = lyrics_cache_dir {
        if is_audio {
            if let Some(ref ff) = ffmpeg {
                let ff_clone = ff.clone();
                let can_clone = canonical.clone();
                embedded_meta = tokio::task::spawn_blocking(move || {
                    lyrics::read_embedded_audio_ffmetadata(&ff_clone, &can_clone)
                })
                .await
                .ok()
                .flatten();
                if let Some(ref lrc_text) = embedded_meta.as_ref().and_then(|m| m.lyrics.as_ref()) {
                    if let Some(cached) = lyrics::write_cached_lrc(cache_dir, &canonical, lrc_text) {
                        return Ok(Some(media_protocol::to_local_media_url(&cached)));
                    }
                }
            }
        }
    }

    let (fallback_track, fallback_artist) = lyrics::infer_track_artist_from_stem(
        canonical
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default(),
    );
    let mut resolved_track = track
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_track);
    let mut resolved_artist = artist
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_artist);

    if resolved_artist.is_empty() {
        if embedded_meta.is_none() {
            if let Some(ref ff) = ffmpeg {
                let ff_clone = ff.clone();
                let can_clone = canonical.clone();
                embedded_meta = tokio::task::spawn_blocking(move || {
                    lyrics::read_embedded_audio_ffmetadata(&ff_clone, &can_clone)
                })
                .await
                .ok()
                .flatten();
            }
        }
        if let Some(meta) = embedded_meta {
            if let Some(a) = meta.artist {
                resolved_artist = a;
            }
            if let Some(t) = meta.title {
                resolved_track = t;
            }
        }
    }

    if resolved_track.is_empty() {
        return Ok(None);
    }

    let saved = tokio::time::timeout(
        std::time::Duration::from_secs(12),
        lyrics::save_auto_lyrics_for_file(
            &canonical,
            &resolved_track,
            &resolved_artist,
            duration,
            if is_audio { ffmpeg.as_deref() } else { None },
            lyrics_cache_dir.as_deref(),
        ),
    )
    .await
    .ok()
    .flatten();

    Ok(saved.map(|path| media_protocol::to_local_media_url(&path)))
}

#[tauri::command]
async fn import_external_playlist(
    app: AppHandle,
    url: String,
) -> Result<playlist_import::ExternalPlaylist, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(&url)?;
    if source == "amazon" {
        return webview_import::import_amazon_playlist_via_webview(&app, &parsed).await;
    }
    if source == "spotify" {
        return webview_import::import_spotify_via_webview(&app, &parsed).await;
    }
    let res = playlist_import::import_external_playlist_url(&url).await;
    if source == "apple" && res.is_err() {
        return webview_import::import_apple_music_via_webview(&app, &parsed).await;
    }
    res
}

#[tauri::command]
async fn open_amazon_login_webview(app: AppHandle, url: String) -> Result<bool, String> {
    webview_import::open_amazon_login_window(&app, &url).await
}

#[tauri::command]
async fn open_spotify_login_webview(app: AppHandle, url: String) -> Result<bool, String> {
    webview_import::open_spotify_login_window(&app, &url).await
}

#[tauri::command]
async fn open_apple_login_webview(app: AppHandle, url: String) -> Result<bool, String> {
    webview_import::open_apple_login_window(&app, &url).await
}

#[tauri::command]
fn clear_webview_logins(app: AppHandle) -> Result<(), String> {
    for win in app.webview_windows().values() {
        win.clear_all_browsing_data()
            .map_err(|e| format!("Failed to clear WebView logins: {e}"))?;
    }
    if let Some(jar_path) = cookies::site_cookies_path(&app) {
        let _ = std::fs::remove_file(jar_path);
    }
    Ok(())
}

#[tauri::command]
async fn sign_in_site(
    app: AppHandle,
    login_url: String,
    domain: String,
) -> Result<cookies::ConnectedSitesStatus, String> {
    webview_import::open_site_login_window(&app, &login_url, &domain).await
}

#[tauri::command]
fn get_connected_sites(
    app: AppHandle,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> cookies::ConnectedSitesStatus {
    let mut status = match cookies::site_cookies_path(&app) {
        Some(path) => cookies::list_connected_sites_with_source(&path, "app"),
        None => cookies::ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        },
    };

    if let Some(valid_file) = cookies_file
        .as_deref()
        .and_then(downloader::validate_cookies_file)
    {
        let file_status = cookies::list_connected_sites_with_source(Path::new(&valid_file), "file");
        for site in file_status.sites {
            if !status.sites.iter().any(|s| s.domain == site.domain) {
                status.sites.push(site);
            }
        }
    }

    if let Some(browser) = cookies_browser
        .as_deref()
        .and_then(downloader::validate_cookies_browser)
    {
        let mut chars = browser.chars();
        let label = match chars.next() {
            Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
            None => browser.to_string(),
        };
        status.sites.push(cookies::ConnectedSite {
            domain: format!("browser:{browser}"),
            label,
            cookie_count: 0,
            updated_at_ms: 0,
            source: "browser".to_string(),
        });
    }

    status
}

#[tauri::command]
fn sign_out_site(app: AppHandle, domain: String) -> Result<cookies::ConnectedSitesStatus, String> {
    let Some(path) = cookies::site_cookies_path(&app) else {
        return Ok(cookies::ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        });
    };
    cookies::remove_site_cookies(&path, &domain)
}

#[tauri::command]
fn parse_playlist_text(
    content: String,
    filename: Option<String>,
) -> Result<playlist_import::ExternalPlaylist, String> {
    playlist_import::parse_playlist_text(&content, filename.as_deref())
}

#[tauri::command]
async fn match_imported_tracks(
    app: AppHandle,
    tracks: Vec<playlist_import::ImportedTrack>,
    mode: String,
    session_id: String,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
) -> Result<Vec<playlist_import::MatchedTrack>, String> {
    let _read_guard = downloader::yt_dlp_lock().read().await;
    let yt_dlp = downloader::resolve_binary_path(&app, "yt-dlp")
        .ok_or_else(|| "No se encontró el binario yt-dlp.".to_string())?;
    let app_clone = app.clone();
    let sid_clone = session_id.clone();

    let results = playlist_import::match_tracks_with_yt_dlp(
        &yt_dlp,
        tracks,
        &mode,
        session_id,
        cookies_browser,
        cookies_file,
        move |completed, total, item| {
            let _ = app_clone.emit(
                "import-match-progress",
                playlist_import::MatchProgressPayload {
                    session_id: sid_clone.clone(),
                    completed,
                    total,
                    item,
                },
            );
        },
    )
    .await;

    Ok(results)
}

#[tauri::command]
fn cancel_playlist_import(session_id: String) -> bool {
    playlist_import::cancel_match_session(&session_id)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let prev = Shortcut::new(None, Code::MediaTrackPrevious);
                    let next = Shortcut::new(None, Code::MediaTrackNext);
                    if *shortcut == prev {
                        let _ = app.emit("global-media-prev", ());
                    } else if *shortcut == next {
                        let _ = app.emit("global-media-next", ());
                    }
                })
                .build(),
        )
        .register_uri_scheme_protocol("local-media", media_protocol::handle_request)
        .invoke_handler(tauri::generate_handler![
            get_video_info,
            start_download,
            cancel_download,
            pause_download,
            get_engine_status,
            test_cookies,
            get_default_dir,
            scan_library_folder,
            get_playlist_order_json,
            save_playlist_order_json,
            update_yt_dlp,
            open_media_file,
            find_sidecar_media,
            fetch_lyrics_for_file,
            search_lyrics_candidates,
            save_manual_lyrics_for_file,
            translate_lyrics,
            set_media_nav_shortcuts_enabled,
            delete_media_file,
            move_media_file,
            delete_media_folder,
            focus_main_window,
            prepare_audio_pip_video,
            import_external_playlist,
            open_amazon_login_webview,
            open_spotify_login_webview,
            open_apple_login_webview,
            clear_webview_logins,
            sign_in_site,
            get_connected_sites,
            sign_out_site,
            parse_playlist_text,
            match_imported_tracks,
            cancel_playlist_import
        ])
        .setup(|app| {
            if let Ok(dl_dir) = app.path().download_dir() {
                let _ = media_protocol::register_existing_root(&dl_dir);
            }
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let _ = media_protocol::register_trusted_internal_root(&cache_dir.join("thumbs"));
                let _ = media_protocol::register_trusted_internal_root(&cache_dir.join("subs"));
                let _ = media_protocol::register_trusted_internal_root(&cache_dir.join("lyrics"));
            }
            if let Some(lyrics_dir) = persistent_lyrics_dir(app.handle()) {
                let _ = std::fs::create_dir_all(&lyrics_dir);
                let _ = media_protocol::register_trusted_internal_root(&lyrics_dir);
            }
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let _ = downloader::update_yt_dlp(&handle).await;
                let _ = handle.emit("engine-status-updated", ());
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
