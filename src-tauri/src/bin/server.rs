use app_lib::application::downloader::{
    META_PRINT_TEMPLATE, PROGRESS_TEMPLATE, ParsedTrackMeta, build_format_filter, build_format_sort,
    enrich_yt_dlp_error, find_in_system_path, format_download_section, is_cookie_db_lock_error,
    is_temp_media_file, load_playlist_order_map, parse_metadata, parse_progress_line,
    parse_track_meta_line, record_playlist_order_entry, remove_playlist_order_entry, sanitize_filename,
    append_cookie_args, append_js_runtime_args, strip_cookies_args, test_cookies_with_binary,
    validate_cookies_browser, validate_cookies_file, validate_http_url, validate_speed_limit,
    validate_sponsorblock_mode, validate_subtitle_lang,
};
use app_lib::application::lyrics::{
    discover_sidecars, fetch_yt_captions_fallback, infer_track_artist_from_stem,
    save_auto_lyrics_for_file, translate_lyrics_lines,
};
use app_lib::application::playlist_import::{
    ImportedTrack, MatchProgressPayload, cancel_match_session, import_external_playlist_url,
    match_tracks_with_yt_dlp, parse_playlist_text as parse_playlist_text_impl,
};
use app_lib::infrastructure::media_protocol::{
    ALLOWED_ORIGINS, canonicalize_within_allowed_roots, ensure_and_register_root,
    is_allowed_media_ext, is_audio_ext, is_safe_user_dir, is_video_ext, mime_type_for,
    move_media_file_to_dir, parse_range, register_existing_root,
};
use axum::{
    Router,
    body::Body,
    extract::{Query, Request},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Json, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use serde::Deserialize;
use std::{
    collections::HashMap,
    convert::Infallible,
    io::SeekFrom,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{OnceLock, RwLock},
    time::UNIX_EPOCH,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;
use tower_http::cors::{AllowOrigin, CorsLayer};

const STREAM_BUF_SIZE: usize = 64 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InfoQuery {
    url: Option<String>,
    no_playlist: Option<bool>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
}

#[derive(Deserialize)]
struct LibraryQuery {
    dir: Option<String>,
}

#[derive(Deserialize)]
struct StreamQuery {
    path: Option<String>,
}

#[derive(Deserialize)]
struct SidecarQuery {
    path: String,
}

#[derive(Deserialize)]
struct LyricsQuery {
    path: String,
    track: Option<String>,
    artist: Option<String>,
    duration: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadRequest {
    url: String,
    format: Option<String>,
    quality: Option<String>,
    codec: Option<String>,
    output_dir: Option<String>,
    speed_limit: Option<String>,
    embed_metadata: Option<bool>,
    embed_thumbnails: Option<bool>,
    custom_title: Option<String>,
    playlist_index: Option<u32>,
    sponsor_block: Option<String>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
    clip_start: Option<f64>,
    clip_end: Option<f64>,
    split_chapters: Option<bool>,
    subtitle_lang: Option<String>,
}

fn default_downloads_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("DOWNPLAY_MEDIA_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        return PathBuf::from(home).join("Downloads");
    }
    PathBuf::from(".")
}

fn resolve_bin(name: &str) -> Option<PathBuf> {
    static BIN_CACHE: OnceLock<RwLock<HashMap<String, Option<PathBuf>>>> = OnceLock::new();
    let cache = BIN_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(guard) = cache.read() {
        if let Some(cached) = guard.get(name) {
            return cached.clone();
        }
    }

    let resolved = resolve_bin_uncached(name);
    if let Ok(mut guard) = cache.write() {
        guard.insert(name.to_string(), resolved.clone());
    }
    resolved
}

fn resolve_bin_uncached(name: &str) -> Option<PathBuf> {
    let exe = if cfg!(target_os = "windows") {
        format!("{name}.exe")
    } else {
        name.to_string()
    };

    if let Ok(cur_exe) = std::env::current_exe() {
        if let Some(parent) = cur_exe.parent() {
            for candidate in [parent.join("bin").join(&exe), parent.join(&exe)] {
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    #[cfg(debug_assertions)]
    {
        for candidate in [
            PathBuf::from("bin").join(&exe),
            PathBuf::from("..").join("bin").join(&exe),
        ] {
            if let Ok(abs) = std::fs::canonicalize(&candidate) {
                if abs.is_file() {
                    return Some(abs);
                }
            }
        }
    }

    find_in_system_path(&exe)
}

fn new_cmd(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("PYTHONUTF8", "1").env("PYTHONIOENCODING", "utf-8");
    cmd
}

async fn security_guard(req: Request, next: Next) -> Response {
    if let Some(origin) = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if !ALLOWED_ORIGINS.contains(&origin) {
            return (StatusCode::FORBIDDEN, "Forbidden origin").into_response();
        }
    }

    if let Ok(expected_token) = std::env::var("DOWNPLAY_API_TOKEN") {
        if !expected_token.trim().is_empty() && req.method() != Method::OPTIONS {
            let provided = req
                .headers()
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
                .unwrap_or_default();
            if provided != expected_token.trim() {
                return (StatusCode::UNAUTHORIZED, "Unauthorized").into_response();
            }
        }
    }

    next.run(req).await
}

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({ "status": "ok" }))
}

async fn engine_status() -> impl IntoResponse {
    let ffmpeg_ready = resolve_bin("ffmpeg").is_some();
    let yt_dlp_version = if let Some(yt_dlp) = resolve_bin("yt-dlp") {
        new_cmd(&yt_dlp)
            .args(["--version"])
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty())
    } else {
        None
    };
    Json(serde_json::json!({
        "ytDlpVersion": yt_dlp_version,
        "ffmpegReady": ffmpeg_ready
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TestCookiesBody {
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
}

async fn test_cookies_handler(Json(body): Json<TestCookiesBody>) -> impl IntoResponse {
    let Some(yt_dlp) = resolve_bin("yt-dlp") else {
        return Json(serde_json::json!({
            "ok": false,
            "source": "none",
            "message": "yt-dlp binary not found."
        }));
    };
    let result = test_cookies_with_binary(
        &yt_dlp,
        body.cookies_browser.as_deref(),
        body.cookies_file.as_deref(),
    )
    .await;
    Json(serde_json::json!(result))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TranslateLyricsBody {
    lines: Vec<String>,
    target_lang: String,
}

async fn translate_lyrics_handler(Json(body): Json<TranslateLyricsBody>) -> Response {
    match translate_lyrics_lines(&body.lines, &body.target_lang).await {
        Ok(translated) => Json(serde_json::json!({ "lines": translated })).into_response(),
        Err(err) => (
            StatusCode::BAD_GATEWAY,
            Json(serde_json::json!({ "error": err })),
        )
            .into_response(),
    }
}

async fn info(Query(q): Query<InfoQuery>) -> Response {
    let Some(raw_url) = q.url.filter(|u| !u.trim().is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "URL is required" })),
        )
            .into_response();
    };

    let clean_url = match validate_http_url(&raw_url) {
        Ok(u) => u,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": err })),
            )
                .into_response();
        }
    };

    let Some(yt_dlp) = resolve_bin("yt-dlp") else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "No se encontró el binario yt-dlp" })),
        )
            .into_response();
    };

    let playlist_flag = if q.no_playlist.unwrap_or(false) {
        "--no-playlist"
    } else {
        "--flat-playlist"
    };
    let mut info_args = vec![
        "--dump-single-json".to_string(),
        "--no-warnings".to_string(),
        playlist_flag.to_string(),
    ];
    let valid_cookies_file = q.cookies_file.as_deref().and_then(validate_cookies_file);
    let has_cookies = valid_cookies_file.is_none()
        && q.cookies_browser.as_deref().and_then(validate_cookies_browser).is_some();
    append_cookie_args(&mut info_args, valid_cookies_file.as_deref(), q.cookies_browser.as_deref());
    append_js_runtime_args(&mut info_args);
    info_args.push("--".to_string());
    info_args.push(clean_url);

    let mut output = match new_cmd(&yt_dlp)
        .args(&info_args)
        .output()
        .await
    {
        Ok(o) => o,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("No se pudo ejecutar yt-dlp: {e}") })),
            )
                .into_response();
        }
    };

    if !output.status.success() && has_cookies {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if is_cookie_db_lock_error(&stderr) {
            let fallback_args = strip_cookies_args(&info_args);
            if let Ok(o) = new_cmd(&yt_dlp).args(&fallback_args).output().await {
                output = o;
            }
        }
    }

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": enrich_yt_dlp_error(&stderr) })),
        )
            .into_response();
    }

    let Ok(raw) = serde_json::from_slice::<serde_json::Value>(&output.stdout) else {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({ "error": "Error procesando metadatos del video" })),
        )
            .into_response();
    };

    Json(parse_metadata(&raw)).into_response()
}

