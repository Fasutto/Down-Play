use crate::downloader::{PlaylistEntry, append_cookie_args, new_command};
use regex::Regex;
use reqwest::{Client, Url, redirect::Policy};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::Semaphore;

pub const BROWSER_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
pub const MAX_IMPORTED_TRACKS: usize = 2000;
const YTM_INNERTUBE_CLIENT_VERSION: &str = "1.20260101.01.00";
const YTM_INNERTUBE_CLIENT_NAME_ID: &str = "67";
const YTM_SONGS_SEARCH_PARAMS: &str = "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D";

const AMAZON_MUSIC_HOSTS: &[&str] = &[
    "music.amazon.com",
    "music.amazon.es",
    "music.amazon.com.mx",
    "music.amazon.co.uk",
    "music.amazon.de",
    "music.amazon.fr",
    "music.amazon.it",
    "music.amazon.co.jp",
    "music.amazon.ca",
    "music.amazon.com.br",
    "music.amazon.in",
    "music.amazon.com.au",
];

static CANCEL_TOKENS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();

fn cancel_tokens() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    CANCEL_TOKENS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn cancel_match_session(session_id: &str) -> bool {
    if let Ok(map) = cancel_tokens().lock() {
        if let Some(flag) = map.get(session_id) {
            flag.store(true, Ordering::SeqCst);
            return true;
        }
    }
    false
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportedTrack {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_secs: Option<f64>,
    pub cover_url: Option<String>,
    pub isrc: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalPlaylist {
    pub source: String,
    pub title: String,
    pub cover_url: Option<String>,
    pub tracks: Vec<ImportedTrack>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_tracks_hint: Option<usize>,
}

#[derive(Debug, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchCandidate {
    pub id: String,
    pub title: String,
    pub url: String,
    pub uploader: String,
    pub duration_secs: Option<f64>,
    pub thumbnail: Option<String>,
    pub description: Option<String>,
    pub view_count: Option<u64>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchedTrack {
    pub index: usize,
    pub source: ImportedTrack,
    pub matched: Option<PlaylistEntry>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub alternatives: Vec<PlaylistEntry>,
    pub confidence: f64,
    pub match_mode: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatchProgressPayload {
    pub session_id: String,
    pub completed: usize,
    pub total: usize,
    pub item: MatchedTrack,
}

pub fn is_amazon_music_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    AMAZON_MUSIC_HOSTS.contains(&lower.as_str())
}

pub fn is_allowed_import_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    lower == "open.spotify.com"
        || lower == "music.apple.com"
        || lower == "deezer.com"
        || lower == "www.deezer.com"
        || lower == "api.deezer.com"
        || is_amazon_music_host(&lower)
}

pub fn validate_external_playlist_url(raw: &str) -> Result<(&'static str, Url), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("ERR_IMPORT_URL_EMPTY".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "ERR_IMPORT_URL_INVALID".to_string())?;
    if parsed.scheme() != "https" {
        return Err("ERR_IMPORT_URL_HTTPS_ONLY".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("ERR_IMPORT_URL_CREDENTIALS".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "ERR_IMPORT_URL_INVALID".to_string())?
        .to_ascii_lowercase();
    if host.parse::<IpAddr>().is_ok() || host == "localhost" {
        return Err("ERR_IMPORT_URL_LOCAL_BLOCKED".to_string());
    }
    if !is_allowed_import_host(&host) {
        return Err("ERR_IMPORT_UNSUPPORTED_SOURCE".to_string());
    }

    let path = parsed.path().to_ascii_lowercase();
    if host == "open.spotify.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("spotify", parsed));
        }
        return Err("ERR_IMPORT_SPOTIFY_PATH".to_string());
    }
    if AMAZON_MUSIC_HOSTS.contains(&host.as_str()) {
        if path.contains("/playlists/") || path.contains("/user-playlists/") || path.contains("/albums/") {
            return Ok(("amazon", parsed));
        }
        return Err("ERR_IMPORT_AMAZON_PATH".to_string());
    }
    if host == "music.apple.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("apple", parsed));
        }
        return Err("ERR_IMPORT_APPLE_PATH".to_string());
    }
    if host == "deezer.com" || host == "www.deezer.com" || host == "api.deezer.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("deezer", parsed));
        }
        return Err("ERR_IMPORT_DEEZER_PATH".to_string());
    }

    Err("ERR_IMPORT_UNSUPPORTED_SOURCE".to_string())
}

fn ssrf_safe_client() -> Result<&'static Client, String> {
    static SSRF_CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(c) = SSRF_CLIENT.get() {
        return Ok(c);
    }
    let policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Demasiadas redirecciones.");
        }
        let url = attempt.url();
        let valid_scheme = url.scheme() == "https";
        let valid_host = url
            .host_str()
            .map(|h| h.parse::<IpAddr>().is_err() && is_allowed_import_host(h))
            .unwrap_or(false);
        if valid_scheme && valid_host {
            attempt.follow()
        } else {
            attempt.error("Redirección bloqueada fuera de dominios permitidos.")
        }
    });

    let client = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(policy)
        .user_agent(BROWSER_USER_AGENT)
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {e}"))?;
    let _ = SSRF_CLIENT.set(client);
    Ok(SSRF_CLIENT.get().expect("ssrf client initialized"))
}

fn extract_kind_and_id(path: &str, allowed_kinds: &[&str]) -> Option<(String, String)> {
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    for i in 0..segments.len() {
        let seg = segments[i].to_ascii_lowercase();
        if allowed_kinds.contains(&seg.as_str()) {
            if let Some(id_raw) = segments.get(i + 1) {
                let id = id_raw.split(['?', '#']).next().unwrap_or("").trim();
                if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.') {
                    return Some((seg, id.to_string()));
                }
            }
        }
    }
    None
}

pub(crate) fn decode_html_entities_basic(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

fn parse_iso8601_duration(raw: &str) -> Option<f64> {
    static ISO_RE: OnceLock<Regex> = OnceLock::new();
    let re = ISO_RE.get_or_init(|| {
        Regex::new(r"(?i)^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$").expect("valid iso duration")
    });
    let caps = re.captures(raw.trim())?;
    let h: f64 = caps.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
    let m: f64 = caps.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
    let s: f64 = caps.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
    let total = h * 3600.0 + m * 60.0 + s;
    if total > 0.0 { Some(total) } else { None }
}

pub(crate) fn parse_clock_duration(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("PT") || trimmed.starts_with("pt") {
        return parse_iso8601_duration(trimmed);
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    match parts.len() {
        1 => trimmed.parse::<f64>().ok().filter(|v| v.is_finite() && *v > 0.0),
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let s: f64 = parts[1].trim().parse().ok()?;
            Some(m * 60.0 + s).filter(|v| *v > 0.0)
        }
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let s: f64 = parts[2].trim().parse().ok()?;
            Some(h * 3600.0 + m * 60.0 + s).filter(|v| *v > 0.0)
        }
        _ => None,
    }
}

fn extract_script_json_blocks(html: &str, marker: &str) -> Vec<serde_json::Value> {
    let mut results = Vec::new();
    let lower = html.to_ascii_lowercase();
    let marker_lower = marker.to_ascii_lowercase();
    let mut search_from = 0;

    while let Some(pos) = lower[search_from..].find(&marker_lower) {
        let tag_start = search_from + pos;
        let Some(gt_rel) = html[tag_start..].find('>') else {
            break;
        };
        let content_start = tag_start + gt_rel + 1;
        let Some(end_rel) = lower[content_start..].find("</script>") else {
            break;
        };
        let json_str = html[content_start..content_start + end_rel].trim();
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_str) {
            results.push(val);
        }
        search_from = content_start + end_rel + "</script>".len();
    }
    results
}

