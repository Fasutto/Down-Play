use crate::application::playlist_import::{
    self, ExternalPlaylist, ImportedTrack, decode_html_entities_basic, parse_clock_duration,
};
use crate::infrastructure::cookies::{
    self, ConnectedSitesStatus, CookieEntry as JarCookieEntry,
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

const BRIDGE_PRELUDE_JS: &str = include_str!("scrapers/bridge_prelude.js");
const AMAZON_SCRAPER_INIT_SCRIPT: &str = include_str!("scrapers/amazon.js");
const APPLE_SCRAPER_INIT_SCRIPT: &str = include_str!("scrapers/apple.js");
const SPOTIFY_SCRAPER_INIT_SCRIPT: &str = include_str!("scrapers/spotify.js");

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

fn render_scraper_script(template: &str, nonce: &str) -> String {
    format!(
        "{}\n{}",
        render_bridge_script(BRIDGE_PRELUDE_JS, nonce),
        render_bridge_script(template, nonce)
    )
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

fn is_amazon_signin_path(path_lower: &str) -> bool {
    path_lower.contains("/ap/signin")
        || path_lower.contains("/signin")
        || path_lower.contains("/ax/claim")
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
    if is_amazon_domain && is_amazon_signin_path(&path_lower) {
        return NavAction::AuthRequired;
    }
    if playlist_import::is_amazon_music_host(&host) {
        return NavAction::Allow;
    }
    NavAction::Deny
}

fn is_apple_auth_host(host: &str) -> bool {
    matches!(
        host,
        "idmsa.apple.com"
            | "appleid.apple.com"
            | "auth.apple.com"
            | "iforgot.apple.com"
            | "gsa.apple.com"
            | "account.apple.com"
    )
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
    if is_apple_auth_host(&host) {
        return NavAction::AuthRequired;
    }
    if host == "music.apple.com" || host == "embed.music.apple.com" {
        return NavAction::Allow;
    }
    NavAction::Deny
}

fn is_apple_login_allowed(url: &TauriUrl) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    host == "music.apple.com"
        || host == "embed.music.apple.com"
        || host == "authorize.music.apple.com"
        || is_apple_auth_host(&host)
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

fn is_valid_google_cctld(suffix: &str) -> bool {
    let is_two_ascii_letters = |s: &str| s.len() == 2 && s.bytes().all(|b| b.is_ascii_lowercase());
    if is_two_ascii_letters(suffix) {
        return true;
    }
    if let Some((prefix, country)) = suffix.split_once('.') {
        return (prefix == "com" || prefix == "co") && is_two_ascii_letters(country);
    }
    false
}

fn is_google_oauth_host(host: &str) -> bool {
    if host == "google.com"
        || host.ends_with(".google.com")
        || matches!(
            host,
            "accounts.youtube.com"
                | "accounts.googleusercontent.com"
                | "recaptcha.net"
                | "www.recaptcha.net"
        )
    {
        return true;
    }
    for prefix in ["accounts.google.", "www.google."] {
        if let Some(suffix) = host.strip_prefix(prefix) {
            if is_valid_google_cctld(suffix) {
                return true;
            }
        }
    }
    false
}

fn is_third_party_oauth_host(host: &str) -> bool {
    is_google_oauth_host(host)
        || is_apple_auth_host(host)
        || host == "facebook.com"
        || host.ends_with(".facebook.com")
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
    is_spotify_host(&host) || is_third_party_oauth_host(&host)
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
    let mut title_lookup: HashMap<String, Option<&ImportedTrack>> =
        HashMap::with_capacity(secondary.len());
    for track in secondary {
        let title_lower = track.title.to_ascii_lowercase();
        let key = format!("{}|{}", track.artist.to_ascii_lowercase(), title_lower);
        lookup.entry(key).or_insert(track);
        if !track.artist.trim().is_empty() {
            title_lookup
                .entry(title_lower)
                .and_modify(|slot| *slot = None)
                .or_insert(Some(track));
        }
    }

    for track in primary.iter_mut() {
        let title_lower = track.title.to_ascii_lowercase();
        let key = format!("{}|{}", track.artist.to_ascii_lowercase(), title_lower);
        let matched = lookup.get(&key).copied().or_else(|| {
            if track.artist.trim().is_empty() {
                title_lookup.get(&title_lower).and_then(|slot| *slot)
            } else {
                None
            }
        });
        if let Some(other) = matched {
            if track.artist.trim().is_empty() && !other.artist.trim().is_empty() {
                track.artist = other.artist.clone();
            }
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

    let api_with_artist = api_tracks.iter().filter(|t| !t.artist.trim().is_empty()).count();
    let dom_with_artist = dom_tracks.iter().filter(|t| !t.artist.trim().is_empty()).count();

    let tracks = if !dom_tracks.is_empty() && api_tracks.is_empty() {
        dom_tracks
    } else if dom_tracks.is_empty() && !api_tracks.is_empty() {
        api_tracks
    } else if api_tracks.len() > dom_tracks.len()
        || (api_tracks.len() == dom_tracks.len() && api_with_artist >= dom_with_artist)
    {
        enrich_tracks(&mut api_tracks, &dom_tracks);
        api_tracks
    } else {
        enrich_tracks(&mut dom_tracks, &api_tracks);
        dom_tracks
    };

    if tracks.is_empty() {
        if source == "apple" {
            if payload.error.as_deref() == Some("AUTH_REQUIRED") {
                return Err("ERR_APPLE_AUTH_REQUIRED".to_string());
            }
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

struct WindowCleanupGuard(Option<WebviewWindow>);

impl Drop for WindowCleanupGuard {
    fn drop(&mut self) {
        if let Some(win) = self.0.take() {
            let _ = win.destroy();
        }
    }
}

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
    let init_script = render_scraper_script(template_script, &nonce);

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

fn should_accept_login_ok(
    require_saw: bool,
    saw_signin: &AtomicBool,
    url: &TauriUrl,
    expected_nonce: &str,
) -> bool {
    (!require_saw || saw_signin.load(Ordering::SeqCst))
        && url.path() == "/login-ok"
        && url.query_pairs().any(|(k, v)| k == "t" && v == expected_nonce)
}

struct LoginWindowSpec<A, S> {
    window_label: &'static str,
    window_title: &'static str,
    target_url: TauriUrl,
    watcher_script: &'static str,
    error_prefix: &'static str,
    require_saw_for_bridge: bool,
    allow_allowed_popups: bool,
    is_allowed: A,
    update_signin_state: S,
}

async fn open_provider_login_window<A, S>(
    app: &AppHandle,
    spec: LoginWindowSpec<A, S>,
) -> Result<bool, String>
where
    A: Fn(&TauriUrl) -> bool + Send + Sync + 'static,
    S: Fn(&TauriUrl, &AtomicBool) -> bool + Send + 'static,
{
    if let Some(existing) = app.get_webview_window(spec.window_label) {
        let _ = existing.destroy();
    }
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let nonce = next_nonce(seq);
    let watcher = render_bridge_script(spec.watcher_script, &nonce);
    let (tx, rx) = oneshot::channel::<bool>();
    let signal: LoginSignal = Arc::new(Mutex::new(Some(tx)));
    let saw_signin = Arc::new(AtomicBool::new(false));

    let nav_signal = Arc::clone(&signal);
    let nav_saw = Arc::clone(&saw_signin);
    let nav_nonce = nonce.clone();
    let require_saw = spec.require_saw_for_bridge;
    let allow_popups = spec.allow_allowed_popups;
    let is_allowed = Arc::new(spec.is_allowed);
    let popup_allowed = Arc::clone(&is_allowed);
    let update_signin_state = spec.update_signin_state;
    let window = WebviewWindowBuilder::new(app, spec.window_label, WebviewUrl::External(spec.target_url))
        .title(spec.window_title)
        .visible(true)
        .focused(true)
        .inner_size(1024.0, 760.0)
        .user_agent(playlist_import::BROWSER_USER_AGENT)
        .initialization_script(&watcher)
        .on_new_window(move |url, _| {
            if allow_popups && popup_allowed(&url) {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        .on_download(|_, _| false)
        .on_navigation(move |url| {
            if url.host_str().map(|h| h.eq_ignore_ascii_case(BRIDGE_HOST)).unwrap_or(false) {
                if should_accept_login_ok(require_saw, &nav_saw, url, nav_nonce.as_str()) {
                    fire_login_signal(&nav_signal, true);
                }
                return false;
            }
            if !is_allowed(url) {
                return false;
            }
            if update_signin_state(url, &nav_saw) {
                fire_login_signal(&nav_signal, true);
            }
            true
        })
        .build()
        .map_err(|e| format!("ERR_{}_WEBVIEW_INIT: {e}", spec.error_prefix))?;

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

pub async fn open_spotify_login_window(app: &AppHandle, raw_url: &str) -> Result<bool, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(raw_url)?;
    if source != "spotify" {
        return Err("ERR_IMPORT_SPOTIFY_PATH".to_string());
    }
    let login_start = format!(
        "https://accounts.spotify.com/en/login?continue={}",
        percent_encoding::utf8_percent_encode(parsed.as_str(), percent_encoding::NON_ALPHANUMERIC)
    );
    let target_url =
        TauriUrl::parse(&login_start).map_err(|_| "ERR_SPOTIFY_INVALID_URL".to_string())?;
    open_provider_login_window(
        app,
        LoginWindowSpec {
            window_label: "spotify-login",
            window_title: "Spotify Sign In — Down-Play",
            target_url,
            watcher_script: SPOTIFY_LOGIN_WATCHER_SCRIPT,
            error_prefix: "SPOTIFY",
            require_saw_for_bridge: true,
            allow_allowed_popups: true,
            is_allowed: is_spotify_login_allowed,
            update_signin_state: |url: &TauriUrl, saw: &AtomicBool| {
                let host_lower = url.host_str().map(|h| h.to_ascii_lowercase()).unwrap_or_default();
                if host_lower == "accounts.spotify.com" {
                    saw.store(true, Ordering::SeqCst);
                    false
                } else {
                    saw.load(Ordering::SeqCst) && host_lower == "open.spotify.com"
                }
            },
        },
    )
    .await
}

const AMAZON_LOGIN_WATCHER_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  const NONCE = "__DOWNPLAY_NONCE__";
  const timer = setInterval(() => {
    const path = (location.pathname || "").toLowerCase();
    if (!/music\.amazon\./i.test(location.hostname)) return;
    if (path.indexOf("/ap/") !== -1 || path.indexOf("/signin") !== -1 || path.indexOf("/ax/") !== -1 || path.indexOf("/profiles") !== -1) return;
    if (!/^\/(?:user-playlists|playlists|albums)\//i.test(path)) return;
    if (document.querySelector('[data-testid*="profile" i], music-profile-picker, [class*="ProfilePicker" i]')) return;
    const bodyText = (document.body && document.body.innerText) ? document.body.innerText : "";
    if (/who.?s listening|select.*profile|choose.*profile|quién está escuchando|selecciona.*perfil|elige.*perfil/i.test(bodyText)) return;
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

fn update_amazon_signin_state(url: &TauriUrl, saw: &AtomicBool) -> bool {
    let path_lower = url.path().to_ascii_lowercase();
    if is_amazon_signin_path(&path_lower) || path_lower.contains("/profiles") {
        saw.store(true, Ordering::SeqCst);
    }
    false
}

pub async fn open_amazon_login_window(app: &AppHandle, raw_url: &str) -> Result<bool, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(raw_url)?;
    if source != "amazon" {
        return Err("ERR_IMPORT_AMAZON_PATH".to_string());
    }
    let target_url =
        TauriUrl::parse(parsed.as_str()).map_err(|_| "ERR_AMAZON_INVALID_URL".to_string())?;
    open_provider_login_window(
        app,
        LoginWindowSpec {
            window_label: "amazon-login",
            window_title: "Amazon Music Sign In — Down-Play",
            target_url,
            watcher_script: AMAZON_LOGIN_WATCHER_SCRIPT,
            error_prefix: "AMAZON",
            require_saw_for_bridge: true,
            allow_allowed_popups: false,
            is_allowed: is_amazon_login_allowed,
            update_signin_state: update_amazon_signin_state,
        },
    )
    .await
}

const APPLE_LOGIN_WATCHER_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  const NONCE = "__DOWNPLAY_NONCE__";
  const startedAt = Date.now();
  let sawAuthOrEmpty = false;
  const timer = setInterval(() => {
    if (!/music\.apple\.com/i.test(location.hostname)) return;
    const path = (location.pathname || "").toLowerCase();
    if (!/\/(?:library\/)?(?:playlist|album)\//i.test(path)) return;
    const hasAuthIframe = !!document.querySelector('iframe[src*="apple.com"]');
    const hasTracks = !!document.querySelector('.songs-list-row, [data-testid="track-list-item"]');
    if (hasAuthIframe || (!hasTracks && Date.now() - startedAt >= 1500)) {
      sawAuthOrEmpty = true;
    }
    if (sawAuthOrEmpty && hasTracks && !hasAuthIframe) {
      clearInterval(timer);
      window.location.href = "https://__DOWNPLAY_BRIDGE_HOST__/login-ok?t=" + encodeURIComponent(NONCE);
    }
  }, 700);
})();
"##;

pub async fn open_apple_login_window(app: &AppHandle, raw_url: &str) -> Result<bool, String> {
    let (source, parsed) = playlist_import::validate_external_playlist_url(raw_url)?;
    if source != "apple" {
        return Err("ERR_IMPORT_APPLE_PATH".to_string());
    }
    let target_url =
        TauriUrl::parse(parsed.as_str()).map_err(|_| "ERR_APPLE_INVALID_URL".to_string())?;
    open_provider_login_window(
        app,
        LoginWindowSpec {
            window_label: "apple-login",
            window_title: "Apple Music Sign In — Down-Play",
            target_url,
            watcher_script: APPLE_LOGIN_WATCHER_SCRIPT,
            error_prefix: "APPLE",
            require_saw_for_bridge: false,
            allow_allowed_popups: true,
            is_allowed: is_apple_login_allowed,
            update_signin_state: |url: &TauriUrl, saw: &AtomicBool| {
                let host = url.host_str().map(|h| h.to_ascii_lowercase()).unwrap_or_default();
                if is_apple_auth_host(&host) || host == "authorize.music.apple.com" {
                    saw.store(true, Ordering::SeqCst);
                }
                false
            },
        },
    )
    .await
}

const SITE_LOGIN_PILL_SCRIPT: &str = r##"(function() {
  if (window.top !== window) return;
  const NONCE = "__DOWNPLAY_NONCE__";
  const BRIDGE = "https://__DOWNPLAY_BRIDGE_HOST__/done?nonce=" + encodeURIComponent(NONCE);
  function injectBtn() {
    if (document.getElementById("dp-save-cookies-btn")) return;
    if (!document.body) return;
    const btn = document.createElement("button");
    btn.id = "dp-save-cookies-btn";
    btn.type = "button";
    btn.textContent = "Save & Close";
    Object.assign(btn.style, {
      position: "fixed",
      top: "12px",
      right: "12px",
      zIndex: "2147483647",
      padding: "8px 14px",
      borderRadius: "9999px",
      border: "1px solid rgba(255,255,255,0.22)",
      background: "#f43f5e",
      color: "#ffffff",
      fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
      fontSize: "12px",
      fontWeight: "600",
      boxShadow: "0 6px 20px rgba(0,0,0,0.45)",
      cursor: "pointer"
    });
    btn.addEventListener("click", function() {
      location.href = BRIDGE;
    });
    document.body.appendChild(btn);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injectBtn, { once: true });
  } else {
    injectBtn();
  }
  setInterval(injectBtn, 1500);
})();"##;

fn is_local_or_ip_host(host: &str) -> bool {
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return true;
    }
    host.parse::<std::net::IpAddr>().is_ok()
}

fn is_site_login_url_allowed(url: &TauriUrl) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str().map(|h| h.to_ascii_lowercase()) else {
        return false;
    };
    !is_local_or_ip_host(&host)
}

fn extract_window_cookies_for_root(
    window: &WebviewWindow,
    root_domain: &str,
) -> Vec<JarCookieEntry> {
    let mut urls: Vec<String> = vec![
        format!("https://{root_domain}"),
        format!("https://www.{root_domain}"),
        format!("https://m.{root_domain}"),
    ];
    if root_domain == "youtube.com" {
        urls.push("https://music.youtube.com".to_string());
        urls.push("https://www.google.com".to_string());
        urls.push("https://accounts.google.com".to_string());
    } else if root_domain == "x.com" {
        urls.push("https://twitter.com".to_string());
    }
    if let Ok(cur) = window.url() {
        if cur.scheme() == "https" {
            urls.push(cur.to_string());
        }
    }

    let default_exp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64 + 86400 * 365)
        .unwrap_or(1_900_000_000);

    let mut out = Vec::new();
    let mut seen_urls = HashSet::new();
    let mut apex_seen: HashSet<(String, String)> = HashSet::new();
    for raw in urls {
        if !seen_urls.insert(raw.clone()) {
            continue;
        }
        let Ok(parsed) = TauriUrl::parse(&raw) else {
            continue;
        };
        let Ok(list) = window.cookies_for_url(parsed) else {
            continue;
        };
        let fallback_host = raw
            .trim_start_matches("https://")
            .split('/')
            .next()
            .unwrap_or(root_domain);
        for c in list {
            let domain_clean = c
                .domain()
                .unwrap_or(fallback_host)
                .trim()
                .trim_start_matches('.')
                .to_ascii_lowercase();
            if domain_clean.is_empty() {
                continue;
            }
            let is_apex = domain_clean == cookies::normalize_root_domain(&domain_clean);
            let name = c.name().to_string();
            let value = c.value().to_string();
            if is_apex {
                apex_seen.insert((name.clone(), value.clone()));
            } else if apex_seen.contains(&(name.clone(), value.clone())) {
                continue;
            }
            let (domain, include_subdomains) = if is_apex {
                (format!(".{domain_clean}"), true)
            } else {
                (domain_clean, false)
            };
            let expires = c
                .expires_datetime()
                .map(|dt| dt.unix_timestamp())
                .unwrap_or(default_exp);
            out.push(JarCookieEntry {
                domain,
                include_subdomains,
                path: c.path().unwrap_or("/").to_string(),
                secure: c.secure().unwrap_or(false),
                expires_epoch_sec: expires.max(0),
                name,
                value,
                http_only: c.http_only().unwrap_or(false),
            });
        }
    }
    out
}

pub async fn open_site_login_window(
    app: &AppHandle,
    raw_url: &str,
    raw_domain: &str,
) -> Result<ConnectedSitesStatus, String> {
    let target_url = TauriUrl::parse(raw_url.trim())
        .map_err(|_| "ERR_SITE_LOGIN_INVALID_URL".to_string())?;
    if !is_site_login_url_allowed(&target_url) {
        return Err("ERR_SITE_LOGIN_INVALID_URL".to_string());
    }
    let fallback_host = target_url.host_str().unwrap_or_default();
    let root_domain = cookies::normalize_root_domain(if raw_domain.trim().is_empty() {
        fallback_host
    } else {
        raw_domain
    });
    if root_domain.is_empty() {
        return Err("ERR_SITE_LOGIN_INVALID_URL".to_string());
    }

    let jar_path = cookies::site_cookies_path(app)
        .ok_or_else(|| "ERR_SITE_LOGIN_STORAGE".to_string())?;
    let label = cookies::site_label(&root_domain);
    let seq = WINDOW_SEQ.fetch_add(1, Ordering::Relaxed);
    let win_label = format!("site-login-{seq}");
    let nonce = next_nonce(seq);
    let init_script = render_bridge_script(SITE_LOGIN_PILL_SCRIPT, &nonce);

    let (tx, rx) = oneshot::channel::<()>();
    let signal: Arc<Mutex<Option<oneshot::Sender<()>>>> = Arc::new(Mutex::new(Some(tx)));
    let nav_signal = Arc::clone(&signal);
    let nav_nonce = nonce.clone();

    let window = WebviewWindowBuilder::new(app, &win_label, WebviewUrl::External(target_url))
        .title(format!("{label} Sign In — Down-Play"))
        .visible(true)
        .focused(true)
        .inner_size(980.0, 740.0)
        .user_agent(playlist_import::BROWSER_USER_AGENT)
        .initialization_script(&init_script)
        .on_new_window(|url, _| {
            if is_site_login_url_allowed(&url) {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        .on_download(|_, _| false)
        .on_navigation(move |url| {
            if url
                .host_str()
                .map(|h| h.eq_ignore_ascii_case(BRIDGE_HOST))
                .unwrap_or(false)
            {
                let valid = url
                    .query_pairs()
                    .any(|(k, v)| k == "nonce" && v == nav_nonce);
                if valid {
                    if let Ok(mut guard) = nav_signal.lock() {
                        if let Some(sender) = guard.take() {
                            let _ = sender.send(());
                        }
                    }
                }
                return false;
            }
            is_site_login_url_allowed(url)
        })
        .build()
        .map_err(|e| format!("ERR_SITE_LOGIN_WEBVIEW_INIT: {e}"))?;

    let ev_signal = Arc::clone(&signal);
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed
        ) {
            if let Ok(mut guard) = ev_signal.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(());
                }
            }
        }
    });

    let _ = tokio::time::timeout(Duration::from_secs(300), rx).await;
    let extracted = extract_window_cookies_for_root(&window, &root_domain);
    let _ = window.destroy();

    if extracted.is_empty() {
        return Ok(cookies::list_connected_sites(&jar_path));
    }
    cookies::merge_site_cookies(&jar_path, &root_domain, extracted)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_amazon_webview_payload(raw_json: &str) -> Result<ExternalPlaylist, String> {
        parse_webview_payload(raw_json, "amazon")
    }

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
        let auth = TauriUrl::parse("https://idmsa.apple.com/appleauth/auth/signin").unwrap();
        assert_eq!(classify_apple_navigation(&auth), NavAction::AuthRequired);
        assert!(is_apple_login_allowed(&auth));
        let authorize = TauriUrl::parse("https://authorize.music.apple.com/").unwrap();
        assert!(is_apple_login_allowed(&authorize));
        let evil = TauriUrl::parse("https://evil.example.com/").unwrap();
        assert_eq!(classify_apple_navigation(&evil), NavAction::Deny);
        assert!(!is_apple_login_allowed(&evil));

        let err = parse_webview_payload(
            r#"{ "domTracks": [], "apiTracks": [], "error": "AUTH_REQUIRED" }"#,
            "apple",
        )
        .unwrap_err();
        assert_eq!(err, "ERR_APPLE_AUTH_REQUIRED");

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
        assert!(!is_spotify_login_allowed(&evil));

        let google_oauth = TauriUrl::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        assert!(is_spotify_login_allowed(&google_oauth));
        assert_eq!(classify_spotify_navigation(&google_oauth), NavAction::Deny);

        let apple_oauth = TauriUrl::parse("https://appleid.apple.com/auth/authorize").unwrap();
        assert!(is_spotify_login_allowed(&apple_oauth));

        let fb_oauth = TauriUrl::parse("https://www.facebook.com/login.php").unwrap();
        assert!(is_spotify_login_allowed(&fb_oauth));

        let google_lookalike = TauriUrl::parse("https://accounts.google.com.evil.com/").unwrap();
        assert!(!is_spotify_login_allowed(&google_lookalike));

        let google_bad_tld = TauriUrl::parse("https://accounts.google.evil/").unwrap();
        assert!(!is_spotify_login_allowed(&google_bad_tld));

        let google_mx = TauriUrl::parse("https://accounts.google.com.mx/CheckCookie").unwrap();
        assert!(is_spotify_login_allowed(&google_mx));

        let google_www_mx = TauriUrl::parse("https://www.google.com.mx/").unwrap();
        assert!(is_spotify_login_allowed(&google_www_mx));

        let google_es = TauriUrl::parse("https://accounts.google.es/").unwrap();
        assert!(is_spotify_login_allowed(&google_es));

        let google_usercontent = TauriUrl::parse("https://accounts.googleusercontent.com/").unwrap();
        assert!(is_spotify_login_allowed(&google_usercontent));

        let google_http = TauriUrl::parse("http://accounts.google.com/").unwrap();
        assert!(!is_spotify_login_allowed(&google_http));

        let err = parse_webview_payload(r#"{ "domTracks": [], "apiTracks": [], "error": "AUTH_REQUIRED" }"#, "spotify").unwrap_err();
        assert_eq!(err, "ERR_SPOTIFY_AUTH_REQUIRED");

        // Equal-length apiTracks with artist must win over domTracks missing artist.
        let enriched = parse_webview_payload(
            r#"{
                "title": "Tus me gusta",
                "domTracks": [{ "title": "loser", "artist": "", "duration": "3:08" }],
                "apiTracks": [{ "title": "loser", "artist": "pami", "duration": 188 }]
            }"#,
            "spotify",
        )
        .expect("spotify payload");
        assert_eq!(enriched.tracks.len(), 1);
        assert_eq!(enriched.tracks[0].title, "loser");
        assert_eq!(enriched.tracks[0].artist, "pami");
    }

    #[test]
    fn amazon_login_state_and_bridge_guard_prevent_premature_close() {
        let saw = AtomicBool::new(false);
        let bridge_ok =
            TauriUrl::parse("https://downplay-bridge.invalid/login-ok?t=nonce123").unwrap();
        let bridge_bad =
            TauriUrl::parse("https://downplay-bridge.invalid/login-ok?t=wrong").unwrap();

        // Signed-out playlist page must not flip saw or accept /login-ok.
        let initial_playlist =
            TauriUrl::parse("https://music.amazon.com/user-playlists/123").unwrap();
        assert!(!update_amazon_signin_state(&initial_playlist, &saw));
        assert!(!saw.load(Ordering::SeqCst));
        assert!(!should_accept_login_ok(true, &saw, &bridge_ok, "nonce123"));
        // When require_saw is false (Apple Music in-page auth), /login-ok with matching nonce is accepted.
        assert!(should_accept_login_ok(false, &saw, &bridge_ok, "nonce123"));

        // Entering /ap/signin or /ax/claim marks saw = true without completing yet.
        let ap_signin = TauriUrl::parse("https://www.amazon.com/ap/signin?openid.ns=foo").unwrap();
        assert!(!update_amazon_signin_state(&ap_signin, &saw));
        assert!(saw.load(Ordering::SeqCst));

        let saw_ax = AtomicBool::new(false);
        let ax_claim = TauriUrl::parse("https://www.amazon.com/ax/claim").unwrap();
        assert!(!update_amazon_signin_state(&ax_claim, &saw_ax));
        assert!(saw_ax.load(Ordering::SeqCst));

        // Intermediate MFA/Amazon pages must not complete login.
        let ap_mfa = TauriUrl::parse("https://www.amazon.com/ap/mfa").unwrap();
        assert!(!update_amazon_signin_state(&ap_mfa, &saw));
        let www_home = TauriUrl::parse("https://www.amazon.com/").unwrap();
        assert!(!update_amazon_signin_state(&www_home, &saw));

        // Visiting /profiles also marks saw = true without closing prematurely.
        let saw_profiles = AtomicBool::new(false);
        let profiles_url = TauriUrl::parse("https://music.amazon.com/profiles").unwrap();
        assert!(!update_amazon_signin_state(&profiles_url, &saw_profiles));
        assert!(saw_profiles.load(Ordering::SeqCst));

        // Returning to music.amazon.* must NOT close on navigation alone (profile picker may appear).
        // Completion happens only when the watcher posts /login-ok with the matching nonce.
        assert!(!update_amazon_signin_state(&initial_playlist, &saw));
        assert!(should_accept_login_ok(true, &saw, &bridge_ok, "nonce123"));
        assert!(!should_accept_login_ok(true, &saw, &bridge_bad, "nonce123"));
    }
}