async fn download(Json(req): Json<DownloadRequest>) -> impl IntoResponse {
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(32);

    tokio::spawn(async move {
        let clean_url = match validate_http_url(&req.url) {
            Ok(u) => u,
            Err(err) => {
                let payload = serde_json::json!({ "type": "error", "error": err });
                let _ = tx.send(Ok(Event::default().data(payload.to_string()))).await;
                return;
            }
        };

        let Some(yt_dlp) = resolve_bin("yt-dlp") else {
            let _ = tx
                .send(Ok(Event::default().data(
                    r#"{"type":"error","error":"No se encontró el binario yt-dlp"}"#,
                )))
                .await;
            return;
        };
        let ffmpeg = resolve_bin("ffmpeg");

        let raw_target_dir = req
            .output_dir
            .filter(|d| !d.trim().is_empty())
            .unwrap_or_else(|| default_downloads_dir().to_string_lossy().to_string());

        if let Err(err) = ensure_and_register_root(Path::new(&raw_target_dir)) {
            let payload = serde_json::json!({ "type": "error", "error": err });
            let _ = tx.send(Ok(Event::default().data(payload.to_string()))).await;
            return;
        }
        let target_dir = raw_target_dir;

        let custom_stem = req.custom_title.as_deref().and_then(sanitize_filename);
        let template = match custom_stem {
            Some(ref stem) => Path::new(&target_dir).join(format!("{stem}.%(ext)s")),
            None => Path::new(&target_dir).join("%(title)s.%(ext)s"),
        };

        let mut args = vec![
            "--newline".to_string(),
            "--progress".to_string(),
            "--progress-delta".to_string(),
            "0.5".to_string(),
            "--progress-template".to_string(),
            PROGRESS_TEMPLATE.to_string(),
            "--no-simulate".to_string(),
            "--print".to_string(),
            META_PRINT_TEMPLATE.to_string(),
            "--no-playlist".to_string(),
            "--windows-filenames".to_string(),
        ];
        args.extend([
            "--trim-filenames".to_string(),
            "150".to_string(),
            "--output".to_string(),
            template.to_string_lossy().to_string(),
        ]);

        let clip_section = if !req.split_chapters.unwrap_or(false) {
            match (req.clip_start, req.clip_end) {
                (Some(cs), Some(ce)) => format_download_section(cs, ce),
                _ => None,
            }
        } else {
            None
        };

        if req.split_chapters.unwrap_or(false) {
            let chapter_tpl = Path::new(&target_dir)
                .join("%(section_number)02d - %(section_title)s.%(ext)s")
                .to_string_lossy()
                .to_string();
            args.push("--split-chapters".to_string());
            args.push("-o".to_string());
            args.push(format!("chapter:{chapter_tpl}"));
        } else if let Some(ref section) = clip_section {
            args.push("--download-sections".to_string());
            args.push(section.clone());
            args.push("--force-keyframes-at-cuts".to_string());
        }

        if let Some(ffmpeg_path) = ffmpeg {
            args.push("--ffmpeg-location".to_string());
            args.push(ffmpeg_path.to_string_lossy().to_string());
        }

        if let Some(valid_limit) = req.speed_limit.as_deref().and_then(validate_speed_limit) {
            args.push("--limit-rate".to_string());
            args.push(valid_limit);
        }

        let valid_cookies_file = req.cookies_file.as_deref().and_then(validate_cookies_file);
        append_cookie_args(&mut args, valid_cookies_file.as_deref(), req.cookies_browser.as_deref());
        append_js_runtime_args(&mut args);

        if app_lib::downloader::should_apply_sponsorblock(clip_section.as_deref()) {
            if let Some(sb_cats) = req
                .sponsor_block
                .as_deref()
                .and_then(validate_sponsorblock_mode)
            {
                args.push("--sponsorblock-remove".to_string());
                args.push(sb_cats.to_string());
            }
        }

        if req.embed_metadata.unwrap_or(false) {
            args.push("--embed-metadata".to_string());
        }
        if req
            .embed_thumbnails
            .unwrap_or_else(|| req.embed_metadata.unwrap_or(false))
        {
            args.push("--embed-thumbnail".to_string());
            args.push("--convert-thumbnails".to_string());
            args.push("jpg".to_string());
            args.push("--ppa".to_string());
            args.push("ThumbnailsConvertor+ffmpeg_o:-q:v 2".to_string());
        }

        if req.format.as_deref() == Some("audio") {
            args.extend([
                "-x".into(),
                "--audio-format".into(),
                "mp3".into(),
                "--audio-quality".into(),
                "0".into(),
            ]);
        } else {
            let quality = req.quality.as_deref().unwrap_or("best");
            let codec = req.codec.as_deref().unwrap_or("H264");
            let filter = build_format_filter(quality, codec);
            args.extend([
                "-f".into(),
                filter,
                "--merge-output-format".into(),
                "mp4".into(),
            ]);
            if let Some(sort_order) = build_format_sort(codec) {
                args.extend(["-S".into(), sort_order.into()]);
            }
            if let Some(sub_lang) = req.subtitle_lang.as_deref().and_then(validate_subtitle_lang) {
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
        let url_for_lyrics = clean_url.clone();
        let has_cookies_browser = valid_cookies_file.is_none()
            && req
                .cookies_browser
                .as_deref()
                .and_then(validate_cookies_browser)
                .is_some();
        let cookies_for_lyrics = req
            .cookies_browser
            .as_deref()
            .and_then(validate_cookies_browser)
            .map(|s| s.to_string());
        args.push("--".to_string());
        args.push(clean_url);

        let is_audio = req.format.as_deref() == Some("audio");
        let mut current_args = args;
        let mut used_cookies = has_cookies_browser;

        for attempt in 0..2 {
            let Ok(mut child) = new_cmd(&yt_dlp)
                .args(&current_args)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
            else {
                let _ = tx
                    .send(Ok(Event::default().data(
                        r#"{"type":"error","error":"No se pudo iniciar yt-dlp"}"#,
                    )))
                    .await;
                return;
            };

            let stderr_task = child.stderr.take().map(|se| {
                tokio::spawn(async move {
                    let mut err_buf = String::new();
                    let mut err_lines = BufReader::new(se).lines();
                    while let Ok(Some(line)) = err_lines.next_line().await {
                        if !line.contains("WARNING:") {
                            err_buf.push_str(&line);
                            err_buf.push('\n');
                        }
                    }
                    err_buf
                })
            });

            let mut last_path = String::new(); let mut printed_path = String::new();
            let mut stream_pass: u32 = 0;
            let mut max_progress: f64 = 0.0;
            let mut parsed_meta: Option<ParsedTrackMeta> = None;
            if let Some(so) = child.stdout.take() {
                let mut lines = BufReader::new(so).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Some(fp) = line.strip_prefix("DOWNPLAY_FILEPATH:") { let t = fp.trim().trim_matches('"'); if !t.is_empty() { printed_path = t.to_string(); } continue; } if let Some(meta) = parse_track_meta_line(&line) {
                        parsed_meta = Some(meta);
                        continue;
                    }
                    if line.starts_with("[download] Destination: ") {
                        stream_pass = stream_pass.saturating_add(1);
                    }
                    if line.starts_with("[Merger]")
                        || line.starts_with("[ExtractAudio]")
                        || line.starts_with("[EmbedThumbnail]")
                        || line.starts_with("[Metadata]")
                        || line.starts_with("[ModifyChapters]")
                        || line.starts_with("[SplitChapters]")
                    {
                        max_progress = max_progress.max(99.0);
                        let payload = serde_json::json!({
                            "type": "progress",
                            "progress": max_progress,
                            "speed": "",
                            "eta": "",
                            "stage": "merging",
                        });
                        let _ = tx.send(Ok(Event::default().data(payload.to_string()))).await;
                    }
                    if let Some(parsed) = parse_progress_line(&line) {
                        let scaled = if is_audio {
                            parsed.progress * 0.98
                        } else if stream_pass <= 1 {
                            parsed.progress * 0.90
                        } else {
                            90.0 + parsed.progress * 0.09
                        };
                        max_progress = max_progress.max(scaled.min(99.0));
                        let payload = serde_json::json!({
                            "type": "progress",
                            "progress": max_progress,
                            "speed": parsed.speed,
                            "eta": parsed.eta,
                            "downloadedBytes": parsed.downloaded_bytes,
                            "totalBytes": parsed.total_bytes,
                            "speedBytes": parsed.speed_bytes,
                            "stage": "downloading",
                        });
                        let _ = tx
                            .send(Ok(Event::default().data(payload.to_string())))
                            .await;
                    }
                    if let Some(dest) = line
                        .strip_prefix("[download] Destination: ")
                        .or_else(|| line.strip_prefix("[Merger] Merging formats into "))
                        .or_else(|| line.strip_prefix("[ExtractAudio] Destination: "))
                    {
                        last_path = dest.trim().trim_matches('"').to_string();
                    }
                }
            }

            let status = child.wait().await;
            let stderr_text = match stderr_task {
                Some(h) => h.await.unwrap_or_default(),
                None => String::new(),
            };

            match status {
                Ok(s) if s.success() => {
                    let final_path = if !printed_path.is_empty() && Path::new(&printed_path).is_file() { printed_path } else if !last_path.is_empty() { last_path } else { target_dir };
                    let is_music = is_audio || parsed_meta.as_ref().map(|m| m.is_music).unwrap_or(false);
                    if is_audio && Path::new(&final_path).is_file() {
                        let meta = parsed_meta.unwrap_or_else(|| {
                            let (t, a) = infer_track_artist_from_stem(
                                Path::new(&final_path)
                                    .file_stem()
                                    .and_then(|st| st.to_str())
                                    .unwrap_or_default(),
                            );
                            ParsedTrackMeta {
                                is_music: true,
                                track: t,
                                artist: a,
                                duration_secs: None,
                            }
                        });
                        let saved_lrc = if !meta.track.trim().is_empty() {
                            tokio::time::timeout(
                                std::time::Duration::from_secs(5),
                                save_auto_lyrics_for_file(
                                    Path::new(&final_path),
                                    &meta.track,
                                    &meta.artist,
                                    meta.duration_secs,
                                    None,
                                    None,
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
                                fetch_yt_captions_fallback(
                                    &yt_dlp,
                                    Path::new(&final_path),
                                    &url_for_lyrics,
                                    caption_cookies,
                                    None,
                                    None,
                                    None,
                                ),
                            )
                            .await;
                        }
                    }
                    if let Some(pl_idx) = req.playlist_index {
                        let fp_order = final_path.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            record_playlist_order_entry(Path::new(&fp_order), pl_idx);
                        })
                        .await;
                    }
                    let payload = serde_json::json!({
                        "type": "complete",
                        "filePath": final_path,
                        "isMusic": is_music
                    });
                    let _ = tx
                        .send(Ok(Event::default().data(payload.to_string())))
                        .await;
                    break;
                }
                _ => {
                    if attempt == 0 && used_cookies && is_cookie_db_lock_error(&stderr_text) {
                        current_args = strip_cookies_args(&current_args);
                        used_cookies = false;
                        continue;
                    }
                    let msg = if stderr_text.trim().is_empty() {
                        "Error en la descarga".to_string()
                    } else {
                        enrich_yt_dlp_error(&stderr_text)
                    };
                    let payload = serde_json::json!({
                        "type": "error",
                        "error": msg
                    });
                    let _ = tx
                        .send(Ok(Event::default().data(payload.to_string())))
                        .await;
                    break;
                }
            }
        }
    });

    Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default())
}

