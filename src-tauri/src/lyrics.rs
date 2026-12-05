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
}

fn lyrics_http_client() -> Result<Client, reqwest::Error> {
    Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent("Down-Play/1.3.0")
        .build()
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

fn pick_best_lrclib_record(
    records: Vec<LrclibRecord>,
    duration_secs: Option<f64>,
) -> Option<String> {
    let mut best_score = f64::INFINITY;
    let mut best_lyrics: Option<String> = None;

    for rec in records {
        let Some(lyrics) = rec.synced_lyrics.map(|s| s.trim().to_string()) else {
            continue;
        };
        if lyrics.is_empty() {
            continue;
        }
        let diff = match (duration_secs, rec.duration) {
            (Some(target), Some(cand)) if target > 0.0 && cand > 0.0 => (target - cand).abs(),
            _ => 5.0,
        };
        if duration_secs.is_some() && diff > 15.0 {
            continue;
        }
        if diff < best_score {
            best_score = diff;
            best_lyrics = Some(lyrics);
        }
    }

    best_lyrics
}

fn clean_track_query(raw: &str) -> String {
    static PAREN_NOISE_RE: OnceLock<Regex> = OnceLock::new();
    let re = PAREN_NOISE_RE.get_or_init(|| {
        Regex::new(r"(?i)[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video)|m/v|mv|hd|4k|lyrics?|audio)[\)\]]")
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

    let client = lyrics_http_client().ok()?;

    if !clean_artist.is_empty() {
        let req = client
            .get("https://lrclib.net/api/get")
            .query(&[
                ("track_name", clean_track.as_str()),
                ("artist_name", clean_artist.as_str()),
            ]);
        if let Some(d) = duration_secs.filter(|d| d.is_finite() && *d > 0.0) {
            let dur_str = format!("{}", d.round() as u64);
            if let Ok(resp) = req.try_clone().map(|r| r.query(&[("duration", dur_str.as_str())])).unwrap_or(req).send().await {
                if resp.status().is_success() {
                    if let Ok(rec) = resp.json::<LrclibRecord>().await {
                        if let Some(synced) = rec.synced_lyrics.filter(|s| !s.trim().is_empty()) {
                            return Some(synced);
                        }
                    }
                }
            }
        } else if let Ok(resp) = req.send().await {
            if resp.status().is_success() {
                if let Ok(rec) = resp.json::<LrclibRecord>().await {
                    if let Some(synced) = rec.synced_lyrics.filter(|s| !s.trim().is_empty()) {
                        return Some(synced);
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
    let resp = client
        .get("https://lrclib.net/api/search")
        .query(&[("q", search_q.as_str())])
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let candidates = resp.json::<Vec<LrclibRecord>>().await.ok()?;
    pick_best_lrclib_record(candidates, duration_secs)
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

/// Automatically saves `<stem>.lrc` next to `media_path` using LRCLIB first, falling back to sibling `.vtt`.
pub async fn save_auto_lyrics_for_file(
    media_path: &Path,
    track: &str,
    artist: &str,
    duration_secs: Option<f64>,
) -> Option<PathBuf> {
    let lrc_path = media_path.with_extension("lrc");
    if lrc_path.is_file() {
        return Some(lrc_path);
    }

    let synced = match fetch_lrclib_synced_lyrics(track, artist, duration_secs).await {
        Some(s) => Some(s),
        None => find_and_convert_sibling_vtt(media_path),
    }?;

    if tokio::fs::write(&lrc_path, synced).await.is_ok() {
        Some(lrc_path)
    } else {
        None
    }
}

/// Best-effort YouTube captions fallback when LRCLIB has no synced lyrics for an audio download.
pub async fn fetch_yt_captions_fallback(
    yt_dlp: &Path,
    media_path: &Path,
    url: &str,
    cookies_browser: Option<&str>,
) -> Option<PathBuf> {
    let lrc_path = media_path.with_extension("lrc");
    if lrc_path.is_file() {
        return Some(lrc_path);
    }
    let parent = media_path.parent()?;
    let stem = media_path.file_stem()?.to_str()?;
    let output_tpl = parent.join(format!("{stem}.%(ext)s"));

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
    if let Some(browser) = cookies_browser {
        args.push("--cookies-from-browser".to_string());
        args.push(browser.to_string());
    }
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
    .ok()?
    .ok()?;

    let _ = output.status;
    let discovered = discover_sidecars(media_path);
    let mut converted_lrc: Option<String> = None;
    for (_lang, vtt_path) in &discovered.subtitles {
        if converted_lrc.is_none() {
            if let Ok(content) = std::fs::read_to_string(vtt_path) {
                converted_lrc = parse_vtt_to_lrc(&content);
            }
        }
        let _ = std::fs::remove_file(vtt_path);
    }

    let lrc_text = converted_lrc?;
    if tokio::fs::write(&lrc_path, lrc_text).await.is_ok() {
        Some(lrc_path)
    } else {
        None
    }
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
            },
            LrclibRecord {
                synced_lyrics: None,
                duration: Some(180.0),
            },
            LrclibRecord {
                synced_lyrics: Some("[00:01.00]Right one".to_string()),
                duration: Some(182.0),
            },
        ];
        assert_eq!(
            pick_best_lrclib_record(recs, Some(180.0)).as_deref(),
            Some("[00:01.00]Right one")
        );
    }
}
