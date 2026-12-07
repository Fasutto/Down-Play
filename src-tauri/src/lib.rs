pub mod amazon_webview;
pub mod downloader;
pub mod lyrics;
pub mod media_protocol;
pub mod playlist_import;

use downloader::{DownloadOptions, EngineStatus, VideoMetadata};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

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
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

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
                );
            }
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        let ext_lower = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();

        let is_video = matches!(ext_lower.as_str(), "mp4" | "mkv" | "webm" | "avi" | "mov");
        let is_audio = matches!(
            ext_lower.as_str(),
            "mp3" | "m4a" | "wav" | "flac" | "aac" | "ogg"
        );
        if !is_video && !is_audio {
            continue;
        }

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

        let mut thumb_url = String::new();
        for img_ext in ["jpg", "jpeg", "png", "webp"] {
            let candidate = dir.join(format!("{clean_title}.{img_ext}"));
            if candidate.is_file() {
                thumb_url = media_protocol::to_local_media_url(&candidate);
                break;
            }
        }

        let needs_thumb = thumb_url.is_empty();
        let item_idx = items.len();

        let ext_upper = ext_lower.to_uppercase();
        let artist = if is_audio {
            lyrics::read_mp3_id3_artist(&path)
                .or_else(|| lyrics::infer_artist_from_stem(&clean_title))
        } else {
            None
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

    tokio::task::spawn_blocking(move || {
        let dir = Path::new(&dir_path);
        let mut items = Vec::new();
        let mut thumb_jobs = Vec::new();
        collect_media_from_dir(dir, &mut items, &mut thumb_jobs, true, None);

        if let Some(cache_dir) = thumbs_cache_dir.as_deref() {
            if !thumb_jobs.is_empty() {
                let ff_ref = ffmpeg.as_deref();
                let worker_count = thumb_jobs.len().min(4).max(1);
                let chunk_size = thumb_jobs.len().div_ceil(worker_count);
                let mut resolved_thumbs: Vec<(usize, String)> = Vec::with_capacity(thumb_jobs.len());
                std::thread::scope(|s| {
                    let handles: Vec<_> = thumb_jobs
                        .chunks(chunk_size)
                        .map(|chunk| {
                            s.spawn(move || {
                                let mut local_out = Vec::with_capacity(chunk.len());
                                for job in chunk {
                                    if let Some(extracted) = downloader::extract_or_get_cached_thumbnail(
                                        ff_ref,
                                        &job.path,
                                        cache_dir,
                                        job.is_video,
                                        job.size_bytes,
                                        job.created_at,
                                    ) {
                                        local_out.push((job.index, media_protocol::to_local_media_url(&extracted)));
                                    }
                                }
                                local_out
                            })
                        })
                        .collect();
                    for h in handles {
                        if let Ok(part) = h.join() {
                            resolved_thumbs.extend(part);
                        }
                    }
                });
                for (idx, url) in resolved_thumbs {
                    if let Some(item) = items.get_mut(idx) {
                        item.thumbnail = url;
                    }
                }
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

    if lrc_path_opt.is_none() && is_audio {
        if let Ok(cache_dir) = app.path().app_cache_dir() {
            let lyrics_cache = cache_dir.join("lyrics");
            if let Some(cached) = lyrics::read_cached_lrc_path(&lyrics_cache, &canonical) {
                lrc_path_opt = Some(cached);
            } else if let Some(ffmpeg) = downloader::resolve_binary_path(&app, "ffmpeg") {
                let canonical_clone = canonical.clone();
                if let Ok(Some(lrc_text)) = tokio::task::spawn_blocking(move || {
                    lyrics::read_embedded_audio_lyrics(Some(&ffmpeg), &canonical_clone)
                })
                .await
                {
                    lrc_path_opt = lyrics::write_cached_lrc(&lyrics_cache, &canonical, &lrc_text);
                }
            }
        }
    }

    let lrc_url = lrc_path_opt.map(|lrc_path| media_protocol::to_local_media_url(&lrc_path));
    Ok(SidecarMediaInfo { subtitles, lrc_url })
}

#[tauri::command]
async fn prepare_audio_pip_video(app: AppHandle, file_path: String) -> Result<Option<String>, String> {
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
        )
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(out.map(|p| media_protocol::to_local_media_url(&p)))
}

fn move_to_recycle_bin(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let raw_str = path.to_string_lossy();
        let clean_str = raw_str.strip_prefix(r"\\?\").unwrap_or(&raw_str);
        let status = std::process::Command::new("powershell.exe")
            .creation_flags(0x0800_0000)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:DOWNPLAY_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')",
            ])
            .env("DOWNPLAY_TRASH_PATH", clean_str)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| format!("No se pudo mover a la papelera: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("No se pudo mover el archivo a la papelera.".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::fs::remove_file(path).map_err(|e| format!("No se pudo eliminar el archivo: {e}"))
    }
}

fn move_dir_to_recycle_bin(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let raw_str = path.to_string_lossy();
        let clean_str = raw_str.strip_prefix(r"\\?\").unwrap_or(&raw_str);
        let status = std::process::Command::new("powershell.exe")
            .creation_flags(0x0800_0000)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($env:DOWNPLAY_TRASH_PATH, 'OnlyErrorDialogs', 'SendToRecycleBin')",
            ])
            .env("DOWNPLAY_TRASH_PATH", clean_str)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| format!("No se pudo mover la carpeta a la papelera: {e}"))?;
        if status.success() {
            Ok(())
        } else {
            Err("No se pudo mover la carpeta a la papelera.".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::fs::remove_dir_all(path).map_err(|e| format!("No se pudo eliminar la carpeta: {e}"))
    }
}

#[tauri::command]
fn delete_media_file(file_path: String) -> Result<(), String> {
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
    move_to_recycle_bin(&canonical)?;
    let lrc = canonical.with_extension("lrc");
    if lrc.is_file() {
        let _ = move_to_recycle_bin(&lrc);
    }
    Ok(())
}

#[tauri::command]
fn delete_media_folder(folder_path: String) -> Result<(), String> {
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
    move_dir_to_recycle_bin(&canonical)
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
    let lyrics_cache_dir = app.path().app_cache_dir().ok().map(|d| d.join("lyrics"));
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

    let ffmpeg = downloader::resolve_binary_path(&app, "ffmpeg");
    let lyrics_cache_dir = app.path().app_cache_dir().ok().map(|d| d.join("lyrics"));
    if let Some(ref cache_dir) = lyrics_cache_dir {
        if let Some(cached) = lyrics::read_cached_lrc_path(cache_dir, &canonical) {
            return Ok(Some(media_protocol::to_local_media_url(&cached)));
        }
        if let Some(ref ff) = ffmpeg {
            let ff_clone = ff.clone();
            let can_clone = canonical.clone();
            if let Ok(Some(lrc_text)) = tokio::task::spawn_blocking(move || {
                lyrics::read_embedded_audio_lyrics(Some(&ff_clone), &can_clone)
            })
            .await
            {
                if let Some(cached) = lyrics::write_cached_lrc(cache_dir, &canonical, &lrc_text) {
                    return Ok(Some(media_protocol::to_local_media_url(&cached)));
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
        if let Some(ffmpeg) = downloader::resolve_binary_path(&app, "ffmpeg") {
            if let Some((tag_title, tag_artist)) = lyrics::read_embedded_audio_tags(&ffmpeg, &canonical) {
                if let Some(a) = tag_artist {
                    resolved_artist = a;
                }
                if let Some(t) = tag_title {
                    resolved_track = t;
                }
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
            ffmpeg.as_deref(),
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
        return amazon_webview::import_amazon_playlist_via_webview(&app, &parsed).await;
    }
    if source == "spotify" {
        return amazon_webview::import_spotify_via_webview(&app, &parsed).await;
    }
    let res = playlist_import::import_external_playlist_url(&url, None, None).await;
    if source == "apple" && matches!(&res, Err(code) if code == "ERR_APPLE_EMPTY") {
        return amazon_webview::import_apple_music_via_webview(&app, &parsed).await;
    }
    res
}

#[tauri::command]
async fn open_amazon_login_webview(app: AppHandle, url: String) -> Result<bool, String> {
    amazon_webview::open_amazon_login_window(&app, &url).await
}

#[tauri::command]
async fn open_spotify_login_webview(app: AppHandle, url: String) -> Result<bool, String> {
    amazon_webview::open_spotify_login_window(&app, &url).await
}

#[tauri::command]
fn clear_webview_logins(app: AppHandle) -> Result<(), String> {
    for win in app.webview_windows().values() {
        win.clear_all_browsing_data()
            .map_err(|e| format!("Failed to clear WebView logins: {e}"))?;
    }
    Ok(())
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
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
            get_default_dir,
            scan_library_folder,
            update_yt_dlp,
            open_media_file,
            find_sidecar_media,
            fetch_lyrics_for_file,
            search_lyrics_candidates,
            save_manual_lyrics_for_file,
            set_media_nav_shortcuts_enabled,
            delete_media_file,
            delete_media_folder,
            focus_main_window,
            prepare_audio_pip_video,
            import_external_playlist,
            open_amazon_login_webview,
            open_spotify_login_webview,
            clear_webview_logins,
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
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}