fn scan_server_dir(
    dir: &Path,
    items: &mut Vec<serde_json::Value>,
    recurse_subdirs: bool,
    folder_name: Option<&str>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let order_map = load_playlist_order_map(dir);
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() && recurse_subdirs {
            if is_safe_user_dir(&path) {
                let sub = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string());
                scan_server_dir(&path, items, false, sub.as_deref());
            }
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(is_temp_media_file)
        {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default();
        let is_video = is_video_ext(&ext);
        let is_audio = is_audio_ext(&ext);
        if !is_video && !is_audio {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let created_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let file_name = path.file_name().and_then(|s| s.to_str()).unwrap_or_default();
        let playlist_index = order_map.get(&file_name.to_lowercase()).copied();
        items.push(serde_json::json!({
            "id": format!("local_{created_at}_{}", items.len()),
            "title": path.file_stem().and_then(|s| s.to_str()).unwrap_or_default(),
            "fileName": file_name,
            "filePath": path.to_string_lossy(),
            "format": if is_video { "video" } else { "audio" },
            "ext": ext.to_uppercase(),
            "sizeBytes": meta.len(),
            "createdAt": created_at,
            "folderName": folder_name,
            "playlistIndex": playlist_index,
            "hasLyrics": if is_video { serde_json::Value::Null } else { serde_json::Value::Bool(path.with_extension("lrc").is_file()) },
        }));
    }
}

#[derive(Deserialize)]
struct DeleteFileRequest {
    path: String,
}

async fn delete_folder_endpoint(Json(req): Json<DeleteFileRequest>) -> impl IntoResponse {
    let raw = Path::new(&req.path);
    let Some(canonical) = canonicalize_within_allowed_roots(raw) else {
        return (StatusCode::FORBIDDEN, "Path outside allowed media directories").into_response();
    };
    if !canonical.is_dir() {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    let has_allowed_parent = canonical
        .parent()
        .and_then(canonicalize_within_allowed_roots)
        .is_some();
    if !has_allowed_parent {
        return (StatusCode::FORBIDDEN, "Cannot delete root folder").into_response();
    }
    let res = tokio::task::spawn_blocking(move || {
        trash::delete(&canonical).map_err(|e| format!("Recycle failed: {e}"))
    })
    .await;
    match res {
        Ok(Ok(())) => Json(serde_json::json!({ "ok": true })).into_response(),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, format!("Delete task failed: {e}")).into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MoveFileRequest {
    path: String,
    target_folder: String,
}

async fn move_file_endpoint(Json(req): Json<MoveFileRequest>) -> impl IntoResponse {
    let raw = Path::new(&req.path);
    if !is_allowed_media_ext(raw) {
        return (StatusCode::FORBIDDEN, "Forbidden file type").into_response();
    }
    let Some(src_canonical) = canonicalize_within_allowed_roots(raw) else {
        return (StatusCode::FORBIDDEN, "Path outside allowed media directories").into_response();
    };
    let Some(dest_canonical) = canonicalize_within_allowed_roots(Path::new(&req.target_folder)) else {
        return (StatusCode::FORBIDDEN, "Destination outside allowed media directories").into_response();
    };
    let res = tokio::task::spawn_blocking(move || {
        let moved = move_media_file_to_dir(&src_canonical, &dest_canonical)?;
        remove_playlist_order_entry(&src_canonical);
        Ok::<String, String>(moved.to_string_lossy().to_string())
    })
    .await;
    match res {
        Ok(Ok(new_path)) => Json(serde_json::json!({ "ok": true, "path": new_path })).into_response(),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, format!("Move task failed: {e}")).into_response(),
    }
}

async fn delete_file_endpoint(Json(req): Json<DeleteFileRequest>) -> impl IntoResponse {
    let raw = Path::new(&req.path);
    if !is_allowed_media_ext(raw) {
        return (StatusCode::FORBIDDEN, "Forbidden file type").into_response();
    }
    let Some(canonical) = canonicalize_within_allowed_roots(raw) else {
        return (StatusCode::FORBIDDEN, "Path outside allowed media directories").into_response();
    };
    if !canonical.is_file() {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    }
    let res = tokio::task::spawn_blocking(move || {
        let mut to_trash = vec![canonical.clone()];
        let lrc = canonical.with_extension("lrc");
        if lrc.is_file() {
            to_trash.push(lrc);
        }
        trash::delete_all(&to_trash).map_err(|e| format!("Recycle failed: {e}"))?;
        remove_playlist_order_entry(&canonical);
        Ok::<(), String>(())
    })
    .await;
    match res {
        Ok(Ok(())) => Json(serde_json::json!({ "ok": true })).into_response(),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, e).into_response(),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, format!("Delete task failed: {e}")).into_response(),
    }
}

