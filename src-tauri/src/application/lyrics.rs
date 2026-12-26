use regex::Regex;
use reqwest::Client;
use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibRecord {
    synced_lyrics: Option<String>,
    duration: Option<f64>,
    track_name: Option<String>,
    artist_name: Option<String>,
}

fn lyrics_http_client() -> Option<&'static Client> {
    static LYRICS_CLIENT: OnceLock<Option<Client>> = OnceLock::new();
    LYRICS_CLIENT
        .get_or_init(|| {
            Client::builder()
                .timeout(Duration::from_secs(10))
                .user_agent(concat!("Down-Play/", env!("CARGO_PKG_VERSION")))
                .build()
                .ok()
        })
        .as_ref()
}

fn parse_vtt_timestamp(raw: &str) -> Option<f64> {
    let trimmed = raw.trim().replace(',', ".");
    let parts: Vec<&str> = trimmed.split(':').collect();
    match parts.len() {
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let s: f64 = parts[1].trim().parse().ok()?;
            Some(m * 60.0 + s)
        }
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let s: f64 = parts[2].trim().parse().ok()?;
            Some(h * 3600.0 + m * 60.0 + s)
        }
        _ => None,
    }
}

fn format_lrc_timestamp(seconds: f64) -> String {
    let clamped = if seconds.is_finite() && seconds > 0.0 {
        seconds
    } else {
        0.0
    };
    let total_centis = (clamped * 100.0).round() as u64;
    let mins = total_centis / 6000;
    let secs = (total_centis % 6000) / 100;
    let centis = total_centis % 100;
    format!("[{mins:02}:{secs:02}.{centis:02}]")
}

/// Converts WebVTT cues into deduplicated `[mm:ss.xx]` LRC lines.
pub fn parse_vtt_to_lrc(vtt: &str) -> Option<String> {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let tag_re = TAG_RE.get_or_init(|| Regex::new(r"<[^>]+>").expect("valid tag regex"));

    let mut out_lines: Vec<String> = Vec::new();
    let mut prev_text = String::new();
    let mut current_start: Option<f64> = None;
    let mut cue_texts: Vec<String> = Vec::new();

    let flush_cue = |start_opt: Option<f64>,
                     texts: &mut Vec<String>,
                     prev: &mut String,
                     out: &mut Vec<String>| {
        if let Some(start) = start_opt {
            let combined = texts.join(" ").split_whitespace().collect::<Vec<_>>().join(" ");
            let clean = tag_re.replace_all(&combined, "").trim().to_string();
            if !clean.is_empty() && clean != *prev {
                out.push(format!("{} {}", format_lrc_timestamp(start), clean));
                *prev = clean;
            }
        }
        texts.clear();
    };

    for raw_line in vtt.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            flush_cue(current_start.take(), &mut cue_texts, &mut prev_text, &mut out_lines);
            continue;
        }
        if line == "WEBVTT" || line.starts_with("Kind:") || line.starts_with("Language:") {
            continue;
        }
        if let Some((start_raw, _rest)) = line.split_once("-->") {
            flush_cue(current_start.take(), &mut cue_texts, &mut prev_text, &mut out_lines);
            current_start = parse_vtt_timestamp(start_raw);
            continue;
        }
        if current_start.is_some() {
            cue_texts.push(line.to_string());
        }
    }
    flush_cue(current_start.take(), &mut cue_texts, &mut prev_text, &mut out_lines);

    if out_lines.is_empty() {
        None
    } else {
        Some(out_lines.join("\n"))
    }
}

fn normalize_tokens(raw: &str) -> Vec<String> {
    raw.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect()
}

fn compact_alnum(raw: &str) -> String {
    raw.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn clean_artist_for_match(raw: &str) -> String {
    let trimmed = raw.trim();
    let no_topic = trimmed
        .strip_suffix(" - Topic")
        .or_else(|| trimmed.strip_suffix(" - topic"))
        .unwrap_or(trimmed);
    no_topic
        .trim_end_matches(|c: char| c.is_whitespace())
        .to_string()
}

fn token_overlap_ratio(a: &str, b: &str) -> f64 {
    let ca = compact_alnum(a);
    let cb = compact_alnum(b);
    if !ca.is_empty() && ca == cb {
        return 1.0;
    }
    let ta = normalize_tokens(a);
    let tb: std::collections::HashSet<String> = normalize_tokens(b).into_iter().collect();
    if ta.is_empty() || tb.is_empty() {
        return if !ca.is_empty() && !cb.is_empty() && (ca.contains(&cb) || cb.contains(&ca)) {
            0.75
        } else {
            0.0
        };
    }
    let hits = ta.iter().filter(|t| tb.contains(*t)).count();
    hits as f64 / ta.len() as f64
}

fn artists_match(target_artist: &str, cand_artist: &str) -> bool {
    let ta = clean_artist_for_match(target_artist);
    let ca = clean_artist_for_match(cand_artist);
    if ta.is_empty() {
        return true;
    }
    if ca.is_empty() {
        return false;
    }
    let cta = compact_alnum(&ta);
    let cca = compact_alnum(&ca);
    if !cta.is_empty() && !cca.is_empty() && (cca.contains(&cta) || cta.contains(&cca)) {
        return true;
    }
    let tokens_a = normalize_tokens(&ta);
    let tokens_b: std::collections::HashSet<String> = normalize_tokens(&ca).into_iter().collect();
    tokens_a.iter().any(|t| tokens_b.contains(t))
}

fn has_cjk_or_hangul_script(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x1100..=0x11FF
                | 0x3040..=0x30FF
                | 0x3130..=0x318F
                | 0x3400..=0x4DBF
                | 0x4E00..=0x9FFF
                | 0xAC00..=0xD7AF
        )
    })
}

fn pick_best_lrclib_record(
    records: Vec<LrclibRecord>,
    target_track: &str,
    target_artist: &str,
    duration_secs: Option<f64>,
) -> Option<String> {
    let clean_target_track = clean_track_query(target_track);
    let clean_target_artist = clean_artist_for_match(target_artist);
    let mut best_score = f64::NEG_INFINITY;
    let mut best_lyrics: Option<String> = None;

    for rec in records {
        let Some(lyrics) = rec.synced_lyrics.map(|s| s.trim().to_string()) else {
            continue;
        };
        if lyrics.is_empty() {
            continue;
        }
        let cand_track = rec.track_name.as_deref().unwrap_or("");
        let cand_artist = rec.artist_name.as_deref().unwrap_or("");

        let track_ratio = if clean_target_track.is_empty() || cand_track.is_empty() {
            0.5
        } else {
            token_overlap_ratio(&clean_target_track, &clean_track_query(cand_track))
        };
        if !clean_target_track.is_empty() && !cand_track.is_empty() && track_ratio < 0.5 {
            continue;
        }

        if !clean_target_artist.is_empty() {
            if !artists_match(&clean_target_artist, cand_artist) {
                continue;
            }
        } else if !cand_track.is_empty() && track_ratio < 0.8 {
            continue;
        }

        let diff = match (duration_secs, rec.duration) {
            (Some(target), Some(cand)) if target > 0.0 && cand > 0.0 => Some((target - cand).abs()),
            _ => None,
        };
        if let Some(d) = diff {
            if d > 12.0 || (clean_target_artist.is_empty() && d > 4.0) {
                continue;
            }
        }

        let script_bonus = if has_cjk_or_hangul_script(&lyrics) {
            8.0
        } else {
            0.0
        };
        let score = track_ratio * 50.0
            + if !clean_target_artist.is_empty() { 30.0 } else { 0.0 }
            + script_bonus
            - diff.unwrap_or(5.0);
        if score > best_score {
            best_score = score;
            best_lyrics = Some(lyrics);
        }
    }

    best_lyrics
}

