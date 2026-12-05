use crate::downloader::{PlaylistEntry, new_command, validate_cookies_browser};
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
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchedTrack {
    pub index: usize,
    pub source: ImportedTrack,
    pub matched: Option<PlaylistEntry>,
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

pub fn is_allowed_import_host(host: &str) -> bool {
    let lower = host.trim().to_ascii_lowercase();
    lower == "open.spotify.com"
        || lower == "music.apple.com"
        || lower == "deezer.com"
        || lower == "www.deezer.com"
        || lower == "api.deezer.com"
        || AMAZON_MUSIC_HOSTS.contains(&lower.as_str())
}

pub fn validate_external_playlist_url(raw: &str) -> Result<(&'static str, Url), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("La URL de la lista no puede estar vacía.".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "URL inválida.".to_string())?;
    if parsed.scheme() != "https" {
        return Err("Solo se permiten enlaces HTTPS seguros.".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("La URL no puede incluir credenciales.".to_string());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "Host faltante en la URL.".to_string())?
        .to_ascii_lowercase();
    if host.parse::<IpAddr>().is_ok() || host == "localhost" {
        return Err("No se permiten direcciones IP ni hosts locales.".to_string());
    }
    if !is_allowed_import_host(&host) {
        return Err(
            "Fuente no soportada. Usa enlaces públicos de Spotify, Amazon Music, Apple Music o Deezer."
                .to_string(),
        );
    }

    let path = parsed.path().to_ascii_lowercase();
    if host == "open.spotify.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("spotify", parsed));
        }
        return Err("El enlace de Spotify debe apuntar a una playlist o álbum público.".to_string());
    }
    if AMAZON_MUSIC_HOSTS.contains(&host.as_str()) {
        if path.contains("/playlists/") || path.contains("/user-playlists/") || path.contains("/albums/") {
            return Ok(("amazon", parsed));
        }
        return Err("El enlace de Amazon Music debe apuntar a una playlist o álbum público.".to_string());
    }
    if host == "music.apple.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("apple", parsed));
        }
        return Err("El enlace de Apple Music debe apuntar a una playlist o álbum público.".to_string());
    }
    if host == "deezer.com" || host == "www.deezer.com" || host == "api.deezer.com" {
        if path.contains("/playlist/") || path.contains("/album/") {
            return Ok(("deezer", parsed));
        }
        return Err("El enlace de Deezer debe apuntar a una playlist o álbum público.".to_string());
    }

    Err("Fuente no soportada.".to_string())
}

fn ssrf_safe_client() -> Result<Client, String> {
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

    Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(policy)
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("Error creando cliente HTTP: {e}"))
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

fn decode_html_entities_basic(raw: &str) -> String {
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

fn parse_clock_duration(raw: &str) -> Option<f64> {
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
        .ok_or_else(|| "No se pudo leer los datos públicos de la lista de Spotify.".to_string())?;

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
        .ok_or_else(|| "La lista de Spotify no contiene pistas visibles (puede ser privada).".to_string())?;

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
        return Err("La lista de Spotify está vacía o requiere iniciar sesión.".to_string());
    }

    Ok(ExternalPlaylist {
        source: "spotify".to_string(),
        title,
        cover_url,
        tracks,
    })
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
        .ok_or_else(|| "La lista pública de Deezer no contiene pistas visibles.".to_string())?;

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
        return Err("La lista de Deezer está vacía.".to_string());
    }

    Ok(ExternalPlaylist {
        source: "deezer".to_string(),
        title,
        cover_url,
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
        tracks,
    })
}

fn collect_tracks_recursively(
    node: &serde_json::Value,
    out: &mut Vec<ImportedTrack>,
    seen: &mut HashSet<String>,
) {
    if out.len() >= 500 {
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
                tracks,
            });
        }
    }
    Err("No se encontraron pistas públicas en la página de Apple Music.".to_string())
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
                            tracks,
                        });
                    }
                }
            }
        }
    }

    Err(
        "Amazon Music bloqueó o ocultó los metadatos de esta lista (requiere sesión o verificación). Como alternativa rápida, exporta la lista a CSV/TXT desde Tune My Music o Soundiiz e impórtala en la pestaña Archivo / Texto."
            .to_string(),
    )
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
        return Err("El archivo o texto de la lista está vacío.".to_string());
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
        return Err("No se pudieron extraer canciones del texto proporcionado.".to_string());
    }

    Ok(ExternalPlaylist {
        source: "txt".to_string(),
        title: default_title,
        cover_url: None,
        tracks,
    })
}

