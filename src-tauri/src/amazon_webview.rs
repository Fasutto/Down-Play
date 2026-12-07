use crate::playlist_import::{
    self, ExternalPlaylist, ImportedTrack, decode_html_entities_basic, parse_clock_duration,
};
use reqwest::Url as ReqwestUrl;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url as TauriUrl, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{Semaphore, oneshot};

const BRIDGE_HOST: &str = "downplay-bridge.invalid";
const MAX_CHUNKS: usize = 512;
const MAX_CHUNK_BYTES: usize = 32_768;
const MAX_TOTAL_BYTES: usize = 2 * 1024 * 1024;
const SCRAPE_TIMEOUT_SECS: u64 = 100;

static SCRAPE_SEMAPHORE: OnceLock<Semaphore> = OnceLock::new();
static WINDOW_SEQ: AtomicU64 = AtomicU64::new(1);

fn scrape_semaphore() -> &'static Semaphore {
    SCRAPE_SEMAPHORE.get_or_init(|| Semaphore::new(1))
}

fn render_bridge_script(template: &str, nonce: &str) -> String {
    template
        .replace("__DOWNPLAY_NONCE__", nonce)
        .replace("__DOWNPLAY_BRIDGE_HOST__", BRIDGE_HOST)
}

fn provider_error_prefix(source: &str) -> &'static str {
    match source {
        "apple" => "APPLE",
        "spotify" => "SPOTIFY",
        _ => "AMAZON",
    }
}

fn next_nonce(seq: u64) -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9E37_79B9_7F4A_7C15);
    let mut x = nanos ^ (seq.wrapping_mul(0xBF58_476D_1CE4_E5B9)) ^ (std::process::id() as u64);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    x ^= x >> 31;
    let y = x.wrapping_add(0x9E37_79B9_7F4A_7C15).rotate_left(17) ^ nanos.rotate_right(13);
    format!("{x:016x}{y:016x}")
}

#[derive(Debug, PartialEq, Eq)]
enum NavAction {
    Bridge,
    Allow,
    AuthRequired,
    Deny,
}

fn classify_navigation(url: &TauriUrl) -> NavAction {
    if url.as_str() == "about:blank" {
        return NavAction::Allow;
    }
    if url.scheme() != "https" {
        return NavAction::Deny;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return NavAction::Deny;
    };
    if host == BRIDGE_HOST {
        return NavAction::Bridge;
    }
    let is_amazon_domain = is_amazon_host(&host);
    let path_lower = url.path().to_ascii_lowercase();
    if is_amazon_domain && (path_lower.contains("/ap/signin") || path_lower.contains("/signin")) {
        return NavAction::AuthRequired;
    }
    if playlist_import::is_amazon_music_host(&host) {
        return NavAction::Allow;
    }
    NavAction::Deny
}

fn classify_apple_navigation(url: &TauriUrl) -> NavAction {
    if url.as_str() == "about:blank" {
        return NavAction::Allow;
    }
    if url.scheme() != "https" {
        return NavAction::Deny;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return NavAction::Deny;
    };
    if host == BRIDGE_HOST {
        return NavAction::Bridge;
    }
    if host == "music.apple.com" || host == "embed.music.apple.com" {
        return NavAction::Allow;
    }
    NavAction::Deny
}

fn is_spotify_host(host: &str) -> bool {
    host == "open.spotify.com"
        || host == "accounts.spotify.com"
        || host.ends_with(".spotify.com")
}

fn classify_spotify_navigation(url: &TauriUrl) -> NavAction {
    if url.as_str() == "about:blank" {
        return NavAction::Allow;
    }
    if url.scheme() != "https" {
        return NavAction::Deny;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return NavAction::Deny;
    };
    if host == BRIDGE_HOST {
        return NavAction::Bridge;
    }
    if host == "accounts.spotify.com" {
        return NavAction::AuthRequired;
    }
    if host == "open.spotify.com" {
        return NavAction::Allow;
    }
    NavAction::Deny
}

fn is_spotify_login_allowed(url: &TauriUrl) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    is_spotify_host(&host)
}

fn is_amazon_host(host: &str) -> bool {
    const AMAZON_DOMAINS: &[&str] = &[
        "amazon.com",
        "amazon.com.mx",
        "amazon.es",
        "amazon.co.uk",
        "amazon.de",
        "amazon.fr",
        "amazon.it",
        "amazon.co.jp",
        "amazon.ca",
        "amazon.com.br",
        "amazon.in",
        "amazon.com.au",
        "amazon.nl",
        "amazon.se",
        "amazon.pl",
        "amazon.sg",
        "amazon.ae",
        "amazon.sa",
        "amazon.com.tr",
    ];
    playlist_import::is_amazon_music_host(host)
        || AMAZON_DOMAINS.iter().any(|domain| {
            host == *domain
                || (host.len() > domain.len()
                    && host.ends_with(domain)
                    && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
        })
}

fn is_amazon_login_allowed(url: &TauriUrl) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    is_amazon_host(&host)
}

struct ChunkAssembler {
    nonce: String,
    total: Option<usize>,
    chunks: Vec<Option<String>>,
    received: usize,
    total_bytes: usize,
}

impl ChunkAssembler {
    fn new(nonce: String) -> Self {
        Self {
            nonce,
            total: None,
            chunks: Vec::new(),
            received: 0,
            total_bytes: 0,
        }
    }

    fn ingest_url(&mut self, url: &TauriUrl) -> Option<String> {
        let mut token: Option<String> = None;
        let mut idx: Option<usize> = None;
        let mut count: Option<usize> = None;
        let mut data: Option<String> = None;

        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "t" => token = Some(v.into_owned()),
                "i" => idx = v.parse::<usize>().ok(),
                "n" => count = v.parse::<usize>().ok(),
                "d" => data = Some(v.into_owned()),
                _ => {}
            }
        }

        if token.as_deref() != Some(self.nonce.as_str()) {
            return None;
        }
        let (Some(i), Some(n), Some(d)) = (idx, count, data) else {
            return None;
        };
        if n == 0 || n > MAX_CHUNKS || i >= n || d.len() > MAX_CHUNK_BYTES {
            return None;
        }

        if let Some(expected) = self.total {
            if expected != n {
                return None;
            }
        } else {
            self.total = Some(n);
            self.chunks = vec![None; n];
        }

        if self.chunks[i].is_none() {
            let next_bytes = self.total_bytes.saturating_add(d.len());
            if next_bytes > MAX_TOTAL_BYTES {
                return None;
            }
            self.total_bytes = next_bytes;
            self.chunks[i] = Some(d);
            self.received += 1;
        }

        if self.received == n {
            let joined: String = std::mem::take(&mut self.chunks)
                .into_iter()
                .flatten()
                .collect();
            Some(joined)
        } else {
            None
        }
    }
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScrapedTrack {
    title: String,
    artist: Option<String>,
    album: Option<String>,
    duration: Option<serde_json::Value>,
    cover_url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScrapedPayload {
    title: Option<String>,
    cover_url: Option<String>,
    header_artist: Option<String>,
    total_tracks_hint: Option<usize>,
    #[serde(default)]
    dom_tracks: Vec<ScrapedTrack>,
    #[serde(default)]
    api_tracks: Vec<ScrapedTrack>,
    error: Option<String>,
}

fn clean_playlist_title(raw: Option<&str>, source: &str) -> String {
    let mut title = raw
        .map(decode_html_entities_basic)
        .unwrap_or_default()
        .trim()
        .to_string();
    let lower = title.to_ascii_lowercase();
    for suffix in [
        " on amazon music",
        " en amazon music",
        " - amazon music",
        " | amazon music",
        " sur amazon music",
        " auf amazon music",
        " su amazon music",
        " no amazon music",
        " - apple music",
        " on apple music",
        " en apple music",
    ] {
        if lower.ends_with(suffix) {
            let cut = title.len().saturating_sub(suffix.len());
            title.truncate(cut);
            title = title.trim().to_string();
            break;
        }
    }
    if source == "apple" {
        if title.is_empty() || title.eq_ignore_ascii_case("apple music") {
            "Apple Music Playlist".to_string()
        } else {
            title
        }
    } else if title.is_empty() || title.eq_ignore_ascii_case("amazon music") {
        "Amazon Music Playlist".to_string()
    } else {
        title
    }
}

fn clean_https_url(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|s| s.starts_with("https://"))
        .map(|s| s.to_string())
}

fn parse_scraped_duration(val: Option<&serde_json::Value>) -> Option<f64> {
    let val = val?;
    let secs = if let Some(num) = val.as_f64() {
        if num > 3600.0 { num / 1000.0 } else { num }
    } else if let Some(s) = val.as_str() {
        parse_clock_duration(s)?
    } else {
        return None;
    };
    if secs.is_finite() && (5.0..=3600.0).contains(&secs) {
        Some(secs)
    } else {
        None
    }
}

fn is_ui_chrome_title(title_lower: &str) -> bool {
    matches!(
        title_lower,
        "play"
            | "shuffle"
            | "sign in"
            | "iniciar sesión"
            | "reproducir"
            | "aleatorio"
            | "add to library"
            | "share"
            | "compartir"
            | "more options"
            | "amazon music"
    )
}

fn normalize_scraped_tracks(
    raw: &[ScrapedTrack],
    fallback_artist: Option<&str>,
    fallback_cover: Option<&str>,
) -> Vec<ImportedTrack> {
    let mut out = Vec::with_capacity(raw.len());
    let mut seen = HashSet::new();

    for item in raw {
        if out.len() >= playlist_import::MAX_IMPORTED_TRACKS {
            break;
        }
        let title = decode_html_entities_basic(&item.title);
        if title.is_empty() {
            continue;
        }
        let mut artist = item
            .artist
            .as_deref()
            .map(decode_html_entities_basic)
            .unwrap_or_default();
        let duration_secs = parse_scraped_duration(item.duration.as_ref());

        if artist.is_empty()
            && duration_secs.is_none()
            && is_ui_chrome_title(&title.to_ascii_lowercase())
        {
            continue;
        }

        if artist.is_empty() {
            if let Some(fallback) = fallback_artist {
                artist = fallback.to_string();
            }
        }

        let album = item
            .album
            .as_deref()
            .map(decode_html_entities_basic)
            .filter(|s| !s.is_empty());
        let cover_url = clean_https_url(item.cover_url.as_deref())
            .or_else(|| fallback_cover.map(|s| s.to_string()));

        let key = format!(
            "{}|{}",
            artist.to_ascii_lowercase(),
            title.to_ascii_lowercase()
        );
        if seen.insert(key) {
            out.push(ImportedTrack {
                title,
                artist,
                album,
                duration_secs,
                cover_url,
                isrc: None,
            });
        }
    }

    out
}