fn extract_og_title(html: &str) -> Option<String> {
    static OG_RE: OnceLock<Regex> = OnceLock::new();
    let re = OG_RE.get_or_init(|| {
        Regex::new(r#"(?is)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']"#)
            .expect("valid og:title regex")
    });
    if let Some(caps) = re.captures(html) {
        let title = decode_html_entities_basic(&caps[1]);
        if !title.is_empty() {
            return Some(title);
        }
    }
    None
}

pub fn parse_spotify_embed_html(html: &str) -> Result<ExternalPlaylist, String> {
    let blocks = extract_script_json_blocks(html, "id=\"__NEXT_DATA__\"");
    let next_data = blocks
        .into_iter()
        .next()
        .ok_or_else(|| "ERR_SPOTIFY_PRIVATE_OR_EMPTY".to_string())?;

    let entity = &next_data["props"]["pageProps"]["state"]["data"]["entity"];
    let title = entity["name"]
        .as_str()
        .or_else(|| entity["title"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Spotify Playlist")
        .to_string();

    let cover_url = entity["coverArt"]["sources"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|s| s["url"].as_str())
        .or_else(|| entity["images"].as_array().and_then(|arr| arr.first()).and_then(|s| s["url"].as_str()))
        .map(|s| s.to_string());

    let track_list = entity["trackList"]
        .as_array()
        .ok_or_else(|| "ERR_SPOTIFY_PRIVATE_OR_EMPTY".to_string())?;

    let tracks: Vec<ImportedTrack> = track_list
        .iter()
        .filter_map(|item| {
            let t = item["title"].as_str()?.trim();
            if t.is_empty() {
                return None;
            }
            let artist = item["subtitle"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or_default()
                .to_string();
            let dur_ms = item["duration"].as_f64();
            let duration_secs = dur_ms.filter(|d| *d > 0.0).map(|d| d / 1000.0);
            Some(ImportedTrack {
                title: t.to_string(),
                artist,
                album: None,
                duration_secs,
                cover_url: cover_url.clone(),
                isrc: None,
            })
        })
        .collect();

    if tracks.is_empty() {
        return Err("ERR_SPOTIFY_PRIVATE_OR_EMPTY".to_string());
    }

    let truncated = if tracks.len() >= 100 {
        Some(true)
    } else {
        None
    };

    Ok(ExternalPlaylist {
        source: "spotify".to_string(),
        title,
        cover_url,
        truncated,
        total_tracks_hint: None,
        tracks,
    })
}

pub fn parse_spotify_api_items(
    items: &[serde_json::Value],
    fallback_cover: Option<&str>,
) -> Vec<ImportedTrack> {
    items
        .iter()
        .filter_map(|entry| {
            let track_obj = if entry["track"].is_object() {
                &entry["track"]
            } else {
                entry
            };
            let title = track_obj["name"].as_str()?.trim();
            if title.is_empty() {
                return None;
            }
            let artist = track_obj["artists"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|a| a["name"].as_str().map(str::trim))
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            let album = track_obj["album"]["name"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());
            let duration_secs = track_obj["duration_ms"]
                .as_f64()
                .filter(|d| *d > 0.0)
                .map(|d| d / 1000.0);
            let cover_url = track_obj["album"]["images"]
                .as_array()
                .and_then(|arr| arr.first())
                .and_then(|img| img["url"].as_str())
                .map(|s| s.to_string())
                .or_else(|| fallback_cover.map(|s| s.to_string()));
            let isrc = track_obj["external_ids"]["isrc"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string());

            Some(ImportedTrack {
                title: title.to_string(),
                artist,
                album,
                duration_secs,
                cover_url,
                isrc,
            })
        })
        .collect()
}

pub fn parse_deezer_playlist_json(raw: &serde_json::Value) -> Result<ExternalPlaylist, String> {
    if let Some(err_msg) = raw["error"]["message"].as_str() {
        return Err(format!("Deezer devolvió un error: {err_msg}"));
    }

    let title = raw["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Deezer Playlist")
        .to_string();
    let cover_url = raw["picture_xl"]
        .as_str()
        .or_else(|| raw["picture_big"].as_str())
        .or_else(|| raw["cover_xl"].as_str())
        .or_else(|| raw["cover_big"].as_str())
        .map(|s| s.to_string());

    let data_arr = raw["tracks"]["data"]
        .as_array()
        .ok_or_else(|| "ERR_DEEZER_EMPTY".to_string())?;

    let tracks: Vec<ImportedTrack> = data_arr
        .iter()
        .filter_map(|item| {
            let t = item["title"].as_str()?.trim();
            if t.is_empty() {
                return None;
            }
            let artist = item["artist"]["name"]
                .as_str()
                .unwrap_or_default()
                .trim()
                .to_string();
            let album = item["album"]["title"].as_str().map(|s| s.trim().to_string());
            let duration_secs = item["duration"].as_f64().filter(|d| *d > 0.0);
            let item_cover = item["album"]["cover_big"]
                .as_str()
                .or_else(|| item["album"]["cover_medium"].as_str())
                .map(|s| s.to_string())
                .or_else(|| cover_url.clone());
            let isrc = item["isrc"].as_str().map(|s| s.trim().to_string());
            Some(ImportedTrack {
                title: t.to_string(),
                artist,
                album,
                duration_secs,
                cover_url: item_cover,
                isrc,
            })
        })
        .collect();

    if tracks.is_empty() {
        return Err("ERR_DEEZER_EMPTY".to_string());
    }

    Ok(ExternalPlaylist {
        source: "deezer".to_string(),
        title,
        cover_url,
        truncated: None,
        total_tracks_hint: None,
        tracks,
    })
}

fn extract_artist_name(val: &serde_json::Value) -> String {
    if let Some(s) = val.as_str() {
        return decode_html_entities_basic(s);
    }
    if let Some(obj) = val.as_object() {
        if let Some(name) = obj.get("name").and_then(|v| v.as_str()) {
            return decode_html_entities_basic(name);
        }
    }
    if let Some(arr) = val.as_array() {
        let names: Vec<String> = arr
            .iter()
            .filter_map(|v| {
                v.as_str()
                    .or_else(|| v["name"].as_str())
                    .map(decode_html_entities_basic)
            })
            .filter(|s| !s.is_empty())
            .collect();
        if !names.is_empty() {
            return names.join(", ");
        }
    }
    String::new()
}

fn parse_ld_json_playlist(val: &serde_json::Value, source: &str) -> Option<ExternalPlaylist> {
    let type_str = val["@type"].as_str().unwrap_or_default();
    if !matches!(type_str, "MusicPlaylist" | "MusicAlbum" | "CollectionPage") {
        return None;
    }

    let title = val["name"]
        .as_str()
        .map(decode_html_entities_basic)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("{source} Playlist"));
    let cover_url = val["image"]
        .as_str()
        .or_else(|| val["image"]["url"].as_str())
        .map(|s| s.to_string());

    let track_arr = val["track"]
        .as_array()
        .or_else(|| val["tracks"].as_array())?;

    let tracks: Vec<ImportedTrack> = track_arr
        .iter()
        .filter_map(|tr| {
            let obj = if tr["@type"].as_str() == Some("ListItem") && tr["item"].is_object() {
                &tr["item"]
            } else {
                tr
            };
            let t = obj["name"].as_str().map(decode_html_entities_basic)?;
            if t.is_empty() {
                return None;
            }
            let artist = extract_artist_name(&obj["byArtist"]);
            let album = obj["inAlbum"]["name"]
                .as_str()
                .map(decode_html_entities_basic);
            let duration_secs = obj["duration"]
                .as_str()
                .and_then(parse_iso8601_duration)
                .or_else(|| obj["duration"].as_f64().filter(|d| *d > 0.0));
            Some(ImportedTrack {
                title: t,
                artist,
                album,
                duration_secs,
                cover_url: cover_url.clone(),
                isrc: None,
            })
        })
        .collect();

    if tracks.is_empty() {
        return None;
    }

    Some(ExternalPlaylist {
        source: source.to_string(),
        title,
        cover_url,
        truncated: None,
        total_tracks_hint: None,
        tracks,
    })
}

fn collect_tracks_recursively(
    node: &serde_json::Value,
    out: &mut Vec<ImportedTrack>,
    seen: &mut HashSet<String>,
) {
    if out.len() >= MAX_IMPORTED_TRACKS {
        return;
    }
    match node {
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_tracks_recursively(item, out, seen);
            }
        }
        serde_json::Value::Object(map) => {
            let title_opt = map
                .get("title")
                .or_else(|| map.get("trackTitle"))
                .or_else(|| map.get("songName"))
                .and_then(|v| v.as_str())
                .map(decode_html_entities_basic)
                .filter(|s| !s.is_empty());
            let artist_opt = map
                .get("artistName")
                .or_else(|| map.get("primaryArtistName"))
                .or_else(|| map.get("artist"))
                .or_else(|| map.get("byArtist"))
                .or_else(|| map.get("subtitle"))
                .map(extract_artist_name)
                .filter(|s| !s.is_empty());

            if let (Some(title), Some(artist)) = (title_opt, artist_opt) {
                let dur = map
                    .get("durationSeconds")
                    .or_else(|| map.get("durationInSeconds"))
                    .and_then(|v| v.as_f64())
                    .or_else(|| {
                        map.get("durationInMillis")
                            .or_else(|| map.get("durationMs"))
                            .and_then(|v| v.as_f64())
                            .map(|ms| ms / 1000.0)
                    })
                    .or_else(|| {
                        map.get("duration")
                            .and_then(|v| {
                                v.as_f64()
                                    .map(|d| if d > 3600.0 { d / 1000.0 } else { d })
                                    .or_else(|| v.as_str().and_then(parse_clock_duration))
                            })
                    })
                    .filter(|d| *d > 10.0 && *d < 3600.0);

                let key = format!("{}|{}", artist.to_ascii_lowercase(), title.to_ascii_lowercase());
                if seen.insert(key) {
                    out.push(ImportedTrack {
                        title,
                        artist,
                        album: map
                            .get("albumName")
                            .or_else(|| map.get("albumTitle"))
                            .and_then(|v| v.as_str())
                            .map(decode_html_entities_basic),
                        duration_secs: dur,
                        cover_url: map
                            .get("image")
                            .or_else(|| map.get("artworkUrl"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                        isrc: None,
                    });
                }
            }

            for val in map.values() {
                if val.is_object() || val.is_array() {
                    collect_tracks_recursively(val, out, seen);
                }
            }
        }
        _ => {}
    }
}

pub fn parse_apple_music_html(html: &str) -> Result<ExternalPlaylist, String> {
    for val in extract_script_json_blocks(html, "application/ld+json") {
        if let Some(pl) = parse_ld_json_playlist(&val, "apple") {
            return Ok(pl);
        }
    }
    for val in extract_script_json_blocks(html, "serialized-server-data") {
        let mut tracks = Vec::new();
        let mut seen = HashSet::new();
        collect_tracks_recursively(&val, &mut tracks, &mut seen);
        if !tracks.is_empty() {
            return Ok(ExternalPlaylist {
                source: "apple".to_string(),
                title: extract_og_title(html).unwrap_or_else(|| "Apple Music Playlist".to_string()),
                cover_url: None,
                truncated: None,
                total_tracks_hint: None,
                tracks,
            });
        }
    }
    Err("ERR_APPLE_EMPTY".to_string())
}

pub fn parse_amazon_music_html(html: &str) -> Result<ExternalPlaylist, String> {
    for val in extract_script_json_blocks(html, "application/ld+json") {
        if let Some(pl) = parse_ld_json_playlist(&val, "amazon") {
            return Ok(pl);
        }
    }

    for marker in [
        "id=\"__NEXT_DATA__\"",
        "type=\"application/json\"",
    ] {
        for val in extract_script_json_blocks(html, marker) {
            let mut tracks = Vec::new();
            let mut seen = HashSet::new();
            collect_tracks_recursively(&val, &mut tracks, &mut seen);
            if !tracks.is_empty() {
                return Ok(ExternalPlaylist {
                    source: "amazon".to_string(),
                    title: extract_og_title(html)
                        .unwrap_or_else(|| "Amazon Music Playlist".to_string()),
                    cover_url: None,
                    truncated: None,
                    total_tracks_hint: None,
                    tracks,
                });
            }
        }
    }

    if let Some(idx) = html.find("__INITIAL_STATE__") {
        if let Some(eq_rel) = html[idx..].find('=') {
            let after_eq = html[idx + eq_rel + 1..].trim_start();
            if let Some(end_rel) = after_eq.find("</script>") {
                let candidate = after_eq[..end_rel].trim().trim_end_matches(';');
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(candidate) {
                    let mut tracks = Vec::new();
                    let mut seen = HashSet::new();
                    collect_tracks_recursively(&val, &mut tracks, &mut seen);
                    if !tracks.is_empty() {
                        return Ok(ExternalPlaylist {
                            source: "amazon".to_string(),
                            title: extract_og_title(html)
                                .unwrap_or_else(|| "Amazon Music Playlist".to_string()),
                            cover_url: None,
                            truncated: None,
                            total_tracks_hint: None,
                            tracks,
                        });
                    }
                }
            }
        }
    }

    Err("ERR_AMAZON_EMPTY_PLAYLIST".to_string())
}

fn parse_csv_row(line: &str, delim: char) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut chars = line.chars().peekable();
    let mut in_quotes = false;

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    current.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                current.push(c);
            }
        } else if c == '"' {
            in_quotes = true;
        } else if c == delim {
            fields.push(current.trim().to_string());
            current.clear();
        } else {
            current.push(c);
        }
    }
    fields.push(current.trim().to_string());
    fields
}