fn clean_track_query(raw: &str) -> String {
    static PAREN_NOISE_RE: OnceLock<Regex> = OnceLock::new();
    let re = PAREN_NOISE_RE.get_or_init(|| {
        Regex::new(r"(?i)[\(\[](?:\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|video\s*oficial|letra(?:\s*oficial)?|video\s*clip|videoclip|visualizer|remastered|full\s*hd|1080p|60fps|m/v|mv|hd|4k|lyrics?|audio)\s*)+[\)\]]")
            .expect("valid cleanup regex")
    });
    re.replace_all(raw, " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Queries LRCLIB (`get` then `search`) for synced `[mm:ss.xx]` lyrics.
pub async fn fetch_lrclib_synced_lyrics(
    track: &str,
    artist: &str,
    duration_secs: Option<f64>,
) -> Option<String> {
    let clean_track = clean_track_query(track);
    if clean_track.is_empty() {
        return None;
    }
    let clean_artist = artist
        .trim()
        .strip_suffix(" - Topic")
        .unwrap_or(artist.trim())
        .to_string();

    let client = lyrics_http_client()?;

    let mut get_fallback: Option<LrclibRecord> = None;

    if !clean_artist.is_empty() {
        let req = client
            .get("https://lrclib.net/api/get")
            .query(&[
                ("track_name", clean_track.as_str()),
                ("artist_name", clean_artist.as_str()),
            ]);
        let resp_opt = if let Some(d) = duration_secs.filter(|d| d.is_finite() && *d > 0.0) {
            let dur_str = format!("{}", d.round() as u64);
            req.try_clone()
                .map(|r| r.query(&[("duration", dur_str.as_str())]))
                .unwrap_or(req)
                .send()
                .await
                .ok()
        } else {
            req.send().await.ok()
        };
        if let Some(resp) = resp_opt {
            if resp.status().is_success() {
                if let Ok(rec) = resp.json::<LrclibRecord>().await {
                    if let Some(synced) = rec.synced_lyrics.as_deref().filter(|s| !s.trim().is_empty()) {
                        if has_cjk_or_hangul_script(synced) {
                            return Some(synced.to_string());
                        }
                        get_fallback = Some(rec);
                    }
                }
            }
        }
    }

    if !clean_artist.is_empty() {
        if let Ok(resp) = client
            .get("https://lrclib.net/api/search")
            .query(&[
                ("track_name", clean_track.as_str()),
                ("artist_name", clean_artist.as_str()),
            ])
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(mut candidates) = resp.json::<Vec<LrclibRecord>>().await {
                    if let Some(fb) = get_fallback.take() {
                        candidates.push(fb);
                    }
                    if let Some(found) = pick_best_lrclib_record(
                        candidates,
                        &clean_track,
                        &clean_artist,
                        duration_secs,
                    ) {
                        return Some(found);
                    }
                }
            }
        }
    }

    let search_q = if clean_artist.is_empty() {
        clean_track.clone()
    } else {
        format!("{clean_artist} {clean_track}")
    };
    if let Ok(resp) = client
        .get("https://lrclib.net/api/search")
        .query(&[("q", search_q.as_str())])
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(mut candidates) = resp.json::<Vec<LrclibRecord>>().await {
                if let Some(fb) = get_fallback.take() {
                    candidates.push(fb);
                }
                if let Some(found) =
                    pick_best_lrclib_record(candidates, &clean_track, &clean_artist, duration_secs)
                {
                    return Some(found);
                }
            }
        }
    }
    get_fallback.and_then(|r| r.synced_lyrics.filter(|s| !s.trim().is_empty()))
}

#[derive(Debug, Clone, Default)]
pub struct EmbeddedAudioMetadata {
    pub lyrics: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
}

fn unescape_ffmetadata(s: &str) -> String {
    s.replace("\\=", "=")
        .replace("\\;", ";")
        .replace("\\#", "#")
        .replace("\\\\", "\\")
}

/// Reads embedded `lyrics`, `title`, and `artist` tags from an audio file in a single `ffmpeg` pass.
pub fn read_embedded_audio_ffmetadata(
    ffmpeg: &Path,
    media_path: &Path,
) -> Option<EmbeddedAudioMetadata> {
    let mut cmd = crate::downloader::new_std_command(ffmpeg);
    let out = cmd
        .args(["-v", "error", "-i"])
        .arg(media_path)
        .args(["-f", "ffmetadata", "-"])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut title: Option<String> = None;
    let mut artist: Option<String> = None;
    let mut album_artist: Option<String> = None;
    let mut collecting_lyrics = false;
    let mut lyrics_buf = String::new();

    for line in text.lines() {
        if collecting_lyrics {
            if let Some(stripped) = line.strip_suffix('\\') {
                lyrics_buf.push_str(stripped);
                lyrics_buf.push('\n');
            } else {
                lyrics_buf.push_str(line);
                collecting_lyrics = false;
            }
            continue;
        }

        let lower = line.to_ascii_lowercase();
        if lyrics_buf.is_empty()
            && (lower.starts_with("lyrics=") || lower.starts_with("lyrics-"))
        {
            if let Some((_, rest)) = line.split_once('=') {
                if let Some(stripped) = rest.strip_suffix('\\') {
                    lyrics_buf.push_str(stripped);
                    lyrics_buf.push('\n');
                    collecting_lyrics = true;
                } else {
                    lyrics_buf.push_str(rest);
                }
                continue;
            }
        }

        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim().to_ascii_lowercase();
            let val = unescape_ffmetadata(v).trim().to_string();
            if val.is_empty() {
                continue;
            }
            match key.as_str() {
                "title" if title.is_none() => title = Some(val),
                "artist" if artist.is_none() => artist = Some(val),
                "album_artist" if album_artist.is_none() => album_artist = Some(val),
                _ => {}
            }
        }
    }

    let lyrics = if lyrics_buf.trim().is_empty() {
        None
    } else {
        let unescaped = unescape_ffmetadata(&lyrics_buf);
        if unescaped.contains('[') && unescaped.contains(':') && unescaped.contains(']') {
            Some(unescaped)
        } else {
            None
        }
    };

    Some(EmbeddedAudioMetadata {
        lyrics,
        title,
        artist: artist.or(album_artist),
    })
}

/// Reads embedded `title` and `artist` tags from an audio file using `ffmpeg`.
pub fn read_embedded_audio_tags(
    ffmpeg: &Path,
    media_path: &Path,
) -> Option<(Option<String>, Option<String>)> {
    let meta = read_embedded_audio_ffmetadata(ffmpeg, media_path)?;
    Some((meta.title, meta.artist))
}

#[derive(Debug, Clone)]
pub struct DiscoveredSidecars {
    pub subtitles: Vec<(String, PathBuf)>,
    pub lrc: Option<PathBuf>,
}