fn enrich_tracks(primary: &mut [ImportedTrack], secondary: &[ImportedTrack]) {
    if primary.is_empty() || secondary.is_empty() {
        return;
    }
    let mut lookup: HashMap<String, &ImportedTrack> = HashMap::with_capacity(secondary.len());
    for track in secondary {
        let key = format!(
            "{}|{}",
            track.artist.to_ascii_lowercase(),
            track.title.to_ascii_lowercase()
        );
        lookup.entry(key).or_insert(track);
    }

    for track in primary.iter_mut() {
        let key = format!(
            "{}|{}",
            track.artist.to_ascii_lowercase(),
            track.title.to_ascii_lowercase()
        );
        if let Some(other) = lookup.get(&key) {
            if track.duration_secs.is_none() {
                track.duration_secs = other.duration_secs;
            }
            if track.album.is_none() {
                track.album = other.album.clone();
            }
            if track.cover_url.is_none() {
                track.cover_url = other.cover_url.clone();
            }
        }
    }
}

pub(crate) fn parse_webview_payload(
    raw_json: &str,
    source: &str,
) -> Result<ExternalPlaylist, String> {
    let err_prefix = provider_error_prefix(source);
    let payload: ScrapedPayload = serde_json::from_str(raw_json)
        .map_err(|e| format!("ERR_{err_prefix}_PARSE_FAILED: {e}"))?;

    let title = clean_playlist_title(payload.title.as_deref(), source);
    let cover_url = clean_https_url(payload.cover_url.as_deref());
    let header_artist = payload
        .header_artist
        .as_deref()
        .map(decode_html_entities_basic)
        .filter(|s| !s.is_empty());

    let mut dom_tracks = normalize_scraped_tracks(
        &payload.dom_tracks,
        header_artist.as_deref(),
        cover_url.as_deref(),
    );
    let mut api_tracks = normalize_scraped_tracks(
        &payload.api_tracks,
        header_artist.as_deref(),
        cover_url.as_deref(),
    );

    let tracks = if !dom_tracks.is_empty() && api_tracks.is_empty() {
        dom_tracks
    } else if dom_tracks.is_empty() && !api_tracks.is_empty() {
        api_tracks
    } else if api_tracks.len() > dom_tracks.len() {
        enrich_tracks(&mut api_tracks, &dom_tracks);
        api_tracks
    } else {
        enrich_tracks(&mut dom_tracks, &api_tracks);
        dom_tracks
    };

    if tracks.is_empty() {
        if source == "apple" {
            return Err("ERR_APPLE_EMPTY".to_string());
        }
        if source == "spotify" {
            if payload.error.as_deref() == Some("AUTH_REQUIRED") {
                return Err("ERR_SPOTIFY_AUTH_REQUIRED".to_string());
            }
            return Err("ERR_SPOTIFY_PRIVATE_OR_EMPTY".to_string());
        }
        if payload.error.as_deref() == Some("AUTH_REQUIRED") {
            return Err("ERR_AMAZON_AUTH_REQUIRED".to_string());
        }
        return Err("ERR_AMAZON_EMPTY_PLAYLIST".to_string());
    }

    let truncated = payload
        .total_tracks_hint
        .and_then(|hint| (hint > tracks.len().saturating_add(2)).then_some(true));

    Ok(ExternalPlaylist {
        source: source.to_string(),
        title,
        cover_url,
        tracks,
        truncated,
        total_tracks_hint: payload.total_tracks_hint,
    })
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn parse_amazon_webview_payload(raw_json: &str) -> Result<ExternalPlaylist, String> {
    parse_webview_payload(raw_json, "amazon")
}

struct WindowCleanupGuard(Option<WebviewWindow>);

impl Drop for WindowCleanupGuard {
    fn drop(&mut self) {
        if let Some(win) = self.0.take() {
            let _ = win.destroy();
        }
    }
}

const AMAZON_SCRAPER_INIT_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  if (window.__dpAmazonScraperStarted) return;
  window.__dpAmazonScraperStarted = true;

  const NONCE = "__DOWNPLAY_NONCE__";
  const CLOCK_RE = /^(?:\d{1,2}:)?\d{1,2}:\d{2}$/;
  const COUNT_RE = /(\d[\d,.\s]*)\s+(?:songs?|tracks?|canciones|pistas|titres|titel|brani|m[úu]sicas|曲)/i;
  const API_URL_RE = /music\.a2z\.com|music\.amazon\.|\/api\/|showhome|gettemplate|graphql|playlist|album/i;
  const SKIP_INTERFACE_RE = /shoveler|carousel|horizontalitem|squareitem|banner|upsell|dialog|modal|nav|button|header/i;
  const TRACK_INTERFACE_RE = /imagerow|textrow|track|song|playlistitem|tablerow/i;

  const state = {
    title: null,
    coverUrl: null,
    headerArtist: null,
    totalTracksHint: null,
    domMap: new Map(),
    apiMap: new Map(),
    gqlPaginationStarted: false,
    gqlPaginating: false,
    gqlPaginationDone: false,
    sent: false
  };

  function strVal(v) {
    if (typeof v === "string") return v.trim();
    if (v && typeof v === "object") {
      return (
        (typeof v.text === "string" && v.text.trim()) ||
        (typeof v.label === "string" && v.label.trim()) ||
        (typeof v.displayText === "string" && v.displayText.trim()) ||
        (typeof v.name === "string" && v.name.trim()) ||
        ""
      );
    }
    return "";
  }

  function parseCountHint(text) {
    if (!text) return null;
    const m = String(text).match(COUNT_RE);
    if (!m) return null;
    const digits = m[1].replace(/[^\d]/g, "");
    const n = parseInt(digits, 10);
    return Number.isFinite(n) && n > 0 && n < 10000 ? n : null;
  }

  function addTrack(map, title, artist, album, duration, coverUrl, order) {
    const cleanTitle = (title || "").trim();
    if (!cleanTitle) return false;
    const cleanArtist = (artist || "").trim();
    const cleanOrder = (typeof order === "number" && Number.isFinite(order)) ? order : null;
    const key = cleanArtist.toLowerCase() + "|" + cleanTitle.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      if (!existing.album && album) existing.album = album;
      if (!existing.duration && duration) existing.duration = duration;
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      if (cleanOrder != null && (existing.order == null || cleanOrder < existing.order)) {
        existing.order = cleanOrder;
      }
      return false;
    }
    map.set(key, {
      title: cleanTitle,
      artist: cleanArtist || null,
      album: album || null,
      duration: duration ?? null,
      coverUrl: (typeof coverUrl === "string" && coverUrl.startsWith("https://")) ? coverUrl : null,
      order: cleanOrder
    });
    return true;
  }

  function extractGqlArtists(edgesContainer) {
    const edges = edgesContainer && edgesContainer.edges;
    if (!Array.isArray(edges)) return "";
    const names = [];
    const seen = new Set();
    for (const edge of edges) {
      const name = strVal(edge && edge.node && edge.node.name);
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        names.push(name);
      }
    }
    return names.join(", ");
  }

  function pickGqlImage(images) {
    if (!Array.isArray(images)) return null;
    let fallback = null;
    for (const im of images) {
      const u = im && typeof im.url === "string" ? im.url.trim() : "";
      if (!u.startsWith("https://")) continue;
      if (!fallback) fallback = u;
      if (typeof im.width === "number" && im.width >= 300 && im.width <= 800) return u;
    }
    return fallback;
  }

  function extractGraphqlResponse(json) {
    const data = json && json.data;
    if (!data || typeof data !== "object") return { conn: null, added: 0 };

    const container = (data.playlist && typeof data.playlist === "object" && data.playlist)
      || (data.album && typeof data.album === "object" && data.album)
      || null;
    if (!container) return { conn: null, added: 0 };

    if ((!state.title || /^amazon music$/i.test(state.title)) && typeof container.title === "string" && container.title.trim()) {
      state.title = container.title.trim();
    }
    if (!state.totalTracksHint && typeof container.trackCount === "number" && container.trackCount > 0 && container.trackCount < 10000) {
      state.totalTracksHint = container.trackCount;
    }
    if (!state.coverUrl) {
      const img = pickGqlImage(container.images);
      if (img) state.coverUrl = img;
    }
    if (data.album && !state.headerArtist) {
      const ha = extractGqlArtists(data.album.contributingArtists);
      if (ha) state.headerArtist = ha;
    }

    const conn = container.tracks && Array.isArray(container.tracks.edges) ? container.tracks : null;
    if (!conn) return { conn: null, added: 0 };

    let added = 0;
    for (const edge of conn.edges) {
      const node = edge && edge.node;
      if (!node || typeof node !== "object") continue;
      const title = strVal(node.title);
      if (!title) continue;

      const artist =
        extractGqlArtists(node.contributingArtists) ||
        strVal(node.artistName || node.artist);
      const album = strVal((node.album && (node.album.title || node.album.name)) || "");
      const duration = node.duration ?? node.durationSeconds ?? node.durationMs ?? null;
      const cover = pickGqlImage(node.images);

      let order = state.apiMap.size;
      if (typeof edge.cursor === "string") {
        const cm = edge.cursor.match(/^(\d{1,5}):/);
        if (cm) order = parseInt(cm[1], 10);
      } else if (typeof node.trackNumber === "number" && Number.isFinite(node.trackNumber)) {
        order = node.trackNumber;
      }

      if (addTrack(state.apiMap, title, artist, album, duration, cover, order)) {
        added++;
      }
    }

    return { conn, added };
  }

  function headersToPlainObject(h) {
    const out = {};
    if (h && typeof Headers !== "undefined" && h instanceof Headers) {
      h.forEach((v, k) => {
        if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host") {
          out[k] = v;
        }
      });
    } else if (Array.isArray(h)) {
      for (const pair of h) {
        if (Array.isArray(pair) && pair.length >= 2) {
          const k = String(pair[0]);
          if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host") {
            out[k] = String(pair[1]);
          }
        }
      }
    } else if (h && typeof h === "object") {
      for (const [k, v] of Object.entries(h)) {
        if (k.toLowerCase() !== "content-length" && k.toLowerCase() !== "host" && v != null) {
          out[k] = String(v);
        }
      }
    }
    const hasCt = Object.keys(out).some((k) => k.toLowerCase() === "content-type");
    if (!hasCt) out["content-type"] = "application/json";
    return out;
  }

  async function paginateGraphql(origFetch, reqUrl, reqHeaders, reqBodyObj, initialCursor) {
    state.gqlPaginationStarted = true;
    state.gqlPaginating = true;
    try {
      let cursor = initialCursor;
      let pages = 0;
      let limit = 100;
      let retriedLowerLimit = false;

      while (cursor && pages < 30 && !state.sent) {
        pages++;
        const nextVars = Object.assign({}, reqBodyObj.variables || {}, {
          afterCursor: cursor,
          firstLimit: limit
        });
        const nextBody = Object.assign({}, reqBodyObj, { variables: nextVars });

        const resp = await origFetch(reqUrl, {
          method: "POST",
          headers: reqHeaders,
          body: JSON.stringify(nextBody),
          credentials: "include"
        });
        if (!resp || !resp.ok) break;

        const txt = await resp.text();
        if (!txt || (txt[0] !== "{" && txt[0] !== "[")) break;
        const json = JSON.parse(txt);
        const { conn } = extractGraphqlResponse(json);
        const edgeCount = conn && Array.isArray(conn.edges) ? conn.edges.length : 0;

        if (edgeCount === 0 && limit === 100 && !retriedLowerLimit) {
          limit = 50;
          retriedLowerLimit = true;
          continue;
        }
        if (edgeCount === 0 || !conn || !conn.pageInfo || !conn.pageInfo.hasNextPage) {
          break;
        }
        const nextCursor = conn.pageInfo.endCursor;
        if (!nextCursor || nextCursor === cursor) {
          break;
        }
        cursor = nextCursor;
      }
    } catch (_) {
    } finally {
      state.gqlPaginating = false;
      state.gqlPaginationDone = true;
    }
  }

  const SKIP_JSON_KEYS = new Set([
    "onCreated", "onBound", "onViewed", "onFirstViewed",
    "onInteraction", "onLeave", "onBackPressed", "onRefresh",
    "onItemSelected", "contextMenu", "metricsContext", "observer",
    "iconButton", "actionButton", "buttons", "badge"
  ]);

  function inspectApiJson(root) {
    if (!root || typeof root !== "object") return;
    const stack = [root];
    let visited = 0;
    while (stack.length > 0 && visited < 150000) {
      const node = stack.pop();
      visited++;
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) {
          if (node[i] && typeof node[i] === "object") stack.push(node[i]);
        }
        continue;
      }

      if (!state.title) {
        const ht = strVal(node.headerText) || strVal(node.headerPrimaryText) || strVal(node.headerImageAltText);
        if (ht) state.title = ht;
      }
      if (!state.coverUrl && typeof node.headerImage === "string" && node.headerImage.startsWith("https://")) {
        state.coverUrl = node.headerImage;
      }
      if (!state.headerArtist) {
        const ha = strVal(node.headerSecondaryText);
        if (ha) state.headerArtist = ha;
      }
      if (!state.totalTracksHint) {
        for (const k of ["totalCount", "trackCount", "itemCount"]) {
          const val = node[k];
          if (typeof val === "number" && val > 0 && val < 10000) {
            state.totalTracksHint = val;
            break;
          }
        }
        if (!state.totalTracksHint && node.headerTertiaryText) {
          state.totalTracksHint = parseCountHint(strVal(node.headerTertiaryText));
        }
      }

      const iface = typeof node.interface === "string" ? node.interface : "";
      if (!SKIP_INTERFACE_RE.test(iface)) {
        const primary = strVal(node.primaryText);
        const s1 = strVal(node.secondaryText1);
        const s2 = strVal(node.secondaryText2);
        const s3 = strVal(node.secondaryText3);
        const rawDur = node.durationSeconds ?? node.durationInSeconds ?? node.durationInMillis ?? node.durationMs ?? node.duration ?? null;
        if (primary && (TRACK_INTERFACE_RE.test(iface) || s1 || s3 || rawDur != null)) {
          let duration = rawDur;
          let album = "";
          if (!duration && s3 && CLOCK_RE.test(s3)) {
            duration = s3;
          } else if (!duration && s2 && CLOCK_RE.test(s2)) {
            duration = s2;
          } else if (s2 && !CLOCK_RE.test(s2)) {
            album = s2;
          }
          const img = typeof node.image === "string" ? node.image
            : (typeof node.imageSrc === "string" ? node.imageSrc
            : (typeof node.artworkUrl === "string" ? node.artworkUrl : null));
          addTrack(state.apiMap, primary, s1, album, duration, img);
          continue;
        } else {
          const gTitle = strVal(node.title || node.trackTitle || node.songName);
          const gArtist =
            strVal(node.artistName || node.primaryArtistName || node.artist) ||
            (node.__typename === "Track" ? extractGqlArtists(node.contributingArtists) : "");
          if (gTitle && gArtist) {
            const gAlbum = strVal(node.albumName || node.albumTitle || (node.album && node.album.title));
            const gImg = typeof node.image === "string" ? node.image
              : (typeof node.artworkUrl === "string" ? node.artworkUrl
              : (typeof node.primaryImage === "string" ? node.primaryImage : pickGqlImage(node.images)));
            addTrack(state.apiMap, gTitle, gArtist, gAlbum, rawDur, gImg);
            if (!Array.isArray(node.tracks) && !Array.isArray(node.items)) {
              continue;
            }
          }
        }
      }

      const entries = Object.entries(node);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, v] = entries[i];
        if (!SKIP_JSON_KEYS.has(k) && v && typeof v === "object") {
          stack.push(v);
        }
      }
    }
  }

  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function(input, init) {
        const reqUrl = typeof input === "string" ? input : (input && (input.url || input.href)) || String(input || "");
        let reqHeaders = {};
        let directBodyPromise = null;
        if (API_URL_RE.test(reqUrl) && !reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) {
          try {
            reqHeaders = headersToPlainObject((init && init.headers) || (input && input.headers));
            if (init && typeof init.body === "string") {
              directBodyPromise = Promise.resolve(init.body);
            } else if (typeof Request !== "undefined" && input instanceof Request && input.method === "POST") {
              directBodyPromise = input.clone().text().catch(() => "");
            }
          } catch (_) {}
        }

        const promise = origFetch.apply(this, arguments);
        if (API_URL_RE.test(reqUrl) && !reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) {
          promise.then((resp) => {
            try {
              if (!resp || typeof resp.clone !== "function") return;
              resp.clone().text().then((txt) => {
                try {
                  if (!txt || (txt[0] !== "{" && txt[0] !== "[")) return;
                  const parsed = JSON.parse(txt);
                  const gqlRes = extractGraphqlResponse(parsed);
                  if (gqlRes.conn) {
                    const pageInfo = gqlRes.conn.pageInfo;
                    if (!state.gqlPaginationStarted && pageInfo && pageInfo.hasNextPage && pageInfo.endCursor && directBodyPromise) {
                      directBodyPromise.then((reqBodyStr) => {
                        try {
                          if (!reqBodyStr || state.gqlPaginationStarted) return;
                          const reqBodyObj = JSON.parse(reqBodyStr);
                          if (reqBodyObj && reqBodyObj.variables && (reqBodyObj.extensions || reqBodyObj.query)) {
                            paginateGraphql(origFetch, reqUrl, reqHeaders, reqBodyObj, pageInfo.endCursor);
                          }
                        } catch (_) {}
                      }).catch(() => {});
                    } else if ((!pageInfo || !pageInfo.hasNextPage) && !state.gqlPaginationStarted) {
                      state.gqlPaginationDone = true;
                    }
                  } else {
                    inspectApiJson(parsed);
                  }
                } catch (_) {}
              }).catch(() => {});
            } catch (_) {}
          }).catch(() => {});
        }
        return promise;
      };
    }
  } catch (_) {}

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      try { this.__dpUrl = typeof url === "string" ? url : ""; } catch (_) {}
      return origOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      try {
        this.addEventListener("load", () => {
          try {
            const reqUrl = this.__dpUrl || "";
            if (!API_URL_RE.test(reqUrl) || reqUrl.includes("__DOWNPLAY_BRIDGE_HOST__")) return;
            if (this.responseType === "json" && this.response) {
              inspectApiJson(this.response);
            } else if ((!this.responseType || this.responseType === "text") && typeof this.responseText === "string") {
              const txt = this.responseText.trim();
              if (txt && (txt[0] === "{" || txt[0] === "[")) {
                inspectApiJson(JSON.parse(txt));
              }
            }
          } catch (_) {}
        });
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  } catch (_) {}

  function walkDeep(root, visitor) {
    if (!root) return;
    const stack = [root];
    let visited = 0;
    while (stack.length > 0 && visited < 100000) {
      const node = stack.pop();
      visited++;
      if (!node) continue;
      const tag = node.tagName ? node.tagName.toUpperCase() : "";
      if (tag === "MUSIC-SHOVELER" || tag === "MUSIC-CAROUSEL") continue;
      if (tag) visitor(node);
      if (tag === "MUSIC-IMAGE-ROW" || tag === "MUSIC-TEXT-ROW" || tag === "MUSIC-DETAIL-HEADER") continue;
      if (node.shadowRoot) stack.push(node.shadowRoot);
      const children = node.children;
      if (children) {
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push(children[i]);
        }
      }
    }
  }

  function readPropOrAttr(el, prop, attr) {
    try {
      const p = el[prop];
      if (typeof p === "string" && p.trim()) return p.trim();
    } catch (_) {}
    try {
      if (typeof el.getAttribute === "function") {
        const a = el.getAttribute(attr);
        if (a && a.trim()) return a.trim();
      }
    } catch (_) {}
    return "";
  }

  function scanReactNativeWebDom(rowElements) {
    let added = 0;

    const headlineEl = document.querySelector('[data-testid="PageHeaderMetadata_Headline"]');
    if (headlineEl) {
      const hTitle = (headlineEl.getAttribute("aria-label") || headlineEl.textContent || "").trim();
      if (hTitle) state.title = hTitle;
    }

    const countEl = document.querySelector('[data-testid="PageHeaderMetadata_TertiaryBox_TrackCount"]');
    if (countEl && !state.totalTracksHint) {
      const countText = (countEl.textContent || "").trim();
      let hint = parseCountHint(countText);
      if (!hint) {
        const digits = countText.replace(/[^\d]/g, "");
        const n = parseInt(digits, 10);
        if (Number.isFinite(n) && n > 0 && n < 10000) hint = n;
      }
      if (hint) state.totalTracksHint = hint;
    }

    const primaryEl = document.querySelector('[data-testid="PageHeaderMetadata_Primary"]');
    if (primaryEl && !state.headerArtist) {
      const href = primaryEl.getAttribute("href") || "";
      if (href.includes("/artists/")) {
        const ha = (primaryEl.textContent || "").trim();
        if (ha && ha !== state.title) state.headerArtist = ha;
      }
    }

    if (!state.coverUrl) {
      const thumbs = document.querySelectorAll('[data-testid="ImageryThumbnail"] img[src]');
      for (const img of thumbs) {
        if (img.closest('[data-testid="ListItem"], [data-testid*="Tile"]')) continue;
        const src = (img.getAttribute("src") || "").trim();
        if (src.startsWith("https://")) {
          state.coverUrl = src;
          break;
        }
      }
    }
    if (!state.coverUrl) {
      const bgSrc = (document.querySelector('[data-testid="DetailPage_BackgroundImage"] img[src]')?.getAttribute("src") || "").trim();
      if (bgSrc.startsWith("https://")) state.coverUrl = bgSrc;
    }

    const listItems = document.querySelectorAll('[data-testid="ListItem"]');
    for (const row of listItems) {
      rowElements.push(row);

      let order = null;
      const divs = row.querySelectorAll("div");
      for (const d of divs) {
        if (d.children.length > 0) continue;
        const txt = (d.textContent || "").trim();
        if (/^\d{1,4}$/.test(txt)) {
          order = parseInt(txt, 10);
          break;
        }
      }

      const cover = (row.querySelector('[data-testid="ListItemImage"] img[src]')?.getAttribute("src") || "").trim();

      const titleEl = row.querySelector('div[tabindex="-1"][aria-label]') || row.querySelector('a[href*="/tracks/"]');
      let title = (titleEl?.getAttribute("aria-label") || titleEl?.textContent || "").trim();
      if (!title) {
        for (const d of row.querySelectorAll('div[dir="auto"]')) {
          if (d.children.length > 0) continue;
          const txt = (d.textContent || "").trim();
          if (txt && !/^\d{1,4}$/.test(txt) && !CLOCK_RE.test(txt)) {
            title = txt;
            break;
          }
        }
      }

      const artistParts = [];
      const seenArtists = new Set();
      for (const a of row.querySelectorAll('a[href*="/artists/"]')) {
        const name = (a.textContent || "").trim();
        if (name && !seenArtists.has(name.toLowerCase())) {
          seenArtists.add(name.toLowerCase());
          artistParts.push(name);
        }
      }
      if (artistParts.length === 0) {
        for (const sp of row.querySelectorAll("span")) {
          if (sp.children.length > 0) continue;
          const txt = (sp.textContent || "").trim();
          if (!txt || txt === title || txt === "," || /^\d{1,4}$/.test(txt) || CLOCK_RE.test(txt)) continue;
          if (!seenArtists.has(txt.toLowerCase())) {
            seenArtists.add(txt.toLowerCase());
            artistParts.push(txt);
          }
        }
      }
      const artist = artistParts.join(", ");

      let album = "";
      for (const a of row.querySelectorAll('a[href*="/albums/"]')) {
        const txt = (a.textContent || "").trim();
        if (txt) {
          album = txt;
          break;
        }
      }

      let duration = null;
      for (const el of row.querySelectorAll("div, span")) {
        if (el.children.length > 0) continue;
        const txt = (el.textContent || "").trim();
        if (CLOCK_RE.test(txt)) {
          duration = txt;
          break;
        }
      }

      if (addTrack(state.domMap, title, artist, album, duration, cover, order)) {
        added++;
      }
    }

    return added;
  }

  function processHornetElement(el, rowElements) {
    const tag = el.tagName ? el.tagName.toUpperCase() : "";
    if (tag === "MUSIC-DETAIL-HEADER") {
      const hTitle =
        readPropOrAttr(el, "headline", "headline") ||
        readPropOrAttr(el, "primaryText", "primary-text") ||
        (el.shadowRoot && el.shadowRoot.querySelector("h1, [class*='headline'], [class*='title']")?.textContent?.trim()) ||
        "";
      if (hTitle) state.title = hTitle;

      const hImg =
        readPropOrAttr(el, "imageSrc", "image-src") ||
        (el.shadowRoot && el.shadowRoot.querySelector("img[src]")?.getAttribute("src")) ||
        "";
      if (hImg.startsWith("https://")) state.coverUrl = hImg;

      const hArtist =
        readPropOrAttr(el, "secondaryText1", "secondary-text-1") ||
        readPropOrAttr(el, "primaryText", "primary-text") ||
        "";
      if (hArtist && hArtist !== state.title) state.headerArtist = hArtist;

      if (!state.totalTracksHint) {
        const hintSource = [
          readPropOrAttr(el, "tertiaryText", "tertiary-text"),
          readPropOrAttr(el, "secondaryText2", "secondary-text-2"),
          el.textContent || "",
          (el.shadowRoot && el.shadowRoot.textContent) || ""
        ].join(" ");
        state.totalTracksHint = parseCountHint(hintSource);
      }
      return 0;
    }

    if (tag === "MUSIC-IMAGE-ROW" || tag === "MUSIC-TEXT-ROW") {
      rowElements.push(el);
      const sr = el.shadowRoot;
      const title =
        readPropOrAttr(el, "primaryText", "primary-text") ||
        (sr && sr.querySelector(".col1, [class*='primary'], music-link")?.textContent?.trim()) ||
        "";
      const s1 =
        readPropOrAttr(el, "secondaryText1", "secondary-text-1") ||
        (sr && sr.querySelector(".col2, [class*='secondary'] music-link")?.textContent?.trim()) ||
        "";
      const s2 =
        readPropOrAttr(el, "secondaryText2", "secondary-text-2") ||
        (sr && sr.querySelector(".col3")?.textContent?.trim()) ||
        "";
      const s3 =
        readPropOrAttr(el, "secondaryText3", "secondary-text-3") ||
        (sr && sr.querySelector(".col4")?.textContent?.trim()) ||
        "";
      const cover = readPropOrAttr(el, "imageSrc", "image-src");

      let duration = null;
      let album = "";
      if (s3 && CLOCK_RE.test(s3)) {
        duration = s3;
      } else if (s2 && CLOCK_RE.test(s2)) {
        duration = s2;
      } else if (s2) {
        album = s2;
      }

      return addTrack(state.domMap, title, s1, album, duration, cover) ? 1 : 0;
    }

    return 0;
  }

  function scanDom() {
    let added = 0;
    const rowElements = [];

    added += scanReactNativeWebDom(rowElements);

    const hornetEls = document.querySelectorAll("music-detail-header, music-image-row, music-text-row");
    for (const el of hornetEls) {
      if (el.closest("music-shoveler, music-carousel")) continue;
      added += processHornetElement(el, rowElements);
    }

    if (rowElements.length === 0 && state.domMap.size === 0) {
      walkDeep(document.body || document.documentElement, (el) => {
        added += processHornetElement(el, rowElements);
      });
    }

    if (!state.title) {
      const og = document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim();
      if (og) state.title = og;
      else if (document.title) state.title = document.title.trim();
    }

    return { added, rowElements };
  }

  function findScrollContainer(sampleRow) {
    let cur = sampleRow;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      try {
        const style = window.getComputedStyle(cur);
        if (
          cur.scrollHeight > cur.clientHeight + 50 &&
          /(auto|scroll)/i.test(style.overflowY || "")
        ) {
          return cur;
        }
      } catch (_) {}
      cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
    }
    return document.scrollingElement || document.documentElement;
  }

  function isLoaderVisible(elapsed) {
    if (document.querySelector(".config-json-spinner-container")) return true;
    const logo = document.getElementById("logo");
    if (logo && logo.style.display !== "none" && logo.style.opacity !== "0") return true;
    if (
      document.getElementById("expo-reset") &&
      !document.querySelector('[data-testid="PageHeaderMetadata"], [data-testid="ListItem"]') &&
      elapsed < 12000
    ) {
      return true;
    }
    return document.readyState !== "complete";
  }

  function isAuthWallVisible() {
    if (/\/ap\/signin|\/signin/i.test(location.pathname || "")) return true;
    if (document.querySelector('form[name="signIn"], input[name="email"][type="email"]')) return true;
    return false;
  }

  function isPrivateOrUnavailableVisible() {
    const txt = (document.body && document.body.innerText) || "";
    return /not\s+found|unavailable|private|couldn.?t\s+find|something\s+went\s+wrong|no\s+se\s+encontr|no\s+est[aá]\s+disponible|privad|algo\s+sali/i.test(txt);
  }

  function chunkUtf16Safe(str, maxChars) {
    const chunks = [];
    let start = 0;
    while (start < str.length) {
      let end = Math.min(start + maxChars, str.length);
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF) {
          end--;
        }
      }
      chunks.push(str.slice(start, end));
      start = end;
    }
    return chunks.length ? chunks : ["{}"];
  }

  function compactTrack(t) {
    const out = { title: t.title };
    if (t.artist) out.artist = t.artist;
    if (t.album) out.album = t.album;
    if (t.duration != null && t.duration !== "") out.duration = t.duration;
    if (t.coverUrl) out.coverUrl = t.coverUrl;
    return out;
  }

  function sendPayload(errorCode) {
    if (state.sent) return;
    state.sent = true;

    const byOrder = (a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
    const sortedDomRaw = Array.from(state.domMap.values()).sort(byOrder);
    const sortedApiRaw = Array.from(state.apiMap.values()).sort(byOrder);

    let domTracks = sortedDomRaw.map(compactTrack);
    let apiTracks = sortedApiRaw.map(compactTrack);

    if (
      (apiTracks.length > domTracks.length && apiTracks.length >= 100) ||
      (domTracks.length >= 100 && apiTracks.length >= 100)
    ) {
      const apiPrimary = apiTracks.length > domTracks.length;
      const primary = apiPrimary ? apiTracks : domTracks;
      const secondary = apiPrimary ? domTracks : apiTracks;
      const lookup = new Map();
      for (const item of secondary) {
        const k = (item.artist || "").toLowerCase() + "|" + (item.title || "").toLowerCase();
        if (!lookup.has(k)) lookup.set(k, item);
      }
      for (const item of primary) {
        const k = (item.artist || "").toLowerCase() + "|" + (item.title || "").toLowerCase();
        const extra = lookup.get(k);
        if (extra) {
          if (!item.album && extra.album) item.album = extra.album;
          if (!item.duration && extra.duration) item.duration = extra.duration;
          if (!item.coverUrl && extra.coverUrl) item.coverUrl = extra.coverUrl;
        }
      }
      if (apiPrimary) {
        domTracks = [];
        apiTracks = primary;
      } else {
        domTracks = primary;
        apiTracks = [];
      }
    }

    const payload = {
      title: state.title,
      coverUrl: state.coverUrl,
      headerArtist: state.headerArtist,
      totalTracksHint: state.totalTracksHint,
      domTracks,
      apiTracks,
      error: errorCode || null
    };

    const jsonStr = JSON.stringify(payload);
    const chunks = chunkUtf16Safe(jsonStr, 2200);
    const total = chunks.length;

    for (let i = 0; i < total; i++) {
      const url =
        "https://__DOWNPLAY_BRIDGE_HOST__/chunk?t=" +
        encodeURIComponent(NONCE) +
        "&i=" +
        i +
        "&n=" +
        total +
        "&d=" +
        encodeURIComponent(chunks[i]);
      setTimeout(() => {
        window.location.href = url;
      }, i * 25);
    }
  }

  const startedAt = Date.now();
  let firstTrackAt = 0;
  let loaderGoneAt = 0;
  let bottomStaleTicks = 0;
  let scrollSteps = 0;
  let reachedHintAt = 0;
  let lastDomCount = 0;
  let lastApiCount = 0;

  const timer = setInterval(() => {
    if (state.sent) {
      clearInterval(timer);
      return;
    }
    const elapsed = Date.now() - startedAt;
    if (state.gqlPaginating && elapsed < 85000) {
      return;
    }
    if (state.gqlPaginationDone && state.apiMap.size > 0) {
      clearInterval(timer);
      sendPayload(null);
      return;
    }

    const loaderActive = isLoaderVisible(elapsed);
    if (!loaderActive && loaderGoneAt === 0) {
      loaderGoneAt = elapsed;
    }

    const { rowElements } = scanDom();
    const domCount = state.domMap.size;
    const apiCount = state.apiMap.size;
    const currentCount = Math.max(domCount, apiCount);

    if (currentCount === 0) {
      if (elapsed > 3500 && isAuthWallVisible()) {
        clearInterval(timer);
        sendPayload("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 4000 && document.readyState === "complete" && isPrivateOrUnavailableVisible()) {
        clearInterval(timer);
        sendPayload("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 22000 || (loaderGoneAt > 0 && elapsed - loaderGoneAt > 6000)) {
        clearInterval(timer);
        sendPayload("EMPTY_PLAYLIST");
        return;
      }
      return;
    }

    if (firstTrackAt === 0) {
      firstTrackAt = elapsed;
    }

    if (state.totalTracksHint && currentCount >= state.totalTracksHint) {
      if (reachedHintAt === 0) {
        reachedHintAt = elapsed;
        return;
      }
      clearInterval(timer);
      sendPayload(null);
      return;
    }

    const countsGrew = domCount > lastDomCount || apiCount > lastApiCount;
    if (countsGrew) {
      lastDomCount = domCount;
      lastApiCount = apiCount;
    }

    const maxScrollSteps = Math.max(
      45,
      Math.min(250, Math.ceil((state.totalTracksHint || 300) / 4))
    );
    let moved = false;
    if (rowElements.length > 0 && scrollSteps < maxScrollSteps) {
      const container = findScrollContainer(rowElements[rowElements.length - 1]);
      if (container) {
        const before = container.scrollTop;
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        if (before < maxTop - 4) {
          const step = Math.max(800, Math.floor((container.clientHeight || 800) * 0.95));
          container.scrollTop = Math.min(maxTop, before + step);
          container.dispatchEvent(new Event("scroll"));
          if (container === document.documentElement || container === document.body || container === document.scrollingElement) {
            window.scrollBy(0, step);
          }
          scrollSteps++;
          moved = container.scrollTop > before;
        } else if (state.totalTracksHint && currentCount < state.totalTracksHint && maxTop > 8) {
          container.scrollTop = Math.max(0, maxTop - 2);
          container.scrollTop = maxTop;
          container.dispatchEvent(new Event("scroll"));
        }
      }
    }

    if (countsGrew || moved) {
      bottomStaleTicks = 0;
    } else {
      bottomStaleTicks++;
    }

    const hasMoreExpected = Boolean(
      state.totalTracksHint && currentCount < state.totalTracksHint - 2
    );
    const nearComplete = Boolean(
      state.totalTracksHint && currentCount >= state.totalTracksHint - 2
    );
    const bottomLimit = nearComplete ? 4 : (hasMoreExpected ? 16 : 8);

    if (
      elapsed > 85000 ||
      (elapsed - firstTrackAt > 55000) ||
      scrollSteps >= maxScrollSteps ||
      (!moved && bottomStaleTicks >= bottomLimit)
    ) {
      clearInterval(timer);
      sendPayload(null);
    }
  }, 250);
})();
"##;

fn split_sender(
    tx_slot: &Arc<Mutex<Option<oneshot::Sender<Result<String, String>>>>>,
    result: Result<String, String>,
) {
    if let Ok(mut guard) = tx_slot.lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(result);
        }
    }
}