pub fn parse_playlist_text(
    content: &str,
    filename_hint: Option<&str>,
) -> Result<ExternalPlaylist, String> {
    let clean = content.trim_start_matches('\u{feff}');
    if clean.trim().is_empty() {
        return Err("ERR_TEXT_EMPTY".to_string());
    }

    let hint_lower = filename_hint.unwrap_or_default().to_ascii_lowercase();
    let default_title = filename_hint
        .and_then(|name| {
            Path::new(name)
                .file_stem()
                .and_then(|s| s.to_str())
                .map(|s| s.trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Imported Playlist".to_string());

    // 1. M3U / M3U8 detection
    if hint_lower.ends_with(".m3u")
        || hint_lower.ends_with(".m3u8")
        || clean.lines().any(|l| l.trim_start().starts_with("#EXTINF:"))
    {
        let mut tracks = Vec::new();
        for raw_line in clean.lines() {
            let line = raw_line.trim();
            if let Some(rest) = line.strip_prefix("#EXTINF:") {
                let Some((dur_raw, meta)) = rest.split_once(',') else {
                    continue;
                };
                let duration_secs = dur_raw
                    .trim()
                    .split_whitespace()
                    .next()
                    .and_then(|d| d.parse::<f64>().ok())
                    .filter(|d| *d > 0.0);
                let meta_trimmed = meta.trim();
                if meta_trimmed.is_empty() {
                    continue;
                }
                let (artist, title) = if let Some((a, t)) = meta_trimmed.split_once(" - ") {
                    (a.trim().to_string(), t.trim().to_string())
                } else {
                    (String::new(), meta_trimmed.to_string())
                };
                if !title.is_empty() {
                    tracks.push(ImportedTrack {
                        title,
                        artist,
                        album: None,
                        duration_secs,
                        cover_url: None,
                        isrc: None,
                    });
                }
            }
        }
        if !tracks.is_empty() {
            return Ok(ExternalPlaylist {
                source: "m3u".to_string(),
                title: default_title,
                cover_url: None,
                truncated: None,
                total_tracks_hint: None,
                tracks,
            });
        }
    }

    // 2. CSV detection (Exportify, Tune My Music, Tidal, Amazon exports)
    let non_empty_lines: Vec<&str> = clean.lines().filter(|l| !l.trim().is_empty()).collect();
    if !non_empty_lines.is_empty() {
        let header_line = non_empty_lines[0];
        let delim = if header_line.matches(';').count() > header_line.matches(',').count() {
            ';'
        } else {
            ','
        };
        let header_cols: Vec<String> = parse_csv_row(header_line, delim)
            .into_iter()
            .map(|h| h.to_ascii_lowercase())
            .collect();
        let title_col = header_cols.iter().position(|h| {
            matches!(
                h.as_str(),
                "track name" | "track" | "title" | "song" | "song name" | "name"
            )
        });
        let artist_col = header_cols.iter().position(|h| {
            matches!(
                h.as_str(),
                "artist name(s)" | "artist name" | "artist" | "artists" | "artist(s)"
            )
        });

        if let Some(t_idx) = title_col.filter(|_| hint_lower.ends_with(".csv") || header_cols.len() >= 2) {
            let album_col = header_cols
                .iter()
                .position(|h| matches!(h.as_str(), "album name" | "album" | "album title"));
            let dur_col = header_cols
                .iter()
                .position(|h| h.contains("duration") || h == "length" || h == "time");
            let dur_is_ms = dur_col
                .and_then(|i| header_cols.get(i))
                .map(|h| h.contains("ms"))
                .unwrap_or(false);
            let isrc_col = header_cols.iter().position(|h| h == "isrc");

            let mut tracks = Vec::new();
            for row_line in non_empty_lines.iter().skip(1) {
                let row = parse_csv_row(row_line, delim);
                let Some(raw_title) = row.get(t_idx).map(|s| s.trim()).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let artist = artist_col
                    .and_then(|i| row.get(i))
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
                let album = album_col
                    .and_then(|i| row.get(i))
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let isrc = isrc_col
                    .and_then(|i| row.get(i))
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let duration_secs = dur_col.and_then(|i| row.get(i)).and_then(|raw| {
                    let s = raw.trim();
                    if dur_is_ms || s.parse::<f64>().map(|n| n > 3600.0).unwrap_or(false) {
                        s.parse::<f64>().ok().map(|ms| ms / 1000.0)
                    } else {
                        parse_clock_duration(s)
                    }
                });
                tracks.push(ImportedTrack {
                    title: raw_title.to_string(),
                    artist,
                    album,
                    duration_secs,
                    cover_url: None,
                    isrc,
                });
            }
            if !tracks.is_empty() {
                return Ok(ExternalPlaylist {
                    source: "csv".to_string(),
                    title: default_title,
                    cover_url: None,
                    truncated: None,
                    total_tracks_hint: None,
                    tracks,
                });
            }
        }
    }

    // 3. TXT fallback (`Artist - Title` lines)
    let mut tracks = Vec::new();
    for raw_line in non_empty_lines {
        let line = raw_line.trim();
        if line.starts_with('#') {
            continue;
        }
        let cleaned = line
            .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == ')' || c == ' ')
            .trim();
        let target = if cleaned.is_empty() { line } else { cleaned };
        let (artist, title) = if let Some((a, t)) = target.split_once(" - ") {
            (a.trim().to_string(), t.trim().to_string())
        } else if let Some((a, t)) = target.split_once(" — ") {
            (a.trim().to_string(), t.trim().to_string())
        } else {
            (String::new(), target.to_string())
        };
        if !title.is_empty() {
            tracks.push(ImportedTrack {
                title,
                artist,
                album: None,
                duration_secs: None,
                cover_url: None,
                isrc: None,
            });
        }
    }

    if tracks.is_empty() {
        return Err("ERR_TEXT_NO_TRACKS".to_string());
    }

    Ok(ExternalPlaylist {
        source: "txt".to_string(),
        title: default_title,
        cover_url: None,
        truncated: None,
        total_tracks_hint: None,
        tracks,
    })
}

fn form_encode_component(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.as_bytes() {
        let ch = *byte as char;
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | '~') {
            out.push(ch);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn spotify_api_client() -> Result<Client, String> {
    let policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Demasiadas redirecciones.");
        }
        let url = attempt.url();
        let valid = url.scheme() == "https"
            && matches!(url.host_str(), Some("accounts.spotify.com" | "api.spotify.com"));
        if valid {
            attempt.follow()
        } else {
            attempt.error("Redirección bloqueada fuera de Spotify API.")
        }
    });
    Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(policy)
        .user_agent(concat!("Down-Play/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Error creando cliente HTTP de Spotify: {e}"))
}

async fn fetch_spotify_web_api_playlist(
    kind: &str,
    id: &str,
    client_id: &str,
    client_secret: &str,
) -> Result<ExternalPlaylist, String> {
    let client = spotify_api_client()?;
    let token_body = format!(
        "grant_type=client_credentials&client_id={}&client_secret={}",
        form_encode_component(client_id.trim()),
        form_encode_component(client_secret.trim())
    );
    let token_json: serde_json::Value = client
        .post("https://accounts.spotify.com/api/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(token_body)
        .send()
        .await
        .map_err(|e| format!("Error autenticando con Spotify API: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Spotify rechazó tus credenciales (Client ID / Secret): {e}"))?
        .json()
        .await
        .map_err(|e| format!("Error leyendo token de Spotify: {e}"))?;

    let token = token_json["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Spotify no devolvió access_token válido.".to_string())?
        .to_string();

    let first_url = if kind == "album" {
        format!("https://api.spotify.com/v1/albums/{id}")
    } else {
        format!(
            "https://api.spotify.com/v1/playlists/{id}?fields=name,images,tracks(total,next,items(track(name,duration_ms,artists(name),album(name,images),external_ids)))"
        )
    };

    let first_json: serde_json::Value = client
        .get(&first_url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("Error leyendo lista desde Spotify API: {e}"))?
        .error_for_status()
        .map_err(|e| format!("Spotify API devolvió error (¿playlist privada o ID inválido?): {e}"))?
        .json()
        .await
        .map_err(|e| format!("Error parseando respuesta de Spotify API: {e}"))?;

    let title = first_json["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Spotify Playlist")
        .to_string();
    let cover_url = first_json["images"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|img| img["url"].as_str())
        .map(|s| s.to_string());
    let total_tracks_hint = first_json["tracks"]["total"]
        .as_u64()
        .map(|n| n as usize);

    let mut all_tracks = Vec::new();
    if let Some(items) = first_json["tracks"]["items"].as_array() {
        all_tracks.extend(parse_spotify_api_items(items, cover_url.as_deref()));
    }

    let mut next_url = first_json["tracks"]["next"]
        .as_str()
        .map(|s| s.to_string());
    let mut pages = 0_usize;
    while let Some(page_url) = next_url.take() {
        if pages >= 25 || all_tracks.len() >= 2500 {
            break;
        }
        let Ok(parsed_next) = Url::parse(&page_url) else {
            break;
        };
        if parsed_next.scheme() != "https" || parsed_next.host_str() != Some("api.spotify.com") {
            break;
        }
        pages += 1;
        let Ok(resp) = client.get(parsed_next.as_str()).bearer_auth(&token).send().await else {
            break;
        };
        if !resp.status().is_success() {
            break;
        }
        let Ok(page_json) = resp.json::<serde_json::Value>().await else {
            break;
        };
        if let Some(items) = page_json["items"].as_array() {
            all_tracks.extend(parse_spotify_api_items(items, cover_url.as_deref()));
        }
        next_url = page_json["next"].as_str().map(|s| s.to_string());
    }

    if all_tracks.is_empty() {
        return Err("La lista de Spotify está vacía.".to_string());
    }

    Ok(ExternalPlaylist {
        source: "spotify".to_string(),
        title,
        cover_url,
        truncated: None,
        total_tracks_hint,
        tracks: all_tracks,
    })
}

pub async fn import_external_playlist_url(
    raw_url: &str,
    spotify_client_id: Option<&str>,
    spotify_client_secret: Option<&str>,
) -> Result<ExternalPlaylist, String> {
    let (source, parsed) = validate_external_playlist_url(raw_url)?;
    let client = ssrf_safe_client()?;

    match source {
        "spotify" => {
            let (kind, id) = extract_kind_and_id(parsed.path(), &["playlist", "album"])
                .ok_or_else(|| "URL de Spotify no contiene un ID válido.".to_string())?;
            let cid = spotify_client_id.map(str::trim).filter(|s| !s.is_empty());
            let csec = spotify_client_secret.map(str::trim).filter(|s| !s.is_empty());
            if let (Some(id_val), Some(sec_val)) = (cid, csec) {
                return fetch_spotify_web_api_playlist(&kind, &id, id_val, sec_val).await;
            }
            let embed_url = format!("https://open.spotify.com/embed/{kind}/{id}");
            let html = client
                .get(&embed_url)
                .send()
                .await
                .map_err(|e| format!("Error conectando con Spotify: {e}"))?
                .error_for_status()
                .map_err(|e| format!("Spotify rechazó la solicitud: {e}"))?
                .text()
                .await
                .map_err(|e| format!("Error leyendo respuesta de Spotify: {e}"))?;
            parse_spotify_embed_html(&html)
        }
        "deezer" => {
            let (kind, id) = extract_kind_and_id(parsed.path(), &["playlist", "album"])
                .ok_or_else(|| "URL de Deezer no contiene un ID válido.".to_string())?;
            let api_url = format!("https://api.deezer.com/{kind}/{id}");
            let json = client
                .get(&api_url)
                .send()
                .await
                .map_err(|e| format!("Error conectando con Deezer: {e}"))?
                .error_for_status()
                .map_err(|e| format!("Deezer rechazó la solicitud: {e}"))?
                .json::<serde_json::Value>()
                .await
                .map_err(|e| format!("Error leyendo JSON de Deezer: {e}"))?;
            let mut pl = parse_deezer_playlist_json(&json)?;
            let mut next_url = json["tracks"]["next"].as_str().map(|s| s.to_string());
            let mut pages = 0_usize;
            while let Some(page_url) = next_url.take() {
                if pages >= 20 || pl.tracks.len() >= MAX_IMPORTED_TRACKS {
                    break;
                }
                let Ok(parsed_next) = Url::parse(&page_url) else {
                    break;
                };
                if parsed_next.scheme() != "https"
                    || parsed_next.host_str() != Some("api.deezer.com")
                {
                    break;
                }
                pages += 1;
                let Ok(resp) = client.get(parsed_next.as_str()).send().await else {
                    break;
                };
                if !resp.status().is_success() {
                    break;
                }
                let Ok(page_json) = resp.json::<serde_json::Value>().await else {
                    break;
                };
                if let Some(arr) = page_json["data"].as_array() {
                    for item in arr {
                        if let Some(t) = item["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                            let artist = item["artist"]["name"].as_str().unwrap_or_default().trim().to_string();
                            let album = item["album"]["title"].as_str().map(|s| s.trim().to_string());
                            let duration_secs = item["duration"].as_f64().filter(|d| *d > 0.0);
                            let item_cover = item["album"]["cover_big"]
                                .as_str()
                                .or_else(|| item["album"]["cover_medium"].as_str())
                                .map(|s| s.to_string())
                                .or_else(|| pl.cover_url.clone());
                            let isrc = item["isrc"].as_str().map(|s| s.trim().to_string());
                            pl.tracks.push(ImportedTrack {
                                title: t.to_string(),
                                artist,
                                album,
                                duration_secs,
                                cover_url: item_cover,
                                isrc,
                            });
                        }
                    }
                }
                next_url = page_json["next"].as_str().map(|s| s.to_string());
            }
            Ok(pl)
        }
        "apple" => {
            let html = client
                .get(parsed.as_str())
                .send()
                .await
                .map_err(|e| format!("Error conectando con Apple Music: {e}"))?
                .error_for_status()
                .map_err(|e| format!("Apple Music rechazó la solicitud: {e}"))?
                .text()
                .await
                .map_err(|e| format!("Error leyendo Apple Music: {e}"))?;
            parse_apple_music_html(&html)
        }
        "amazon" => {
            let html = client
                .get(parsed.as_str())
                .send()
                .await
                .map_err(|e| format!("Error conectando con Amazon Music: {e}"))?
                .error_for_status()
                .map_err(|e| format!("Amazon Music rechazó la solicitud: {e}"))?
                .text()
                .await
                .map_err(|e| format!("Error leyendo Amazon Music: {e}"))?;
            parse_amazon_music_html(&html)
        }
        _ => Err("Fuente no soportada.".to_string()),
    }
}

fn normalized_tokens(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    let multi: Vec<String> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.len() >= 2)
        .map(|s| s.to_string())
        .collect();
    if !multi.is_empty() {
        return multi;
    }
    lower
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

fn strip_parenthetical_metadata(raw: &str) -> String {
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();
    let re = PAREN_RE.get_or_init(|| {
        Regex::new(r"\s*[\(\[][^\)\]]*[\)\]]\s*").expect("valid paren regex")
    });
    let stripped = re.replace_all(raw, " ");
    stripped.split_whitespace().collect::<Vec<_>>().join(" ")
}

const FAN_CHANNEL_WORDS: &[&str] = &[
    "fmv",
    "fan",
    "lyrics",
    "lyric",
    "evolution",
    "subs",
    "sub",
    "translations",
    "translation",
    "edits",
    "color coded",
    "karaoke",
];

const OFFICIAL_LABELS: &[&str] = &[
    "jyp entertainment",
    "hybe labels",
    "smtown",
    "yg entertainment",
    "1thek",
    "stone music entertainment",
    "starship",
    "starshiptv",
    "cube entertainment",
    "rbw",
    "kq entertainment",
    "fantagio",
    "pledis",
    "ador",
    "source music",
    "bighit",
    "wakeone",
    "warner music",
    "sony music",
    "universal music",
    "atlantic records",
    "republic records",
    "interscope",
    "columbia records",
    "rca records",
    "capitol records",
    "def jam",
    "avex",
    "king records",
    "lantis",
    "aniplex",
    "twice japan official youtube channel",
];

pub fn has_official_mv_tag(title: &str) -> bool {
    let lower = title.to_lowercase();
    if lower.contains("fm/v") || lower.contains("fmv") {
        // Explicit check below ensures fan MVs never accidentally trip standalone MV tags
    }
    if lower.contains("official music video")
        || lower.contains("official video")
        || lower.contains("official m/v")
        || lower.contains("official mv")
        || lower.contains("music video")
    {
        return true;
    }
    static MV_WORD_RE: OnceLock<Regex> = OnceLock::new();
    let re = MV_WORD_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|[^a-z])m/?v(?:$|[^a-z])").expect("valid mv regex")
    });
    re.is_match(title)
}