pub async fn import_external_playlist_url(raw_url: &str) -> Result<ExternalPlaylist, String> {
    let (source, parsed) = validate_external_playlist_url(raw_url)?;
    let client = ssrf_safe_client()?;

    match source {
        "spotify" => {
            let (kind, id) = extract_kind_and_id(parsed.path(), &["playlist", "album"])
                .ok_or_else(|| "URL de Spotify no contiene un ID válido.".to_string())?;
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
            parse_deezer_playlist_json(&json)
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
    raw.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.len() >= 2)
        .map(|s| s.to_string())
        .collect()
}

fn contains_phrase(haystack_lower: &str, needle: &str) -> bool {
    if haystack_lower.contains(needle) {
        return true;
    }
    false
}

/// Scores a YouTube search result according to `mode` ("audio" prefers YouTube Music Topic studio tracks;
/// "video" prefers Official Music Videos / VEVO uploads).
pub fn score_youtube_candidate(track: &ImportedTrack, cand: &MatchCandidate, mode: &str) -> f64 {
    let cand_title_lower = cand.title.to_lowercase();
    let uploader_lower = cand.uploader.trim().to_lowercase();
    let desc_lower = cand.description.as_deref().unwrap_or_default().to_lowercase();
    let source_title_lower = track.title.to_lowercase();

    let title_tokens = normalized_tokens(&track.title);
    let cand_title_tokens: HashSet<String> = normalized_tokens(&cand.title).into_iter().collect();

    let mut score = 0.0_f64;

    if !title_tokens.is_empty() {
        let matched = title_tokens
            .iter()
            .filter(|t| cand_title_tokens.contains(*t))
            .count();
        let ratio = matched as f64 / title_tokens.len() as f64;
        score += ratio * 45.0;
        if matched == 0 {
            score -= 35.0;
        }
    }

    let artist_tokens = normalized_tokens(&track.artist);
    if !artist_tokens.is_empty() {
        let combined = format!("{cand_title_lower} {uploader_lower}");
        let artist_hits = artist_tokens
            .iter()
            .filter(|t| combined.contains(t.as_str()))
            .count();
        if artist_hits > 0 {
            score += 20.0 * (artist_hits as f64 / artist_tokens.len() as f64);
        }
    }

    let is_topic = uploader_lower.ends_with(" - topic")
        || desc_lower.contains("auto-generated by youtube")
        || desc_lower.contains("provided to youtube");

    let has_official_mv_tag = contains_phrase(&cand_title_lower, "official music video")
        || contains_phrase(&cand_title_lower, "official video")
        || contains_phrase(&cand_title_lower, "m/v")
        || cand_title_tokens.contains("mv");

    if mode == "video" {
        if has_official_mv_tag {
            score += 40.0;
        }
        if uploader_lower.contains("vevo") {
            score += 25.0;
        } else if !is_topic
            && !artist_tokens.is_empty()
            && artist_tokens.iter().any(|t| uploader_lower.contains(t.as_str()))
        {
            score += 20.0;
        }
        if is_topic {
            score -= 35.0;
        }
        for kw in ["cover", "karaoke", "lyrics"] {
            if cand_title_lower.contains(kw) && !source_title_lower.contains(kw) {
                score -= 30.0;
            }
        }
    } else {
        // Audio mode (YouTube Music studio audio preference)
        if uploader_lower.ends_with(" - topic") {
            score += 45.0;
        } else if is_topic {
            score += 30.0;
        } else if contains_phrase(&cand_title_lower, "official audio")
            || cand_title_lower.contains("audio")
        {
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

        if has_official_mv_tag && !source_title_lower.contains("video") {
            score -= 30.0;
        }
        for kw in ["live", "concert", "cover", "remix", "sped up", "slowed", "karaoke", "8d"] {
            if cand_title_lower.contains(kw) && !source_title_lower.contains(kw) {
                score -= 35.0;
            }
        }
    }

    score
}

async fn run_yt_dlp_search(
    yt_dlp: &Path,
    query: &str,
    cookies_browser: Option<&str>,
) -> Vec<MatchCandidate> {
    let mut args = vec![
        "--dump-json".to_string(),
        "--flat-playlist".to_string(),
        "--no-warnings".to_string(),
    ];
    if let Some(browser) = cookies_browser.and_then(validate_cookies_browser) {
        args.push("--cookies-from-browser".to_string());
        args.push(browser.to_string());
    }
    args.push("--".to_string());
    args.push(query.to_string());

    let output = tokio::time::timeout(
        Duration::from_secs(15),
        new_command(yt_dlp).args(&args).output(),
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

        candidates.push(MatchCandidate {
            id,
            title,
            url,
            uploader,
            duration_secs,
            thumbnail,
            description,
        });
    }
    candidates
}

pub async fn match_tracks_with_yt_dlp<F>(
    yt_dlp: &Path,
    tracks: Vec<ImportedTrack>,
    mode: &str,
    session_id: String,
    cookies_browser: Option<String>,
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

    let semaphore = Arc::new(Semaphore::new(4));
    let completed_counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let cb = Arc::new(on_progress);
    let yt_dlp_buf = yt_dlp.to_path_buf();

    let mut handles = Vec::with_capacity(total);
    for (idx, track) in tracks.into_iter().enumerate() {
        let sem = semaphore.clone();
        let flag = cancel_flag.clone();
        let counter = completed_counter.clone();
        let cb_clone = cb.clone();
        let bin = yt_dlp_buf.clone();
        let cookies = cookies_browser.clone();
        let mode_str = mode_norm.clone();

        handles.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await.ok();
            if flag.load(Ordering::SeqCst) {
                return MatchedTrack {
                    index: idx,
                    source: track,
                    matched: None,
                    confidence: 0.0,
                    match_mode: mode_str,
                };
            }

            let base_query = if track.artist.trim().is_empty() {
                track.title.trim().to_string()
            } else {
                format!("{} {}", track.artist.trim(), track.title.trim())
            };
            let query = if mode_str == "video" {
                format!("ytsearch5:{base_query} official music video")
            } else {
                format!("ytsearch5:{base_query} topic")
            };

            let mut candidates = run_yt_dlp_search(&bin, &query, cookies.as_deref()).await;
            if candidates.is_empty() && mode_str == "audio" && !flag.load(Ordering::SeqCst) {
                let fallback_q = format!("ytsearch5:{base_query} audio");
                candidates = run_yt_dlp_search(&bin, &fallback_q, cookies.as_deref()).await;
            }

            let mut best: Option<(f64, MatchCandidate)> = None;
            for cand in candidates {
                let s = score_youtube_candidate(&track, &cand, &mode_str);
                if best.as_ref().map_or(true, |(best_s, _)| s > *best_s) {
                    best = Some((s, cand));
                }
            }

            let (confidence, matched) = match best {
                Some((score, cand)) if score >= 10.0 => (
                    score,
                    Some(PlaylistEntry {
                        id: cand.id,
                        title: cand.title,
                        url: cand.url,
                        duration: cand.duration_secs,
                        thumbnail: cand.thumbnail,
                        uploader: if cand.uploader.is_empty() {
                            None
                        } else {
                            Some(cand.uploader)
                        },
                    }),
                ),
                _ => (0.0, None),
            };

            let item = MatchedTrack {
                index: idx,
                source: track,
                matched,
                confidence,
                match_mode: mode_str,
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
    fn parse_spotify_embed_extracts_tracks_durations_and_cover() {
        let html = r#"
        <html><head></head><body>
        <script id="__NEXT_DATA__" type="application/json">
        {
          "props": {
            "pageProps": {
              "state": {
                "data": {
                  "entity": {
                    "name": "Synthwave Nights",
                    "coverArt": { "sources": [{ "url": "https://i.scdn.co/image/cover1" }] },
                    "trackList": [
                      { "title": "Blinding Lights", "subtitle": "The Weeknd", "duration": 200040 },
                      { "title": "Nightcall", "subtitle": "Kavinsky", "duration": 258000 }
                    ]
                  }
                }
              }
            }
          }
        }
        </script>
        </body></html>
        "#;
        let pl = parse_spotify_embed_html(html).expect("spotify embed");
        assert_eq!(pl.source, "spotify");
        assert_eq!(pl.title, "Synthwave Nights");
        assert_eq!(pl.tracks.len(), 2);
        assert_eq!(pl.tracks[0].artist, "The Weeknd");
        assert_eq!(pl.tracks[0].duration_secs, Some(200.04));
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
        };
        let mv = MatchCandidate {
            id: "mv1".to_string(),
            title: "The Weeknd - Blinding Lights (Official Video)".to_string(),
            url: "https://www.youtube.com/watch?v=mv1".to_string(),
            uploader: "TheWeekndVEVO".to_string(),
            duration_secs: Some(262.0),
            thumbnail: None,
            description: Some("Official music video".to_string()),
        };

        assert!(
            score_youtube_candidate(&track, &topic, "audio")
                > score_youtube_candidate(&track, &mv, "audio")
        );
        assert!(
            score_youtube_candidate(&track, &mv, "video")
                > score_youtube_candidate(&track, &topic, "video")
        );
    }
}