const APPLE_SCRAPER_INIT_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  if (window.__dpAppleScraperStarted) return;
  window.__dpAppleScraperStarted = true;
  const NONCE = "__DOWNPLAY_NONCE__";
  let sent = false;

  function chunkUtf16Safe(str, maxChars) {
    const chunks = [];
    let start = 0;
    while (start < str.length) {
      let end = Math.min(start + maxChars, str.length);
      if (end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF) end--;
      }
      chunks.push(str.slice(start, end));
      start = end;
    }
    return chunks.length ? chunks : ["{}"];
  }

  function scanApple() {
    const titleEl = document.querySelector('[data-testid="non-editable-product-title"], h1');
    const title = (titleEl?.textContent || document.querySelector('meta[property="og:title"]')?.getAttribute("content") || document.title || "").trim();
    const coverEl = document.querySelector('[data-testid="artwork-component"] img[src], picture source[srcset]');
    const rawCover = coverEl?.getAttribute("src") || (coverEl?.getAttribute("srcset") || "").split(" ")[0] || "";
    const coverUrl = rawCover.startsWith("https://") ? rawCover : null;

    const rows = document.querySelectorAll('.songs-list-row, [data-testid="track-list-item"]');
    const domTracks = [];
    const seen = new Set();
    for (const row of rows) {
      const tEl = row.querySelector('.songs-list-row__song-name, [data-testid="track-title"]');
      const songTitle = (tEl?.textContent || "").trim();
      if (!songTitle) continue;
      const artistLinks = Array.from(row.querySelectorAll('.songs-list-row__by-line a, [data-testid="track-column-secondary"] a'));
      const artist = artistLinks.map((a) => (a.textContent || "").trim()).filter(Boolean).join(", ");
      const albumEl = row.querySelector('.songs-list-row__column--album a, [data-testid="track-column-tertiary"] a');
      const album = (albumEl?.textContent || "").trim() || null;
      const durEl = row.querySelector('.songs-list-row__length, time');
      const duration = (durEl?.textContent || "").trim() || null;
      const key = artist.toLowerCase() + "|" + songTitle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      domTracks.push({ title: songTitle, artist: artist || null, album, duration });
    }
    return { title, coverUrl, domTracks };
  }

  function send(payload) {
    if (sent) return;
    sent = true;
    const chunks = chunkUtf16Safe(JSON.stringify(payload), 2200);
    for (let i = 0; i < chunks.length; i++) {
      const url = "https://__DOWNPLAY_BRIDGE_HOST__/chunk?t=" + encodeURIComponent(NONCE)
        + "&i=" + i + "&n=" + chunks.length + "&d=" + encodeURIComponent(chunks[i]);
      setTimeout(() => { window.location.href = url; }, i * 25);
    }
  }

  const startedAt = Date.now();
  let lastCount = 0;
  let stable = 0;
  const timer = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const data = scanApple();
    if (data.domTracks.length > 0) {
      if (data.domTracks.length > lastCount) {
        lastCount = data.domTracks.length;
        stable = 0;
      } else {
        stable++;
      }
      if (stable >= 4 || elapsed > 18000) {
        clearInterval(timer);
        send({ title: data.title, coverUrl: data.coverUrl, domTracks: data.domTracks, apiTracks: [] });
      }
      return;
    }
    if (elapsed > 20000) {
      clearInterval(timer);
      send({ title: data.title, coverUrl: data.coverUrl, domTracks: [], apiTracks: [] });
    }
  }, 400);
})();
"##;