pub fn is_fan_made_candidate(title: &str, uploader: &str, source_title: &str) -> bool {
    let title_lower = title.to_lowercase();
    let uploader_lower = uploader.trim().to_lowercase();
    let src_lower = source_title.to_lowercase();

    let title_markers = [
        "fm/v",
        "fmv",
        "fan made",
        "fanmade",
        "fan-made",
        "fan mv",
        "fan m/v",
        "fan video",
        "amv",
        "gmv",
        "unofficial",
        "color coded",
        "han/rom/eng",
        "han|rom|eng",
        "line distribution",
        "karaoke",
        "nightcore",
        "sped up",
        "slowed",
        "8d",
        "reaction",
        "cover",
        "parody",
        "teaser",
        "trailer",
        "behind the scenes",
        "making film",
        "fancam",
        "dance practice",
        "mirrored",
        "live stage",
        "m countdown",
        "music bank",
        "inkigayo",
        "show champion",
        "music core",
        "fanmeeting",
        "concert",
        "lyrics",
        "subtitulada",
        "sub español",
        "sub. español",
        "sub esp",
        "traducida",
        "empty arena",
        "reverb",
        "bass boosted",
        "audio edit",
        "slowed + reverb",
    ];
    for kw in title_markers {
        if title_lower.contains(kw) && !src_lower.contains(kw) {
            return true;
        }
    }

    static LIVE_WORD_RE: OnceLock<Regex> = OnceLock::new();
    let live_re = LIVE_WORD_RE.get_or_init(|| {
        Regex::new(r"(?i)\blive\b").expect("valid live regex")
    });
    if live_re.is_match(title) && !live_re.is_match(source_title) {
        return true;
    }

    for kw in FAN_CHANNEL_WORDS {
        if uploader_lower.contains(kw) && !src_lower.contains(kw) {
            return true;
        }
    }
    false
}

pub fn has_unrequested_edition(cand_title: &str, source_title: &str) -> bool {
    let cand_lower = cand_title.to_lowercase();
    let src_lower = source_title.to_lowercase();
    let edition_markers = [
        "japanese ver",
        "jp ver",
        "jpn ver",
        "english ver",
        "eng ver",
        "korean ver",
        "kr ver",
        "chinese ver",
        "chn ver",
        "spanish ver",
        "acoustic",
        "remix",
        "orchestra",
        "piano ver",
        "instrumental",
        "inst.",
        "demo",
        "special video",
        "dance ver",
        "performance ver",
        "choreography",
    ];
    edition_markers
        .iter()
        .any(|kw| cand_lower.contains(kw) && !src_lower.contains(kw))
}

fn is_generic_topic_channel(uploader_lower: &str) -> bool {
    uploader_lower == "release - topic"
        || uploader_lower == "various artists - topic"
        || uploader_lower.starts_with("release - topic")
}

pub fn is_exact_artist_channel(uploader: &str, artist: &str) -> bool {
    let up_trim = uploader.trim();
    let up_lower = up_trim.to_lowercase();
    if up_lower.is_empty() || is_generic_topic_channel(&up_lower) {
        return false;
    }
    if FAN_CHANNEL_WORDS.iter().any(|kw| up_lower.contains(kw)) {
        return false;
    }

    let cleaned_up = up_lower
        .strip_suffix(" - topic")
        .or_else(|| up_lower.strip_suffix(" official"))
        .or_else(|| up_lower.strip_suffix(" vevo"))
        .or_else(|| up_lower.strip_suffix("vevo"))
        .unwrap_or(&up_lower)
        .trim();
    let up_compact = compact_alnum(cleaned_up);
    if up_compact.is_empty() {
        return false;
    }

    for part in artist.split([',', '&', '/']) {
        let a_compact = compact_alnum(part);
        if !a_compact.is_empty() && up_compact == a_compact {
            return true;
        }
    }
    false
}

pub fn is_official_label_or_artist_channel(uploader: &str, artist: &str) -> bool {
    let up_lower = uploader.trim().to_lowercase();
    if up_lower.is_empty() || is_generic_topic_channel(&up_lower) {
        return false;
    }
    if FAN_CHANNEL_WORDS.iter().any(|kw| up_lower.contains(kw)) {
        return false;
    }
    if is_exact_artist_channel(uploader, artist) || up_lower.ends_with("vevo") {
        return true;
    }
    OFFICIAL_LABELS
        .iter()
        .any(|label| up_lower.contains(label))
}

fn is_topic_upload(cand: &MatchCandidate) -> bool {
    let uploader_lower = cand.uploader.trim().to_lowercase();
    let desc_lower = cand.description.as_deref().unwrap_or_default().to_lowercase();
    (uploader_lower.ends_with(" - topic") && !is_generic_topic_channel(&uploader_lower))
        || desc_lower.contains("auto-generated by youtube")
        || desc_lower.contains("provided to youtube")
}

struct PreparedTrackQuery<'a> {
    track: &'a ImportedTrack,
    source_title_lower: String,
    full_tokens: Vec<String>,
    core_tokens: Vec<String>,
    full_comp: String,
    core_comp: String,
    artist_tokens: Vec<String>,
    has_title: bool,
    title_has_live: bool,
}

impl<'a> PreparedTrackQuery<'a> {
    fn new(track: &'a ImportedTrack) -> Self {
        static LIVE_WORD_YTM_RE: OnceLock<Regex> = OnceLock::new();
        let live_re = LIVE_WORD_YTM_RE.get_or_init(|| {
            Regex::new(r"(?i)\blive\b").expect("valid live regex")
        });
        let full_tokens = normalized_tokens(&track.title);
        let core_title = strip_parenthetical_metadata(&track.title);
        let core_tokens = normalized_tokens(&core_title);
        let full_comp = compact_alnum(&track.title);
        let core_comp = compact_alnum(if core_title.is_empty() {
            &track.title
        } else {
            &core_title
        });
        let has_title = !full_tokens.is_empty() || !full_comp.is_empty();
        Self {
            track,
            source_title_lower: track.title.to_lowercase(),
            full_tokens,
            core_tokens,
            full_comp,
            core_comp,
            artist_tokens: normalized_tokens(&track.artist),
            has_title,
            title_has_live: live_re.is_match(&track.title),
        }
    }
}

fn compute_title_match_ratio_prepared(
    prepared: &PreparedTrackQuery<'_>,
    cand_title: &str,
) -> (f64, bool) {
    let cand_title_tokens: HashSet<String> = normalized_tokens(cand_title).into_iter().collect();

    let full_ratio = if !prepared.full_tokens.is_empty() {
        prepared
            .full_tokens
            .iter()
            .filter(|t| cand_title_tokens.contains(*t))
            .count() as f64
            / prepared.full_tokens.len() as f64
    } else {
        0.0
    };
    let core_ratio = if !prepared.core_tokens.is_empty() {
        prepared
            .core_tokens
            .iter()
            .filter(|t| cand_title_tokens.contains(*t))
            .count() as f64
            / prepared.core_tokens.len() as f64
    } else {
        0.0
    };
    let mut best_ratio = full_ratio.max(core_ratio);

    let cand_comp = compact_alnum(cand_title);
    let mut exact_title_match = false;
    if !prepared.core_comp.is_empty()
        && (cand_comp == prepared.core_comp
            || (!prepared.full_comp.is_empty() && cand_comp == prepared.full_comp))
    {
        best_ratio = 1.0;
        exact_title_match = true;
    } else if prepared.core_comp.len() >= 4 && cand_comp.contains(&prepared.core_comp) {
        best_ratio = best_ratio.max(prepared.core_comp.len() as f64 / cand_comp.len().max(1) as f64);
    }
    (best_ratio, exact_title_match)
}

fn score_youtube_candidate_prepared(
    prepared: &PreparedTrackQuery<'_>,
    cand: &MatchCandidate,
    mode: &str,
) -> f64 {
    let track = prepared.track;
    let cand_title_lower = cand.title.to_lowercase();
    let uploader_lower = cand.uploader.trim().to_lowercase();
    let is_ytm_song = cand.url.starts_with("https://music.youtube.com/");

    let (best_ratio, exact_title_match) = compute_title_match_ratio_prepared(prepared, &cand.title);

    let mut score = 0.0_f64;

    if prepared.has_title {
        score += best_ratio * 50.0;
        if exact_title_match {
            score += 15.0;
        }
        if best_ratio == 0.0 {
            score -= 120.0;
        }
    }

    if !prepared.artist_tokens.is_empty() {
        let combined = format!("{cand_title_lower} {uploader_lower}");
        let artist_hits = prepared
            .artist_tokens
            .iter()
            .filter(|t| combined.contains(t.as_str()))
            .count();
        if artist_hits > 0 {
            score += 20.0 * (artist_hits as f64 / prepared.artist_tokens.len() as f64);
        }
    }

    if is_ytm_song {
        if has_unrequested_edition(&cand.title, &track.title) {
            score -= 45.0;
        }
        static LIVE_WORD_YTM_RE: OnceLock<Regex> = OnceLock::new();
        let live_re = LIVE_WORD_YTM_RE.get_or_init(|| {
            Regex::new(r"(?i)\blive\b").expect("valid live regex")
        });
        if live_re.is_match(&cand.title) && !prepared.title_has_live {
            score -= 45.0;
        }
    } else {
        if is_fan_made_candidate(&cand.title, &cand.uploader, &track.title) {
            score -= 70.0;
        }
        if has_unrequested_edition(&cand.title, &track.title) {
            score -= 45.0;
        }
    }

    let topic_upload = is_topic_upload(cand);
    let mv_tag = has_official_mv_tag(&cand.title);

    if let Some(views) = cand.view_count.filter(|v| *v > 0) {
        let log_v = (views as f64).log10().clamp(0.0, 6.0);
        score += log_v * 2.0;
    }

    if mode == "video" {
        if mv_tag {
            score += 40.0;
        }
        if is_official_label_or_artist_channel(&cand.uploader, &track.artist) {
            score += 30.0;
        }
        if is_ytm_song || topic_upload {
            score -= 35.0;
        }
    } else {
        // Audio mode (YouTube Music Song catalog / Topic / OAC studio audio preference)
        if is_ytm_song {
            score += 45.0;
        } else if is_generic_topic_channel(&uploader_lower) {
            score -= 25.0;
        } else if uploader_lower.ends_with(" - topic")
            || (is_exact_artist_channel(&cand.uploader, &track.artist) && !mv_tag)
        {
            score += 45.0;
        } else if topic_upload {
            score += 30.0;
        } else if cand_title_lower.contains("official audio") || cand_title_lower.contains("audio") {
            score += 15.0;
        }

        if let (Some(target_d), Some(cand_d)) = (track.duration_secs, cand.duration_secs) {
            let diff = (target_d - cand_d).abs();
            if diff <= 3.0 {
                score += 30.0;
            } else if diff <= 8.0 {
                score += 15.0;
            } else if diff > 25.0 {
                score -= 25.0;
            }
        }

        if (mv_tag || cand_title_lower.contains("track video")) && !prepared.source_title_lower.contains("video") {
            score -= 30.0;
        }
    }

    score
}