/// Discovers sibling `.vtt` subtitle tracks and `.lrc` lyrics files matching `media_path`'s stem.
pub fn discover_sidecars(media_path: &Path) -> DiscoveredSidecars {
    let mut result = DiscoveredSidecars {
        subtitles: Vec::new(),
        lrc: None,
    };
    let Some(parent) = media_path.parent() else {
        return result;
    };
    let Some(stem) = media_path.file_stem().and_then(|s| s.to_str()) else {
        return result;
    };
    let prefix = format!("{stem}.");
    let Ok(entries) = std::fs::read_dir(parent) else {
        return result;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with(&prefix) {
            continue;
        }
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
        if ext.eq_ignore_ascii_case("vtt") {
            let middle = &name[prefix.len()..name.len().saturating_sub(ext.len() + 1)];
            let lang = if middle.trim().is_empty() {
                "sub".to_string()
            } else {
                middle.trim().to_string()
            };
            result.subtitles.push((lang, p));
        } else if ext.eq_ignore_ascii_case("lrc") && result.lrc.is_none() {
            result.lrc = Some(p);
        }
    }
    result.subtitles.sort_by(|a, b| a.0.cmp(&b.0));
    result
}

/// Looks for a sibling `.vtt` subtitle file matching `media_path`'s stem and converts it to LRC.
pub fn find_and_convert_sibling_vtt(media_path: &Path) -> Option<String> {
    let sidecars = discover_sidecars(media_path);
    for (_lang, p) in sidecars.subtitles {
        if let Ok(content) = std::fs::read_to_string(&p) {
            if let Some(lrc) = parse_vtt_to_lrc(&content) {
                return Some(lrc);
            }
        }
    }
    None
}

/// Infers `(track, artist)` from a file stem such as `"Artist - Song"` or `"Artist_Song"`.
pub fn infer_track_artist_from_stem(stem: &str) -> (String, String) {
    let normalized = stem.replace('_', " ");
    let trimmed = normalized.trim();
    if let Some((artist, track)) = trimmed.split_once(" - ") {
        let a = artist.trim();
        let t = track.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string());
        }
    }
    (trimmed.to_string(), String::new())
}

/// Automatically saves synced lyrics by embedding them into `media_path` (when `ffmpeg` is
/// available) and/or caching `<hash>.lrc` in `lyrics_cache_dir` — never writing `.lrc` into the
/// user's download folder.
pub async fn save_auto_lyrics_for_file(
    media_path: &Path,
    track: &str,
    artist: &str,
    duration_secs: Option<f64>,
    ffmpeg: Option<&Path>,
    lyrics_cache_dir: Option<&Path>,
) -> Option<PathBuf> {
    let lrc_existing = media_path.with_extension("lrc");
    if lrc_existing.is_file() {
        return Some(lrc_existing);
    }

    if let Some(cache_dir) = lyrics_cache_dir {
        if let Some(cached) = read_cached_lrc_path(cache_dir, media_path) {
            return Some(cached);
        }
    }

    let synced = match fetch_lrclib_synced_lyrics(track, artist, duration_secs).await {
        Some(s) => Some(s),
        None => find_and_convert_sibling_vtt(media_path),
    }?;

    if let Some(ff) = ffmpeg {
        let ff_owned = ff.to_path_buf();
        let mp_owned = media_path.to_path_buf();
        let synced_owned = synced.clone();
        let _ = tokio::task::spawn_blocking(move || {
            embed_lyrics_in_audio(&ff_owned, &mp_owned, &synced_owned)
        })
        .await;
    }

    if let Some(cache_dir) = lyrics_cache_dir {
        if let Some(cached) = write_cached_lrc(cache_dir, media_path, &synced) {
            return Some(cached);
        }
    }
    None
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibSearchRecord {
    id: Option<u64>,
    track_name: Option<String>,
    artist_name: Option<String>,
    album_name: Option<String>,
    duration: Option<f64>,
    synced_lyrics: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricsSearchCandidate {
    pub id: u64,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: Option<String>,
    pub duration: Option<f64>,
    pub synced_lyrics: String,
    pub preview: String,
}

fn format_lrclib_candidates(records: Vec<LrclibSearchRecord>) -> Vec<LyricsSearchCandidate> {
    let mut out = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    let mut fallback_idx: u64 = 1;
    for rec in records {
        let Some(raw_lrc) = rec.synced_lyrics.as_deref() else {
            continue;
        };
        let trimmed = raw_lrc.trim();
        if trimmed.is_empty() {
            continue;
        }
        let id = rec.id.unwrap_or_else(|| {
            let next = fallback_idx;
            fallback_idx += 1;
            next
        });
        if !seen_ids.insert(id) {
            continue;
        }
        let preview = trimmed
            .lines()
            .filter_map(|line| {
                let text = line
                    .split(']')
                    .next_back()
                    .unwrap_or(line)
                    .trim();
                if text.is_empty() {
                    None
                } else {
                    Some(text.to_string())
                }
            })
            .take(2)
            .collect::<Vec<_>>()
            .join(" / ");
        out.push(LyricsSearchCandidate {
            id,
            track_name: rec.track_name.unwrap_or_default(),
            artist_name: rec.artist_name.unwrap_or_default(),
            album_name: rec.album_name.filter(|s| !s.trim().is_empty()),
            duration: rec.duration,
            synced_lyrics: format!("{trimmed}\n"),
            preview,
        });
        if out.len() >= 12 {
            break;
        }
    }
    out
}

pub async fn search_lrclib_candidates(
    query: &str,
    artist: Option<&str>,
) -> Result<Vec<LyricsSearchCandidate>, String> {
    let client = lyrics_http_client()
        .ok_or_else(|| "No HTTP client available for LRCLIB search".to_string())?;
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Ok(Vec::new());
    }
    let clean_query = clean_track_query(trimmed_query);
    let q_val = if clean_query.is_empty() {
        trimmed_query.to_string()
    } else {
        clean_query
    };

    let mut params: Vec<(&str, String)> = vec![("q", q_val)];
    if let Some(a) = artist.map(str::trim).filter(|s| !s.is_empty()) {
        params.push(("artist_name", clean_artist_for_match(a)));
    }

    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&params)
        .send()
        .await
        .map_err(|e| format!("LRCLIB request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("LRCLIB search failed ({})", resp.status()));
    }

    let records = resp
        .json::<Vec<LrclibSearchRecord>>()
        .await
        .map_err(|e| format!("Failed to parse LRCLIB response: {e}"))?;

    Ok(format_lrclib_candidates(records))
}

pub fn save_manual_lyrics_for_file(
    media_path: &Path,
    lrc_content: &str,
    ffmpeg: Option<&Path>,
    lyrics_cache_dir: Option<&Path>,
) -> Option<PathBuf> {
    let trimmed = lrc_content.trim();
    if trimmed.is_empty() {
        return None;
    }
    let normalized = format!("{trimmed}\n");
    if let Some(ff) = ffmpeg {
        embed_lyrics_in_audio(ff, media_path, &normalized);
    }
    let sidecar_lrc = media_path.with_extension("lrc");
    if sidecar_lrc.is_file() {
        let _ = std::fs::write(&sidecar_lrc, &normalized);
        return Some(sidecar_lrc);
    }
    if let Some(cache_dir) = lyrics_cache_dir {
        if let Some(cached) = write_cached_lrc(cache_dir, media_path, &normalized) {
            return Some(cached);
        }
    }
    None
}

/// Best-effort YouTube captions fallback when LRCLIB has no synced lyrics for an audio download.
/// Downloads temporary `.vtt` files into `std::env::temp_dir()`, converts to LRC, and embeds
/// directly into `media_path` without leaving `.vtt` or `.lrc` files in the download folder.
pub async fn fetch_yt_captions_fallback(
    yt_dlp: &Path,
    media_path: &Path,
    url: &str,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
    ffmpeg: Option<&Path>,
    lyrics_cache_dir: Option<&Path>,
) -> Option<PathBuf> {
    let lrc_existing = media_path.with_extension("lrc");
    if lrc_existing.is_file() {
        return Some(lrc_existing);
    }
    let tmp_dir = std::env::temp_dir().join(format!(
        "downplay_ytcaps_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let _ = std::fs::create_dir_all(&tmp_dir);
    let output_tpl = tmp_dir.join("cap.%(ext)s");

    let mut cmd = tokio::process::Command::new(yt_dlp);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x0800_0000);
    }
    let mut args = vec![
        "--skip-download".to_string(),
        "--write-subs".to_string(),
        "--write-auto-subs".to_string(),
        "--sub-langs".to_string(),
        "es,en".to_string(),
        "--convert-subs".to_string(),
        "vtt".to_string(),
        "--no-warnings".to_string(),
        "--no-playlist".to_string(),
        "-o".to_string(),
        output_tpl.to_string_lossy().to_string(),
    ];
    crate::downloader::append_cookie_args(&mut args, cookies_file, cookies_browser);
    args.push("--".to_string());
    args.push(url.to_string());

    let output = tokio::time::timeout(
        Duration::from_secs(5),
        cmd.args(&args)
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .output(),
    )
    .await
    .ok()
    .and_then(|r| r.ok());

    let mut converted_lrc: Option<String> = None;
    if output.is_some() {
        if let Ok(entries) = std::fs::read_dir(&tmp_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("vtt")).unwrap_or(false) {
                    if let Ok(content) = std::fs::read_to_string(&p) {
                        if let Some(lrc) = parse_vtt_to_lrc(&content) {
                            converted_lrc = Some(lrc);
                            break;
                        }
                    }
                }
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp_dir);

    let lrc_text = converted_lrc?;
    if let Some(ff) = ffmpeg {
        let ff_owned = ff.to_path_buf();
        let mp_owned = media_path.to_path_buf();
        let lrc_owned = lrc_text.clone();
        let _ = tokio::task::spawn_blocking(move || {
            embed_lyrics_in_audio(&ff_owned, &mp_owned, &lrc_owned)
        })
        .await;
    }
    if let Some(cache_dir) = lyrics_cache_dir {
        if let Some(cached) = write_cached_lrc(cache_dir, media_path, &lrc_text) {
            return Some(cached);
        }
    }
    None
}

fn media_cache_hash(media_path: &Path) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let mut hasher = DefaultHasher::new();
    media_path.to_string_lossy().hash(&mut hasher);
    if let Ok(meta) = std::fs::metadata(media_path) {
        meta.len().hash(&mut hasher);
        if let Ok(mtime) = meta.modified() {
            if let Ok(dur) = mtime.duration_since(std::time::UNIX_EPOCH) {
                dur.as_secs().hash(&mut hasher);
            }
        }
    }
    format!("{:016x}", hasher.finish())
}

