use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, hash_map::DefaultHasher};
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader as StdBufReader};
use std::path::{Path, PathBuf};
use std::process::{Command as StdCommand, Stdio};
use std::sync::{Arc, Mutex, OnceLock, RwLock as StdRwLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::process::Command;
use tokio::sync::RwLock as AsyncRwLock;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CookieTestResult {
    pub ok: bool,
    pub source: String,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoFormat {
    pub format_id: String,
    pub resolution: String,
    pub ext: String,
    pub has_video: bool,
    pub has_audio: bool,
    pub filesize_approx: Option<u64>,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub fps: Option<f64>,
    pub format_note: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistEntry {
    pub id: String,
    pub title: String,
    pub url: String,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub uploader: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoChapter {
    pub title: String,
    pub start_time: f64,
    pub end_time: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VideoMetadata {
    pub id: String,
    pub title: String,
    pub thumbnail: String,
    pub duration: f64,
    pub uploader: String,
    pub channel_avatar: Option<String>,
    pub upload_date: Option<String>,
    pub formats: Vec<VideoFormat>,
    pub chapters: Option<Vec<VideoChapter>>,
    pub available_subtitles: Option<Vec<String>>,
    pub is_playlist: Option<bool>,
    pub entries: Option<Vec<PlaylistEntry>>,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadOptions {
    pub task_id: String,
    pub url: String,
    pub output_dir: String,
    pub format: String,
    pub quality: String,
    pub codec: Option<String>,
    pub speed_limit: Option<String>,
    pub embed_metadata: Option<bool>,
    pub embed_thumbnails: Option<bool>,
    pub custom_title: Option<String>,
    pub title: Option<String>,
    pub sponsor_block: Option<String>,
    pub cookies_browser: Option<String>,
    pub cookies_file: Option<String>,
    pub clip_start: Option<f64>,
    pub clip_end: Option<f64>,
    pub split_chapters: Option<bool>,
    pub subtitle_lang: Option<String>,
    pub playlist_index: Option<u32>,
}

pub const PLAYLIST_ORDER_FILE: &str = ".downplay-order.json";

fn playlist_order_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Atomically records `file_name -> playlist_index` in `<dir>/.downplay-order.json`.
pub fn record_playlist_order_entry(file_path: &Path, playlist_index: u32) {
    if !file_path.is_file() {
        return;
    }
    let Some(dir) = file_path.parent() else {
        return;
    };
    let Some(file_name) = file_path.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    let key = file_name.to_lowercase();
    let manifest_path = dir.join(PLAYLIST_ORDER_FILE);
    let _guard = playlist_order_lock().lock().ok();
    let mut map: HashMap<String, u32> = std::fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    map.insert(key, playlist_index);
    let mut entries: Vec<(&String, &u32)> = map.iter().collect();
    entries.sort_by(|a, b| a.1.cmp(b.1).then_with(|| a.0.cmp(b.0)));
    let mut json = String::from("{\n");
    for (i, (k, v)) in entries.iter().enumerate() {
        if let Ok(escaped_k) = serde_json::to_string(k) {
            json.push_str("  ");
            json.push_str(&escaped_k);
            json.push_str(": ");
            json.push_str(&v.to_string());
            if i + 1 < entries.len() {
                json.push(',');
            }
            json.push('\n');
        }
    }
    json.push_str("}\n");
    let tmp_path = dir.join(".downplay-order.json.tmp");
    if std::fs::write(&tmp_path, json).is_ok() {
        let _ = std::fs::rename(&tmp_path, &manifest_path);
    }
}

/// Atomically removes a file's entry from `<dir>/.downplay-order.json` if present.
pub fn remove_playlist_order_entry(file_path: &Path) {
    let Some(dir) = file_path.parent() else {
        return;
    };
    let Some(file_name) = file_path.file_name().and_then(|n| n.to_str()) else {
        return;
    };
    let manifest_path = dir.join(PLAYLIST_ORDER_FILE);
    if !manifest_path.is_file() {
        return;
    }
    let key = file_name.to_lowercase();
    let _guard = playlist_order_lock().lock().ok();
    let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
        return;
    };
    let Ok(mut map) = serde_json::from_str::<HashMap<String, u32>>(&raw) else {
        return;
    };
    if map.remove(&key).is_none() {
        return;
    }
    let mut entries: Vec<(&String, &u32)> = map.iter().collect();
    entries.sort_by(|a, b| a.1.cmp(b.1).then_with(|| a.0.cmp(b.0)));
    let mut json = String::from("{\n");
    for (i, (k, v)) in entries.iter().enumerate() {
        if let Ok(escaped_k) = serde_json::to_string(k) {
            json.push_str("  ");
            json.push_str(&escaped_k);
            json.push_str(": ");
            json.push_str(&v.to_string());
            if i + 1 < entries.len() {
                json.push(',');
            }
            json.push('\n');
        }
    }
    json.push_str("}\n");
    let tmp_path = dir.join(".downplay-order.json.tmp");
    if std::fs::write(&tmp_path, json).is_ok() {
        let _ = std::fs::rename(&tmp_path, &manifest_path);
    }
}

/// Reads `<dir>/.downplay-order.json` (lowercased filename -> 1-based playlist index).
pub fn load_playlist_order_map(dir: &Path) -> HashMap<String, u32> {
    let manifest_path = dir.join(PLAYLIST_ORDER_FILE);
    std::fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressPayload {
    pub task_id: String,
    pub progress: f64,
    pub speed: String,
    pub eta: String,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub speed_bytes: Option<f64>,
    pub stage: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadCompletePayload {
    pub task_id: String,
    pub file_path: String,
    pub is_music: Option<bool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadErrorPayload {
    pub task_id: String,
    pub error: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadCancelledPayload {
    pub task_id: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadPausedPayload {
    pub task_id: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub yt_dlp_version: Option<String>,
    pub ffmpeg_ready: bool,
}

static YT_DLP_LOCK: OnceLock<Arc<AsyncRwLock<()>>> = OnceLock::new();
static ACTIVE_PIDS: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();
static ACTIVE_DOWNLOAD_IDS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static CANCELLED_TASKS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static PAUSED_TASKS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static YT_DLP_VERSION_CACHE: OnceLock<StdRwLock<Option<String>>> = OnceLock::new();

pub fn yt_dlp_lock() -> &'static Arc<AsyncRwLock<()>> {
    YT_DLP_LOCK.get_or_init(|| Arc::new(AsyncRwLock::new(())))
}

fn active_pids() -> &'static Mutex<HashMap<String, u32>> {
    ACTIVE_PIDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn active_download_ids() -> &'static Mutex<HashSet<String>> {
    ACTIVE_DOWNLOAD_IDS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn cancelled_tasks() -> &'static Mutex<HashSet<String>> {
    CANCELLED_TASKS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn paused_tasks() -> &'static Mutex<HashSet<String>> {
    PAUSED_TASKS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn yt_dlp_version_cache() -> &'static StdRwLock<Option<String>> {
    YT_DLP_VERSION_CACHE.get_or_init(|| StdRwLock::new(None))
}

pub fn sanitize_filename(name: &str) -> Option<String> {
    let cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') && !c.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim_end_matches(['.', ' '])
        .chars()
        .take(140)
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        None
    } else {
        Some(cleaned)
    }
}

pub fn kill_process_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = StdCommand::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = StdCommand::new("kill")
            .args(["-9", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

pub fn cancel_download_task(task_id: &str) -> bool {
    if let Ok(mut paused) = paused_tasks().lock() {
        paused.remove(task_id);
    }
    let pid_opt = active_pids()
        .lock()
        .ok()
        .and_then(|mut map| map.remove(task_id));
    let is_registered = active_download_ids()
        .lock()
        .map(|set| set.contains(task_id))
        .unwrap_or(false);
    if pid_opt.is_some() || is_registered {
        if let Ok(mut set) = cancelled_tasks().lock() {
            set.insert(task_id.to_string());
        }
    }
    if let Some(pid) = pid_opt {
        kill_process_tree(pid);
        true
    } else {
        false
    }
}

pub fn pause_download_task(task_id: &str) -> bool {
    let pid_opt = active_pids()
        .lock()
        .ok()
        .and_then(|mut map| map.remove(task_id));
    let is_registered = active_download_ids()
        .lock()
        .map(|set| set.contains(task_id))
        .unwrap_or(false);
    if pid_opt.is_some() || is_registered {
        if let Ok(mut set) = paused_tasks().lock() {
            set.insert(task_id.to_string());
        }
    }
    if let Some(pid) = pid_opt {
        kill_process_tree(pid);
        true
    } else {
        false
    }
}

pub async fn get_engine_status(app: &AppHandle) -> EngineStatus {
    let ffmpeg_ready = resolve_binary_path(app, "ffmpeg").is_some();
    let cached_version = yt_dlp_version_cache()
        .read()
        .ok()
        .and_then(|g| g.clone());
    let yt_dlp_version = if cached_version.is_some() {
        cached_version
    } else if let Some(yt_dlp) = resolve_binary_path(app, "yt-dlp") {
        let fetched = new_command(&yt_dlp)
            .args(["--version"])
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(ref ver) = fetched {
            if let Ok(mut g) = yt_dlp_version_cache().write() {
                *g = Some(ver.clone());
            }
        }
        fetched
    } else {
        None
    };
    EngineStatus {
        yt_dlp_version,
        ffmpeg_ready,
    }
}

pub enum CachedThumbStatus {
    Hit(PathBuf),
    Miss,
    NeedsExtract,
}

fn thumbnail_cache_key(media_path: &Path, is_video: bool, size_bytes: u64, created_at: u64) -> String {
    let mut hasher = DefaultHasher::new();
    media_path.to_string_lossy().hash(&mut hasher);
    size_bytes.hash(&mut hasher);
    created_at.hash(&mut hasher);
    let prefix = if is_video { "thumb" } else { "thumb_a2" };
    format!("{prefix}_{:016x}", hasher.finish())
}

pub fn check_cached_thumbnail(
    media_path: &Path,
    cache_dir: &Path,
    is_video: bool,
    size_bytes: u64,
    created_at: u64,
) -> CachedThumbStatus {
    let key = thumbnail_cache_key(media_path, is_video, size_bytes, created_at);
    let jpg_path = cache_dir.join(format!("{key}.jpg"));
    if jpg_path.is_file() {
        if let Ok(meta) = jpg_path.metadata() {
            if meta.len() > 0 {
                return CachedThumbStatus::Hit(jpg_path);
            }
        }
    }
    if cache_dir.join(format!("{key}.miss")).exists() {
        return CachedThumbStatus::Miss;
    }
    CachedThumbStatus::NeedsExtract
}

pub fn extract_or_get_cached_thumbnail(
    ffmpeg: Option<&Path>,
    media_path: &Path,
    cache_dir: &Path,
    is_video: bool,
    size_bytes: u64,
    created_at: u64,
) -> Option<PathBuf> {
    let key = thumbnail_cache_key(media_path, is_video, size_bytes, created_at);
    let jpg_path = cache_dir.join(format!("{key}.jpg"));
    if jpg_path.is_file() {
        if let Ok(meta) = jpg_path.metadata() {
            if meta.len() > 0 {
                return Some(jpg_path);
            }
        }
    }

    let miss_marker = cache_dir.join(format!("{key}.miss"));
    if miss_marker.exists() {
        return None;
    }

    let ffmpeg_bin = ffmpeg?;
    let mut cmd = new_std_command(ffmpeg_bin);
    cmd.arg("-y").arg("-loglevel").arg("error");
    if is_video {
        cmd.args(["-ss", "1"]);
    }
    cmd.arg("-i")
        .arg(media_path)
        .args(["-an", "-frames:v", "1", "-vf", if is_video { "scale='min(480,iw)':-2" } else { "scale='min(1600,iw)':-2" }, "-q:v", if is_video { "5" } else { "2" }])
        .arg(&jpg_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    if let Ok(status) = cmd.status() {
        if status.success() && jpg_path.is_file() {
            if let Ok(meta) = jpg_path.metadata() {
                if meta.len() > 0 {
                    return Some(jpg_path);
                }
            }
        }
    }

    let _ = std::fs::write(miss_marker, b"");
    None
}

/// Builds (and caches) a lightweight video-only still-image MP4 matching an audio track's duration
/// so a muted PiP `<video>` has finite duration and seeking without touching the main audio stream.
pub fn prepare_or_get_cached_audio_pip_video(
    ffmpeg: Option<&Path>,
    media_path: &Path,
    cache_dir: &Path,
    size_bytes: u64,
    created_at: u64,
    duration_secs: Option<f64>,
) -> Option<PathBuf> {
    let valid_duration = duration_secs.filter(|d| d.is_finite() && *d > 0.5);
    let mut hasher = DefaultHasher::new();
    media_path.to_string_lossy().hash(&mut hasher);
    size_bytes.hash(&mut hasher);
    created_at.hash(&mut hasher);
    if let Some(d) = valid_duration {
        d.round().to_bits().hash(&mut hasher);
    }
    let key = format!("pip_v6_{:016x}", hasher.finish());

    let mp4_path = cache_dir.join(format!("{key}.mp4"));
    if mp4_path.is_file() {
        if let Ok(meta) = mp4_path.metadata() {
            if meta.len() > 0 {
                return Some(mp4_path);
            }
        }
    }

    static PIP_KEY_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let key_lock = PIP_KEY_LOCKS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .ok()
        .map(|mut map| {
            map.entry(key.clone())
                .or_insert_with(|| Arc::new(Mutex::new(())))
                .clone()
        });
    let _guard = key_lock.as_ref().and_then(|m| m.lock().ok());
    if mp4_path.is_file() {
        if let Ok(meta) = mp4_path.metadata() {
            if meta.len() > 0 {
                return Some(mp4_path);
            }
        }
    }

    let ffmpeg_bin = ffmpeg?;
    let parent = media_path.parent();
    let stem = media_path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let mut cover_path: Option<PathBuf> = None;
    if let Some(dir) = parent {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let cand = dir.join(format!("{stem}.{ext}"));
            if cand.is_file() {
                cover_path = Some(cand);
                break;
            }
        }
    }
    if cover_path.is_none() {
        cover_path = extract_or_get_cached_thumbnail(
            Some(ffmpeg_bin),
            media_path,
            cache_dir,
            false,
            size_bytes,
            created_at,
        );
    }

    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp_path = cache_dir.join(format!("{key}.{}.{}.tmp.mp4", std::process::id(), nanos));
    let mut cmd = new_std_command(ffmpeg_bin);
    cmd.arg("-y").arg("-loglevel").arg("error");
    if let Some(dur) = valid_duration {
        let dur_str = format!("{dur:.2}");
        if let Some(ref cover) = cover_path {
            cmd.args(["-loop", "1", "-framerate", "1", "-t", &dur_str, "-i"]).arg(cover);
        } else {
            cmd.args(["-f", "lavfi", "-t", &dur_str, "-i", "color=c=#0b0d14:s=360x360:r=1"]);
        }
        cmd.args(["-map", "0:v:0", "-an"]);
    } else {
        if let Some(ref cover) = cover_path {
            cmd.args(["-loop", "1", "-framerate", "1", "-i"]).arg(cover);
        } else {
            cmd.args(["-f", "lavfi", "-i", "color=c=#0b0d14:s=360x360:r=1"]);
        }
        cmd.arg("-i").arg(media_path);
        cmd.args(["-map", "0:v:0", "-an", "-shortest"]);
    }

    cmd.args([
        "-vf", "crop=min(iw\\,ih):min(iw\\,ih),scale=360:360,format=yuv420p",
        "-c:v", "libx264",
        "-profile:v", "main",
        "-level", "3.1",
        "-preset", "ultrafast",
        "-tune", "stillimage",
        "-r", "1",
        "-g", "60",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
    ])
    .arg(&tmp_path)
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());

    if let Ok(status) = cmd.status() {
        if status.success() && tmp_path.is_file() {
            if let Ok(meta) = tmp_path.metadata() {
                if meta.len() > 0 && std::fs::rename(&tmp_path, &mp4_path).is_ok() {
                    return Some(mp4_path);
                }
            }
        }
    }
    let _ = std::fs::remove_file(&tmp_path);
    None
}

/// Validates that a URL uses http:// or https://, does not start with '-', and contains no control chars.
pub fn validate_http_url(url: &str) -> Result<String, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("La URL es requerida.".to_string());
    }
    if trimmed.starts_with('-') || trimmed.chars().any(|c| c.is_control()) {
        return Err("URL inválida.".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err("Solo se permiten enlaces http:// o https://.".to_string());
    };
    if rest.is_empty() || rest.starts_with('/') {
        return Err("URL sin host válido.".to_string());
    }
    Ok(trimmed.to_string())
}

/// Searches absolute directories in system PATH (never CWD) for an executable.
pub fn find_in_system_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        if !dir.is_absolute() {
            continue;
        }
        let candidate = dir.join(exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn binary_path_cache() -> &'static std::sync::RwLock<std::collections::HashMap<String, PathBuf>> {
    static BINARY_PATH_CACHE: OnceLock<std::sync::RwLock<std::collections::HashMap<String, PathBuf>>> = OnceLock::new();
    BINARY_PATH_CACHE.get_or_init(|| std::sync::RwLock::new(std::collections::HashMap::new()))
}

/// Resolves the path to a binary (yt-dlp, ffmpeg) in user app-data, bundled resources, debug bin/, or absolute PATH.
pub fn resolve_binary_path(app: &AppHandle, binary_name: &str) -> Option<PathBuf> {
    if let Ok(guard) = binary_path_cache().read() {
        if let Some(cached) = guard.get(binary_name) {
            if cached.is_file() {
                return Some(cached.clone());
            }
        }
    }

    let resolved = resolve_binary_path_uncached(app, binary_name)?;
    if let Ok(mut guard) = binary_path_cache().write() {
        guard.insert(binary_name.to_string(), resolved.clone());
    }
    Some(resolved)
}

fn resolve_binary_path_uncached(app: &AppHandle, binary_name: &str) -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        format!("{binary_name}.exe")
    } else {
        binary_name.to_string()
    };

    if let Ok(local_data) = app.path().app_local_data_dir() {
        let writable_bin = local_data.join("bin").join(&exe_name);
        if writable_bin.is_file() {
            return Some(writable_bin);
        }
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let candidates = [
            res_dir.join("bin").join(&exe_name),
            res_dir.join("_up_").join("bin").join(&exe_name),
            res_dir.join(&exe_name),
        ];
        for path in candidates {
            if path.is_file() {
                return Some(path);
            }
        }
    }

    #[cfg(debug_assertions)]
    {
        let dev_candidates = [
            PathBuf::from("bin").join(&exe_name),
            PathBuf::from("..").join("bin").join(&exe_name),
        ];
        for path in dev_candidates {
            if let Ok(abs) = std::fs::canonicalize(&path) {
                if abs.is_file() {
                    return Some(abs);
                }
            }
        }
    }

    find_in_system_path(&exe_name)
}

pub fn new_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8:replace");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    cmd
}

pub(crate) fn new_std_command(program: &Path) -> StdCommand {
    let mut cmd = StdCommand::new(program);
    cmd.env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8:replace");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Updates `yt-dlp` inside writable app-local data dir while holding an exclusive lock.
pub async fn update_yt_dlp(app: &AppHandle) -> Result<String, String> {
    let _write_guard = yt_dlp_lock().write().await;

    let current_yt_dlp = resolve_binary_path(app, "yt-dlp")
        .ok_or_else(|| "No se encontró el binario yt-dlp.".to_string())?;

    let exe_name = if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };

    let target_yt_dlp = if let Ok(local_data) = app.path().app_local_data_dir() {
        let bin_dir = local_data.join("bin");
        let dest = bin_dir.join(exe_name);
        if current_yt_dlp != dest {
            if tokio::fs::create_dir_all(&bin_dir).await.is_ok() {
                let _ = tokio::fs::copy(&current_yt_dlp, &dest).await;
            }
        }
        if dest.is_file() {
            dest
        } else {
            current_yt_dlp
        }
    } else {
        current_yt_dlp
    };

    let output = new_command(&target_yt_dlp)
        .args(["-U"])
        .output()
        .await
        .map_err(|e| format!("No se pudo ejecutar yt-dlp -U: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !output.status.success() {
        let msg = if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            format!("yt-dlp -U finalizó con código {:?}", output.status.code())
        };
        return Err(msg);
    }

    if let Ok(mut guard) = binary_path_cache().write() {
        guard.remove("yt-dlp");
    }
    if let Ok(mut guard) = yt_dlp_version_cache().write() {
        *guard = None;
    }

    if stdout.contains("is up to date") {
        Ok("yt-dlp ya está en la última versión.".to_string())
    } else if !stdout.is_empty() {
        let last_line = stdout.lines().last().unwrap_or(&stdout);
        Ok(last_line.to_string())
    } else {
        Ok("yt-dlp actualizado correctamente.".to_string())
    }
}

fn extract_entry_thumbnail(val: &serde_json::Value) -> Option<String> {
    val["thumbnail"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            val["thumbnails"]
                .as_array()
                .and_then(|arr| arr.last())
                .and_then(|t| t["url"].as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
        })
}

pub fn parse_metadata(raw: &serde_json::Value) -> VideoMetadata {
    let is_playlist = raw["_type"].as_str() == Some("playlist") && raw["entries"].is_array();

    if is_playlist {
        let extractor = raw["extractor_key"]
            .as_str()
            .or_else(|| raw["extractor"].as_str())
            .unwrap_or_default()
            .to_lowercase();

        let mut seen_keys = std::collections::HashSet::new();
        let entries: Vec<PlaylistEntry> = raw["entries"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| {
                        if e.is_null() {
                            return None;
                        }
                        let title = e["title"].as_str().unwrap_or_default().trim().to_string();
                        if title.is_empty()
                            || title == "[Deleted video]"
                            || title == "[Private video]"
                        {
                            return None;
                        }
                        let id = e["id"].as_str().unwrap_or_default().to_string();
                        let raw_url = e["url"]
                            .as_str()
                            .or_else(|| e["webpage_url"].as_str())
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string())
                            .or_else(|| {
                                if !id.is_empty() && extractor.contains("youtube") {
                                    Some(format!("https://www.youtube.com/watch?v={id}"))
                                } else {
                                    None
                                }
                            })?;
                        let url = validate_http_url(&raw_url).ok()?;

                        // YouTube Mixes (RD...) return overlapping pages: skip repeated videos
                        let dedupe_key = if id.is_empty() { url.clone() } else { id.clone() };
                        if !seen_keys.insert(dedupe_key) {
                            return None;
                        }

                        Some(PlaylistEntry {
                            id,
                            title,
                            url,
                            duration: e["duration"].as_f64(),
                            thumbnail: extract_entry_thumbnail(e),
                            uploader: e["uploader"]
                                .as_str()
                                .or_else(|| e["channel"].as_str())
                                .map(|s| s.to_string()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        let playlist_thumb = extract_entry_thumbnail(raw)
            .or_else(|| entries.first().and_then(|e| e.thumbnail.clone()))
            .unwrap_or_default();

        return VideoMetadata {
            id: raw["id"].as_str().unwrap_or_default().to_string(),
            title: raw["title"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Playlist")
                .to_string(),
            thumbnail: playlist_thumb,
            duration: entries.iter().filter_map(|e| e.duration).sum(),
            uploader: raw["uploader"]
                .as_str()
                .or_else(|| raw["channel"].as_str())
                .unwrap_or("YouTube")
                .to_string(),
            channel_avatar: None,
            upload_date: None,
            formats: Vec::new(),
            chapters: None,
            available_subtitles: None,
            is_playlist: Some(true),
            entries: Some(entries),
        };
    }

    let formats = parse_formats(raw);
    let chapters = parse_chapters(raw);
    let available_subtitles = parse_available_subtitles(raw);

    let upload_date = raw["upload_date"].as_str().map(|d| {
        if d.len() == 8 && d.bytes().all(|b| b.is_ascii_digit()) {
            format!("{}/{}/{}", &d[6..8], &d[4..6], &d[0..4])
        } else {
            d.to_string()
        }
    });

    let channel_avatar = raw["channel_thumbnail"]
        .as_str()
        .or_else(|| raw["uploader_thumbnail"].as_str())
        .map(|s| s.to_string());

    VideoMetadata {
        id: raw["id"].as_str().unwrap_or_default().to_string(),
        title: raw["title"].as_str().unwrap_or_default().to_string(),
        thumbnail: raw["thumbnail"].as_str().unwrap_or_default().to_string(),
        duration: raw["duration"].as_f64().unwrap_or(0.0),
        uploader: raw["uploader"].as_str().unwrap_or("YouTube").to_string(),
        channel_avatar,
        upload_date,
        formats,
        chapters,
        available_subtitles,
        is_playlist: Some(false),
        entries: None,
    }
}

pub fn parse_available_subtitles(raw: &serde_json::Value) -> Option<Vec<String>> {
    let mut langs = std::collections::BTreeSet::new();
    if let Some(obj) = raw["subtitles"].as_object() {
        for key in obj.keys() {
            let k = key.trim();
            if k.is_empty() || k.eq_ignore_ascii_case("live_chat") {
                continue;
            }
            langs.insert(k.to_string());
        }
    }

    if let Some(obj) = raw["automatic_captions"].as_object() {
        let valid_auto: Vec<String> = obj
            .keys()
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty() && !k.eq_ignore_ascii_case("live_chat"))
            .collect();
        let orig_auto: Vec<String> = valid_auto
            .iter()
            .filter(|k| k.to_ascii_lowercase().ends_with("-orig"))
            .cloned()
            .collect();
        if !orig_auto.is_empty() {
            langs.extend(orig_auto);
        } else if let Some(video_lang) = raw["language"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(found) = valid_auto.iter().find(|k| k.eq_ignore_ascii_case(video_lang)) {
                langs.insert(found.clone());
            }
        } else if valid_auto.len() <= 5 {
            langs.extend(valid_auto);
        }
    }

    if langs.is_empty() {
        return None;
    }

    let priority = ["es", "en", "pt", "fr", "de", "ja", "ko"];
    let mut ordered = Vec::new();
    for p in priority {
        if langs.remove(p) {
            ordered.push(p.to_string());
        }
    }
    ordered.extend(langs);
    ordered.truncate(50);
    Some(ordered)
}

pub fn validate_subtitle_lang(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("off")
        || trimmed.eq_ignore_ascii_case("none")
    {
        return None;
    }
    if trimmed.eq_ignore_ascii_case("all") {
        return Some("all".to_string());
    }
    static SUB_RE: OnceLock<Regex> = OnceLock::new();
    let re = SUB_RE.get_or_init(|| {
        Regex::new(r"^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9_]{2,24}){0,3}$")
            .expect("valid subtitle lang regex")
    });
    let mut parts: Vec<String> = Vec::new();
    let mut seen = HashSet::new();
    for seg in trimmed.split(',') {
        let s = seg.trim();
        if s.is_empty() {
            continue;
        }
        if !re.is_match(s) {
            return None;
        }
        if seen.insert(s.to_ascii_lowercase()) {
            parts.push(s.to_string());
            if parts.len() >= 200 {
                break;
            }
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(","))
    }
}

pub fn parse_chapters(raw: &serde_json::Value) -> Option<Vec<VideoChapter>> {
    let arr = raw["chapters"].as_array()?;
    let list: Vec<VideoChapter> = arr
        .iter()
        .filter_map(|c| {
            let start_time = c["start_time"].as_f64()?;
            let end_time = c["end_time"].as_f64()?;
            if !start_time.is_finite() || !end_time.is_finite() || end_time <= start_time {
                return None;
            }
            let title = c["title"]
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Chapter".to_string());
            Some(VideoChapter {
                title,
                start_time,
                end_time,
            })
        })
        .collect();
    if list.is_empty() { None } else { Some(list) }
}

fn format_trim_seconds(val: f64) -> String {
    let rounded = (val * 1000.0).round() / 1000.0;
    if (rounded.fract()).abs() < 1e-6 {
        format!("{}", rounded as u64)
    } else {
        let s = format!("{rounded:.3}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

pub fn format_download_section(start: f64, end: f64) -> Option<String> {
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
        return None;
    }
    Some(format!(
        "*{}-{}",
        format_trim_seconds(start),
        format_trim_seconds(end)
    ))
}

pub fn should_apply_sponsorblock(clip_section: Option<&str>) -> bool {
    clip_section.is_none()
}

/// Validates a SponsorBlock preset against a strict allowlist.
pub fn validate_sponsorblock_mode(mode: &str) -> Option<&'static str> {
    match mode.trim().to_ascii_lowercase().as_str() {
        "sponsor" => Some("sponsor"),
        "music" => Some("sponsor,music_offtopic"),
        "all" => Some("sponsor,selfpromo,interaction,intro,outro,music_offtopic"),
        _ => None,
    }
}

/// Enables Node.js as a `yt-dlp` JS runtime when `node` is installed in PATH.
pub fn append_js_runtime_args(args: &mut Vec<String>) {
    static NODE_BIN_CACHE: OnceLock<Option<PathBuf>> = OnceLock::new();
    let node_opt = NODE_BIN_CACHE.get_or_init(|| {
        let exe = if cfg!(target_os = "windows") { "node.exe" } else { "node" };
        find_in_system_path(exe)
    });
    if let Some(node_path) = node_opt {
        args.push("--js-runtimes".into());
        args.push(format!("node:{}", node_path.to_string_lossy()));
    }
}

/// Validates a Netscape `cookies.txt` file path for `--cookies`.
pub fn validate_cookies_file(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.chars().any(|c| c.is_control())
    {
        return None;
    }
    let path = Path::new(trimmed);
    let is_txt = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("txt"))
        .unwrap_or(false);
    if is_txt && path.is_file() {
        Some(trimmed.to_string())
    } else {
        None
    }
}

/// Uses explicit `cookies_file` when provided, otherwise falls back to the app's unified
/// `site_cookies.txt` jar when it contains cookies for `target_url` (or no browser is selected).
/// Returns `(Option<cookies_file_path>, used_site_jar)`.
fn resolve_effective_cookies_file(
    app: &AppHandle,
    target_url: &str,
    explicit_cookies_file: Option<&str>,
    cookies_browser: Option<&str>,
) -> (Option<String>, bool) {
    if let Some(explicit) = explicit_cookies_file.and_then(validate_cookies_file) {
        return (Some(explicit), false);
    }
    let Some(jar_path) = crate::infrastructure::cookies::site_cookies_path(app) else {
        return (None, false);
    };
    if let Ok(raw) = std::fs::read_to_string(&jar_path) {
        if crate::infrastructure::cookies::needs_cookie_jar_heal(&raw) {
            let parsed = crate::infrastructure::cookies::parse_netscape_cookies(&raw);
            let _ = std::fs::write(
                &jar_path,
                crate::infrastructure::cookies::format_netscape_cookies(&parsed),
            );
        }
    }
    let jar_str = jar_path.to_string_lossy().to_string();
    let Some(valid_jar) = validate_cookies_file(&jar_str) else {
        return (None, false);
    };
    let has_domain = crate::infrastructure::cookies::site_jar_has_domain(&jar_path, target_url);
    let no_browser = cookies_browser.and_then(validate_cookies_browser).is_none();
    if has_domain || no_browser {
        (Some(valid_jar), true)
    } else {
        (None, false)
    }
}

fn is_transient_tiktok_auth_error(url: &str, stderr: &str) -> bool {
    let low_url = url.to_ascii_lowercase();
    if !low_url.contains("tiktok.com") && !low_url.contains("tiktokv.com") {
        return false;
    }
    let low = stderr.to_ascii_lowercase();
    low.contains("403")
        || low.contains("log in")
        || low.contains("login")
        || low.contains("cookies")
        || low.contains("restricted")
        || low.contains("not be comfortable")
        || low.contains("unable to extract")
}

/// Appends browser User-Agent (and `--impersonate chrome` when requested) for non-YouTube
/// URLs authenticated via the in-app WebView cookie jar, so anti-bot/WAF cookies (e.g. TikTok)
/// match the client signature that created them.
pub fn append_site_cookie_client_args(
    args: &mut Vec<String>,
    target_url: &str,
    used_site_jar: bool,
    include_impersonate: bool,
) {
    if !used_site_jar {
        return;
    }
    let Ok(parsed) = reqwest::Url::parse(target_url.trim()) else {
        return;
    };
    let Some(host) = parsed.host_str() else {
        return;
    };
    if crate::infrastructure::cookies::normalize_root_domain(host) == "youtube.com" {
        return;
    }
    if include_impersonate {
        args.push("--impersonate".into());
        args.push("chrome".into());
    } else {
        args.push("--user-agent".into());
        args.push(crate::application::playlist_import::BROWSER_USER_AGENT.into());
    }
}

/// Appends `--cookies <file>` (preferred) or `--cookies-from-browser <browser>` when valid.
/// Returns `true` if any cookie argument was added.
pub fn append_cookie_args(
    args: &mut Vec<String>,
    cookies_file: Option<&str>,
    cookies_browser: Option<&str>,
) -> bool {
    if let Some(file) = cookies_file.and_then(validate_cookies_file) {
        args.push("--cookies".into());
        args.push(file);
        return true;
    }
    if let Some(browser) = cookies_browser.and_then(validate_cookies_browser) {
        args.push("--cookies-from-browser".into());
        args.push(browser.into());
        return true;
    }
    false
}

/// Validates a browser name for `--cookies-from-browser` against a strict allowlist.
pub fn validate_cookies_browser(browser: &str) -> Option<&'static str> {
    match browser.trim().to_ascii_lowercase().as_str() {
        "chrome" => Some("chrome"),
        "edge" => Some("edge"),
        "firefox" => Some("firefox"),
        "brave" => Some("brave"),
        "opera" => Some("opera"),
        _ => None,
    }
}

/// Returns `true` when `yt-dlp` stderr indicates Chromium/Windows locked or failed to decrypt the cookie DB.
pub fn is_cookie_db_lock_error(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    (lower.contains("could not copy") && lower.contains("cookie database"))
        || lower.contains("failed to decrypt")
        || lower.contains("dpapi")
        || (lower.contains("cookie") && lower.contains("database") && lower.contains("lock"))
}

/// Returns a copy of `args` without `--cookies-from-browser` and its browser value.
pub fn strip_cookies_args(args: &[String]) -> Vec<String> {
    let mut cleaned = Vec::with_capacity(args.len());
    let mut skip_next = false;
    for arg in args {
        if skip_next {
            skip_next = false;
            continue;
        }
        if arg == "--cookies-from-browser" {
            skip_next = true;
            continue;
        }
        cleaned.push(arg.clone());
    }
    cleaned
}

fn dedupe_error_lines(raw: &str) -> String {
    let mut seen = HashSet::new();
    let mut lines = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed) {
            lines.push(trimmed);
        }
    }
    lines.join("\n")
}

/// Deduplicates repeated `yt-dlp` error lines and returns a single concise user-facing message.
pub fn enrich_yt_dlp_error(raw: &str) -> String {
    let deduped = dedupe_error_lines(raw);
    if deduped.is_empty() {
        return String::new();
    }
    if is_cookie_db_lock_error(&deduped) {
        return "Browser cookie database is locked or encrypted. Close the browser, use Firefox, or select a cookies.txt file.".to_string();
    }
    let lower = deduped.to_ascii_lowercase();
    if lower.contains("timed out") || lower.contains("connect timeout") {
        return "Connection timed out. Check the URL or your internet connection.".to_string();
    }
    if lower.contains("getaddrinfo failed")
        || lower.contains("failed to resolve")
        || lower.contains("name or service not known")
    {
        return "Could not reach this website. Check that the URL is valid.".to_string();
    }
    if lower.contains("[ssl:") || lower.contains("ssl:") || lower.contains("unexpected_eof") {
        return "Secure connection (SSL) failed. Check that the URL is valid.".to_string();
    }
    if lower.contains("playlists that require authentication") || lower.contains("skip=authcheck") {
        return "Could not load playlist. Check that the URL is valid or your cookies are active.".to_string();
    }
    if lower.contains("sign in to confirm") || lower.contains("private video") || lower.contains("members-only") {
        return "This content requires sign-in or valid cookies.".to_string();
    }
    if lower.contains("video unavailable") {
        return "Video unavailable.".to_string();
    }
    if lower.contains("http error 404") || lower.contains("404: not found") {
        return "Page not found (404). Check that the URL is valid.".to_string();
    }
    if lower.contains("http error 403") || lower.contains("403: forbidden") {
        return "Access denied (403).".to_string();
    }
    if lower.contains("unsupported url") {
        return "This URL is not supported.".to_string();
    }
    if lower.contains("unable to download webpage") {
        return "Could not access this URL. Check that the link is valid.".to_string();
    }

    let first_line = deduped.lines().next().unwrap_or(&deduped).trim();
    let without_prefix = if let Some(rest) = first_line.strip_prefix("ERROR:") {
        let rest = rest.trim();
        if let Some(after_bracket) = rest.strip_prefix('[') {
            if let Some(close_idx) = after_bracket.find("]:") {
                after_bracket[close_idx + 2..].trim()
            } else if let Some(close_idx) = after_bracket.find(']') {
                let after = after_bracket[close_idx + 1..].trim();
                after.split_once(": ").map(|(_, msg)| msg.trim()).unwrap_or(after)
            } else {
                rest
            }
        } else {
            rest
        }
    } else {
        first_line
    };

    let clean = without_prefix
        .split(" (caused by ")
        .next()
        .unwrap_or(without_prefix)
        .split("; please report")
        .next()
        .unwrap_or(without_prefix)
        .trim();

    if clean.chars().count() > 140 {
        let truncated: String = clean.chars().take(137).collect();
        format!("{truncated}...")
    } else {
        clean.to_string()
    }
}

/// Tests whether the configured `cookies_file` or `cookies_browser` can be read by `yt-dlp`.
pub async fn test_cookies_with_binary(
    yt_dlp: &Path,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> CookieTestResult {
    let raw_file = cookies_file.map(str::trim).filter(|s| !s.is_empty());
    let (source, cookie_args) = if let Some(file_input) = raw_file {
        let Some(valid_file) = validate_cookies_file(file_input) else {
            return CookieTestResult {
                ok: false,
                source: "file".to_string(),
                message: "Invalid or missing .txt cookies file.".to_string(),
            };
        };
        ("file".to_string(), vec!["--cookies".to_string(), valid_file])
    } else if let Some(browser) = cookies_browser.and_then(validate_cookies_browser) {
        (
            browser.to_string(),
            vec!["--cookies-from-browser".to_string(), browser.to_string()],
        )
    } else {
        return CookieTestResult {
            ok: false,
            source: "none".to_string(),
            message: "No browser or cookies.txt configured.".to_string(),
        };
    };

    let mut args = vec![
        "--simulate".to_string(),
        "--skip-download".to_string(),
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
    ];
    args.extend(cookie_args);
    append_js_runtime_args(&mut args);
    args.push("--".to_string());
    args.push("https://www.youtube.com/watch?v=jNQXAC9IVRw".to_string());

    let output = match new_command(yt_dlp).args(&args).output().await {
        Ok(out) => out,
        Err(e) => {
            return CookieTestResult {
                ok: false,
                source,
                message: format!("Failed to run yt-dlp: {e}"),
            };
        }
    };

    if output.status.success() {
        CookieTestResult {
            ok: true,
            source,
            message: String::new(),
        }
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let raw = if !stderr.trim().is_empty() {
            stderr.as_ref()
        } else {
            stdout.as_ref()
        };
        let enriched = enrich_yt_dlp_error(raw);
        CookieTestResult {
            ok: false,
            source,
            message: if enriched.is_empty() {
                format!("yt-dlp exited with code {:?}", output.status.code())
            } else {
                enriched
            },
        }
    }
}

/// Tests configured cookies via `yt-dlp` using the app-managed binary.
pub async fn test_cookies(
    app: &AppHandle,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> CookieTestResult {
    let _read_guard = yt_dlp_lock().read().await;
    let Some(yt_dlp) = resolve_binary_path(app, "yt-dlp") else {
        return CookieTestResult {
            ok: false,
            source: "none".to_string(),
            message: "yt-dlp binary not found.".to_string(),
        };
    };
    test_cookies_with_binary(&yt_dlp, cookies_browser, cookies_file).await
}

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

static BROWSER_SITES_CACHE: OnceLock<
    std::sync::Mutex<Option<(String, std::time::Instant, Vec<crate::infrastructure::cookies::ConnectedSite>)>>,
> = OnceLock::new();
static BROWSER_PROBE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub async fn detect_browser_connected_sites(
    app: &AppHandle,
    cookies_browser: &str,
) -> Vec<crate::infrastructure::cookies::ConnectedSite> {
    let Some(browser) = validate_cookies_browser(cookies_browser) else {
        return Vec::new();
    };

    let cache = BROWSER_SITES_CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((cached_browser, cached_at, sites)) = guard.as_ref() {
            if cached_browser == browser
                && cached_at.elapsed() < std::time::Duration::from_secs(60)
            {
                return sites.clone();
            }
        }
    }

    let _read_guard = yt_dlp_lock().read().await;
    let Some(yt_dlp) = resolve_binary_path(app, "yt-dlp") else {
        return Vec::new();
    };

    let seq = BROWSER_PROBE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_path = std::env::temp_dir().join(format!(
        "dp_browser_probe_{}_{}.txt",
        std::process::id(),
        seq
    ));
    let _guard = TempFileGuard(tmp_path.clone());
    let tmp_str = tmp_path.to_string_lossy().to_string();

    let mut cmd = new_command(&yt_dlp);
    cmd.args([
        "--cookies-from-browser",
        browser,
        "--cookies",
        &tmp_str,
        "--skip-download",
        "--no-warnings",
        "--",
        "https://invalid.invalid/",
    ]);

    let _ = tokio::time::timeout(std::time::Duration::from_secs(8), cmd.output()).await;
    let Ok(raw) = std::fs::read_to_string(&tmp_path) else {
        return Vec::new();
    };

    let mut chars = browser.chars();
    let browser_label = match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => browser.to_string(),
    };
    let detected =
        crate::infrastructure::cookies::list_authenticated_browser_sites(&raw, &browser_label);

    if let Ok(mut guard) = cache.lock() {
        *guard = Some((
            browser.to_string(),
            std::time::Instant::now(),
            detected.clone(),
        ));
    }

    detected
}

/// Fetches video or playlist metadata using `yt-dlp --dump-single-json`.
pub async fn fetch_info(
    app: &AppHandle,
    url: &str,
    no_playlist: bool,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> Result<VideoMetadata, String> {
    let clean_url = validate_http_url(url)?;
    let _read_guard = yt_dlp_lock().read().await;
    let yt_dlp = resolve_binary_path(app, "yt-dlp")
        .ok_or_else(|| "No se encontró el binario yt-dlp.".to_string())?;
    let playlist_flag = if no_playlist {
        "--no-playlist"
    } else {
        "--flat-playlist"
    };
    let mut args = vec![
        "--dump-single-json".to_string(),
        "--no-warnings".to_string(),
        playlist_flag.to_string(),
    ];
    let (effective_cookies_file, used_site_jar) =
        resolve_effective_cookies_file(app, &clean_url, cookies_file, cookies_browser);
    let has_browser_cookies =
        effective_cookies_file.is_none()
            && cookies_browser.and_then(validate_cookies_browser).is_some();
    append_cookie_args(
        &mut args,
        effective_cookies_file.as_deref(),
        cookies_browser,
    );
    append_site_cookie_client_args(&mut args, &clean_url, used_site_jar, true);
    append_js_runtime_args(&mut args);
    args.push("--".to_string());
    args.push(clean_url.clone());

    let mut output = new_command(&yt_dlp)
        .args(&args)
        .output()
        .await
        .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;

    if !output.status.success() && used_site_jar {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.to_ascii_lowercase().contains("impersonate") {
            let mut no_imp_args: Vec<String> = Vec::with_capacity(args.len());
            let mut skip_next = false;
            for a in &args {
                if skip_next {
                    skip_next = false;
                    continue;
                }
                if a == "--impersonate" {
                    skip_next = true;
                    continue;
                }
                no_imp_args.push(a.clone());
            }
            output = new_command(&yt_dlp)
                .args(&no_imp_args)
                .output()
                .await
                .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;
        }
    }

    if !output.status.success() && has_browser_cookies {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if is_cookie_db_lock_error(&stderr) {
            let fallback_args = strip_cookies_args(&args);
            output = new_command(&yt_dlp)
                .args(&fallback_args)
                .output()
                .await
                .map_err(|e| format!("No se pudo ejecutar yt-dlp: {e}"))?;
        }
    }

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let msg = if !stderr.trim().is_empty() {
            enrich_yt_dlp_error(&stderr)
        } else if !stdout.trim().is_empty() {
            enrich_yt_dlp_error(&stdout)
        } else {
            format!("yt-dlp finalizó con código {:?}", output.status.code())
        };
        return Err(msg);
    }

    let raw: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Error al procesar metadatos del video: {e}"))?;

    Ok(parse_metadata(&raw))
}

pub fn parse_formats(raw: &serde_json::Value) -> Vec<VideoFormat> {
    raw["formats"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|f| {
                    let ext = f["ext"].as_str().unwrap_or_default().to_string();
                    let vcodec = f["vcodec"].as_str().unwrap_or("none");
                    let acodec = f["acodec"].as_str().unwrap_or("none");
                    let resolution = f["resolution"]
                        .as_str()
                        .map(|s| s.to_string())
                        .or_else(|| f["height"].as_u64().map(|h| format!("{h}p")))
                        .unwrap_or_else(|| "audio".to_string());

                    VideoFormat {
                        format_id: f["format_id"].as_str().unwrap_or_default().to_string(),
                        resolution,
                        has_video: vcodec != "none" && vcodec != "images" && ext != "mhtml",
                        has_audio: acodec != "none",
                        ext,
                        filesize_approx: f["filesize"]
                            .as_u64()
                            .or_else(|| f["filesize_approx"].as_u64()),
                        width: f["width"].as_u64(),
                        height: f["height"].as_u64(),
                        fps: f["fps"].as_f64(),
                        format_note: f["format_note"].as_str().map(|s| s.to_string()),
                    }
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn build_format_filter(quality: &str, _codec: &str) -> String {
    if quality == "best" {
        return "bestvideo+bestaudio/best".to_string();
    }

    let h: u32 = quality.parse().unwrap_or(720);
    format!(
        "bestvideo[height={h}]+bestaudio/bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
    )
}

pub fn build_format_sort(codec: &str) -> Option<&'static str> {
    match codec {
        "H264" => Some("res,fps,vcodec:h264"),
        "VP9" => Some("res,fps,vcodec:vp9"),
        "AV1" => Some("res,fps,vcodec:av01"),
        _ => None,
    }
}

pub fn normalize_speed_limit(limit: &str) -> String {
    let trimmed = limit.trim();
    let lower = trimmed.to_lowercase();
    if lower.ends_with("mb") {
        format!("{}M", trimmed[..trimmed.len() - 2].trim())
    } else if lower.ends_with("kb") {
        format!("{}K", trimmed[..trimmed.len() - 2].trim())
    } else {
        trimmed.to_string()
    }
}

pub fn validate_speed_limit(limit: &str) -> Option<String> {
    let trimmed = limit.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("unlimited") {
        return None;
    }
    let normalized = normalize_speed_limit(trimmed);
    static RATE_RE: OnceLock<Regex> = OnceLock::new();
    let re = RATE_RE.get_or_init(|| Regex::new(r"^(?i)\d+(?:\.\d+)?[KMG]?$").expect("valid rate regex"));
    if re.is_match(&normalized) {
        Some(normalized)
    } else {
        None
    }
}

pub const PROGRESS_TEMPLATE: &str =
    "download:DOWNPLAY_PROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s";

pub const META_PRINT_TEMPLATE: &str =
    "before_dl:DOWNPLAY_META:%(categories)j|%(track)s|%(artist)s|%(genre)s|%(channel)s|%(duration)s|%(title)s";

fn is_meaningful_meta_field(raw: &str) -> bool {
    let trimmed = raw.trim();
    !trimmed.is_empty()
        && !trimmed.eq_ignore_ascii_case("na")
        && !trimmed.eq_ignore_ascii_case("none")
        && !trimmed.eq_ignore_ascii_case("null")
}

#[derive(Debug, Clone, PartialEq)]
pub struct ParsedTrackMeta {
    pub is_music: bool,
    pub track: String,
    pub artist: String,
    pub duration_secs: Option<f64>,
}

/// Parses `DOWNPLAY_META:<categories_json>|<track>|<artist>|<genre>|<channel>[|<duration>|<title>]`.
pub fn parse_track_meta_line(line: &str) -> Option<ParsedTrackMeta> {
    let idx = line.find("DOWNPLAY_META:")?;
    let payload = &line[idx + "DOWNPLAY_META:".len()..];
    let parts: Vec<&str> = payload.splitn(7, '|').collect();
    if parts.is_empty() {
        return None;
    }

    let track_raw = parts.get(1).copied().unwrap_or("").trim();
    let artist_raw = parts.get(2).copied().unwrap_or("").trim();
    let genre = parts.get(3).copied().unwrap_or("");
    let channel = parts.get(4).copied().unwrap_or("").trim();
    let duration_secs = parts.get(5).copied().and_then(parse_opt_f64);
    let title_raw = parts.get(6).copied().unwrap_or("").trim();

    let resolved_track = if is_meaningful_meta_field(track_raw) {
        track_raw.to_string()
    } else if is_meaningful_meta_field(title_raw) {
        title_raw.to_string()
    } else {
        String::new()
    };

    let resolved_artist = if is_meaningful_meta_field(artist_raw) {
        artist_raw.to_string()
    } else if is_meaningful_meta_field(channel) {
        channel.trim_end_matches(" - Topic").trim().to_string()
    } else if resolved_track.contains(" - ") {
        let (_t, a) = crate::lyrics::infer_track_artist_from_stem(&resolved_track);
        a
    } else {
        String::new()
    };

    let mut is_music = false;
    let categories_raw = parts[0].trim();
    if let Ok(serde_json::Value::Array(cats)) = serde_json::from_str::<serde_json::Value>(categories_raw) {
        if cats.iter().any(|c| {
            c.as_str()
                .map(|s| s.trim().eq_ignore_ascii_case("music"))
                .unwrap_or(false)
        }) {
            is_music = true;
        }
    }

    if !is_music
        && (is_meaningful_meta_field(track_raw)
            || is_meaningful_meta_field(artist_raw)
            || is_meaningful_meta_field(genre))
    {
        is_music = true;
    }

    if !is_music {
        let channel_lower = channel.to_ascii_lowercase();
        if channel.ends_with(" - Topic") || channel_lower.ends_with("vevo") {
            is_music = true;
        }
    }

    Some(ParsedTrackMeta {
        is_music,
        track: resolved_track,
        artist: resolved_artist,
        duration_secs,
    })
}

#[derive(Debug, PartialEq)]
pub struct ParsedProgress {
    pub progress: f64,
    pub speed: String,
    pub eta: String,
    pub downloaded_bytes: Option<u64>,
    pub total_bytes: Option<u64>,
    pub speed_bytes: Option<f64>,
}

fn parse_opt_u64(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("na") || trimmed.eq_ignore_ascii_case("none") {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

fn parse_opt_f64(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("na") || trimmed.eq_ignore_ascii_case("none") {
        return None;
    }
    let val = trimmed.parse::<f64>().ok()?;
    if val.is_finite() && val > 0.0 { Some(val) } else { None }
}

fn format_speed_bps(bps: f64) -> String {
    if bps >= 1_000_000_000.0 {
        format!("{:.2} GB/s", bps / 1_000_000_000.0)
    } else if bps >= 1_000_000.0 {
        format!("{:.1} MB/s", bps / 1_000_000.0)
    } else if bps >= 1_000.0 {
        format!("{:.0} KB/s", bps / 1_000.0)
    } else {
        format!("{bps:.0} B/s")
    }
}

fn format_eta_secs(secs: u64) -> String {
    let hrs = secs / 3600;
    let mins = (secs % 3600) / 60;
    let rem = secs % 60;
    if hrs > 0 {
        format!("{hrs}:{mins:02}:{rem:02}")
    } else {
        format!("{mins:02}:{rem:02}")
    }
}

fn progress_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"\[download\]\s+([\d.]+)%\s+of\s+~?[\d.]+\w+\s+at\s+([\d.]+\w+/s)\s+ETA\s+([\d:]+)",
        )
        .expect("valid progress regex")
    })
}

pub fn parse_progress_line(line: &str) -> Option<ParsedProgress> {
    if let Some(rest) = line.strip_prefix("DOWNPLAY_PROGRESS|") {
        let parts: Vec<&str> = rest.split('|').collect();
        if parts.len() >= 6 {
            let downloaded_bytes = parse_opt_u64(parts[0]);
            let total_bytes = parse_opt_u64(parts[1]).or_else(|| parse_opt_u64(parts[2]));
            let speed_bytes = parse_opt_f64(parts[3]);
            let eta_secs = parse_opt_u64(parts[4]);

            let progress = match (downloaded_bytes, total_bytes) {
                (Some(d), Some(t)) if t > 0 => ((d as f64 / t as f64) * 100.0).clamp(0.0, 100.0),
                _ => parts[5]
                    .trim()
                    .trim_end_matches('%')
                    .trim()
                    .parse::<f64>()
                    .unwrap_or(0.0)
                    .clamp(0.0, 100.0),
            };

            let speed = speed_bytes.map(format_speed_bps).unwrap_or_default();
            let eta = eta_secs.map(format_eta_secs).unwrap_or_default();

            return Some(ParsedProgress {
                progress,
                speed,
                eta,
                downloaded_bytes,
                total_bytes,
                speed_bytes,
            });
        }
    }

    if let Some(caps) = progress_regex().captures(line) {
        if let Ok(progress) = caps[1].parse::<f64>() {
            return Some(ParsedProgress {
                progress: progress.clamp(0.0, 100.0),
                speed: caps[2].to_string(),
                eta: caps[3].to_string(),
                downloaded_bytes: None,
                total_bytes: None,
                speed_bytes: None,
            });
        }
    }

    None
}

fn parse_final_filepath_line(line: &str) -> Option<String> {
    let rest = line.strip_prefix("DOWNPLAY_FILEPATH:")?;
    let trimmed = rest.trim().trim_matches('"');
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn parse_destination_path(line: &str) -> Option<String> {
    let prefixes = [
        "[download] Destination: ",
        "[Merger] Merging formats into ",
        "[ExtractAudio] Destination: ",
    ];
    for prefix in prefixes {
        if let Some(rest) = line.strip_prefix(prefix) {
            return Some(rest.trim().trim_matches('"').to_string());
        }
    }
    if let Some(rest) = line.strip_prefix("[download] ") {
        if let Some(path_part) = rest.strip_suffix(" has already been downloaded") {
            return Some(path_part.trim().trim_matches('"').to_string());
        }
    }
    None
}

pub fn is_temp_media_file(file_name: &str) -> bool {
    let lower = file_name.to_ascii_lowercase();
    lower.starts_with('.')
        || lower.contains(".temp.")
        || lower.contains(".lyrics_tmp.")
        || lower.ends_with(".part")
        || lower.ends_with(".ytdl")
}

fn cleanup_stale_temp_artifacts(dest_path: &str) {
    if dest_path.is_empty() {
        return;
    }
    let _ = std::fs::remove_file(format!("{dest_path}.part"));
    let _ = std::fs::remove_file(format!("{dest_path}.ytdl"));
    let p = Path::new(dest_path);
    if let (Some(parent), Some(stem)) = (p.parent(), p.file_stem().and_then(|s| s.to_str())) {
        for ext in ["mp3", "mp4", "m4a", "webm", "mkv"] {
            let temp_file = parent.join(format!("{stem}.temp.{ext}"));
            if temp_file.is_file() {
                let _ = std::fs::remove_file(temp_file);
            }
        }
    }
}

fn find_newest_media_file(output_dir: &str, is_audio: bool) -> Option<String> {
    let entries = std::fs::read_dir(output_dir).ok()?;
    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let file_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        if is_temp_media_file(file_name) {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();
        let allowed = if is_audio {
            matches!(ext.as_str(), "mp3" | "m4a" | "wav" | "flac")
        } else {
            matches!(ext.as_str(), "mp4" | "mkv" | "webm" | "avi")
        };
        if !allowed {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if let Ok(mtime) = meta.modified() {
                if best.as_ref().map_or(true, |(b_time, _)| mtime > *b_time) {
                    best = Some((mtime, path));
                }
            }
        }
    }

    best.map(|(_, p)| p.to_string_lossy().to_string())
}

fn resolve_unique_output_template(
    yt_dlp: &Path,
    template: &str,
    url: &str,
    is_audio: bool,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> String {
    let mut probe_args: Vec<String> = vec![
        "--no-warnings".into(),
        "--no-playlist".into(),
        "--windows-filenames".into(),
        "--trim-filenames".into(),
        "150".into(),
        "--get-filename".into(),
        "-o".into(),
        template.into(),
    ];
    append_cookie_args(&mut probe_args, cookies_file, cookies_browser);
    let used_site_jar = cookies_file
        .map(|p| p.ends_with("site_cookies.txt"))
        .unwrap_or(false);
    append_site_cookie_client_args(&mut probe_args, url, used_site_jar, false);
    append_js_runtime_args(&mut probe_args);
    if is_audio {
        probe_args.extend(["-x".into(), "--audio-format".into(), "mp3".into()]);
    }
    probe_args.extend(["--".into(), url.into()]);

    let Ok(out) = new_std_command(yt_dlp)
        .args(&probe_args)
        .stdin(Stdio::null())
        .output()
    else {
        return template.to_string();
    };

    if !out.status.success() {
        return template.to_string();
    }

    let raw_path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw_path.is_empty() {
        return template.to_string();
    }

    let candidate = PathBuf::from(&raw_path);
    let check_path = if is_audio {
        candidate.with_extension("mp3")
    } else {
        candidate.with_extension("mp4")
    };

    if !check_path.exists() && !candidate.exists() {
        cleanup_stale_temp_artifacts(&check_path.to_string_lossy());
        return template.to_string();
    }

    let parent = candidate.parent().unwrap_or_else(|| Path::new("."));
    let stem = candidate
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");

    for n in 1..=999 {
        let numbered_mp4 = parent.join(format!("{stem} ({n}).mp4"));
        let numbered_mp3 = parent.join(format!("{stem} ({n}).mp3"));
        if !numbered_mp4.exists() && !numbered_mp3.exists() {
            return parent
                .join(format!("{stem} ({n}).%(ext)s"))
                .to_string_lossy()
                .to_string();
        }
    }

    template.to_string()
}

/// Spawns `yt-dlp` in the background and streams progress/completion/error events to the frontend.
pub fn start_download(app: AppHandle, options: DownloadOptions) {
    if let Ok(mut paused) = paused_tasks().lock() {
        paused.remove(&options.task_id);
    }
    if let Ok(mut cancelled) = cancelled_tasks().lock() {
        cancelled.remove(&options.task_id);
    }
    tauri::async_runtime::spawn(async move {
        let clean_url = match validate_http_url(&options.url) {
            Ok(u) => u,
            Err(err) => {
                let _ = app.emit(
                    "download-error",
                    DownloadErrorPayload {
                        task_id: options.task_id,
                        error: err,
                    },
                );
                return;
            }
        };

        let read_guard = yt_dlp_lock().clone().read_owned().await;

        let Some(yt_dlp) = resolve_binary_path(&app, "yt-dlp") else {
            let _ = app.emit(
                "download-error",
                DownloadErrorPayload {
                    task_id: options.task_id,
                    error: "No se encontró el binario yt-dlp.".to_string(),
                },
            );
            return;
        };
        let ffmpeg = resolve_binary_path(&app, "ffmpeg");

        let raw_output_dir = if options.output_dir.trim().is_empty() {
            app.path()
                .download_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| ".".to_string())
        } else {
            options.output_dir.clone()
        };

        if let Err(err) = crate::media_protocol::ensure_and_register_root(Path::new(&raw_output_dir)) {
            let _ = app.emit(
                "download-error",
                DownloadErrorPayload {
                    task_id: options.task_id,
                    error: err,
                },
            );
            return;
        }
        let output_dir = raw_output_dir;

        let valid_cookies_browser = options
            .cookies_browser
            .as_deref()
            .and_then(validate_cookies_browser);
        let (valid_cookies_file, used_site_jar) = resolve_effective_cookies_file(
            &app,
            &clean_url,
            options.cookies_file.as_deref(),
            valid_cookies_browser,
        );

        let custom_stem = options.custom_title.as_deref().and_then(sanitize_filename);
        let is_audio = options.format == "audio";
        let playlist_index = options.playlist_index;

        let escape_tpl = |s: &str| s.replace('%', "%%");
        let escaped_dir = escape_tpl(&output_dir);
        let parent = Path::new(&output_dir);
        let ext = if is_audio { "mp3" } else { "mp4" };

        let pick_free_stem_template = |stem: &str, prefer_raw_title: bool| -> String {
            let initial = parent.join(format!("{stem}.{ext}"));
            let escaped_stem = escape_tpl(stem);
            if !initial.exists() {
                let name = if prefer_raw_title {
                    "%(title)s.%(ext)s".to_string()
                } else {
                    format!("{escaped_stem}.%(ext)s")
                };
                return Path::new(&escaped_dir).join(name).to_string_lossy().to_string();
            }
            for n in 1..=999 {
                let cand_mp4 = parent.join(format!("{stem} ({n}).mp4"));
                let cand_mp3 = parent.join(format!("{stem} ({n}).mp3"));
                if !cand_mp4.exists() && !cand_mp3.exists() {
                    return Path::new(&escaped_dir)
                        .join(format!("{escaped_stem} ({n}).%(ext)s"))
                        .to_string_lossy()
                        .to_string();
                }
            }
            Path::new(&escaped_dir)
                .join(format!("{escaped_stem}.%(ext)s"))
                .to_string_lossy()
                .to_string()
        };

        let known_stem = if custom_stem.is_none() {
            options.title.as_deref().and_then(sanitize_filename)
        } else {
            None
        };

        let unique_template = if let Some(ref stem) = custom_stem {
            pick_free_stem_template(stem, false)
        } else if let Some(ref stem) = known_stem {
            pick_free_stem_template(stem, true)
        } else {
            let raw_template = Path::new(&escaped_dir).join("%(title)s.%(ext)s");
            let yt_dlp_tpl = yt_dlp.clone();
            let raw_tpl_str = raw_template.to_string_lossy().to_string();
            let url_tpl = clean_url.clone();
            let cb_tpl = valid_cookies_browser.map(|s| s.to_string());
            let cf_tpl = valid_cookies_file.clone();
            tokio::task::spawn_blocking(move || {
                resolve_unique_output_template(
                    &yt_dlp_tpl,
                    &raw_tpl_str,
                    &url_tpl,
                    is_audio,
                    cb_tpl.as_deref(),
                    cf_tpl.as_deref(),
                )
            })
            .await
            .unwrap_or_else(|_| raw_template.to_string_lossy().to_string())
        };

        let safe_task_tag: String = options
            .task_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .take(48)
            .collect();
        let filepath_capture_file = std::env::temp_dir().join(format!(
            "downplay_fp_{}_{}.txt",
            std::process::id(),
            safe_task_tag
        ));
        let _ = std::fs::remove_file(&filepath_capture_file);

        let mut args: Vec<String> = vec![
            "--no-warnings".into(),
            "--continue".into(),
            "--newline".into(),
            "--progress".into(),
            "--progress-delta".into(),
            "0.5".into(),
            "--progress-template".into(),
            PROGRESS_TEMPLATE.into(),
            "--no-simulate".into(),
            "--no-quiet".into(),
            "--print".into(),
            META_PRINT_TEMPLATE.into(),
            "--print".into(),
            "after_move:DOWNPLAY_FILEPATH:%(filepath)s".into(),
            "--print-to-file".into(),
            "after_move:%(filepath)s".into(),
            filepath_capture_file.to_string_lossy().to_string(),
            "--no-playlist".into(),
            "--concurrent-fragments".into(),
            "4".into(),
            "--windows-filenames".into(),
        ];
        append_cookie_args(&mut args, valid_cookies_file.as_deref(), valid_cookies_browser);
        append_site_cookie_client_args(&mut args, &clean_url, used_site_jar, true);
        append_js_runtime_args(&mut args);
        let clip_section = if !options.split_chapters.unwrap_or(false) {
            match (options.clip_start, options.clip_end) {
                (Some(cs), Some(ce)) => format_download_section(cs, ce),
                _ => None,
            }
        } else {
            None
        };
        if should_apply_sponsorblock(clip_section.as_deref()) {
            if let Some(sb_cats) = options
                .sponsor_block
                .as_deref()
                .and_then(validate_sponsorblock_mode)
            {
                args.push("--sponsorblock-remove".into());
                args.push(sb_cats.into());
            }
        }
        args.extend([
            "--trim-filenames".into(),
            "150".into(),
            "--output".into(),
            unique_template,
        ]);

        if options.split_chapters.unwrap_or(false) {
            let chapter_tpl = Path::new(&output_dir)
                .join("%(section_number)02d - %(section_title)s.%(ext)s")
                .to_string_lossy()
                .to_string();
            args.push("--split-chapters".into());
            args.push("-o".into());
            args.push(format!("chapter:{chapter_tpl}"));
        } else if let Some(section) = clip_section {
            args.push("--download-sections".into());
            args.push(section);
            args.push("--force-keyframes-at-cuts".into());
        }

        if let Some(ffmpeg_path) = ffmpeg {
            args.push("--ffmpeg-location".into());
            args.push(ffmpeg_path.to_string_lossy().to_string());
        }

        if let Some(valid_limit) = options.speed_limit.as_deref().and_then(validate_speed_limit) {
            args.push("--limit-rate".into());
            args.push(valid_limit);
        }

        if options.embed_metadata.unwrap_or(false) {
            args.push("--embed-metadata".into());
        }
        if options
            .embed_thumbnails
            .unwrap_or_else(|| options.embed_metadata.unwrap_or(false))
        {
            args.push("--embed-thumbnail".into());
            args.push("--convert-thumbnails".into());
            args.push("jpg".into());
            args.push("--ppa".into());
            args.push("ThumbnailsConvertor+ffmpeg_o:-q:v 2".into());
        }

        if options.format == "audio" {
            args.extend([
                "-x".into(),
                "--audio-format".into(),
                "mp3".into(),
                "--audio-quality".into(),
                "0".into(),
            ]);
        } else {
            let codec = options.codec.as_deref().unwrap_or("H264");
            let filter = build_format_filter(&options.quality, codec);
            args.extend([
                "-f".into(),
                filter,
                "--merge-output-format".into(),
                "mp4".into(),
            ]);
            if let Some(sort_order) = build_format_sort(codec) {
                args.extend(["-S".into(), sort_order.into()]);
            }
            if let Some(sub_lang) = options.subtitle_lang.as_deref().and_then(validate_subtitle_lang) {
                if sub_lang == "all" {
                    args.extend([
                        "--write-subs".into(),
                        "--sub-langs".into(),
                        "all,-live_chat".into(),
                        "--convert-subs".into(),
                        "vtt".into(),
                        "--embed-subs".into(),
                        "--sleep-subtitles".into(),
                        "2".into(),
                    ]);
                } else {
                    let multi = sub_lang.contains(',');
                    args.extend([
                        "--write-subs".into(),
                        "--write-auto-subs".into(),
                        "--sub-langs".into(),
                        sub_lang,
                        "--convert-subs".into(),
                        "vtt".into(),
                        "--embed-subs".into(),
                    ]);
                    if multi {
                        args.extend(["--sleep-subtitles".into(), "2".into()]);
                    }
                }
            }
        }

        args.push("--".into());
        let yt_dlp_for_lyrics = yt_dlp.clone();
        let url_for_lyrics = clean_url.clone();
        let url_for_retry = clean_url.clone();
        let has_browser_cookies = valid_cookies_file.is_none() && valid_cookies_browser.is_some();
        let cookies_for_lyrics = valid_cookies_browser.map(|s| s.to_string());
        let cookies_file_for_lyrics = valid_cookies_file.clone();
        args.push(clean_url);

        let app_clone = app.clone();
        let task_id = options.task_id.clone();
        let task_id_done = task_id.clone();
        let app_done = app.clone();
        let output_dir_clone = output_dir.clone();

        if let Ok(mut set) = active_download_ids().lock() {
            set.insert(task_id.clone());
        }

        let done = tokio::task::spawn_blocking(move || -> Option<(String, Option<ParsedTrackMeta>, bool, bool, bool)> {
            let _hold_lock = read_guard;

            if cancelled_tasks()
                .lock()
                .map(|mut set| set.remove(&task_id))
                .unwrap_or(false)
            {
                let _ = app_clone.emit(
                    "download-cancelled",
                    DownloadCancelledPayload { task_id },
                );
                return None;
            }
            if paused_tasks()
                .lock()
                .map(|mut set| set.remove(&task_id))
                .unwrap_or(false)
            {
                let _ = app_clone.emit(
                    "download-paused",
                    DownloadPausedPayload { task_id },
                );
                return None;
            }

            let mut current_args = args;
            let mut used_cookies = has_browser_cookies;

            for attempt in 0..2 {
                if attempt == 1
                    && cancelled_tasks()
                        .lock()
                        .map(|mut set| set.remove(&task_id))
                        .unwrap_or(false)
                {
                    let _ = app_clone.emit(
                        "download-cancelled",
                        DownloadCancelledPayload { task_id },
                    );
                    return None;
                }
                if attempt == 1
                    && paused_tasks()
                        .lock()
                        .map(|mut set| set.remove(&task_id))
                        .unwrap_or(false)
                {
                    let _ = app_clone.emit(
                        "download-paused",
                        DownloadPausedPayload { task_id },
                    );
                    return None;
                }

                let mut child = match new_std_command(&yt_dlp)
                    .args(&current_args)
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = app_clone.emit(
                            "download-error",
                            DownloadErrorPayload {
                                task_id,
                                error: format!("No se pudo iniciar yt-dlp: {e}"),
                            },
                        );
                        return None;
                    }
                };

                let pid = child.id();
                if let Ok(mut map) = active_pids().lock() {
                    map.insert(task_id.clone(), pid);
                }
                if cancelled_tasks()
                    .lock()
                    .map(|set| set.contains(&task_id))
                    .unwrap_or(false)
                    || paused_tasks()
                        .lock()
                        .map(|set| set.contains(&task_id))
                        .unwrap_or(false)
                {
                    kill_process_tree(pid);
                }

                let stdout = child.stdout.take();
                let stderr = child.stderr.take();

                let stderr_handle = std::thread::spawn(move || {
                    let mut err_buf = String::new();
                    if let Some(se) = stderr {
                        let mut reader = StdBufReader::new(se);
                        let mut raw_line = Vec::new();
                        while reader.read_until(b'\n', &mut raw_line).unwrap_or(0) > 0 {
                            let line = String::from_utf8_lossy(&raw_line);
                            let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                            if !trimmed.contains("WARNING:") {
                                err_buf.push_str(trimmed);
                                err_buf.push('\n');
                            }
                            raw_line.clear();
                        }
                    }
                    err_buf
                });

                let mut last_file_path = String::new();
                let mut printed_file_path = String::new();
                let mut stream_pass: u32 = 0;
                let mut max_progress: f64 = 0.0;
                let mut parsed_meta: Option<ParsedTrackMeta> = None;
                let mut last_emitted_merging = false;
                let mut last_emitted_pct_x10: i64 = -1;
                if let Some(so) = stdout {
                    let mut reader = StdBufReader::new(so);
                    let mut raw_line = Vec::new();
                    while reader.read_until(b'\n', &mut raw_line).unwrap_or(0) > 0 {
                        {
                            let line_cow = String::from_utf8_lossy(&raw_line);
                            let line = line_cow.trim_end_matches(&['\r', '\n'][..]);
                            if let Some(meta) = parse_track_meta_line(line) {
                                parsed_meta = Some(meta);
                            } else if let Some(fp) = parse_final_filepath_line(line) {
                                printed_file_path = fp;
                            } else {
                                if line.starts_with("[download] Destination: ") {
                                    stream_pass = stream_pass.saturating_add(1);
                                    last_emitted_merging = false;
                                }
                                if line.starts_with("[Merger]")
                                    || line.starts_with("[ExtractAudio]")
                                    || line.starts_with("[EmbedThumbnail]")
                                    || line.starts_with("[Metadata]")
                                    || line.starts_with("[ModifyChapters]")
                                    || line.starts_with("[SplitChapters]")
                                {
                                    max_progress = max_progress.max(99.0);
                                    let pct_x10 = (max_progress * 10.0).round() as i64;
                                    if !last_emitted_merging || pct_x10 != last_emitted_pct_x10 {
                                        last_emitted_merging = true;
                                        last_emitted_pct_x10 = pct_x10;
                                        let _ = app_clone.emit(
                                            "download-progress",
                                            DownloadProgressPayload {
                                                task_id: task_id.clone(),
                                                progress: max_progress,
                                                speed: String::new(),
                                                eta: String::new(),
                                                downloaded_bytes: None,
                                                total_bytes: None,
                                                speed_bytes: None,
                                                stage: Some("merging".to_string()),
                                            },
                                        );
                                    }
                                }
                                if let Some(parsed) = parse_progress_line(line) {
                                    let scaled = if is_audio {
                                        parsed.progress * 0.98
                                    } else if stream_pass <= 1 {
                                        parsed.progress * 0.90
                                    } else {
                                        90.0 + parsed.progress * 0.09
                                    };
                                    max_progress = max_progress.max(scaled.min(99.0));
                                    last_emitted_merging = false;
                                    last_emitted_pct_x10 = (max_progress * 10.0).round() as i64;
                                    let _ = app_clone.emit(
                                        "download-progress",
                                        DownloadProgressPayload {
                                            task_id: task_id.clone(),
                                            progress: max_progress,
                                            speed: parsed.speed,
                                            eta: parsed.eta,
                                            downloaded_bytes: parsed.downloaded_bytes,
                                            total_bytes: parsed.total_bytes,
                                            speed_bytes: parsed.speed_bytes,
                                            stage: Some("downloading".to_string()),
                                        },
                                    );
                                }
                                if let Some(dest) = parse_destination_path(line) {
                                    last_file_path = dest;
                                }
                            }
                        }
                        raw_line.clear();
                    }
                }

                let status = child.wait();
                if let Ok(mut map) = active_pids().lock() {
                    map.remove(&task_id);
                }
                let was_cancelled = cancelled_tasks()
                    .lock()
                    .map(|mut set| set.remove(&task_id))
                    .unwrap_or(false);
                let was_paused = paused_tasks()
                    .lock()
                    .map(|mut set| set.remove(&task_id))
                    .unwrap_or(false);
                let stderr_text = stderr_handle.join().unwrap_or_default();

                if was_cancelled {
                    let _ = std::fs::remove_file(&filepath_capture_file);
                    cleanup_stale_temp_artifacts(&last_file_path);
                    let _ = app_clone.emit(
                        "download-cancelled",
                        DownloadCancelledPayload { task_id },
                    );
                    return None;
                }

                if was_paused {
                    let _ = app_clone.emit(
                        "download-paused",
                        DownloadPausedPayload { task_id },
                    );
                    return None;
                }

                let captured_utf8_path = std::fs::read_to_string(&filepath_capture_file)
                    .ok()
                    .and_then(|raw| {
                        raw.lines()
                            .rev()
                            .map(|l| l.trim().trim_matches('"'))
                            .find(|l| !l.is_empty())
                            .map(|l| l.to_string())
                    })
                    .unwrap_or_default();
                let _ = std::fs::remove_file(&filepath_capture_file);

                match status {
                    Ok(s) if s.success() => {
                        let (final_path, is_exact_path) = if !captured_utf8_path.is_empty()
                            && Path::new(&captured_utf8_path).is_file()
                        {
                            (captured_utf8_path, true)
                        } else if !printed_file_path.is_empty()
                            && Path::new(&printed_file_path).is_file()
                        {
                            (printed_file_path, true)
                        } else if !last_file_path.is_empty()
                            && Path::new(&last_file_path).is_file()
                        {
                            (last_file_path, true)
                        } else if let Some(newest) =
                            find_newest_media_file(&output_dir_clone, is_audio)
                        {
                            (newest, false)
                        } else {
                            (output_dir_clone, false)
                        };
                        let is_music =
                            is_audio || parsed_meta.as_ref().map(|m| m.is_music).unwrap_or(false);
                        return Some((final_path, parsed_meta, is_music, used_cookies, is_exact_path));
                    }
                    Ok(s) => {
                        if attempt == 0 && used_cookies && is_cookie_db_lock_error(&stderr_text) {
                            current_args = strip_cookies_args(&current_args);
                            used_cookies = false;
                            continue;
                        }
                        if attempt == 0
                            && used_site_jar
                            && is_transient_tiktok_auth_error(&url_for_retry, &stderr_text)
                        {
                            std::thread::sleep(std::time::Duration::from_millis(600));
                            continue;
                        }
                        cleanup_stale_temp_artifacts(&last_file_path);
                        let msg = if stderr_text.trim().is_empty() {
                            format!("Descarga finalizó con código {:?}", s.code())
                        } else {
                            enrich_yt_dlp_error(&stderr_text)
                        };
                        let _ = app_clone.emit(
                            "download-error",
                            DownloadErrorPayload {
                                task_id,
                                error: msg,
                            },
                        );
                        return None;
                    }
                    Err(e) => {
                        let _ = app_clone.emit(
                            "download-error",
                            DownloadErrorPayload {
                                task_id,
                                error: e.to_string(),
                            },
                        );
                        return None;
                    }
                }
            }
            None
        })
        .await;

        if let Ok(mut set) = active_download_ids().lock() {
            set.remove(&task_id_done);
        }
        if let Ok(mut set) = cancelled_tasks().lock() {
            set.remove(&task_id_done);
        }
        if let Ok(mut set) = paused_tasks().lock() {
            set.remove(&task_id_done);
        }

        if let Ok(Some((final_path, track_meta, is_music, used_cookies, is_exact_path))) = done {
            let ffmpeg_for_post = resolve_binary_path(&app_done, "ffmpeg");
            let lyrics_cache_dir = app_done
                .path()
                .app_cache_dir()
                .ok()
                .map(|d| d.join("lyrics"));

            if !is_audio {
                if let Some(ff) = ffmpeg_for_post.clone() {
                    let final_path_sub = final_path.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        let media_p = Path::new(&final_path_sub);
                        let sidecars = crate::lyrics::discover_sidecars(media_p);
                        if !sidecars.subtitles.is_empty() {
                            let streams = crate::lyrics::probe_embedded_subtitle_streams(&ff, media_p);
                            let embedded_ok = !streams.is_empty()
                                || crate::lyrics::embed_vtt_subtitles_in_video(&ff, media_p, &sidecars.subtitles);
                            if embedded_ok {
                                for (_lang, vtt_p) in sidecars.subtitles {
                                    let _ = std::fs::remove_file(vtt_p);
                                }
                            }
                        }
                    })
                    .await;
                }
            }

            if is_audio {
                let meta = track_meta.unwrap_or_else(|| ParsedTrackMeta {
                    is_music: true,
                    track: Path::new(&final_path)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or_default()
                        .replace('_', " "),
                    artist: String::new(),
                    duration_secs: None,
                });
                let saved_lrc = if !meta.track.trim().is_empty() {
                    tokio::time::timeout(
                        std::time::Duration::from_secs(12),
                        crate::lyrics::save_auto_lyrics_for_file(
                            Path::new(&final_path),
                            &meta.track,
                            &meta.artist,
                            meta.duration_secs,
                            ffmpeg_for_post.as_deref(),
                            lyrics_cache_dir.as_deref(),
                        ),
                    )
                    .await
                    .ok()
                    .flatten()
                } else {
                    None
                };
                if saved_lrc.is_none() {
                    let caption_cookies = if used_cookies {
                        cookies_for_lyrics.as_deref()
                    } else {
                        None
                    };
                    let _ = tokio::time::timeout(
                        std::time::Duration::from_secs(5),
                        crate::lyrics::fetch_yt_captions_fallback(
                            &yt_dlp_for_lyrics,
                            Path::new(&final_path),
                            &url_for_lyrics,
                            caption_cookies,
                            cookies_file_for_lyrics.as_deref(),
                            ffmpeg_for_post.as_deref(),
                            lyrics_cache_dir.as_deref(),
                        ),
                    )
                    .await;
                }
            }

            if is_exact_path {
                if let Some(pl_idx) = playlist_index {
                    let fp_order = final_path.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        record_playlist_order_entry(Path::new(&fp_order), pl_idx);
                    })
                    .await;
                }
            }

            let _ = app_done.emit(
                "download-complete",
                DownloadCompletePayload {
                    task_id: task_id_done,
                    file_path: final_path,
                    is_music: Some(is_music),
                },
            );
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn is_temp_media_file_filters_incomplete_and_hidden_artifacts() {
        assert!(is_temp_media_file("Identity.temp.mp3"));
        assert!(is_temp_media_file("Video.TEMP.mp4"));
        assert!(is_temp_media_file(".candyfloss.lyrics_tmp.mp3"));
        assert!(is_temp_media_file(".downplay-order.json"));
        assert!(is_temp_media_file("Song.mp3.part"));
        assert!(is_temp_media_file("Song.mp3.ytdl"));
        assert!(!is_temp_media_file("Identity.mp3"));
        assert!(!is_temp_media_file("Identity (1).mp3"));
        assert!(!is_temp_media_file("Temporary Love.mp3"));
    }

    #[test]
    fn playlist_order_manifest_records_and_loads_entries_out_of_order() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "downplay_order_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&tmp_dir);
        std::fs::create_dir_all(&tmp_dir).unwrap();

        let f3 = tmp_dir.join("그림자놀이 (shadow puppets).mp3");
        let f1 = tmp_dir.join("24⧸7.mp3");
        let f2 = tmp_dir.join("what is love？.mp3");
        std::fs::write(&f3, b"a").unwrap();
        std::fs::write(&f1, b"b").unwrap();
        std::fs::write(&f2, b"c").unwrap();

        record_playlist_order_entry(&f3, 3);
        record_playlist_order_entry(&f1, 1);
        record_playlist_order_entry(&f2, 2);

        let raw_json = std::fs::read_to_string(tmp_dir.join(PLAYLIST_ORDER_FILE)).unwrap();
        let pos1 = raw_json.find("24⧸7.mp3").unwrap();
        let pos2 = raw_json.find("what is love？.mp3").unwrap();
        let pos3 = raw_json.find("그림자놀이 (shadow puppets).mp3").unwrap();
        assert!(pos1 < pos2 && pos2 < pos3, "JSON entries should be sorted by playlist index");

        let map = load_playlist_order_map(&tmp_dir);
        assert_eq!(map.get("24⧸7.mp3"), Some(&1));
        assert_eq!(map.get("what is love？.mp3"), Some(&2));
        assert_eq!(map.get("그림자놀이 (shadow puppets).mp3"), Some(&3));

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn parse_formats_filters_storyboards_and_extracts_dimensions() {
        let raw = json!({
            "formats": [
                {
                    "format_id": "sb0",
                    "resolution": "160x90",
                    "ext": "mhtml",
                    "vcodec": "images",
                    "acodec": "none",
                    "width": 160,
                    "height": 90
                },
                {
                    "format_id": "251",
                    "ext": "webm",
                    "vcodec": "none",
                    "acodec": "opus"
                },
                {
                    "format_id": "313",
                    "resolution": "3840x2160",
                    "format_note": "2160p",
                    "ext": "webm",
                    "vcodec": "vp9",
                    "acodec": "none",
                    "width": 3840,
                    "height": 2160,
                    "fps": 60.0
                }
            ]
        });

        let formats = parse_formats(&raw);
        assert_eq!(formats.len(), 3);
        assert!(!formats[0].has_video);
        assert!(!formats[1].has_video);
        assert!(formats[1].has_audio);
        assert!(formats[2].has_video);
        assert_eq!(formats[2].width, Some(3840));
        assert_eq!(formats[2].height, Some(2160));
        assert_eq!(formats[2].fps, Some(60.0));
        assert_eq!(formats[2].format_note.as_deref(), Some("2160p"));
    }

    #[test]
    fn build_format_filter_and_sort_prioritize_resolution_before_codec() {
        assert_eq!(build_format_filter("best", "H264"), "bestvideo+bestaudio/best");
        assert_eq!(
            build_format_filter("2160", "H264"),
            "bestvideo[height=2160]+bestaudio/bestvideo[height<=2160]+bestaudio/best[height<=2160]/best"
        );
        assert_eq!(build_format_sort("H264"), Some("res,fps,vcodec:h264"));
        assert_eq!(build_format_sort("VP9"), Some("res,fps,vcodec:vp9"));
        assert_eq!(build_format_sort("AV1"), Some("res,fps,vcodec:av01"));
        assert_eq!(build_format_sort("unknown"), None);
    }

    #[test]
    fn parse_progress_line_parses_template_with_exact_and_estimated_totals() {
        let exact = parse_progress_line("DOWNPLAY_PROGRESS|5000000|25000000|NA|5000000.0|4| 20.0%")
            .expect("exact progress");
        assert!((exact.progress - 20.0).abs() < 0.01);
        assert_eq!(exact.downloaded_bytes, Some(5_000_000));
        assert_eq!(exact.total_bytes, Some(25_000_000));
        assert_eq!(exact.speed_bytes, Some(5_000_000.0));
        assert_eq!(exact.speed, "5.0 MB/s");
        assert_eq!(exact.eta, "00:04");

        let estimated = parse_progress_line("DOWNPLAY_PROGRESS|1000|NA|4000|NA|NA| 25.0%")
            .expect("estimated progress");
        assert!((estimated.progress - 25.0).abs() < 0.01);
        assert_eq!(estimated.total_bytes, Some(4_000));
        assert_eq!(estimated.speed_bytes, None);
    }

    #[test]
    fn parse_progress_line_falls_back_to_default_regex_and_ignores_other_lines() {
        let fallback = parse_progress_line(
            "[download]  42.5% of ~10.00MiB at  2.50MiB/s ETA 00:03",
        )
        .expect("fallback regex");
        assert!((fallback.progress - 42.5).abs() < 0.01);
        assert_eq!(fallback.speed, "2.50MiB/s");
        assert_eq!(fallback.eta, "00:03");
        assert_eq!(fallback.downloaded_bytes, None);

        assert!(parse_progress_line("[Merger] Merging formats into video.mp4").is_none());
    }

    #[test]
    fn normalize_speed_limit_formats_mb_kb_and_short_suffixes() {
        assert_eq!(normalize_speed_limit("5mb"), "5M");
        assert_eq!(normalize_speed_limit(" 12.5mb "), "12.5M");
        assert_eq!(normalize_speed_limit("500kb"), "500K");
        assert_eq!(normalize_speed_limit("10M"), "10M");
        assert_eq!(normalize_speed_limit("250K"), "250K");
    }

    #[test]
    fn parse_metadata_extracts_playlist_entries_and_filters_deleted() {
        let raw = json!({
            "_type": "playlist",
            "id": "PL123",
            "title": "My Mix",
            "extractor_key": "YoutubeTab",
            "entries": [
                {
                    "id": "vid1",
                    "title": "Track One",
                    "url": "https://www.youtube.com/watch?v=vid1",
                    "duration": 180.0,
                    "thumbnails": [{"url": "https://i.ytimg.com/vi/vid1/hqdefault.jpg"}]
                },
                {
                    "id": "del1",
                    "title": "[Deleted video]",
                    "url": "https://www.youtube.com/watch?v=del1"
                },
                {
                    "id": "vid2",
                    "title": "Track Two",
                    "duration": 200.0
                },
                {
                    "id": "vid1",
                    "title": "Track One (Duplicate)",
                    "url": "https://www.youtube.com/watch?v=vid1",
                    "duration": 180.0
                }
            ]
        });

        let meta = parse_metadata(&raw);
        assert_eq!(meta.is_playlist, Some(true));
        assert_eq!(meta.title, "My Mix");
        let entries = meta.entries.expect("playlist entries");
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title, "Track One");
        assert_eq!(entries[1].url, "https://www.youtube.com/watch?v=vid2");
    }

    #[test]
    fn validate_http_url_and_speed_limit_reject_flag_injection() {
        assert!(validate_http_url("https://www.youtube.com/watch?v=abc").is_ok());
        assert!(validate_http_url("--exec=calc").is_err());
        assert!(validate_http_url("-o /tmp/x").is_err());
        assert!(validate_http_url("file:///etc/passwd").is_err());

        assert_eq!(validate_speed_limit("5mb"), Some("5M".to_string()));
        assert_eq!(validate_speed_limit("500K"), Some("500K".to_string()));
        assert_eq!(validate_speed_limit("unlimited"), None);
        assert_eq!(validate_speed_limit("--exec calc"), None);
    }

    #[test]
    fn parse_metadata_handles_non_ascii_8_byte_upload_date_without_panic() {
        let raw = json!({
            "id": "v1",
            "title": "Test",
            "upload_date": "202\u{00e9}012"
        });
        let meta = parse_metadata(&raw);
        assert_eq!(meta.upload_date.as_deref(), Some("202\u{00e9}012"));
    }

    #[test]
    fn parse_is_music_meta_line_detects_music_and_non_music_videos() {
        assert_eq!(
            parse_track_meta_line(r#"DOWNPLAY_META:["Music"]|NA|NA|NA|Channel Name"#).map(|m| m.is_music),
            Some(true)
        );
        assert_eq!(
            parse_track_meta_line(r#"DOWNPLAY_META:["Entertainment"]|Hypnotic|Artist X|NA|Regular Channel"#).map(|m| m.is_music),
            Some(true)
        );
        assert_eq!(
            parse_track_meta_line(r#"DOWNPLAY_META:NA|NA|NA|NA|Artist - Topic"#).map(|m| m.is_music),
            Some(true)
        );
        assert_eq!(
            parse_track_meta_line(r#"DOWNPLAY_META:[]|NA|NA|NA|ArtistVEVO"#).map(|m| m.is_music),
            Some(true)
        );
        assert_eq!(
            parse_track_meta_line(r#"DOWNPLAY_META:["Gaming"]|NA|NA|NA|SomeGamer"#).map(|m| m.is_music),
            Some(false)
        );
        assert_eq!(parse_track_meta_line("[download] 50%"), None);
    }

    #[test]
    fn validate_sponsorblock_and_cookies_enforce_strict_allowlists() {
        assert_eq!(validate_sponsorblock_mode("off"), None);
        assert_eq!(validate_sponsorblock_mode("sponsor"), Some("sponsor"));
        assert_eq!(
            validate_sponsorblock_mode("music"),
            Some("sponsor,music_offtopic")
        );
        assert_eq!(
            validate_sponsorblock_mode("all"),
            Some("sponsor,selfpromo,interaction,intro,outro,music_offtopic")
        );
        assert_eq!(validate_sponsorblock_mode("sponsor --exec calc"), None);

        assert_eq!(validate_cookies_browser("none"), None);
        assert_eq!(validate_cookies_browser("Chrome"), Some("chrome"));
        assert_eq!(validate_cookies_browser("edge"), Some("edge"));
        assert_eq!(validate_cookies_browser("firefox"), Some("firefox"));
        assert_eq!(validate_cookies_browser("brave"), Some("brave"));
        assert_eq!(validate_cookies_browser("opera"), Some("opera"));
        assert_eq!(validate_cookies_browser("chrome --exec calc"), None);

        let enriched = enrich_yt_dlp_error("ERROR: Could not copy Chrome cookie database");
        assert!(enriched.contains("Firefox"));
        assert!(!enriched.contains("ERROR:"));

        let ssl_err = enrich_yt_dlp_error("ERROR: [generic] 12w34e: Unable to download webpage: [SSL: UNEXPECTED_EOF_WHILE_READING]");
        assert_eq!(ssl_err, "Secure connection (SSL) failed. Check that the URL is valid.");

        let auth_err = enrich_yt_dlp_error("ERROR: [youtube:tab] 12w34e: Playlists that require authentication may not extract correctly");
        assert_eq!(auth_err, "Could not load playlist. Check that the URL is valid or your cookies are active.");
    }

    #[test]
    fn cookie_lock_detection_deduplication_and_arg_stripping() {
        assert!(is_cookie_db_lock_error("ERROR: Could not copy Chrome cookie database"));
        assert!(is_cookie_db_lock_error("ERROR: Could not copy Edge cookie database"));
        assert!(is_cookie_db_lock_error("Failed to decrypt with DPAPI"));
        assert!(is_cookie_db_lock_error("cookie database is locked"));
        assert!(!is_cookie_db_lock_error("ERROR: Video unavailable"));

        let duped = "ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271\nERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271\n";
        let enriched = enrich_yt_dlp_error(duped);
        assert!(enriched.contains("Firefox"));
        assert!(!enriched.contains("github.com"));

        let args = vec![
            "--newline".to_string(),
            "--cookies-from-browser".to_string(),
            "chrome".to_string(),
            "--no-playlist".to_string(),
            "--".to_string(),
            "https://music.youtube.com/watch?v=Z8ehh3ANZak".to_string(),
        ];
        assert_eq!(
            strip_cookies_args(&args),
            vec![
                "--newline".to_string(),
                "--no-playlist".to_string(),
                "--".to_string(),
                "https://music.youtube.com/watch?v=Z8ehh3ANZak".to_string(),
            ]
        );
    }

    #[test]
    fn append_cookie_args_supports_all_browsers_and_prefers_cookies_file() {
        for browser in ["chrome", "edge", "firefox", "brave", "opera"] {
            let mut args = Vec::new();
            let added = append_cookie_args(&mut args, None, Some(browser));
            assert!(added, "expected {browser} to be accepted");
            assert_eq!(args, vec!["--cookies-from-browser", browser]);
        }

        let temp_path = std::env::temp_dir().join("downplay_test_cookies.txt");
        std::fs::write(&temp_path, "# Netscape HTTP Cookie File\n").expect("write temp cookies");
        let temp_str = temp_path.to_string_lossy().to_string();

        let mut args = Vec::new();
        let added = append_cookie_args(&mut args, Some(&temp_str), Some("chrome"));
        let _ = std::fs::remove_file(&temp_path);

        assert!(added);
        assert_eq!(args, vec!["--cookies", temp_str.as_str()]);
    }

    #[test]
    fn append_site_cookie_client_args_applies_ua_and_impersonate_for_non_youtube_site_jar() {
        let mut tiktok_args = Vec::new();
        append_site_cookie_client_args(
            &mut tiktok_args,
            "https://www.tiktok.com/@user/video/12345",
            true,
            true,
        );
        assert!(!tiktok_args.contains(&"--user-agent".to_string()));
        assert!(tiktok_args.contains(&"--impersonate".to_string()));
        assert!(tiktok_args.contains(&"chrome".to_string()));

        let mut no_imp_args = Vec::new();
        append_site_cookie_client_args(
            &mut no_imp_args,
            "https://www.tiktok.com/@user/video/12345",
            true,
            false,
        );
        assert!(no_imp_args.contains(&"--user-agent".to_string()));
        assert!(!no_imp_args.contains(&"--impersonate".to_string()));

        let mut yt_args = Vec::new();
        append_site_cookie_client_args(&mut yt_args, "https://youtu.be/eHHQaoEW30Q", true, true);
        assert!(yt_args.is_empty());

        let mut explicit_args = Vec::new();
        append_site_cookie_client_args(
            &mut explicit_args,
            "https://www.tiktok.com/@user/video/12345",
            false,
            true,
        );
        assert!(explicit_args.is_empty());
    }

    #[test]
    #[ignore = "Requires local browsers and network; run with --ignored --nocapture"]
    fn live_yt_dlp_browser_cookies_diagnostic() {
        let yt_dlp = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("workspace root")
            .join("bin")
            .join(if cfg!(windows) { "yt-dlp.exe" } else { "yt-dlp" });
        assert!(yt_dlp.is_file(), "yt-dlp binary not found at {}", yt_dlp.display());

        let mut any_ok = false;
        for browser in ["firefox", "chrome", "edge", "brave", "opera"] {
            let output = std::process::Command::new(&yt_dlp)
                .args([
                    "--cookies-from-browser",
                    browser,
                    "--simulate",
                    "--skip-download",
                    "--no-playlist",
                    "--",
                    "https://www.youtube.com/watch?v=jNQXAC9IVRw",
                ])
                .output()
                .expect("failed to spawn yt-dlp");

            if output.status.success() {
                any_ok = true;
                println!("[OK] {browser}: cookies loaded cleanly");
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let lock_or_dpapi = is_cookie_db_lock_error(&stderr);
                println!(
                    "[FAIL] {browser} (db_lock_or_dpapi={lock_or_dpapi}): {}",
                    stderr.lines().next().unwrap_or("").trim()
                );
            }
        }
        assert!(any_ok, "no browser cookie source succeeded with yt-dlp");
    }

    #[test]
    fn parse_chapters_and_format_download_section_validate_inputs() {
        let raw = json!({
            "id": "v_ch",
            "title": "Album Mix",
            "chapters": [
                { "title": "Intro", "start_time": 0.0, "end_time": 65.0 },
                { "title": "", "start_time": 65.0, "end_time": 120.0 },
                { "title": "Bad", "start_time": 200.0, "end_time": 100.0 }
            ]
        });
        let meta = parse_metadata(&raw);
        let chs = meta.chapters.expect("chapters");
        assert_eq!(chs.len(), 2);
        assert_eq!(chs[0].title, "Intro");
        assert_eq!(chs[1].title, "Chapter");

        assert_eq!(format_download_section(30.0, 95.0), Some("*30-95".to_string()));
        assert_eq!(format_download_section(12.5, 45.25), Some("*12.5-45.25".to_string()));
        assert_eq!(format_download_section(90.0, 90.0), None);
        assert_eq!(format_download_section(-5.0, 20.0), None);
        assert!(should_apply_sponsorblock(None));
        assert!(!should_apply_sponsorblock(Some("*30-60")));
    }

    #[test]
    fn parse_subtitles_and_track_meta_validate_and_extract_fields() {
        let raw = json!({
            "id": "v_sub",
            "title": "Song",
            "subtitles": {
                "en-US": [],
                "ko": [],
                "live_chat": []
            },
            "automatic_captions": {
                "ko-orig": [],
                "en": [],
                "es": [],
                "fr": [],
                "de": [],
                "ja": [],
                "zz": []
            }
        });
        let meta = parse_metadata(&raw);
        let subs = meta.available_subtitles.expect("available subtitles");
        assert_eq!(subs, vec!["ko", "en-US", "ko-orig"]);
        assert!(!subs.iter().any(|l| l == "live_chat"));

        assert_eq!(validate_subtitle_lang("es"), Some("es".to_string()));
        assert_eq!(validate_subtitle_lang("pt-BR"), Some("pt-BR".to_string()));
        assert_eq!(validate_subtitle_lang("en-US-orig"), Some("en-US-orig".to_string()));
        assert_eq!(validate_subtitle_lang("en-0hllRZe4s5s"), Some("en-0hllRZe4s5s".to_string()));
        assert_eq!(
            validate_subtitle_lang("zh-Hans-en-0hllRZe4s5s"),
            Some("zh-Hans-en-0hllRZe4s5s".to_string())
        );
        assert_eq!(validate_subtitle_lang("en-US, ko, ko-orig"), Some("en-US,ko,ko-orig".to_string()));
        assert_eq!(validate_subtitle_lang("all"), Some("all".to_string()));
        assert_eq!(validate_subtitle_lang("off"), None);
        assert_eq!(validate_subtitle_lang("es --exec calc"), None);
        assert_eq!(validate_subtitle_lang("en, es --exec calc"), None);

        let parsed = parse_track_meta_line(
            r#"DOWNPLAY_META:["Music"]|Blinding Lights|The Weeknd|Synthwave|TheWeekndVEVO|200.5|Official Audio"#,
        )
        .expect("track meta");
        assert!(parsed.is_music);
        assert_eq!(parsed.track, "Blinding Lights");
        assert_eq!(parsed.artist, "The Weeknd");
        assert_eq!(parsed.duration_secs, Some(200.5));
    }
}