/// Scores a YouTube search result according to `mode` ("audio" prefers YouTube Music Song catalog / Topic / OAC
/// studio tracks; "video" prefers Official Music Videos / official labels & artist channels).
pub fn score_youtube_candidate(track: &ImportedTrack, cand: &MatchCandidate, mode: &str) -> f64 {
    let prepared = PreparedTrackQuery::new(track);
    score_youtube_candidate_prepared(&prepared, cand, mode)
}

fn is_credible_official_mv_prepared(
    prepared: &PreparedTrackQuery<'_>,
    cand: &MatchCandidate,
) -> bool {
    let track = prepared.track;
    if cand.url.starts_with("https://music.youtube.com/") {
        return false;
    }
    if is_fan_made_candidate(&cand.title, &cand.uploader, &track.title) {
        return false;
    }
    if has_unrequested_edition(&cand.title, &track.title) {
        return false;
    }
    if is_topic_upload(cand) || is_generic_topic_channel(&cand.uploader.trim().to_lowercase()) {
        return false;
    }
    if !has_official_mv_tag(&cand.title) {
        return false;
    }
    if prepared.has_title {
        let (title_ratio, _) = compute_title_match_ratio_prepared(prepared, &cand.title);
        if title_ratio < 0.6 {
            return false;
        }
    }
    if !prepared.artist_tokens.is_empty() {
        let combined = format!("{} {}", cand.title.to_lowercase(), cand.uploader.to_lowercase());
        if !prepared.artist_tokens.iter().any(|t| combined.contains(t.as_str())) {
            return false;
        }
    }
    let trusted_channel = is_official_label_or_artist_channel(&cand.uploader, &track.artist)
        || (cand.title.to_lowercase().contains("official")
            && cand.view_count.unwrap_or(0) >= 250_000);
    if !trusted_channel {
        return false;
    }
    score_youtube_candidate_prepared(prepared, cand, "video") >= 45.0
}

pub fn is_credible_official_mv(track: &ImportedTrack, cand: &MatchCandidate) -> bool {
    let prepared = PreparedTrackQuery::new(track);
    is_credible_official_mv_prepared(&prepared, cand)
}

fn youtube_search_client() -> Result<&'static Client, String> {
    static YT_CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(c) = YT_CLIENT.get() {
        return Ok(c);
    }
    let policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.error("Demasiadas redirecciones.");
        }
        let url = attempt.url();
        let valid = url.scheme() == "https"
            && matches!(
                url.host_str(),
                Some("www.youtube.com" | "youtube.com" | "m.youtube.com" | "music.youtube.com")
            );
        if valid {
            attempt.follow()
        } else {
            attempt.error("Redirección bloqueada fuera de YouTube.")
        }
    });
    let built = Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(policy)
        .user_agent(BROWSER_USER_AGENT)
        .build()
        .map_err(|e| format!("Error creando cliente YouTube HTTP: {e}"))?;
    let _ = YT_CLIENT.set(built);
    YT_CLIENT
        .get()
        .ok_or_else(|| "No se pudo inicializar cliente YouTube HTTP.".to_string())
}

fn extract_balanced_json_slice(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let bytes = raw.as_bytes();
    let mut depth: usize = 0;
    let mut in_string = false;
    let mut escaped = false;
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'{' => depth += 1,
                b'}' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return Some(&raw[start..=i]);
                    }
                }
                _ => {}
            }
        }
        i += 1;
    }
    None
}

fn parse_view_count_text(raw: &str) -> Option<u64> {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<u64>().ok()
    }
}

fn extract_yt_runs_text(val: &serde_json::Value) -> String {
    if let Some(s) = val["simpleText"].as_str() {
        return s.trim().to_string();
    }
    if let Some(arr) = val["runs"].as_array() {
        return arr
            .iter()
            .filter_map(|r| r["text"].as_str())
            .collect::<Vec<_>>()
            .join("")
            .trim()
            .to_string();
    }
    String::new()
}

pub fn parse_youtube_search_html(html: &str) -> Vec<MatchCandidate> {
    let marker = html
        .find("var ytInitialData = ")
        .map(|i| i + "var ytInitialData = ".len())
        .or_else(|| {
            html.find("ytInitialData = ")
                .map(|i| i + "ytInitialData = ".len())
        });
    let Some(offset) = marker else {
        return Vec::new();
    };
    let Some(json_slice) = extract_balanced_json_slice(&html[offset..]) else {
        return Vec::new();
    };
    let Ok(data) = serde_json::from_str::<serde_json::Value>(json_slice) else {
        return Vec::new();
    };

    let Some(sections) = data["contents"]["twoColumnSearchResultsRenderer"]["primaryContents"]
        ["sectionListRenderer"]["contents"]
        .as_array()
    else {
        return Vec::new();
    };

    let mut candidates = Vec::new();
    for section in sections {
        let Some(items) = section["itemSectionRenderer"]["contents"].as_array() else {
            continue;
        };
        for item in items {
            let vr = &item["videoRenderer"];
            if !vr.is_object() {
                continue;
            }
            let id = vr["videoId"].as_str().unwrap_or_default().trim().to_string();
            let title = extract_yt_runs_text(&vr["title"]);
            if id.is_empty() || title.is_empty() {
                continue;
            }
            let uploader = {
                let owner = extract_yt_runs_text(&vr["ownerText"]);
                if !owner.is_empty() {
                    owner
                } else {
                    extract_yt_runs_text(&vr["longBylineText"])
                }
            };
            let dur_str = extract_yt_runs_text(&vr["lengthText"]);
            let duration_secs = parse_clock_duration(&dur_str);
            let views_str = extract_yt_runs_text(&vr["viewCountText"]);
            let view_count = parse_view_count_text(&views_str);
            let thumbnail = vr["thumbnail"]["thumbnails"]
                .as_array()
                .and_then(|arr| arr.last())
                .and_then(|t| t["url"].as_str())
                .map(|s| s.to_string());

            candidates.push(MatchCandidate {
                id: id.clone(),
                title,
                url: format!("https://www.youtube.com/watch?v={id}"),
                uploader,
                duration_secs,
                thumbnail,
                description: None,
                view_count,
            });
            if candidates.len() >= 6 {
                return candidates;
            }
        }
    }
    candidates
}

fn parse_shorthand_play_count(raw: &str) -> Option<u64> {
    static PLAYS_RE: OnceLock<Regex> = OnceLock::new();
    let re = PLAYS_RE.get_or_init(|| {
        Regex::new(r"(?i)([\d.,]+)\s*([KMB])?").expect("valid shorthand count regex")
    });
    let caps = re.captures(raw.trim())?;
    let num_str = caps.get(1)?.as_str().replace(',', "");
    let num: f64 = num_str.parse().ok()?;
    if !num.is_finite() || num <= 0.0 {
        return None;
    }
    let mult = match caps.get(2).map(|m| m.as_str().to_ascii_uppercase()).as_deref() {
        Some("K") => 1_000.0,
        Some("M") => 1_000_000.0,
        Some("B") => 1_000_000_000.0,
        _ => 1.0,
    };
    Some((num * mult).round() as u64)
}

fn join_flex_column_text(col: &serde_json::Value) -> String {
    col["musicResponsiveListItemFlexColumnRenderer"]["text"]["runs"]
        .as_array()
        .map(|runs| {
            runs.iter()
                .filter_map(|r| r["text"].as_str())
                .collect::<Vec<_>>()
                .join("")
                .trim()
                .to_string()
        })
        .unwrap_or_default()
}

fn collect_ytm_items_rec(val: &serde_json::Value, out: &mut Vec<MatchCandidate>) {
    if out.len() >= 6 {
        return;
    }
    match val {
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_ytm_items_rec(item, out);
                if out.len() >= 6 {
                    return;
                }
            }
        }
        serde_json::Value::Object(map) => {
            if let Some(r) = map.get("musicResponsiveListItemRenderer") {
                let id = r["playlistItemData"]["videoId"]
                    .as_str()
                    .or_else(|| {
                        r["overlay"]["musicItemThumbnailOverlayRenderer"]["content"]
                            ["musicPlayButtonRenderer"]["playNavigationEndpoint"]
                            ["watchEndpoint"]["videoId"]
                            .as_str()
                    })
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                let cols: Vec<String> = r["flexColumns"]
                    .as_array()
                    .map(|arr| arr.iter().map(join_flex_column_text).collect())
                    .unwrap_or_default();
                let title = cols.first().cloned().unwrap_or_default();
                if !id.is_empty() && !title.is_empty() {
                    let mut meta_parts: Vec<String> = cols
                        .get(1)
                        .map(|s| {
                            s.split('•')
                                .map(|p| p.trim().to_string())
                                .filter(|p| !p.is_empty())
                                .collect()
                        })
                        .unwrap_or_default();
                    let mut duration_secs = None;
                    for i in (0..meta_parts.len()).rev() {
                        if let Some(secs) = parse_clock_duration(&meta_parts[i]) {
                            duration_secs = Some(secs);
                            meta_parts.remove(i);
                            break;
                        }
                    }
                    if meta_parts
                        .first()
                        .is_some_and(|p| p.eq_ignore_ascii_case("song") || p.eq_ignore_ascii_case("video"))
                    {
                        meta_parts.remove(0);
                    }
                    let uploader = meta_parts.into_iter().next().unwrap_or_default();
                    let view_count = cols.get(2).and_then(|s| parse_shorthand_play_count(s));
                    let thumbnail = r["thumbnail"]["musicThumbnailRenderer"]["thumbnail"]
                        ["thumbnails"]
                        .as_array()
                        .and_then(|a| a.last())
                        .and_then(|t| t["url"].as_str())
                        .map(upgrade_ytm_thumbnail_url);

                    out.push(MatchCandidate {
                        id: id.clone(),
                        title,
                        url: format!("https://music.youtube.com/watch?v={id}"),
                        uploader,
                        duration_secs,
                        thumbnail,
                        description: None,
                        view_count,
                    });
                }
                return;
            }
            for child in map.values() {
                collect_ytm_items_rec(child, out);
                if out.len() >= 6 {
                    return;
                }
            }
        }
        _ => {}
    }
}

/// Extracts up to 6 `MatchCandidate` entries from a YouTube Music Innertube search JSON payload.
pub fn parse_yt_music_search_json(data: &serde_json::Value) -> Vec<MatchCandidate> {
    let mut out = Vec::new();
    collect_ytm_items_rec(data, &mut out);
    out
}

async fn search_yt_music_songs(query: &str) -> Vec<MatchCandidate> {
    let Ok(client) = youtube_search_client() else {
        return Vec::new();
    };
    let body = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB_REMIX",
                "clientVersion": YTM_INNERTUBE_CLIENT_VERSION,
                "hl": "en",
                "gl": "US"
            }
        },
        "query": query,
        "params": YTM_SONGS_SEARCH_PARAMS
    });
    let Ok(resp) = client
        .post("https://music.youtube.com/youtubei/v1/search?prettyPrint=false")
        .header("Content-Type", "application/json")
        .header("Origin", "https://music.youtube.com")
        .header("Referer", "https://music.youtube.com/")
        .header("X-YouTube-Client-Name", YTM_INNERTUBE_CLIENT_NAME_ID)
        .header("X-YouTube-Client-Version", YTM_INNERTUBE_CLIENT_VERSION)
        .json(&body)
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(json) = resp.json::<serde_json::Value>().await else {
        return Vec::new();
    };
    parse_yt_music_search_json(&json)
}

async fn search_youtube_http(query: &str) -> Vec<MatchCandidate> {
    let Ok(client) = youtube_search_client() else {
        return Vec::new();
    };
    let search_url = format!(
        "https://www.youtube.com/results?search_query={}",
        form_encode_component(query)
    );
    let Ok(resp) = client
        .get(&search_url)
        .header("Accept-Language", "en-US,en;q=0.9")
        .send()
        .await
    else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(html) = resp.text().await else {
        return Vec::new();
    };
    parse_youtube_search_html(&html)
}