async fn library(Query(q): Query<LibraryQuery>) -> impl IntoResponse {
    let dir_path = q
        .dir
        .filter(|d| !d.trim().is_empty())
        .unwrap_or_else(|| default_downloads_dir().to_string_lossy().to_string());

    let Ok(canonical_dir) = register_existing_root(Path::new(&dir_path)) else {
        return Json(Vec::<serde_json::Value>::new());
    };

    let items = tokio::task::spawn_blocking(move || {
        let mut items = Vec::new();
        scan_server_dir(&canonical_dir, &mut items, true, None);
        items
    })
    .await
    .unwrap_or_default();
    Json(items)
}

async fn stream(Query(q): Query<StreamQuery>, headers: HeaderMap) -> Response {
    let Some(path_str) = q.path else {
        return (StatusCode::BAD_REQUEST, "Missing path").into_response();
    };
    let raw_path = Path::new(&path_str);
    if !is_allowed_media_ext(raw_path) {
        return (StatusCode::FORBIDDEN, "Forbidden file type").into_response();
    }
    let Some(path) = canonicalize_within_allowed_roots(raw_path) else {
        return (StatusCode::FORBIDDEN, "Path outside allowed media directories").into_response();
    };

    let content_type = mime_type_for(&path);

    if let Some(range_val) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        let Ok(mut file) = tokio::fs::File::open(&path).await else {
            return (StatusCode::NOT_FOUND, "Not found").into_response();
        };
        let Ok(meta) = file.metadata().await else {
            return (StatusCode::NOT_FOUND, "Not found").into_response();
        };
        if !meta.is_file() {
            return (StatusCode::NOT_FOUND, "Not a file").into_response();
        }
        let total = meta.len();

        if let Some((start, end)) = parse_range(range_val, total) {
            let len = (end - start + 1) as usize;
            let mut buf = vec![0u8; len];
            if file.seek(SeekFrom::Start(start)).await.is_ok()
                && file.read_exact(&mut buf).await.is_ok()
            {
                return Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_TYPE, content_type)
                    .header(header::CONTENT_LENGTH, len.to_string())
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    )
                    .header(header::ACCEPT_RANGES, "bytes")
                    .body(Body::from(buf))
                    .unwrap_or_default();
            }
        }
        return Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .body(Body::empty())
            .unwrap_or_default();
    }

    let Ok(mut async_file) = tokio::fs::File::open(&path).await else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    let Ok(meta) = async_file.metadata().await else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    if !meta.is_file() {
        return (StatusCode::NOT_FOUND, "Not a file").into_response();
    }
    let total = meta.len();

    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, std::io::Error>>(4);
    tokio::spawn(async move {
        let mut buf = vec![0u8; STREAM_BUF_SIZE];
        loop {
            match async_file.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    if tx.send(Ok(buf[..n].to_vec())).await.is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.send(Err(e)).await;
                    break;
                }
            }
        }
    });

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, total.to_string())
        .header(header::ACCEPT_RANGES, "bytes")
        .body(Body::from_stream(ReceiverStream::new(rx)))
        .unwrap_or_default()
}