async fn run_hidden_scraper_webview<F>(
    app: &AppHandle,
    parsed_url: &ReqwestUrl,
    label_prefix: &str,
    error_prefix: &str,
    template_script: &str,
    timeout_secs: u64,
    classifier: F,
) -> Result<String, String>
where
    F: Fn(&TauriUrl) -> NavAction + Send + 'static,
{
    let _permit = scrape_semaphore()
        .acquire()
        .await
        .map_err(|_| format!("ERR_{error_prefix}_WEBVIEW_INIT"))?;

    let target_url = TauriUrl::parse(parsed_url.as_str())
        .map_err(|_| format!("ERR_{error_prefix}_INVALID_URL"))?;
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let label = format!("{label_prefix}-{seq}");
    let nonce = next_nonce(seq);
    let init_script = render_bridge_script(template_script, &nonce);

    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx_slot = Arc::new(Mutex::new(Some(tx)));
    let assembler = Arc::new(Mutex::new(ChunkAssembler::new(nonce)));

    let nav_tx = Arc::clone(&tx_slot);
    let nav_assembler = Arc::clone(&assembler);
    let auth_err = format!("ERR_{error_prefix}_AUTH_REQUIRED");

    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(target_url))
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .decorations(false)
        .inner_size(1280.0, 960.0)
        .user_agent(playlist_import::BROWSER_USER_AGENT)
        .initialization_script(&init_script)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_navigation(move |url| match classifier(url) {
            NavAction::Bridge => {
                if let Ok(mut asm) = nav_assembler.lock() {
                    if let Some(raw_json) = asm.ingest_url(url) {
                        split_sender(&nav_tx, Ok(raw_json));
                    }
                }
                false
            }
            NavAction::Allow => true,
            NavAction::AuthRequired => {
                split_sender(&nav_tx, Err(auth_err.clone()));
                false
            }
            NavAction::Deny => false,
        })
        .build()
        .map_err(|e| format!("ERR_{error_prefix}_WEBVIEW_INIT: {e}"))?;

    let guard = WindowCleanupGuard(Some(window));

    let raw_json = tokio::time::timeout(Duration::from_secs(timeout_secs), rx)
        .await
        .map_err(|_| format!("ERR_{error_prefix}_TIMEOUT"))?
        .map_err(|_| format!("ERR_{error_prefix}_WEBVIEW_CLOSED"))??;

    drop(guard);
    Ok(raw_json)
}