pub fn parse_ffmpeg_subtitle_streams(stderr: &str) -> Vec<(usize, String)> {
    static SUB_STREAM_RE: OnceLock<Regex> = OnceLock::new();
    let re = SUB_STREAM_RE.get_or_init(|| {
        Regex::new(r"Stream #0:\d+(?:\[[^\]]+\])?(?:\(([^)]+)\))?: Subtitle:")
            .expect("valid sub stream regex")
    });
    let mut out = Vec::new();
    let mut seen_counts: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (idx, line) in stderr.lines().filter_map(|l| re.captures(l)).enumerate() {
        let raw_lang = line
            .get(1)
            .map(|m| m.as_str().trim())
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("und"))
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("sub{}", idx + 1));
        let count = seen_counts.entry(raw_lang.to_ascii_lowercase()).or_insert(0);
        *count += 1;
        let lang = if *count > 1 {
            format!("{raw_lang}-{count}")
        } else {
            raw_lang
        };
        out.push((idx, lang));
    }
    out
}

pub fn probe_embedded_subtitle_streams(ffmpeg: &Path, video_path: &Path) -> Vec<(usize, String)> {
    let mut cmd = crate::downloader::new_std_command(ffmpeg);
    let Ok(output) = cmd
        .args(["-hide_banner", "-i"])
        .arg(video_path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .output()
    else {
        return Vec::new();
    };
    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_ffmpeg_subtitle_streams(&stderr)
}

pub fn extract_embedded_subtitles_to_cache(
    ffmpeg: &Path,
    video_path: &Path,
    cache_dir: &Path,
) -> Vec<(String, PathBuf)> {
    let _ = std::fs::create_dir_all(cache_dir);
    let hash = media_cache_hash(video_path);
    let manifest_path = cache_dir.join(format!("v2_{hash}.json"));

    if let Ok(raw) = std::fs::read_to_string(&manifest_path) {
        if let Ok(entries) = serde_json::from_str::<Vec<(String, String)>>(&raw) {
            let mut valid = Vec::new();
            let mut all_ok = true;
            for (lang, fname) in entries {
                let p = cache_dir.join(&fname);
                if p.is_file() {
                    valid.push((lang, p));
                } else {
                    all_ok = false;
                    break;
                }
            }
            if all_ok {
                return valid;
            }
        }
    }

    let streams = probe_embedded_subtitle_streams(ffmpeg, video_path);
    if streams.is_empty() {
        let _ = std::fs::write(&manifest_path, "[]");
        return Vec::new();
    }

    let mut cmd = crate::downloader::new_std_command(ffmpeg);
    cmd.args(["-y", "-loglevel", "error", "-i"]).arg(video_path);

    let mut targets: Vec<(String, String, PathBuf)> = Vec::new();
    for (idx, lang) in streams {
        let safe_lang: String = lang
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect();
        let fname = format!("{hash}_{idx}_{safe_lang}.vtt");
        let out_path = cache_dir.join(&fname);
        cmd.args(["-map", &format!("0:s:{idx}"), "-c:s", "webvtt"])
            .arg(&out_path);
        targets.push((lang, fname, out_path));
    }

    let _ = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();

    let mut manifest_entries: Vec<(String, String)> = Vec::new();
    let mut results: Vec<(String, PathBuf)> = Vec::new();
    for (lang, fname, out_path) in targets {
        if std::fs::metadata(&out_path).map(|m| m.len() > 0).unwrap_or(false) {
            manifest_entries.push((lang.clone(), fname));
            results.push((lang, out_path));
        } else {
            let _ = std::fs::remove_file(&out_path);
        }
    }
    if let Ok(json) = serde_json::to_string(&manifest_entries) {
        let _ = std::fs::write(&manifest_path, json);
    }
    results
}

fn to_iso639_2_sub_lang(raw: &str) -> String {
    let primary = raw
        .trim()
        .split(['-', '_'])
        .next()
        .unwrap_or("und")
        .to_ascii_lowercase();
    match primary.as_str() {
        "en" => "eng".to_string(),
        "es" => "spa".to_string(),
        "ko" => "kor".to_string(),
        "ja" => "jpn".to_string(),
        "fr" => "fra".to_string(),
        "de" => "deu".to_string(),
        "pt" => "por".to_string(),
        "zh" => "zho".to_string(),
        "it" => "ita".to_string(),
        "ru" => "rus".to_string(),
        "ar" => "ara".to_string(),
        "hi" => "hin".to_string(),
        _ if primary.len() == 3 => primary,
        _ => "und".to_string(),
    }
}

pub fn embed_vtt_subtitles_in_video(
    ffmpeg: &Path,
    video_path: &Path,
    subs: &[(String, PathBuf)],
) -> bool {
    if subs.is_empty() {
        return false;
    }
    let Some(parent) = video_path.parent() else {
        return false;
    };
    let ext = video_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4");
    let stem = video_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    let sub_codec = if ext.eq_ignore_ascii_case("mkv") || ext.eq_ignore_ascii_case("webm") {
        "webvtt"
    } else {
        "mov_text"
    };

    let tmp_out = parent.join(format!(".{stem}.subs_tmp.{ext}"));
    let mut cmd = crate::downloader::new_std_command(ffmpeg);
    cmd.args(["-y", "-loglevel", "error", "-i"]).arg(video_path);
    for (_lang, p) in subs {
        cmd.arg("-i").arg(p);
    }
    cmd.args(["-map", "0"]);
    for i in 0..subs.len() {
        cmd.args(["-map", &format!("{}:0", i + 1)]);
    }
    cmd.args(["-c", "copy", "-c:s", sub_codec]);
    for (i, (lang, _p)) in subs.iter().enumerate() {
        cmd.args([
            &format!("-metadata:s:s:{i}"),
            &format!("language={}", to_iso639_2_sub_lang(lang)),
        ]);
    }
    cmd.arg(&tmp_out);

    let ok = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if !ok || !std::fs::metadata(&tmp_out).map(|m| m.len() > 0).unwrap_or(false) {
        let _ = std::fs::remove_file(&tmp_out);
        return false;
    }
    if std::fs::rename(&tmp_out, video_path).is_ok() {
        return true;
    }
    if std::fs::copy(&tmp_out, video_path).is_ok() {
        let _ = std::fs::remove_file(&tmp_out);
        return true;
    }
    let _ = std::fs::remove_file(&tmp_out);
    false
}

pub fn escape_ffmetadata_value(val: &str) -> String {
    let mut out = String::with_capacity(val.len() + 16);
    let normalized = val.replace("\r\n", "\n").replace('\r', "\n");
    for ch in normalized.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '=' => out.push_str("\\="),
            ';' => out.push_str("\\;"),
            '#' => out.push_str("\\#"),
            '\n' => out.push_str("\\\n"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn embed_lyrics_in_audio(ffmpeg: &Path, audio_path: &Path, lrc_text: &str) -> bool {
    let ext = audio_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    if !crate::infrastructure::media_protocol::is_audio_ext(&ext.to_ascii_lowercase()) {
        return false;
    }
    let Some(parent) = audio_path.parent() else {
        return false;
    };
    let stem = audio_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("audio");

    let meta_path = std::env::temp_dir().join(format!(
        "downplay_ffmeta_{}_{}.txt",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let ffmeta_content = format!(";FFMETADATA1\nlyrics={}\n", escape_ffmetadata_value(lrc_text));
    if std::fs::write(&meta_path, ffmeta_content).is_err() {
        return false;
    }

    let tmp_out = parent.join(format!(".{stem}.lyrics_tmp.{ext}"));
    let mut cmd = crate::downloader::new_std_command(ffmpeg);
    cmd.args(["-y", "-loglevel", "error", "-i"])
        .arg(audio_path)
        .arg("-i")
        .arg(&meta_path)
        .args(["-map", "0", "-map_metadata", "0", "-map_metadata", "1", "-c", "copy"]);
    if ext.eq_ignore_ascii_case("mp3") {
        cmd.args(["-id3v2_version", "3"]);
    }
    cmd.arg(&tmp_out);

    let ok = cmd
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    let _ = std::fs::remove_file(&meta_path);

    if !ok || !std::fs::metadata(&tmp_out).map(|m| m.len() > 0).unwrap_or(false) {
        let _ = std::fs::remove_file(&tmp_out);
        return false;
    }

    if std::fs::rename(&tmp_out, audio_path).is_ok() {
        return true;
    }
    if std::fs::copy(&tmp_out, audio_path).is_ok() {
        let _ = std::fs::remove_file(&tmp_out);
        return true;
    }
    let _ = std::fs::remove_file(&tmp_out);
    false
}

pub fn read_cached_lrc_path(cache_dir: &Path, media_path: &Path) -> Option<PathBuf> {
    let hash = media_cache_hash(media_path);
    let p = cache_dir.join(format!("{hash}.lrc"));
    if p.is_file() {
        Some(p)
    } else {
        None
    }
}

pub fn write_cached_lrc(cache_dir: &Path, media_path: &Path, lrc_text: &str) -> Option<PathBuf> {
    let _ = std::fs::create_dir_all(cache_dir);
    let hash = media_cache_hash(media_path);
    let p = cache_dir.join(format!("{hash}.lrc"));
    if std::fs::write(&p, lrc_text).is_ok() {
        Some(p)
    } else {
        None
    }
}

pub fn read_embedded_audio_lyrics(ffmpeg: Option<&Path>, audio_path: &Path) -> Option<String> {
    read_embedded_audio_ffmetadata(ffmpeg?, audio_path)?.lyrics
}

fn clean_artist_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let cleaned = if lower.ends_with(" - topic") {
        trimmed[..trimmed.len() - " - topic".len()].trim()
    } else {
        trimmed
    };
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

fn decode_id3_text_frame(payload: &[u8]) -> Option<String> {
    if payload.is_empty() {
        return None;
    }
    let encoding = payload[0];
    let data = &payload[1..];
    let raw = match encoding {
        // ISO-8859-1 (Latin-1)
        0 => data
            .split(|&b| b == 0)
            .map(|seg| seg.iter().map(|&b| b as char).collect::<String>())
            .filter(|s| !s.trim().is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        // UTF-16 with BOM
        1 => {
            if data.len() < 2 {
                return None;
            }
            let (is_le, body) = if data[0] == 0xFF && data[1] == 0xFE {
                (true, &data[2..])
            } else if data[0] == 0xFE && data[1] == 0xFF {
                (false, &data[2..])
            } else {
                (true, data)
            };
            let units: Vec<u16> = body
                .chunks_exact(2)
                .map(|c| {
                    if is_le {
                        u16::from_le_bytes([c[0], c[1]])
                    } else {
                        u16::from_be_bytes([c[0], c[1]])
                    }
                })
                .collect();
            String::from_utf16_lossy(&units)
                .split('\0')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(", ")
        }
        // UTF-16BE without BOM
        2 => {
            let units: Vec<u16> = data
                .chunks_exact(2)
                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                .collect();
            String::from_utf16_lossy(&units)
                .split('\0')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(", ")
        }
        // UTF-8
        3 => String::from_utf8_lossy(data)
            .split('\0')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        _ => return None,
    };
    clean_artist_tag(&raw)
}

/// Fast pure-Rust ID3v2 (`TPE1`/`TPE2`) artist reader for `.mp3` files.
/// Fast pure-Rust check for embedded ID3v2 lyrics frames (`USLT`, `SYLT`, or `TXXX` lyrics) in `.mp3` files.
pub fn has_embedded_mp3_lyrics(path: &Path) -> bool {
    use std::io::Read;

    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    if !ext.eq_ignore_ascii_case("mp3") {
        return false;
    }

    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut header = [0u8; 10];
    if file.read_exact(&mut header).is_err() || &header[0..3] != b"ID3" {
        return false;
    }
    let ver = header[3];
    if ver != 3 && ver != 4 {
        return false;
    }
    let flags = header[5];
    let tag_size = (((header[6] & 0x7f) as usize) << 21)
        | (((header[7] & 0x7f) as usize) << 14)
        | (((header[8] & 0x7f) as usize) << 7)
        | ((header[9] & 0x7f) as usize);
    if tag_size == 0 {
        return false;
    }

    let read_len = tag_size.min(512 * 1024);
    let mut buf = vec![0u8; read_len];
    let Ok(n) = file.read(&mut buf) else {
        return false;
    };
    buf.truncate(n);

    let mut pos = 0usize;
    if (flags & 0x40) != 0 && buf.len() >= 4 {
        let ext_size = if ver == 4 {
            (((buf[0] & 0x7f) as usize) << 21)
                | (((buf[1] & 0x7f) as usize) << 14)
                | (((buf[2] & 0x7f) as usize) << 7)
                | ((buf[3] & 0x7f) as usize)
        } else {
            u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize + 4
        };
        pos = ext_size.min(buf.len());
    }

    while pos + 10 <= buf.len() {
        let frame_id = &buf[pos..pos + 4];
        if frame_id[0] == 0 {
            break;
        }
        let frame_size = if ver == 4 {
            (((buf[pos + 4] & 0x7f) as usize) << 21)
                | (((buf[pos + 5] & 0x7f) as usize) << 14)
                | (((buf[pos + 6] & 0x7f) as usize) << 7)
                | ((buf[pos + 7] & 0x7f) as usize)
        } else {
            u32::from_be_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]]) as usize
        };
        pos += 10;
        if frame_size == 0 || pos + frame_size > buf.len() {
            break;
        }
        if (frame_id == b"USLT" || frame_id == b"SYLT") && frame_size > 6 {
            return true;
        }
        if frame_id == b"TXXX" && frame_size > 8 {
            let payload = &buf[pos..pos + frame_size];
            let lower = String::from_utf8_lossy(payload).to_ascii_lowercase();
            if lower.contains("lyrics") {
                return true;
            }
        }
        pos += frame_size;
    }
    false
}

pub fn read_mp3_id3_artist(path: &Path) -> Option<String> {
    use std::io::Read;

    let ext = path.extension().and_then(|e| e.to_str())?.to_ascii_lowercase();
    if ext != "mp3" {
        return None;
    }

    let mut file = std::fs::File::open(path).ok()?;
    let mut header = [0u8; 10];
    if file.read_exact(&mut header).is_err() {
        return None;
    }
    if &header[0..3] != b"ID3" {
        return None;
    }
    let ver = header[3];
    if ver != 3 && ver != 4 {
        return None;
    }
    let flags = header[5];
    let tag_size = (((header[6] & 0x7f) as usize) << 21)
        | (((header[7] & 0x7f) as usize) << 14)
        | (((header[8] & 0x7f) as usize) << 7)
        | ((header[9] & 0x7f) as usize);
    if tag_size == 0 {
        return None;
    }

    let read_len = tag_size.min(512 * 1024);
    let mut buf = vec![0u8; read_len];
    let n = file.read(&mut buf).ok()?;
    buf.truncate(n);

    let mut pos = 0usize;
    if (flags & 0x40) != 0 && buf.len() >= 4 {
        let ext_size = if ver == 4 {
            (((buf[0] & 0x7f) as usize) << 21)
                | (((buf[1] & 0x7f) as usize) << 14)
                | (((buf[2] & 0x7f) as usize) << 7)
                | ((buf[3] & 0x7f) as usize)
        } else {
            u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize + 4
        };
        pos = pos.saturating_add(ext_size);
    }

    let mut fallback_tpe2: Option<String> = None;
    while pos + 10 <= buf.len() {
        let frame_id = &buf[pos..pos + 4];
        if frame_id == [0, 0, 0, 0] || !frame_id.iter().all(|b| b.is_ascii_alphanumeric()) {
            break;
        }
        let frame_size = if ver == 4 {
            (((buf[pos + 4] & 0x7f) as usize) << 21)
                | (((buf[pos + 5] & 0x7f) as usize) << 14)
                | (((buf[pos + 6] & 0x7f) as usize) << 7)
                | ((buf[pos + 7] & 0x7f) as usize)
        } else {
            u32::from_be_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]]) as usize
        };
        if frame_size == 0 || pos + 10 + frame_size > buf.len() {
            break;
        }
        let payload = &buf[pos + 10..pos + 10 + frame_size];
        if frame_id == b"TPE1" {
            if let Some(artist) = decode_id3_text_frame(payload) {
                return Some(artist);
            }
        } else if frame_id == b"TPE2" && fallback_tpe2.is_none() {
            fallback_tpe2 = decode_id3_text_frame(payload);
        }
        pos += 10 + frame_size;
    }

    fallback_tpe2
}