fn stream_url_for_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let encoded = percent_encoding::utf8_percent_encode(
        &raw,
        percent_encoding::NON_ALPHANUMERIC,
    );
    format!("/api/stream?path={encoded}")
}

async fn sidecars(Query(q): Query<SidecarQuery>) -> impl IntoResponse {
    let Some(canonical) = canonicalize_within_allowed_roots(Path::new(&q.path)) else {
        return Json(serde_json::json!({ "subtitles": [], "lrcUrl": null }));
    };
    let discovered = tokio::task::spawn_blocking(move || discover_sidecars(&canonical))
        .await
        .ok();
    let Some(discovered) = discovered else {
        return Json(serde_json::json!({ "subtitles": [], "lrcUrl": null }));
    };
    let subtitles: Vec<serde_json::Value> = discovered
        .subtitles
        .into_iter()
        .map(|(lang, p)| {
            serde_json::json!({
                "lang": lang,
                "url": stream_url_for_path(&p),
            })
        })
        .collect();
    let lrc_url = discovered.lrc.map(|p| stream_url_for_path(&p));
    Json(serde_json::json!({
        "subtitles": subtitles,
        "lrcUrl": lrc_url,
    }))
}

async fn lyrics_for_file(Query(q): Query<LyricsQuery>) -> Response {
    let Some(canonical) = canonicalize_within_allowed_roots(Path::new(&q.path)) else {
        return (StatusCode::FORBIDDEN, "Access denied").into_response();
    };
    if !canonical.is_file() {
        return (StatusCode::NOT_FOUND, "File not found").into_response();
    }
    let existing = canonical.with_extension("lrc");
    if existing.is_file() {
        return Json(serde_json::json!({ "lrcUrl": stream_url_for_path(&existing) })).into_response();
    }
    let (fb_track, fb_artist) = infer_track_artist_from_stem(
        canonical
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default(),
    );
    let track = q
        .track
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(fb_track);
    let artist = q
        .artist
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(fb_artist);
    if track.is_empty() {
        return Json(serde_json::json!({ "lrcUrl": null })).into_response();
    }
    let saved = tokio::time::timeout(
        std::time::Duration::from_secs(6),
        save_auto_lyrics_for_file(&canonical, &track, &artist, q.duration, None, None),
    )
    .await
    .ok()
    .flatten();
    Json(serde_json::json!({ "lrcUrl": saved.map(|p| stream_url_for_path(&p)) })).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportPlaylistReq {
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsePlaylistTextReq {
    content: String,
    filename: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MatchTracksReq {
    tracks: Vec<ImportedTrack>,
    mode: Option<String>,
    session_id: Option<String>,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
}

async fn import_playlist_handler(Json(req): Json<ImportPlaylistReq>) -> Response {
    match import_external_playlist_url(&req.url).await {
        Ok(pl) => Json(pl).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))).into_response(),
    }
}