pub async fn import_amazon_playlist_via_webview(
    app: &AppHandle,
    parsed_url: &ReqwestUrl,
) -> Result<ExternalPlaylist, String> {
    let raw_json = run_hidden_scraper_webview(
        app,
        parsed_url,
        "amazon-import",
        "AMAZON",
        AMAZON_SCRAPER_INIT_SCRIPT,
        SCRAPE_TIMEOUT_SECS,
        classify_navigation,
    )
    .await?;
    parse_webview_payload(&raw_json, "amazon")
}

pub async fn import_apple_music_via_webview(
    app: &AppHandle,
    parsed_url: &ReqwestUrl,
) -> Result<ExternalPlaylist, String> {
    let raw_json = run_hidden_scraper_webview(
        app,
        parsed_url,
        "apple-import",
        "APPLE",
        APPLE_SCRAPER_INIT_SCRIPT,
        28,
        classify_apple_navigation,
    )
    .await?;
    parse_webview_payload(&raw_json, "apple")
}

const SPOTIFY_SCRAPER_INIT_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  if (window.__dpSpotifyScraperStarted) return;
  window.__dpSpotifyScraperStarted = true;

  const NONCE = "__DOWNPLAY_NONCE__";
  const state = {
    title: "",
    coverUrl: "",
    totalTracksHint: null,
    domMap: new Map(),
    apiMap: new Map(),
    sent: false
  };

  function cleanText(v) {
    return String(v || "").replace(/\s+/g, " ").trim();
  }

  function extractSpotifyApi(obj) {
    if (!obj || typeof obj !== "object") return;
    try {
      const pl = (obj.data && (obj.data.playlistV2 || obj.data.albumUnion)) || obj;
      if (pl && typeof pl.name === "string" && !state.title) {
        state.title = cleanText(pl.name);
      }
      const content = (pl && (pl.content || pl.tracks || pl.tracksV2)) || obj.tracks;
      if (content && typeof content.totalCount === "number" && content.totalCount > 0) {
        state.totalTracksHint = content.totalCount;
      } else if (content && typeof content.total === "number" && content.total > 0) {
        state.totalTracksHint = content.total;
      }
      const items = Array.isArray(content && content.items) ? content.items : null;
      if (!items) return;
      for (const item of items) {
        const track = (item && (item.itemV2 && item.itemV2.data)) || (item && item.track) || item;
        if (!track || typeof track.name !== "string") continue;
        const title = cleanText(track.name);
        if (!title) continue;
        let artist = "";
        if (track.artists && Array.isArray(track.artists.items)) {
          artist = track.artists.items.map((a) => cleanText(a && a.profile && a.profile.name)).filter(Boolean).join(", ");
        } else if (Array.isArray(track.artists)) {
          artist = track.artists.map((a) => cleanText(a && a.name)).filter(Boolean).join(", ");
        }
        const album = cleanText((track.albumOfTrack && track.albumOfTrack.name) || (track.album && track.album.name) || "");
        const ms = (track.duration && track.duration.totalMilliseconds) || track.duration_ms || 0;
        const dur = ms > 0 ? Math.round(ms / 1000) : null;
        const key = (artist.toLowerCase() + "|" + title.toLowerCase());
        if (!state.apiMap.has(key)) {
          state.apiMap.set(key, { title, artist, album, duration: dur, order: state.apiMap.size + 1 });
        }
      }
    } catch (_) {}
  }

  if (typeof window.fetch === "function") {
    const origFetch = window.fetch;
    window.fetch = async function(...args) {
      const resp = await origFetch.apply(this, args);
      try {
        const u = String((args[0] && args[0].url) || args[0] || "");
        if (/spotify\.com/i.test(u)) {
          resp.clone().json().then(extractSpotifyApi).catch(() => {});
        }
      } catch (_) {}
      return resp;
    };
  }

  function scanSpotifyDom() {
    if (!state.title) {
      const h1 = document.querySelector('h1[data-encore-id="text"], span[data-testid="entityTitle"] h1, h1');
      if (h1) state.title = cleanText(h1.textContent);
    }
    if (!state.coverUrl) {
      const img = document.querySelector('img[data-testid="playlist-image"], img[data-testid="entity-image"]');
      if (img && img.src) state.coverUrl = img.src;
    }
    const rows = document.querySelectorAll('[data-testid="tracklist-row"]');
    for (const row of rows) {
      const titleEl = row.querySelector('a[data-testid="internal-track-link"] div, [data-testid="tracklist-row"] a div');
      const title = cleanText(titleEl && titleEl.textContent);
      if (!title) continue;
      const artistLinks = row.querySelectorAll('a[href^="/artist/"]');
      const artist = Array.from(artistLinks).map((a) => cleanText(a.textContent)).filter(Boolean).join(", ");
      const cols = row.querySelectorAll('[role="gridcell"]');
      let duration = "";
      if (cols.length > 0) {
        const lastTxt = cleanText(cols[cols.length - 1].textContent);
        if (/^\d{1,2}:\d{2}$/.test(lastTxt)) duration = lastTxt;
      }
      const key = artist.toLowerCase() + "|" + title.toLowerCase();
      if (!state.domMap.has(key)) {
        state.domMap.set(key, { title, artist, duration: duration || undefined, order: state.domMap.size + 1 });
      }
    }
    return rows;
  }

  function send(errorCode) {
    if (state.sent) return;
    state.sent = true;
    const payload = {
      title: state.title,
      coverUrl: state.coverUrl,
      totalTracksHint: state.totalTracksHint,
      domTracks: Array.from(state.domMap.values()),
      apiTracks: Array.from(state.apiMap.values()),
      error: errorCode || null
    };
    const json = JSON.stringify(payload);
    const maxChars = 2200;
    const chunks = [];
    for (let i = 0; i < json.length; i += maxChars) {
      chunks.push(json.slice(i, i + maxChars));
    }
    if (chunks.length === 0) chunks.push("{}");
    for (let i = 0; i < chunks.length; i++) {
      const u = "https://__DOWNPLAY_BRIDGE_HOST__/chunk?t=" + encodeURIComponent(NONCE) + "&i=" + i + "&n=" + chunks.length + "&d=" + encodeURIComponent(chunks[i]);
      setTimeout(() => { window.location.href = u; }, i * 25);
    }
  }

  const startedAt = Date.now();
  let lastCount = 0;
  let stale = 0;
  const timer = setInterval(() => {
    if (state.sent) { clearInterval(timer); return; }
    const elapsed = Date.now() - startedAt;
    const rows = scanSpotifyDom();
    const count = Math.max(state.domMap.size, state.apiMap.size);
    if (count === 0) {
      const txt = (document.body && document.body.innerText) || "";
      if (elapsed > 3500 && (/\/login/i.test(location.pathname || "") || /couldn.?t\s+find|page\s+not\s+available|no\s+se\s+pudo\s+encontrar|privad/i.test(txt))) {
        clearInterval(timer);
        send("AUTH_REQUIRED");
        return;
      }
      if (elapsed > 20000) {
        clearInterval(timer);
        send("EMPTY_PLAYLIST");
      }
      return;
    }
    if (state.totalTracksHint && count >= state.totalTracksHint) {
      clearInterval(timer);
      send(null);
      return;
    }
    if (rows.length > 0) {
      try { rows[rows.length - 1].scrollIntoView({ block: "end" }); } catch (_) {}
    }
    if (count > lastCount) {
      lastCount = count;
      stale = 0;
    } else {
      stale++;
    }
    if (stale >= 8 || elapsed > 55000) {
      clearInterval(timer);
      send(null);
    }
  }, 500);
})();
"##;