async fn search_youtube_candidates(
    yt_dlp: &Path,
    raw_query: &str,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> Vec<MatchCandidate> {
    let http_results = search_youtube_http(raw_query).await;
    if !http_results.is_empty() {
        return http_results;
    }
    run_yt_dlp_search(yt_dlp, &format!("ytsearch5:{raw_query}"), cookies_browser, cookies_file).await
}

async fn run_yt_dlp_search(
    yt_dlp: &Path,
    query: &str,
    cookies_browser: Option<&str>,
    cookies_file: Option<&str>,
) -> Vec<MatchCandidate> {
    let mut args = vec![
        "--dump-json".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
    ];
    append_cookie_args(&mut args, cookies_file, cookies_browser);
    args.push("--".to_string());
    args.push(query.to_string());

    let mut cmd = new_command(yt_dlp);
    cmd.kill_on_drop(true);
    let output = tokio::time::timeout(
        Duration::from_secs(15),
        cmd.args(&args).output(),
    )
    .await;

    let Ok(Ok(out)) = output else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut candidates = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(raw) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let id = raw["id"].as_str().unwrap_or_default().trim().to_string();
        let title = raw["title"].as_str().unwrap_or_default().trim().to_string();
        if id.is_empty() || title.is_empty() {
            continue;
        }
        let url = raw["webpage_url"]
            .as_str()
            .or_else(|| raw["url"].as_str())
            .filter(|s| s.starts_with("https://") || s.starts_with("http://"))
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("https://www.youtube.com/watch?v={id}"));
        let uploader = raw["uploader"]
            .as_str()
            .or_else(|| raw["channel"].as_str())
            .unwrap_or_default()
            .trim()
            .to_string();
        let duration_secs = raw["duration"].as_f64().filter(|d| d.is_finite() && *d > 0.0);
        let thumbnail = raw["thumbnail"]
            .as_str()
            .or_else(|| {
                raw["thumbnails"]
                    .as_array()
                    .and_then(|arr| arr.last())
                    .and_then(|t| t["url"].as_str())
            })
            .map(|s| s.to_string());
        let description = raw["description"].as_str().map(|s| s.to_string());
        let view_count = raw["view_count"].as_u64();

        candidates.push(MatchCandidate {
            id,
            title,
            url,
            uploader,
            duration_secs,
            thumbnail,
            description,
            view_count,
        });
    }
    candidates
}

fn merge_dedupe_candidates(base: &mut Vec<MatchCandidate>, extra: Vec<MatchCandidate>) {
    let mut seen: HashSet<String> = base.iter().map(|c| c.id.clone()).collect();
    for cand in extra {
        if seen.insert(cand.id.clone()) {
            base.push(cand);
        }
    }
}

fn candidate_to_playlist_entry(cand: &MatchCandidate) -> PlaylistEntry {
    PlaylistEntry {
        id: cand.id.clone(),
        title: cand.title.clone(),
        url: cand.url.clone(),
        duration: cand.duration_secs,
        thumbnail: cand.thumbnail.clone(),
        uploader: if cand.uploader.is_empty() {
            None
        } else {
            Some(cand.uploader.clone())
        },
    }
}

fn push_ranked_candidates(
    out: &mut Vec<(f64, MatchCandidate)>,
    candidates: Vec<(f64, MatchCandidate)>,
    limit: usize,
) {
    let mut combined = std::mem::take(out);
    let mut seen: HashSet<String> = combined.iter().map(|(_, c)| c.id.clone()).collect();
    for (score, cand) in candidates {
        if seen.insert(cand.id.clone()) {
            combined.push((score, cand));
        }
    }
    combined.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    combined.truncate(limit);
    *out = combined;
}

async fn rank_audio_candidates(
    track: &ImportedTrack,
    base_query: &str,
    yt_dlp: &Path,
    cookies: Option<&str>,
    cookies_file: Option<&str>,
    cancel_flag: &AtomicBool,
    extra_pool: Vec<MatchCandidate>,
    include_audio_retry: bool,
    limit: usize,
) -> Vec<(f64, MatchCandidate)> {
    let prepared = PreparedTrackQuery::new(track);
    let mut ytm_cands = search_yt_music_songs(base_query).await;
    let mut scored_ytm: Vec<(f64, MatchCandidate)> = ytm_cands
        .iter()
        .enumerate()
        .map(|(rank, cand)| {
            let rank_bonus = (12.0 - (rank as f64 * 4.0)).max(0.0);
            (
                score_youtube_candidate_prepared(&prepared, cand, "audio") + rank_bonus,
                cand.clone(),
            )
        })
        .collect();
    let mut best_score = scored_ytm.iter().map(|(s, _)| *s).fold(f64::NEG_INFINITY, f64::max);

    if best_score < 45.0 && !cancel_flag.load(Ordering::SeqCst) {
        let clean_title = strip_parenthetical_metadata(&track.title);
        if !clean_title.is_empty() && clean_title != track.title.trim() {
            let clean_query = if track.artist.trim().is_empty() {
                clean_title
            } else {
                format!("{} {clean_title}", track.artist.trim())
            };
            let retry_cands = search_yt_music_songs(&clean_query).await;
            merge_dedupe_candidates(&mut ytm_cands, retry_cands);
            scored_ytm = ytm_cands
                .iter()
                .enumerate()
                .map(|(rank, cand)| {
                    let rank_bonus = (12.0 - (rank as f64 * 4.0)).max(0.0);
                    (
                        score_youtube_candidate_prepared(&prepared, cand, "audio") + rank_bonus,
                        cand.clone(),
                    )
                })
                .collect();
            best_score = scored_ytm.iter().map(|(s, _)| *s).fold(f64::NEG_INFINITY, f64::max);
        }
    }

    let mut ranked = Vec::new();
    push_ranked_candidates(&mut ranked, scored_ytm, limit);

    if (best_score < 30.0 || ranked.len() < limit) && !cancel_flag.load(Ordering::SeqCst) {
        let mut fb_pool = extra_pool;
        if best_score < 30.0 {
            let topic_cands =
                search_youtube_candidates(yt_dlp, &format!("{base_query} topic"), cookies, cookies_file)
                    .await;
            merge_dedupe_candidates(&mut fb_pool, topic_cands);

            if include_audio_retry && !cancel_flag.load(Ordering::SeqCst) {
                let top_topic = fb_pool
                    .iter()
                    .map(|c| score_youtube_candidate_prepared(&prepared, c, "audio"))
                    .fold(f64::NEG_INFINITY, f64::max);
                let fallback_threshold = if track.duration_secs.is_some() { 65.0 } else { 45.0 };
                if fb_pool.is_empty() || top_topic < fallback_threshold {
                    let audio_cands = search_youtube_candidates(
                        yt_dlp,
                        &format!("{base_query} audio"),
                        cookies,
                        cookies_file,
                    )
                    .await;
                    merge_dedupe_candidates(&mut fb_pool, audio_cands);
                }
            }
        }

        let fb_scored: Vec<(f64, MatchCandidate)> = fb_pool
            .into_iter()
            .filter_map(|cand| {
                let s = score_youtube_candidate_prepared(&prepared, &cand, "audio");
                if s > -1000.0 { Some((s, cand)) } else { None }
            })
            .collect();
        push_ranked_candidates(&mut ranked, fb_scored, limit);
    }

    ranked
}