async fn parse_playlist_text_handler(Json(req): Json<ParsePlaylistTextReq>) -> Response {
    match parse_playlist_text_impl(&req.content, req.filename.as_deref()) {
        Ok(pl) => Json(pl).into_response(),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))).into_response(),
    }
}

async fn match_tracks_handler(Json(req): Json<MatchTracksReq>) -> impl IntoResponse {
    let (tx, rx) = mpsc::channel::<Result<Event, Infallible>>(1024);
    tokio::spawn(async move {
        let Some(yt_dlp) = resolve_bin("yt-dlp") else {
            let _ = tx
                .send(Ok(Event::default().data(
                    r#"{"type":"error","error":"No se encontró el binario yt-dlp"}"#,
                )))
                .await;
            return;
        };
        let session_id = req.session_id.unwrap_or_else(|| format!("web_{}", std::process::id()));
        let sid_progress = session_id.clone();
        let tx_progress = tx.clone();
        let mode = req.mode.unwrap_or_else(|| "audio".to_string());
        let matches = match_tracks_with_yt_dlp(
            &yt_dlp,
            req.tracks,
            &mode,
            session_id,
            req.cookies_browser,
        req.cookies_file,
            move |completed, total, item| {
                let payload = MatchProgressPayload {
                    session_id: sid_progress.clone(),
                    completed,
                    total,
                    item,
                };
                if let Ok(json_str) = serde_json::to_string(&serde_json::json!({
                    "type": "progress",
                    "completed": payload.completed,
                    "total": payload.total,
                    "item": payload.item,
                })) {
                    let _ = tx_progress.try_send(Ok(Event::default().data(json_str)));
                }
            },
        )
        .await;

        let done_payload = serde_json::json!({
            "type": "complete",
            "matches": matches,
        });
        let _ = tx
            .send(Ok(Event::default().data(done_payload.to_string())))
            .await;
    });
    Sse::new(ReceiverStream::new(rx)).keep_alive(KeepAlive::default())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CancelMatchReq {
    session_id: String,
}

async fn cancel_match_handler(Json(req): Json<CancelMatchReq>) -> impl IntoResponse {
    let cancelled = cancel_match_session(&req.session_id);
    Json(serde_json::json!({ "cancelled": cancelled }))
}

#[tokio::main]
async fn main() {
    let dl_dir = default_downloads_dir();
    let _ = register_existing_root(&dl_dir);

    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
    let port = std::env::var("PORT").unwrap_or_else(|_| "4000".to_string());
    let addr = format!("{host}:{port}");

    let allowed_origins: Vec<HeaderValue> = ALLOWED_ORIGINS
        .iter()
        .filter_map(|o| o.parse::<HeaderValue>().ok())
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(allowed_origins))
        .allow_methods([Method::GET, Method::POST, Method::HEAD, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::RANGE, header::AUTHORIZATION]);

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/engine-status", get(engine_status))
        .route("/api/test-cookies", post(test_cookies_handler))
        .route("/api/info", get(info))
        .route("/api/download", post(download))
        .route("/api/library", get(library))
        .route("/api/delete-file", post(delete_file_endpoint))
        .route("/api/move-file", post(move_file_endpoint))
        .route("/api/delete-folder", post(delete_folder_endpoint))
        .route("/api/stream", get(stream))
        .route("/api/sidecars", get(sidecars))
        .route("/api/lyrics", get(lyrics_for_file))
        .route("/api/translate-lyrics", post(translate_lyrics_handler))
        .route("/api/import-playlist", post(import_playlist_handler))
        .route("/api/parse-playlist-text", post(parse_playlist_text_handler))
        .route("/api/match-tracks", post(match_tracks_handler))
        .route("/api/cancel-match", post(cancel_match_handler))
        .layer(middleware::from_fn(security_guard))
        .layer(cors);

    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("bind port");
    println!("Down-Play Rust Server listening on http://{addr}");
    axum::serve(listener, app).await.expect("serve");
}