const SPOTIFY_LOGIN_WATCHER_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  const NONCE = "__DOWNPLAY_NONCE__";
  const timer = setInterval(() => {
    if (!/open\.spotify\.com/i.test(location.hostname)) return;
    if (document.querySelector('[data-testid="tracklist-row"]')) {
      clearInterval(timer);
      window.location.href = "https://__DOWNPLAY_BRIDGE_HOST__/login-ok?t=" + encodeURIComponent(NONCE);
    }
  }, 700);
})();
"##;

pub async fn import_spotify_via_webview(
    app: &AppHandle,
    parsed_url: &ReqwestUrl,
) -> Result<ExternalPlaylist, String> {
    let raw_json = run_hidden_scraper_webview(
        app,
        parsed_url,
        "spotify-import",
        "SPOTIFY",
        SPOTIFY_SCRAPER_INIT_SCRIPT,
        65,
        classify_spotify_navigation,
    )
    .await?;
    parse_webview_payload(&raw_json, "spotify")
}

pub async fn open_spotify_login_window(app: &AppHandle, raw_url: &str) -> Result<bool, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(raw_url)?;
    if source != "spotify" {
        return Err("ERR_IMPORT_SPOTIFY_PATH".to_string());
    }
    if let Some(existing) = app.get_webview_window("spotify-login") {
        let _ = existing.destroy();
    }
    let login_start = format!(
        "https://accounts.spotify.com/en/login?continue={}",
        percent_encoding::utf8_percent_encode(parsed.as_str(), percent_encoding::NON_ALPHANUMERIC)
    );
    let target_url =
        TauriUrl::parse(&login_start).map_err(|_| "ERR_SPOTIFY_INVALID_URL".to_string())?;
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let nonce = next_nonce(seq);
    let watcher = render_bridge_script(SPOTIFY_LOGIN_WATCHER_SCRIPT, &nonce);
    let (tx, rx) = oneshot::channel::<bool>();
    let signal: LoginSignal = Arc::new(Mutex::new(Some(tx)));
    let saw_signin = Arc::new(AtomicBool::new(false));

    let nav_signal = Arc::clone(&signal);
    let nav_saw = Arc::clone(&saw_signin);
    let nav_nonce = nonce.clone();
    let window = WebviewWindowBuilder::new(app, "spotify-login", WebviewUrl::External(target_url))
        .title("Spotify Sign In — Down-Play")
        .visible(true)
        .focused(true)
        .inner_size(1024.0, 760.0)
        .user_agent(playlist_import::BROWSER_USER_AGENT)
        .initialization_script(&watcher)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_navigation(move |url| {
            if url.host_str().map(|h| h.eq_ignore_ascii_case(BRIDGE_HOST)).unwrap_or(false) {
                let ok = url.path() == "/login-ok"
                    && url.query_pairs().any(|(k, v)| k == "t" && v == nav_nonce.as_str());
                if ok {
                    fire_login_signal(&nav_signal, true);
                }
                return false;
            }
            if !is_spotify_login_allowed(url) {
                return false;
            }
            let host_lower = url.host_str().map(|h| h.to_ascii_lowercase()).unwrap_or_default();
            if host_lower == "accounts.spotify.com" {
                nav_saw.store(true, Ordering::SeqCst);
            } else if nav_saw.load(Ordering::SeqCst) && host_lower == "open.spotify.com" {
                fire_login_signal(&nav_signal, true);
            }
            true
        })
        .build()
        .map_err(|e| format!("ERR_SPOTIFY_WEBVIEW_INIT: {e}"))?;

    let ev_signal = Arc::clone(&signal);
    let ev_saw = Arc::clone(&saw_signin);
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            fire_login_signal(&ev_signal, ev_saw.load(Ordering::SeqCst));
        }
    });

    let guard = WindowCleanupGuard(Some(window));
    let result = tokio::time::timeout(Duration::from_secs(300), rx).await;
    let signed_in = matches!(result, Ok(Ok(true)));
    if signed_in {
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
    drop(guard);
    Ok(signed_in)
}