pub async fn match_tracks_with_yt_dlp<F>(
    yt_dlp: &Path,
    tracks: Vec<ImportedTrack>,
    mode: &str,
    session_id: String,
    cookies_browser: Option<String>,
    cookies_file: Option<String>,
    on_progress: F,
) -> Vec<MatchedTrack>
where
    F: Fn(usize, usize, MatchedTrack) + Send + Sync + 'static,
{
    let total = tracks.len();
    let mode_norm = if mode.eq_ignore_ascii_case("video") {
        "video".to_string()
    } else {
        "audio".to_string()
    };

    let cancel_flag = Arc::new(AtomicBool::new(false));
    if let Ok(mut map) = cancel_tokens().lock() {
        map.insert(session_id.clone(), cancel_flag.clone());
    }

    let semaphore = Arc::new(Semaphore::new(6));
    let completed_counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let cb = Arc::new(on_progress);
    let yt_dlp_buf = yt_dlp.to_path_buf();
    let cookies_file_arc = cookies_file;

    let mut handles = Vec::with_capacity(total);
    for (idx, track) in tracks.into_iter().enumerate() {
        let sem = semaphore.clone();
        let flag = cancel_flag.clone();
        let counter = completed_counter.clone();
        let cb_clone = cb.clone();
        let bin = yt_dlp_buf.clone();
        let cookies = cookies_browser.clone();
        let cfile = cookies_file_arc.clone();
        let mode_str = mode_norm.clone();

        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await.ok();
            if flag.load(Ordering::SeqCst) {
                return MatchedTrack {
                    index: idx,
                    source: track,
                    matched: None,
                    alternatives: Vec::new(),
                    confidence: 0.0,
                    match_mode: mode_str,
                };
            }

            let base_query = if track.artist.trim().is_empty() {
                track.title.trim().to_string()
            } else {
                format!("{} {}", track.artist.trim(), track.title.trim())
            };

            let mut resolved_mode = mode_str.clone();
            let mut ranked: Vec<(f64, MatchCandidate)> = Vec::new();

            if mode_str == "video" {
                let candidates = search_youtube_candidates(
                    &bin,
                    &format!("{base_query} official music video"),
                    cookies.as_deref(),
                    cfile.as_deref(),
                )
                .await;

                let prepared = PreparedTrackQuery::new(&track);
                let credible_mvs: Vec<(f64, MatchCandidate)> = candidates
                    .iter()
                    .filter(|cand| is_credible_official_mv_prepared(&prepared, cand))
                    .map(|cand| (score_youtube_candidate_prepared(&prepared, cand, "video"), cand.clone()))
                    .collect();

                if !credible_mvs.is_empty() {
                    push_ranked_candidates(&mut ranked, credible_mvs, 5);
                } else if !flag.load(Ordering::SeqCst) {
                    // Stage 2 fallback: no credible Official MV -> fetch clean YouTube Music studio track
                    let audio_ranked = rank_audio_candidates(
                        &track,
                        &base_query,
                        &bin,
                        cookies.as_deref(),
                        cfile.as_deref(),
                        &flag,
                        candidates,
                        false,
                        5,
                    )
                    .await;
                    if audio_ranked.first().is_some_and(|(score, _)| *score >= 10.0) {
                        resolved_mode = "audio-fallback".to_string();
                    }
                    ranked = audio_ranked;
                }
            } else {
                ranked = rank_audio_candidates(
                    &track,
                    &base_query,
                    &bin,
                    cookies.as_deref(),
                    cfile.as_deref(),
                    &flag,
                    Vec::new(),
                    true,
                    5,
                )
                .await;
            }

            let (confidence, matched, alternatives) = match ranked.first() {
                Some((score, _cand)) if *score >= 10.0 => {
                    let top = candidate_to_playlist_entry(&ranked[0].1);
                    let alts = ranked[1..]
                        .iter()
                        .take(4)
                        .map(|(_, c)| candidate_to_playlist_entry(c))
                        .collect();
                    (*score, Some(top), alts)
                }
                _ => {
                    let alts = ranked
                        .iter()
                        .take(5)
                        .filter(|(s, _)| *s > -1000.0)
                        .map(|(_, c)| candidate_to_playlist_entry(c))
                        .collect();
                    (0.0, None, alts)
                }
            };

            let item = MatchedTrack {
                index: idx,
                source: track,
                matched,
                alternatives,
                confidence,
                match_mode: resolved_mode,
            };
            let done = counter.fetch_add(1, Ordering::SeqCst) + 1;
            cb_clone(done, total, item.clone());
            item
        }));
    }

    let mut results = Vec::with_capacity(total);
    for handle in handles {
        if let Ok(item) = handle.await {
            results.push(item);
        }
    }
    if let Ok(mut map) = cancel_tokens().lock() {
        map.remove(&session_id);
    }
    results.sort_by_key(|r| r.index);
    results
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validate_external_playlist_url_enforces_strict_ssrf_allowlist() {
        assert!(validate_external_playlist_url("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M").is_ok());
        assert!(validate_external_playlist_url("https://music.amazon.com/playlists/B08ABC123").is_ok());
        assert!(validate_external_playlist_url("https://music.amazon.es/playlists/B08ABC123").is_ok());
        assert!(validate_external_playlist_url("https://music.amazon.com.mx/user-playlists/abc").is_ok());
        assert!(validate_external_playlist_url("https://www.deezer.com/es/playlist/123456").is_ok());
        assert!(validate_external_playlist_url("https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb").is_ok());

        assert!(validate_external_playlist_url("http://open.spotify.com/playlist/123").is_err());
        assert!(validate_external_playlist_url("https://127.0.0.1/playlist/123").is_err());
        assert!(validate_external_playlist_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_external_playlist_url("https://localhost/playlists/1").is_err());
        assert!(validate_external_playlist_url("https://evil.example.com/playlist/1").is_err());
    }

    #[test]
    fn parse_spotify_embed_and_api_items_handle_truncation_and_full_pages() {
        let mut tracks_json = Vec::new();
        for i in 0..100 {
            tracks_json.push(json!({
                "title": format!("Track {i}"),
                "subtitle": "Artist X",
                "duration": 200000
            }));
        }
        let html = format!(
            r#"<html><body><script id="__NEXT_DATA__" type="application/json">{}</script></body></html>"#,
            json!({
                "props": {
                    "pageProps": {
                        "state": {
                            "data": {
                                "entity": {
                                    "name": "Big Spotify Mix",
                                    "trackList": tracks_json
                                }
                            }
                        }
                    }
                }
            })
        );
        let pl = parse_spotify_embed_html(&html).expect("spotify embed");
        assert_eq!(pl.tracks.len(), 100);
        assert_eq!(pl.truncated, Some(true));

        let api_items = vec![json!({
            "track": {
                "name": "TT",
                "duration_ms": 213000,
                "artists": [{ "name": "TWICE" }],
                "album": {
                    "name": "TWICEcoaster",
                    "images": [{ "url": "https://i.scdn.co/image/tt" }]
                },
                "external_ids": { "isrc": "US5TA1600001" }
            }
        })];
        let parsed_api = parse_spotify_api_items(&api_items, None);
        assert_eq!(parsed_api.len(), 1);
        assert_eq!(parsed_api[0].title, "TT");
        assert_eq!(parsed_api[0].artist, "TWICE");
        assert_eq!(parsed_api[0].duration_secs, Some(213.0));
        assert_eq!(parsed_api[0].isrc.as_deref(), Some("US5TA1600001"));
    }

    #[test]
    fn parse_deezer_apple_and_amazon_parsers_extract_tracks() {
        let deezer = json!({
            "title": "Pop Gems",
            "picture_big": "https://e-cdns-images.dzcdn.net/cover.jpg",
            "tracks": {
                "data": [
                    {
                        "title": "Levitating",
                        "duration": 203,
                        "isrc": "GBAHT2000399",
                        "artist": { "name": "Dua Lipa" },
                        "album": { "title": "Future Nostalgia", "cover_big": "https://e-cdns-images.dzcdn.net/album.jpg" }
                    }
                ]
            }
        });
        let dz = parse_deezer_playlist_json(&deezer).expect("deezer");
        assert_eq!(dz.tracks[0].title, "Levitating");
        assert_eq!(dz.tracks[0].isrc.as_deref(), Some("GBAHT2000399"));

        let apple_html = r#"
        <html><body><script type="application/ld+json">
        {
          "@type": "MusicPlaylist",
          "name": "Apple Top 10",
          "track": [
            { "@type": "MusicRecording", "name": "Cruel Summer", "byArtist": { "name": "Taylor Swift" }, "duration": "PT2M58S" }
          ]
        }
        </script></body></html>
        "#;
        let am = parse_apple_music_html(apple_html).expect("apple");
        assert_eq!(am.title, "Apple Top 10");
        assert_eq!(am.tracks[0].artist, "Taylor Swift");
        assert_eq!(am.tracks[0].duration_secs, Some(178.0));

        let amazon_html = r#"
        <html><head><meta property="og:title" content="Amazon Chill Mix"></head><body>
        <script type="application/ld+json">
        {
          "@type": "MusicPlaylist",
          "name": "Amazon Chill Mix",
          "track": [
            { "@type": "MusicRecording", "name": "Sunset", "byArtist": "The Midnight", "duration": "PT4M10S" }
          ]
        }
        </script></body></html>
        "#;
        let az = parse_amazon_music_html(amazon_html).expect("amazon");
        assert_eq!(az.source, "amazon");
        assert_eq!(az.tracks[0].title, "Sunset");
        assert_eq!(az.tracks[0].duration_secs, Some(250.0));
    }

    #[test]
    fn parse_playlist_text_handles_csv_quoted_commas_m3u_and_txt() {
        let csv = "Track Name,Artist Name(s),Album Name,Duration (ms),ISRC\n\"Hello, World\",Daft Punk,Homework,185000,FRZ11\n";
        let pl_csv = parse_playlist_text(csv, Some("exportify.csv")).expect("csv");
        assert_eq!(pl_csv.source, "csv");
        assert_eq!(pl_csv.tracks[0].title, "Hello, World");
        assert_eq!(pl_csv.tracks[0].duration_secs, Some(185.0));

        let m3u = "#EXTM3U\n#EXTINF:215,M83 - Midnight City\n/music/midnight.mp3\n";
        let pl_m3u = parse_playlist_text(m3u, Some("road.m3u")).expect("m3u");
        assert_eq!(pl_m3u.source, "m3u");
        assert_eq!(pl_m3u.tracks[0].artist, "M83");
        assert_eq!(pl_m3u.tracks[0].title, "Midnight City");

        let txt = "# favorites\n1. The Weeknd - Save Your Tears\nKavinsky - Nightcall\n";
        let pl_txt = parse_playlist_text(txt, Some("songs.txt")).expect("txt");
        assert_eq!(pl_txt.source, "txt");
        assert_eq!(pl_txt.tracks.len(), 2);
        assert_eq!(pl_txt.tracks[0].title, "Save Your Tears");
    }

    #[test]
    fn score_youtube_candidate_prefers_topic_audio_for_mp3_and_official_mv_for_mp4() {
        let track = ImportedTrack {
            title: "Blinding Lights".to_string(),
            artist: "The Weeknd".to_string(),
            album: Some("After Hours".to_string()),
            duration_secs: Some(200.0),
            cover_url: None,
            isrc: None,
        };
        let topic = MatchCandidate {
            id: "topic1".to_string(),
            title: "Blinding Lights".to_string(),
            url: "https://www.youtube.com/watch?v=topic1".to_string(),
            uploader: "The Weeknd - Topic".to_string(),
            duration_secs: Some(200.0),
            thumbnail: None,
            description: Some("Provided to YouTube by Republic Records\nAuto-generated by YouTube.".to_string()),
            view_count: Some(50_000_000),
        };
        let mv = MatchCandidate {
            id: "mv1".to_string(),
            title: "The Weeknd - Blinding Lights (Official Video)".to_string(),
            url: "https://www.youtube.com/watch?v=mv1".to_string(),
            uploader: "TheWeekndVEVO".to_string(),
            duration_secs: Some(262.0),
            thumbnail: None,
            description: Some("Official music video".to_string()),
            view_count: Some(800_000_000),
        };

        assert!(
            score_youtube_candidate(&track, &topic, "audio")
                > score_youtube_candidate(&track, &mv, "audio")
        );
        assert!(is_credible_official_mv(&track, &mv));
        assert!(
            score_youtube_candidate(&track, &mv, "video")
                > score_youtube_candidate(&track, &topic, "video")
        );
    }

    #[test]
    fn rejects_fan_made_mvs_and_unrequested_editions_for_kpop_tracks() {
        // 1. TWICE — Turtle: no Official MV exists; reject BANGTWICE EVOLUTION & Twice FMV, prefer TWICE OAC track
        let turtle = ImportedTrack {
            title: "Turtle".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: Some(198.0),
            cover_url: None,
            isrc: None,
        };
        let bangtwice_mv = MatchCandidate {
            id: "fan1".to_string(),
            title: "TWICE - TURTLE MV".to_string(),
            url: "https://www.youtube.com/watch?v=fan1".to_string(),
            uploader: "BANGTWICE EVOLUTION".to_string(),
            duration_secs: Some(217.0),
            thumbnail: None,
            description: None,
            view_count: Some(4070),
        };
        let twice_fmv = MatchCandidate {
            id: "fan2".to_string(),
            title: "TWICE トゥワイス TURTLE Music Video".to_string(),
            url: "https://www.youtube.com/watch?v=fan2".to_string(),
            uploader: "Twice FMV".to_string(),
            duration_secs: Some(220.0),
            thumbnail: None,
            description: None,
            view_count: Some(52592),
        };
        let oac_turtle = MatchCandidate {
            id: "oac1".to_string(),
            title: "거북이 TURTLE".to_string(),
            url: "https://www.youtube.com/watch?v=oac1".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(199.0),
            thumbnail: None,
            description: None,
            view_count: Some(6_271_143),
        };
        let release_topic = MatchCandidate {
            id: "rel1".to_string(),
            title: "TURTLE (거북이) (By TWICE)".to_string(),
            url: "https://www.youtube.com/watch?v=rel1".to_string(),
            uploader: "Release - Topic".to_string(),
            duration_secs: Some(200.0),
            thumbnail: None,
            description: None,
            view_count: Some(3),
        };
        assert!(!is_credible_official_mv(&turtle, &bangtwice_mv));
        assert!(!is_credible_official_mv(&turtle, &twice_fmv));
        assert!(
            score_youtube_candidate(&turtle, &oac_turtle, "audio")
                > score_youtube_candidate(&turtle, &release_topic, "audio")
        );

        // 2. TWICE — Missing U: FM/V must never trigger has_official_mv_tag or is_credible_official_mv
        let missing_u = ImportedTrack {
            title: "Missing U".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: Some(180.0),
            cover_url: None,
            isrc: None,
        };
        let fan_fmv = MatchCandidate {
            id: "fmv1".to_string(),
            title: "TWICE - MISSING YOU FM/V".to_string(),
            url: "https://www.youtube.com/watch?v=fmv1".to_string(),
            uploader: "For Myoui".to_string(),
            duration_secs: Some(181.0),
            thumbnail: None,
            description: None,
            view_count: Some(12_000),
        };
        let oac_missing_u = MatchCandidate {
            id: "oac2".to_string(),
            title: "MISSING U".to_string(),
            url: "https://www.youtube.com/watch?v=oac2".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(180.0),
            thumbnail: None,
            description: None,
            view_count: Some(2_049_526),
        };
        assert!(!has_official_mv_tag(&fan_fmv.title));
        assert!(!is_credible_official_mv(&missing_u, &fan_fmv));
        assert!(
            score_youtube_candidate(&missing_u, &oac_missing_u, "audio")
                > score_youtube_candidate(&missing_u, &fan_fmv, "audio")
        );

        // 3. TWICE — Like Ooh-Ahh: JYP Entertainment M/V is credible MV; Japanese Ver. penalized in Audio mode
        let like_ooh_ahh = ImportedTrack {
            title: "Like Ooh-Ahh".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: Some(215.0),
            cover_url: None,
            isrc: None,
        };
        let jyp_mv = MatchCandidate {
            id: "jyp1".to_string(),
            title: "TWICE \"Like OOH-AHH(OOH-AHH하게)\" M/V".to_string(),
            url: "https://www.youtube.com/watch?v=jyp1".to_string(),
            uploader: "JYP Entertainment".to_string(),
            duration_secs: Some(272.0),
            thumbnail: None,
            description: None,
            view_count: Some(540_145_697),
        };
        let jp_ver = MatchCandidate {
            id: "jp1".to_string(),
            title: "Like OOH-AHH (Japanese Ver.)".to_string(),
            url: "https://www.youtube.com/watch?v=jp1".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(216.0),
            thumbnail: None,
            description: None,
            view_count: Some(2_079_451),
        };
        let clean_audio = MatchCandidate {
            id: "aud1".to_string(),
            title: "TWICE - Like OOH-AHH (OOH-AHH하게) [MP3 Audio]".to_string(),
            url: "https://www.youtube.com/watch?v=aud1".to_string(),
            uploader: "TWICE - Topic".to_string(),
            duration_secs: Some(216.0),
            thumbnail: None,
            description: None,
            view_count: Some(275_276),
        };
        assert!(is_credible_official_mv(&like_ooh_ahh, &jyp_mv));
        assert!(
            score_youtube_candidate(&like_ooh_ahh, &clean_audio, "audio")
                > score_youtube_candidate(&like_ooh_ahh, &jp_ver, "audio")
        );
    }

    #[test]
    fn parse_youtube_search_html_extracts_video_renderers_and_view_counts() {
        let html = format!(
            "<html><script>var ytInitialData = {};</script></html>",
            json!({
                "contents": {
                    "twoColumnSearchResultsRenderer": {
                        "primaryContents": {
                            "sectionListRenderer": {
                                "contents": [
                                    {
                                        "itemSectionRenderer": {
                                            "contents": [
                                                {
                                                    "videoRenderer": {
                                                        "videoId": "tVv_C2fYStU",
                                                        "title": { "runs": [{ "text": "거북이 TURTLE" }] },
                                                        "ownerText": { "runs": [{ "text": "TWICE" }] },
                                                        "lengthText": { "simpleText": "3:19" },
                                                        "viewCountText": { "simpleText": "6,271,251 views" },
                                                        "thumbnail": { "thumbnails": [{ "url": "https://i.ytimg.com/vi/tVv_C2fYStU/hqdefault.jpg" }] }
                                                    }
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            })
        );
        let cands = parse_youtube_search_html(&html);
        assert_eq!(cands.len(), 1);
        assert_eq!(cands[0].id, "tVv_C2fYStU");
        assert_eq!(cands[0].title, "거북이 TURTLE");
        assert_eq!(cands[0].uploader, "TWICE");
        assert_eq!(cands[0].duration_secs, Some(199.0));
        assert_eq!(cands[0].view_count, Some(6_271_251));
    }

    #[test]
    fn parse_playlist_text_handles_large_txt_with_bom_commas_and_cjk() {
        let mut lines = vec![
            "\u{feff}TWICE - Like Ooh-Ahh".to_string(),
            "JIHYO - 당돌한 여자".to_string(),
            "SANA - 卒業 - カバー".to_string(),
            "TWICE - 1, 3, 2 (JEONGYEON, MINA, TZUYU)".to_string(),
        ];
        for i in 5..=316 {
            lines.push(format!("TWICE - Track {i}"));
        }
        let body = lines.join("\n");
        let pl = parse_playlist_text(&body, Some("twice.txt")).expect("large txt");
        assert_eq!(pl.source, "txt");
        assert_eq!(pl.tracks.len(), 316);
        assert_eq!(pl.tracks[0].artist, "TWICE");
        assert_eq!(pl.tracks[0].title, "Like Ooh-Ahh");
        assert_eq!(pl.tracks[1].title, "당돌한 여자");
        assert_eq!(pl.tracks[3].title, "1, 3, 2 (JEONGYEON, MINA, TZUYU)");
    }

    #[test]
    fn parse_yt_music_search_json_extracts_songs_duration_and_shorthand_plays() {
        let payload = json!({
            "contents": {
                "tabbedSearchResultsRenderer": {
                    "tabs": [{
                        "tabRenderer": {
                            "content": {
                                "sectionListRenderer": {
                                    "contents": [{
                                        "musicShelfRenderer": {
                                            "contents": [
                                                {
                                                    "musicResponsiveListItemRenderer": {
                                                        "playlistItemData": { "videoId": "IZIUrPNfTH0" },
                                                        "flexColumns": [
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "소중한 사랑 / Precious Love" }] } } },
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "TWICE" }, { "text": " • " }, { "text": "PAGE TWO" }, { "text": " • " }, { "text": "3:51" }] } } },
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "20M plays" }] } } }
                                                        ],
                                                        "thumbnail": {
                                                            "musicThumbnailRenderer": {
                                                                "thumbnail": {
                                                                    "thumbnails": [{ "url": "https://yt3.googleusercontent.com/thumb120" }]
                                                                }
                                                            }
                                                        }
                                                    }
                                                },
                                                {
                                                    "musicResponsiveListItemRenderer": {
                                                        "overlay": {
                                                            "musicItemThumbnailOverlayRenderer": {
                                                                "content": {
                                                                    "musicPlayButtonRenderer": {
                                                                        "playNavigationEndpoint": {
                                                                            "watchEndpoint": { "videoId": "Z8ehh3ANZak" }
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        },
                                                        "flexColumns": [
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "BABY ANGEL" }] } } },
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Song • NAYEON • NA-sty • 2:15" }] } } },
                                                            { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "840K plays" }] } } }
                                                        ]
                                                    }
                                                }
                                            ]
                                        }
                                    }]
                                }
                            }
                        }
                    }]
                }
            }
        });

        let cands = parse_yt_music_search_json(&payload);
        assert_eq!(cands.len(), 2);
        assert_eq!(cands[0].id, "IZIUrPNfTH0");
        assert_eq!(cands[0].url, "https://music.youtube.com/watch?v=IZIUrPNfTH0");
        assert_eq!(cands[0].uploader, "TWICE");
        assert_eq!(cands[0].duration_secs, Some(231.0));
        assert_eq!(cands[0].view_count, Some(20_000_000));
        assert_eq!(cands[0].thumbnail.as_deref(), Some("https://yt3.googleusercontent.com/thumb120"));

        assert_eq!(cands[1].id, "Z8ehh3ANZak");
        assert_eq!(cands[1].uploader, "NAYEON");
        assert_eq!(cands[1].duration_secs, Some(135.0));
        assert_eq!(cands[1].view_count, Some(840_000));
    }

    #[test]
    fn score_youtube_candidate_prefers_yt_music_song_and_rejects_mismatched_titles_and_spanish_fan_subs() {
        // 1. NAYEON — BABY ANGEL: YT Music studio song wins over M/V in audio mode, not a credible MV
        let baby_angel = ImportedTrack {
            title: "BABY ANGEL".to_string(),
            artist: "NAYEON".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let ytm_baby = MatchCandidate {
            id: "Z8ehh3ANZak".to_string(),
            title: "BABY ANGEL".to_string(),
            url: "https://music.youtube.com/watch?v=Z8ehh3ANZak".to_string(),
            uploader: "NAYEON".to_string(),
            duration_secs: Some(135.0),
            thumbnail: None,
            description: None,
            view_count: Some(28_000_000),
        };
        let mv_baby = MatchCandidate {
            id: "mv_baby".to_string(),
            title: "NAYEON \"BABY ANGEL\" M/V".to_string(),
            url: "https://www.youtube.com/watch?v=mv_baby".to_string(),
            uploader: "JYP Entertainment".to_string(),
            duration_secs: Some(141.0),
            thumbnail: None,
            description: None,
            view_count: Some(15_000_000),
        };
        assert!(!is_credible_official_mv(&baby_angel, &ytm_baby));
        assert!(
            score_youtube_candidate(&baby_angel, &ytm_baby, "audio")
                > score_youtube_candidate(&baby_angel, &mv_baby, "audio")
        );

        // 2. TWICE — L.O.V.E must prefer exact "L.O.V.E" over substring match "What is Love?"
        let love_track = ImportedTrack {
            title: "L.O.V.E".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let exact_love = MatchCandidate {
            id: "love1".to_string(),
            title: "L.O.V.E".to_string(),
            url: "https://music.youtube.com/watch?v=love1".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(200.0),
            thumbnail: None,
            description: None,
            view_count: Some(1_000_000),
        };
        let what_is_love = MatchCandidate {
            id: "wil1".to_string(),
            title: "What is Love?".to_string(),
            url: "https://music.youtube.com/watch?v=wil1".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(208.0),
            thumbnail: None,
            description: None,
            view_count: Some(100_000_000),
        };
        assert!(
            score_youtube_candidate(&love_track, &exact_love, "audio")
                > score_youtube_candidate(&love_track, &what_is_love, "audio")
        );

        // 3. TWICE — Strategy (from the Netflix film...) matches clean "Strategy" on YT Music
        let strategy = ImportedTrack {
            title: "Strategy (from the Netflix film KPop Demon Hunters)".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let ytm_strategy = MatchCandidate {
            id: "nmbiBVPe5bY".to_string(),
            title: "Strategy".to_string(),
            url: "https://music.youtube.com/watch?v=nmbiBVPe5bY".to_string(),
            uploader: "TWICE".to_string(),
            duration_secs: Some(167.0),
            thumbnail: None,
            description: None,
            view_count: Some(50_000_000),
        };
        assert!(score_youtube_candidate(&strategy, &ytm_strategy, "audio") > 100.0);

        // 4. Official YT Music cover track (SANA — 卒業 - カバー) is not penalized by fan-made "cover" marker
        let sana_cover = ImportedTrack {
            title: "卒業 - カバー".to_string(),
            artist: "SANA".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let ytm_sana = MatchCandidate {
            id: "sK17gZ5l1to".to_string(),
            title: "卒業 (カバー) - Sotsugyou (Cover)".to_string(),
            url: "https://music.youtube.com/watch?v=sK17gZ5l1to".to_string(),
            uploader: "SANA".to_string(),
            duration_secs: Some(146.0),
            thumbnail: None,
            description: None,
            view_count: Some(1_200_000),
        };
        assert!(score_youtube_candidate(&sana_cover, &ytm_sana, "audio") > 80.0);

        // 5. Rejects Spanish fan subs and Empty Arena Effect edits vs YT Music studio track
        let boy = ImportedTrack {
            title: "BOY".to_string(),
            artist: "NAYEON".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let sub_esp = MatchCandidate {
            id: "sub1".to_string(),
            title: "NAYEON - BOY // SUBTITULADA AL ESPAÑOL".to_string(),
            url: "https://www.youtube.com/watch?v=sub1".to_string(),
            uploader: "Dangerous Baby".to_string(),
            duration_secs: Some(175.0),
            thumbnail: None,
            description: None,
            view_count: Some(50_000),
        };
        assert!(is_fan_made_candidate(&sub_esp.title, &sub_esp.uploader, &boy.title));

        let distant = ImportedTrack {
            title: "Distant Lover".to_string(),
            artist: "JIHYO".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        let empty_arena = MatchCandidate {
            id: "ea1".to_string(),
            title: "JIHYO, SHENSEEA, FANDOM - Distant Lover | Empty Arena Effect".to_string(),
            url: "https://www.youtube.com/watch?v=ea1".to_string(),
            uploader: "Moonlight KP".to_string(),
            duration_secs: Some(220.0),
            thumbnail: None,
            description: None,
            view_count: Some(20_000),
        };
        assert!(is_fan_made_candidate(&empty_arena.title, &empty_arena.uploader, &distant.title));

        // 6. Nonexistent track title by same artist must score < 10.0 on unrelated YT Music song
        let fake_track = ImportedTrack {
            title: "Zzz Nonexistent Fake Song 99999".to_string(),
            artist: "TWICE".to_string(),
            album: None,
            duration_secs: None,
            cover_url: None,
            isrc: None,
        };
        assert!(score_youtube_candidate(&fake_track, &what_is_love, "audio") < 10.0);
    }
}

/// YouTube Music search results return tiny (e.g. 120x120) artwork; request a 1000px version.
pub(crate) fn upgrade_ytm_thumbnail_url(url: &str) -> String {
    if !url.contains("googleusercontent.com/") {
        return url.to_string();
    }
    let Some(eq) = url.rfind('=') else {
        return url.to_string();
    };
    let suffix = &url[eq + 1..];
    if suffix.contains('/') || suffix.contains('?') || suffix.contains('&') {
        return url.to_string();
    }
    let mut w = None;
    let mut h = None;
    for part in suffix.split('-') {
        if let Some(v) = part.strip_prefix('w') {
            w = v.parse::<u32>().ok();
        } else if let Some(v) = part.strip_prefix('h') {
            h = v.parse::<u32>().ok();
        }
    }
    match (w, h) {
        (Some(w), Some(h)) if w < 600 || h < 600 => format!("{}=w1000-h1000-l90-rj", &url[..eq]),
        _ => url.to_string(),
    }
}

#[cfg(test)]
mod ytm_thumb_tests {
    use super::upgrade_ytm_thumbnail_url;

    #[test]
    fn upgrades_small_ytm_thumbnails() {
        assert_eq!(
            upgrade_ytm_thumbnail_url("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj"),
            "https://lh3.googleusercontent.com/abc=w1000-h1000-l90-rj"
        );
        assert_eq!(
            upgrade_ytm_thumbnail_url("https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj"),
            "https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj"
        );
        assert_eq!(
            upgrade_ytm_thumbnail_url("https://yt3.googleusercontent.com/thumb120"),
            "https://yt3.googleusercontent.com/thumb120"
        );
        assert_eq!(
            upgrade_ytm_thumbnail_url("https://i.ytimg.com/vi/x/hqdefault.jpg"),
            "https://i.ytimg.com/vi/x/hqdefault.jpg"
        );
    }
}