pub fn infer_artist_from_stem(stem: &str) -> Option<String> {
    for sep in [" - ", " – ", " — "] {
        if let Some((left, _right)) = stem.split_once(sep) {
            let trimmed = left.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

pub fn normalize_translate_lang(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 10 {
        return None;
    }
    if trimmed.eq_ignore_ascii_case("zh") {
        return Some("zh-CN".to_string());
    }
    let valid = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-');
    if valid {
        Some(trimmed.to_string())
    } else {
        None
    }
}

const BROWSER_TRANSLATE_UA: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

fn parse_clients5_translate_response(json: &serde_json::Value) -> Option<String> {
    let arr = json.as_array()?;
    let first = arr.first()?;
    if let Some(s) = first.as_str() {
        return (!s.is_empty()).then(|| s.to_string());
    }
    if let Some(inner) = first.as_array() {
        if let Some(s) = inner.first().and_then(|v| v.as_str()) {
            return (!s.is_empty()).then(|| s.to_string());
        }
    }
    None
}

fn parse_google_translate_response(json: &serde_json::Value) -> Option<String> {
    let sentences = json.as_array()?.first()?.as_array()?;
    let mut combined = String::new();
    for seg in sentences {
        if let Some(piece) = seg.as_array().and_then(|a| a.first()).and_then(|v| v.as_str()) {
            combined.push_str(piece);
        }
    }
    if combined.is_empty() {
        None
    } else {
        Some(combined)
    }
}

/// Translates lyric lines 1-to-1 into `target_lang` using chunked requests.
pub async fn translate_lyrics_lines(
    lines: &[String],
    target_lang: &str,
) -> Result<Vec<String>, String> {
    let tl = normalize_translate_lang(target_lang)
        .ok_or_else(|| "Invalid target language.".to_string())?;
    if lines.is_empty() {
        return Ok(Vec::new());
    }
    let client = lyrics_http_client()
        .ok_or_else(|| "HTTP client unavailable.".to_string())?;

    let mut result = lines.to_vec();
    let non_empty: Vec<(usize, &str)> = lines
        .iter()
        .enumerate()
        .filter_map(|(i, s)| {
            let t = s.trim();
            if t.is_empty() { None } else { Some((i, t)) }
        })
        .collect();

    if non_empty.is_empty() {
        return Ok(result);
    }

    const MAX_CHUNK_CHARS: usize = 2500;
    const MAX_CHUNK_LINES: usize = 60;
    let mut cursor = 0;

    while cursor < non_empty.len() {
        let mut chunk: Vec<(usize, &str)> = Vec::new();
        let mut chars = 0usize;
        while cursor < non_empty.len() && chunk.len() < MAX_CHUNK_LINES {
            let entry = non_empty[cursor];
            let next_len = entry.1.len() + 1;
            if !chunk.is_empty() && chars + next_len > MAX_CHUNK_CHARS {
                break;
            }
            chunk.push(entry);
            chars += next_len;
            cursor += 1;
        }

        let joined = chunk
            .iter()
            .map(|(_, text)| *text)
            .collect::<Vec<_>>()
            .join("\n");

        let mut translated_blob: Option<String> = None;
        let mut last_err = String::new();

        match client
            .post("https://clients5.google.com/translate_a/t")
            .header(reqwest::header::USER_AGENT, BROWSER_TRANSLATE_UA)
            .query(&[
                ("client", "dict-chrome-ex"),
                ("sl", "auto"),
                ("tl", tl.as_str()),
            ])
            .form(&[("q", joined.as_str())])
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    translated_blob = parse_clients5_translate_response(&json);
                }
            }
            Ok(resp) => {
                last_err = format!("Translation service returned HTTP {}", resp.status());
            }
            Err(_) => {
                last_err = "ERR_NO_INTERNET".to_string();
            }
        }

        if translated_blob.is_none() {
            match client
                .post("https://translate.googleapis.com/translate_a/single")
                .header(reqwest::header::USER_AGENT, BROWSER_TRANSLATE_UA)
                .query(&[
                    ("client", "gtx"),
                    ("sl", "auto"),
                    ("tl", tl.as_str()),
                    ("dt", "t"),
                ])
                .form(&[("q", joined.as_str())])
                .send()
                .await
            {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(json) = resp.json::<serde_json::Value>().await {
                        translated_blob = parse_google_translate_response(&json);
                    }
                }
                Ok(resp) => {
                    last_err = format!("Translation service returned HTTP {}", resp.status());
                }
                Err(_) => {
                    last_err = "ERR_NO_INTERNET".to_string();
                }
            }
        }

        let translated_blob = translated_blob.ok_or_else(|| {
            if last_err.is_empty() {
                "Empty translation response.".to_string()
            } else {
                last_err
            }
        })?;

        let translated_lines: Vec<&str> = translated_blob.split('\n').collect();
        for (pos, (orig_idx, _)) in chunk.iter().enumerate() {
            if let Some(t_line) = translated_lines.get(pos) {
                let cleaned = t_line.trim();
                if !cleaned.is_empty() {
                    result[*orig_idx] = cleaned.to_string();
                }
            }
        }
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_vtt_to_lrc_strips_tags_and_deduplicates_rolling_captions() {
        let vtt = "WEBVTT\nKind: captions\nLanguage: en\n\n00:00:05.500 --> 00:00:08.000\n<c>Hello</c> <i>world</i>\n\n00:00:08.000 --> 00:00:10.000\nHello world\n\n00:01:02.250 --> 00:01:05.000\nNext line\n";
        let lrc = parse_vtt_to_lrc(vtt).expect("parsed lrc");
        let lines: Vec<&str> = lrc.lines().collect();
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0], "[00:05.50] Hello world");
        assert_eq!(lines[1], "[01:02.25] Next line");
    }

    #[test]
    fn pick_best_lrclib_record_prefers_closest_duration_with_synced_lyrics() {
        let recs = vec![
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Wrong len".to_string()),
                duration: Some(300.0),
                track_name: Some("Song".to_string()),
                artist_name: Some("Artist".to_string()),
            },
            LrclibRecord {
                synced_lyrics: None,
                duration: Some(180.0),
                track_name: Some("Song".to_string()),
                artist_name: Some("Artist".to_string()),
            },
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Right one".to_string()),
                duration: Some(182.0),
                track_name: Some("Song".to_string()),
                artist_name: Some("Artist".to_string()),
            },
        ];
        assert_eq!(
            pick_best_lrclib_record(recs, "Song", "Artist", Some(180.0)).as_deref(),
            Some("[00:01.00]Right one")
        );
    }

    #[test]
    fn pick_best_lrclib_record_rejects_different_artist_with_same_title() {
        let recs = vec![
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Wrong artist".to_string()),
                duration: Some(180.0),
                track_name: Some("Truth".to_string()),
                artist_name: Some("Other Artist".to_string()),
            },
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Right artist".to_string()),
                duration: Some(183.0),
                track_name: Some("Truth".to_string()),
                artist_name: Some("TWICE".to_string()),
            },
        ];
        assert_eq!(
            pick_best_lrclib_record(recs, "Truth", "TWICE", Some(180.0)).as_deref(),
            Some("[00:01.00]Right artist")
        );
    }

    #[test]
    fn pick_best_lrclib_record_prefers_native_script_over_romanized() {
        let recs = vec![
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Oh boy / Keojyeoganeun tteollim sok".to_string()),
                duration: Some(176.0),
                track_name: Some("Boy".to_string()),
                artist_name: Some("Nayeon".to_string()),
            },
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Oh, boy, 커져가는 떨림 속".to_string()),
                duration: Some(175.0),
                track_name: Some("BOY".to_string()),
                artist_name: Some("NAYEON".to_string()),
            },
        ];
        assert_eq!(
            pick_best_lrclib_record(recs, "BOY", "NAYEON", Some(176.0)).as_deref(),
            Some("[00:01.00]Oh, boy, 커져가는 떨림 속")
        );
    }

    fn build_id3_tag(ver: u8, frame_id: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let frame_len = payload.len() as u32;
        let frame_size_bytes = if ver == 4 {
            [
                ((frame_len >> 21) & 0x7f) as u8,
                ((frame_len >> 14) & 0x7f) as u8,
                ((frame_len >> 7) & 0x7f) as u8,
                (frame_len & 0x7f) as u8,
            ]
        } else {
            frame_len.to_be_bytes()
        };
        let tag_len = (10 + payload.len()) as u32;
        let tag_size_bytes = [
            ((tag_len >> 21) & 0x7f) as u8,
            ((tag_len >> 14) & 0x7f) as u8,
            ((tag_len >> 7) & 0x7f) as u8,
            (tag_len & 0x7f) as u8,
        ];
        let mut out = Vec::new();
        out.extend_from_slice(b"ID3");
        out.push(ver);
        out.push(0);
        out.push(0);
        out.extend_from_slice(&tag_size_bytes);
        out.extend_from_slice(frame_id);
        out.extend_from_slice(&frame_size_bytes);
        out.extend_from_slice(&[0, 0]);
        out.extend_from_slice(payload);
        out
    }

    #[test]
    fn read_mp3_id3_artist_decodes_utf8_and_strips_topic() {
        let mut payload = vec![3u8]; // UTF-8
        payload.extend_from_slice(b"TWICE - Topic\0");
        let bytes = build_id3_tag(4, b"TPE1", &payload);
        let tmp = std::env::temp_dir().join("downplay_test_id3_utf8.mp3");
        std::fs::write(&tmp, bytes).expect("write temp mp3");
        let artist = read_mp3_id3_artist(&tmp);
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(artist.as_deref(), Some("TWICE"));
    }

    #[test]
    fn read_mp3_id3_artist_decodes_utf16le_bom_and_falls_back_to_tpe2() {
        let mut payload = vec![1u8, 0xFF, 0xFE]; // UTF-16LE with BOM
        for unit in "트와이스".encode_utf16() {
            payload.extend_from_slice(&unit.to_le_bytes());
        }
        let bytes = build_id3_tag(3, b"TPE2", &payload);
        let tmp = std::env::temp_dir().join("downplay_test_id3_utf16.mp3");
        std::fs::write(&tmp, bytes).expect("write temp mp3");
        let artist = read_mp3_id3_artist(&tmp);
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(artist.as_deref(), Some("트와이스"));
    }

    #[test]
    fn parse_ffmpeg_subtitle_streams_extracts_and_disambiguates_langs() {
        let stderr = "\
  Stream #0:0[0x1](und): Video: h264\n\
  Stream #0:1[0x2](eng): Audio: aac\n\
  Stream #0:2[0x3](eng): Subtitle: mov_text\n\
  Stream #0:3[0x4](kor): Subtitle: mov_text\n\
  Stream #0:4[0x5](kor): Subtitle: mov_text\n\
  Stream #0:5[0x6]: Subtitle: mov_text\n";
        let streams = parse_ffmpeg_subtitle_streams(stderr);
        assert_eq!(
            streams,
            vec![
                (0, "eng".to_string()),
                (1, "kor".to_string()),
                (2, "kor-2".to_string()),
                (3, "sub4".to_string()),
            ]
        );
    }

    #[test]
    fn escape_ffmetadata_value_escapes_special_chars_and_newlines() {
        let raw = "[00:01.00] a=b; c#d\\e\r\n[00:02.00] next";
        assert_eq!(
            escape_ffmetadata_value(raw),
            "[00:01.00] a\\=b\\; c\\#d\\\\e\\\n[00:02.00] next"
        );
    }

    #[test]
    fn format_lrclib_candidates_filters_unsynced_and_builds_preview() {
        let records = vec![
            LrclibSearchRecord {
                id: Some(10),
                track_name: Some("No Sync".to_string()),
                artist_name: Some("Artist".to_string()),
                album_name: None,
                duration: Some(120.0),
                synced_lyrics: Some("   ".to_string()),
            },
            LrclibSearchRecord {
                id: Some(22),
                track_name: Some("Track One".to_string()),
                artist_name: Some("Artist A".to_string()),
                album_name: Some("Album X".to_string()),
                duration: Some(205.0),
                synced_lyrics: Some("[00:10.00] First line\n[00:14.00] Second line\n[00:18.00] Third".to_string()),
            },
            LrclibSearchRecord {
                id: Some(22),
                track_name: Some("Duplicate".to_string()),
                artist_name: Some("Artist A".to_string()),
                album_name: None,
                duration: Some(205.0),
                synced_lyrics: Some("[00:10.00] Dup".to_string()),
            },
        ];

        let out = format_lrclib_candidates(records);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].id, 22);
        assert_eq!(out[0].album_name.as_deref(), Some("Album X"));
        assert_eq!(out[0].preview, "First line / Second line");
        assert!(out[0].synced_lyrics.ends_with('\n'));
    }

    #[test]
    fn normalize_translate_lang_and_parse_response_handle_valid_and_invalid_inputs() {
        assert_eq!(normalize_translate_lang("es"), Some("es".to_string()));
        assert_eq!(normalize_translate_lang("zh"), Some("zh-CN".to_string()));
        assert_eq!(normalize_translate_lang("pt-BR"), Some("pt-BR".to_string()));
        assert_eq!(normalize_translate_lang(""), None);
        assert_eq!(normalize_translate_lang("en;drop"), None);

        let sample = serde_json::json!([
            [
                ["Hola mundo\n", "Hello world\n", null, null, 1],
                ["Segunda línea", "Second line", null, null, 1]
            ],
            null,
            "en"
        ]);
        assert_eq!(
            parse_google_translate_response(&sample).as_deref(),
            Some("Hola mundo\nSegunda línea")
        );

        let clients5_sample = serde_json::json!([["Hola mundo\nSegunda línea", "en"]]);
        assert_eq!(
            parse_clients5_translate_response(&clients5_sample).as_deref(),
            Some("Hola mundo\nSegunda línea")
        );
    }

    #[test]
    fn has_embedded_mp3_lyrics_detects_uslt_frame() {
        let path = std::env::temp_dir().join(format!("downplay_uslt_{}.mp3", std::process::id()));
        // Minimal ID3v2.3 header with a USLT frame ("eng\0[00:01.00] Hi")
        let payload = b"\x00eng\x00[00:01.00] Hi";
        let frame_size = (payload.len() as u32).to_be_bytes();
        let tag_size = (10 + payload.len()) as u32;
        let syncsafe = [
            ((tag_size >> 21) & 0x7f) as u8,
            ((tag_size >> 14) & 0x7f) as u8,
            ((tag_size >> 7) & 0x7f) as u8,
            (tag_size & 0x7f) as u8,
        ];
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"ID3\x03\x00\x00");
        bytes.extend_from_slice(&syncsafe);
        bytes.extend_from_slice(b"USLT");
        bytes.extend_from_slice(&frame_size);
        bytes.extend_from_slice(&[0, 0]);
        bytes.extend_from_slice(payload);
        std::fs::write(&path, &bytes).unwrap();

        assert!(has_embedded_mp3_lyrics(&path));
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn embed_lyrics_in_audio_skips_video_extensions() {
        assert!(!embed_lyrics_in_audio(
            Path::new("ffmpeg"),
            Path::new("clip.mp4"),
            "[00:01.00]Hi"
        ));
        assert!(!embed_lyrics_in_audio(
            Path::new("ffmpeg"),
            Path::new("clip.mkv"),
            "[00:01.00]Hi"
        ));
        assert!(!embed_lyrics_in_audio(
            Path::new("ffmpeg"),
            Path::new("clip.webm"),
            "[00:01.00]Hi"
        ));
    }

    #[test]
    fn clean_track_query_strips_music_video_noise() {
        assert_eq!(
            clean_track_query("Mi Cancion (Video Oficial) [4K 60fps]"),
            "Mi Cancion"
        );
        assert_eq!(
            clean_track_query("Song Name (Official Visualizer) (Letra)"),
            "Song Name"
        );
        assert_eq!(
            clean_track_query("Track [Full HD] (Remastered) (Videoclip)"),
            "Track"
        );
    }

    #[test]
    fn save_manual_lyrics_for_video_uses_cache_only() {
        let base = std::env::temp_dir().join(format!(
            "downplay_vid_lyrics_test_{}",
            std::process::id()
        ));
        let media_dir = base.join("media");
        let cache_dir = base.join("cache");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&media_dir).unwrap();
        std::fs::create_dir_all(&cache_dir).unwrap();

        let mp4 = media_dir.join("song.mp4");
        std::fs::write(&mp4, b"dummy").unwrap();

        let saved = save_manual_lyrics_for_file(&mp4, "[00:01.00]Test", None, Some(&cache_dir))
            .expect("should cache lyrics for video");
        assert!(saved.starts_with(&cache_dir));
        assert!(std::fs::read_to_string(&saved).unwrap().contains("[00:01.00]Test"));
        assert!(!media_dir.join("song.lrc").exists());

        let _ = std::fs::remove_dir_all(&base);
    }
}