const AMAZON_LOGIN_WATCHER_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  const NONCE = "__DOWNPLAY_NONCE__";
  const timer = setInterval(() => {
    const path = (location.pathname || "").toLowerCase();
    if (!/music\.amazon\./i.test(location.hostname)) return;
    if (path.indexOf("/ap/") !== -1 || path.indexOf("/signin") !== -1) return;
    if (document.querySelector('[data-testid="ListItem"], music-image-row, music-text-row')) {
      clearInterval(timer);
      window.location.href = "https://__DOWNPLAY_BRIDGE_HOST__/login-ok?t=" + encodeURIComponent(NONCE);
    }
  }, 700);
})();
"##;

type LoginSignal = Arc<Mutex<Option<oneshot::Sender<bool>>>>;

fn fire_login_signal(tx: &LoginSignal, value: bool) {
    if let Ok(mut guard) = tx.lock() {
        if let Some(sender) = guard.take() {
            let _ = sender.send(value);
        }
    }
}

pub async fn open_amazon_login_window(app: &AppHandle, raw_url: &str) -> Result<bool, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(raw_url)?;
    if source != "amazon" {
        return Err("ERR_IMPORT_AMAZON_PATH".to_string());
    }
    if let Some(existing) = app.get_webview_window("amazon-login") {
        let _ = existing.destroy();
    }
    let target_url =
        TauriUrl::parse(parsed.as_str()).map_err(|_| "ERR_AMAZON_INVALID_URL".to_string())?;
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let nonce = next_nonce(seq);
    let watcher = render_bridge_script(AMAZON_LOGIN_WATCHER_SCRIPT, &nonce);
    let (tx, rx) = oneshot::channel::<bool>();
    let signal: LoginSignal = Arc::new(Mutex::new(Some(tx)));
    let saw_signin = Arc::new(AtomicBool::new(false));

    let nav_signal = Arc::clone(&signal);
    let nav_saw = Arc::clone(&saw_signin);
    let nav_nonce = nonce.clone();
    let window = WebviewWindowBuilder::new(app, "amazon-login", WebviewUrl::External(target_url))
        .title("Amazon Music Sign In — Down-Play")
        .visible(true)
        .focused(true)
        .inner_size(1024.0, 760.0)
        .user_agent(playlist_import::BROWSER_USER_AGENT)
        .initialization_script(&watcher)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_navigation(move |url| {
            if url.host_str().map(|h| h.eq_ignore_ascii_case(BRIDGE_HOST)).unwrap_or(false) {
                let ok = url.path() == "/login-ok"
                    && url.query_pairs().any(|(k, v)| k == "t" && v == nav_nonce.as_str());
                if ok {
                    fire_login_signal(&nav_signal, true);
                }
                return false;
            }
            if !is_amazon_login_allowed(url) {
                return false;
            }
            let path_lower = url.path().to_ascii_lowercase();
            if path_lower.contains("/ap/signin") || path_lower.contains("/signin") {
                nav_saw.store(true, Ordering::SeqCst);
            } else if nav_saw.load(Ordering::SeqCst)
                && !path_lower.contains("/ap/")
                && url
                    .host_str()
                    .map(|h| playlist_import::is_amazon_music_host(&h.to_ascii_lowercase()))
                    .unwrap_or(false)
            {
                fire_login_signal(&nav_signal, true);
            }
            true
        })
        .build()
        .map_err(|e| format!("ERR_AMAZON_WEBVIEW_INIT: {e}"))?;

    let ev_signal = Arc::clone(&signal);
    let ev_saw = Arc::clone(&saw_signin);
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event {
            fire_login_signal(&ev_signal, ev_saw.load(Ordering::SeqCst));
        }
    });

    let guard = WindowCleanupGuard(Some(window));
    let result = tokio::time::timeout(Duration::from_secs(300), rx).await;
    let signed_in = matches!(result, Ok(Ok(true)));
    if signed_in {
        // Give WebView2 a moment to commit auth cookies before closing.
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
    drop(guard);
    Ok(signed_in)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_navigation_enforces_strict_allowlist() {
        let bridge =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=abc&i=0&n=1&d=%7B%7D")
                .unwrap();
        assert_eq!(classify_navigation(&bridge), NavAction::Bridge);

        let mx = TauriUrl::parse("https://music.amazon.com.mx/user-playlists/123").unwrap();
        assert_eq!(classify_navigation(&mx), NavAction::Allow);

        let us = TauriUrl::parse("https://music.amazon.com/playlists/B0123").unwrap();
        assert_eq!(classify_navigation(&us), NavAction::Allow);

        let blank = TauriUrl::parse("about:blank").unwrap();
        assert_eq!(classify_navigation(&blank), NavAction::Allow);

        let signin = TauriUrl::parse("https://www.amazon.com/ap/signin?openid.ns=foo").unwrap();
        assert_eq!(classify_navigation(&signin), NavAction::AuthRequired);

        let local_signin = TauriUrl::parse("https://music.amazon.com.mx/signin").unwrap();
        assert_eq!(classify_navigation(&local_signin), NavAction::AuthRequired);

        let apex_mx_signin = TauriUrl::parse("https://amazon.com.mx/ap/signin").unwrap();
        assert_eq!(classify_navigation(&apex_mx_signin), NavAction::AuthRequired);
        assert!(is_amazon_login_allowed(&apex_mx_signin));

        let lookalike = TauriUrl::parse("https://amazon.evil.com/ap/signin").unwrap();
        assert_eq!(classify_navigation(&lookalike), NavAction::Deny);
        assert!(!is_amazon_login_allowed(&lookalike));

        let insecure = TauriUrl::parse("http://music.amazon.com/playlists/B0123").unwrap();
        assert_eq!(classify_navigation(&insecure), NavAction::Deny);

        let evil = TauriUrl::parse("https://evil.example.com/steal").unwrap();
        assert_eq!(classify_navigation(&evil), NavAction::Deny);
    }

    #[test]
    fn chunk_assembler_reassembles_out_of_order_and_validates_nonce() {
        let mut asm = ChunkAssembler::new("nonce123".to_string());
        let bad_nonce =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=wrong&i=0&n=2&d=abc").unwrap();
        assert_eq!(asm.ingest_url(&bad_nonce), None);

        let chunk1 = TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=nonce123&i=1&n=2&d=%2C%22k%22%3A%22%E6%97%A5%E6%9C%AC%E8%AA%9E%20M%C3%BAsica%22%7D").unwrap();
        assert_eq!(asm.ingest_url(&chunk1), None);

        // Duplicate chunk does not complete early
        assert_eq!(asm.ingest_url(&chunk1), None);

        let chunk0 = TauriUrl::parse(
            "https://downplay-bridge.invalid/chunk?t=nonce123&i=0&n=2&d=%7B%22a%22%3A1",
        )
        .unwrap();
        let assembled = asm
            .ingest_url(&chunk0)
            .expect("should assemble on final chunk");
        assert_eq!(assembled, r#"{"a":1,"k":"日本語 Música"}"#);
    }

    #[test]
    fn chunk_assembler_rejects_oversized_or_invalid_counts() {
        let mut asm = ChunkAssembler::new("n1".to_string());
        let zero_count =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=n1&i=0&n=0&d=x").unwrap();
        assert_eq!(asm.ingest_url(&zero_count), None);

        let too_many =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=n1&i=0&n=300&d=x").unwrap();
        assert_eq!(asm.ingest_url(&too_many), None);

        let oob_idx =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=n1&i=2&n=2&d=x").unwrap();
        assert_eq!(asm.ingest_url(&oob_idx), None);

        let oversized_chunk = format!(
            "https://downplay-bridge.invalid/chunk?t=n1&i=0&n=1&d={}",
            "a".repeat(MAX_CHUNK_BYTES + 10)
        );
        let url = TauriUrl::parse(&oversized_chunk).unwrap();
        assert_eq!(asm.ingest_url(&url), None);
    }

    #[test]
    fn parse_payload_cleans_title_fills_header_artist_and_enriches_from_api() {
        let json = r#"{
            "title": "  My J-Pop Mix &amp; Vibes en Amazon Music  ",
            "coverUrl": "https://m.media-amazon.com/images/I/cover.jpg",
            "headerArtist": "TWICE",
            "totalTracksHint": 10,
            "domTracks": [
                {
                    "title": "Strategy",
                    "artist": "",
                    "album": "STRATEGY",
                    "duration": "3:22",
                    "coverUrl": "https://m.media-amazon.com/images/I/t1.jpg"
                },
                {
                    "title": "Play",
                    "artist": "",
                    "album": "",
                    "duration": null,
                    "coverUrl": ""
                },
                {
                    "title": "TT",
                    "artist": "TWICE",
                    "album": null,
                    "duration": null,
                    "coverUrl": null
                },
                {
                    "title": "Strategy",
                    "artist": "TWICE",
                    "album": "STRATEGY",
                    "duration": "3:22",
                    "coverUrl": null
                }
            ],
            "apiTracks": [
                {
                    "title": "TT",
                    "artist": "TWICE",
                    "album": "TWICEcoaster",
                    "duration": 213000,
                    "coverUrl": "https://m.media-amazon.com/images/I/tt.jpg"
                }
            ]
        }"#;

        let pl = parse_amazon_webview_payload(json).expect("valid amazon payload");
        assert_eq!(pl.source, "amazon");
        assert_eq!(pl.title, "My J-Pop Mix & Vibes");
        assert_eq!(
            pl.cover_url.as_deref(),
            Some("https://m.media-amazon.com/images/I/cover.jpg")
        );
        assert_eq!(pl.truncated, Some(true));
        assert_eq!(pl.total_tracks_hint, Some(10));
        assert_eq!(pl.tracks.len(), 2);

        assert_eq!(pl.tracks[0].title, "Strategy");
        assert_eq!(pl.tracks[0].artist, "TWICE");
        assert_eq!(pl.tracks[0].duration_secs, Some(202.0));

        assert_eq!(pl.tracks[1].title, "TT");
        assert_eq!(pl.tracks[1].album.as_deref(), Some("TWICEcoaster"));
        assert_eq!(pl.tracks[1].duration_secs, Some(213.0));
        // Falls back to playlist cover because DOM item cover was null (secondary only fills if primary was None,
        // and normalize_scraped_tracks fills None with fallback_cover).
        assert_eq!(
            pl.tracks[1].cover_url.as_deref(),
            Some("https://m.media-amazon.com/images/I/cover.jpg")
        );
    }

    #[test]
    fn parse_payload_prefers_larger_api_set_when_dom_virtualized() {
        let json = r#"{
            "title": "Big Playlist on Amazon Music",
            "totalTracksHint": 3,
            "domTracks": [
                { "title": "Song 1", "artist": "Artist A", "duration": "2:00" }
            ],
            "apiTracks": [
                { "title": "Song 1", "artist": "Artist A" },
                { "title": "Song 2", "artist": "Artist B", "duration": 180 },
                { "title": "Song 3", "artist": "Artist C", "duration": "PT3M10S" }
            ]
        }"#;

        let pl = parse_amazon_webview_payload(json).expect("valid api-heavy payload");
        assert_eq!(pl.title, "Big Playlist");
        assert_eq!(pl.truncated, None);
        assert_eq!(pl.tracks.len(), 3);
        assert_eq!(pl.tracks[0].duration_secs, Some(120.0));
        assert_eq!(pl.tracks[1].duration_secs, Some(180.0));
        assert_eq!(pl.tracks[2].duration_secs, Some(190.0));
    }

    #[test]
    fn parse_payload_reports_auth_required_error() {
        let json = r#"{ "domTracks": [], "apiTracks": [], "error": "AUTH_REQUIRED" }"#;
        let err = parse_amazon_webview_payload(json).unwrap_err();
        assert_eq!(err, "ERR_AMAZON_AUTH_REQUIRED");
    }

    #[test]
    fn parse_payload_handles_ordered_rnw_dom_tracks_without_curator_header_artist() {
        let json = r#"{
            "title": "TWICE - ALL SONGS IN ORDER (2026)",
            "coverUrl": "https://m.media-amazon.com/images/I/collage.jpg",
            "headerArtist": null,
            "totalTracksHint": 315,
            "domTracks": [
                {
                    "title": "Like Ooh-Ahh",
                    "artist": "TWICE",
                    "duration": "03:35",
                    "coverUrl": "https://m.media-amazon.com/images/I/t1.jpg",
                    "order": 1
                },
                {
                    "title": "Do It Again",
                    "artist": "TWICE",
                    "duration": "03:26",
                    "coverUrl": "https://m.media-amazon.com/images/I/t2.jpg",
                    "order": 2
                }
            ],
            "apiTracks": []
        }"#;

        let pl = parse_amazon_webview_payload(json).expect("valid rnw payload");
        assert_eq!(pl.title, "TWICE - ALL SONGS IN ORDER (2026)");
        assert_eq!(pl.total_tracks_hint, Some(315));
        assert_eq!(pl.truncated, Some(true));
        assert_eq!(pl.tracks.len(), 2);
        assert_eq!(pl.tracks[0].title, "Like Ooh-Ahh");
        assert_eq!(pl.tracks[0].artist, "TWICE");
        assert_eq!(pl.tracks[0].duration_secs, Some(215.0));
        assert_eq!(pl.tracks[1].title, "Do It Again");
        assert_eq!(pl.tracks[1].duration_secs, Some(206.0));
    }

    #[test]
    fn parse_payload_accepts_full_paginated_315_api_tracks_without_truncation() {
        let mut api_tracks = Vec::with_capacity(315);
        for i in 1..=315 {
            api_tracks.push(format!(
                r#"{{ "title": "Track {i}", "artist": "TWICE", "album": "Album", "duration": 200 }}"#
            ));
        }
        let json = format!(
            r#"{{
                "title": "TWICE - ALL SONGS IN ORDER (2026)",
                "totalTracksHint": 315,
                "domTracks": [],
                "apiTracks": [{}]
            }}"#,
            api_tracks.join(",")
        );

        let pl = parse_amazon_webview_payload(&json).expect("valid 315-track payload");
        assert_eq!(pl.tracks.len(), 315);
        assert_eq!(pl.truncated, None);
        assert_eq!(pl.tracks[0].title, "Track 1");
        assert_eq!(pl.tracks[314].title, "Track 315");
        assert_eq!(pl.tracks[314].duration_secs, Some(200.0));
    }

    #[test]
    fn apple_navigation_and_payload_parsing_work_cleanly() {
        let bridge =
            TauriUrl::parse("https://downplay-bridge.invalid/chunk?t=x&i=0&n=1&d=x").unwrap();
        assert_eq!(classify_apple_navigation(&bridge), NavAction::Bridge);
        let apple = TauriUrl::parse("https://music.apple.com/us/playlist/hits/pl.123").unwrap();
        assert_eq!(classify_apple_navigation(&apple), NavAction::Allow);
        let evil = TauriUrl::parse("https://evil.example.com/").unwrap();
        assert_eq!(classify_apple_navigation(&evil), NavAction::Deny);

        let pl = parse_webview_payload(
            r#"{ "title": "Summer Hits on Apple Music", "domTracks": [{ "title": "Cruel Summer", "artist": "Taylor Swift", "duration": "2:58" }], "apiTracks": [] }"#,
            "apple",
        )
        .expect("apple payload");
        assert_eq!(pl.source, "apple");
        assert_eq!(pl.title, "Summer Hits");
        assert_eq!(pl.tracks[0].title, "Cruel Summer");
        assert_eq!(pl.tracks[0].duration_secs, Some(178.0));
    }

    #[test]
    fn spotify_navigation_and_payload_parsing_work_cleanly() {
        let open = TauriUrl::parse("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M").unwrap();
        assert_eq!(classify_spotify_navigation(&open), NavAction::Allow);
        let auth = TauriUrl::parse("https://accounts.spotify.com/en/login").unwrap();
        assert_eq!(classify_spotify_navigation(&auth), NavAction::AuthRequired);
        assert!(is_spotify_login_allowed(&auth));
        let evil = TauriUrl::parse("https://evil.example.com/").unwrap();
        assert_eq!(classify_spotify_navigation(&evil), NavAction::Deny);

        let err = parse_webview_payload(r#"{ "domTracks": [], "apiTracks": [], "error": "AUTH_REQUIRED" }"#, "spotify").unwrap_err();
        assert_eq!(err, "ERR_SPOTIFY_AUTH_REQUIRED");
    }
}
