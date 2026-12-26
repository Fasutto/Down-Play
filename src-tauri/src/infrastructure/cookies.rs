use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CookieEntry {
    pub domain: String,
    pub include_subdomains: bool,
    pub path: String,
    pub secure: bool,
    pub expires_epoch_sec: i64,
    pub name: String,
    pub value: String,
    pub http_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedSite {
    pub domain: String,
    pub label: String,
    pub cookie_count: u32,
    pub updated_at_ms: u64,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedSitesStatus {
    pub cookies_file: Option<String>,
    pub sites: Vec<ConnectedSite>,
}

const MULTI_PART_TLDS: &[&str] = &[
    "co.uk", "com.mx", "com.br", "com.au", "co.jp", "co.kr", "com.tw", "com.tr", "com.ar", "co.in",
];

const GOOGLE_COMPANION_DOMAINS: &[&str] = &[
    "google.com",
    "accounts.google.com",
    "googleapis.com",
    "gstatic.com",
];

pub fn site_cookies_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|d| d.join("cookies").join("site_cookies.txt"))
}

pub fn normalize_root_domain(raw_host: &str) -> String {
    let clean = raw_host.trim().trim_start_matches('.').to_ascii_lowercase();
    if clean.is_empty() {
        return String::new();
    }
    if clean == "youtu.be" || clean == "youtube.com" || clean.ends_with(".youtube.com") {
        return "youtube.com".to_string();
    }
    if clean == "tiktok.com"
        || clean.ends_with(".tiktok.com")
        || clean == "tiktokv.com"
        || clean.ends_with(".tiktokv.com")
    {
        return "tiktok.com".to_string();
    }
    if clean == "twitter.com"
        || clean.ends_with(".twitter.com")
        || clean == "x.com"
        || clean.ends_with(".x.com")
    {
        return "x.com".to_string();
    }
    if clean == "fb.watch" || clean == "facebook.com" || clean.ends_with(".facebook.com") {
        return "facebook.com".to_string();
    }
    if clean == "instagram.com" || clean.ends_with(".instagram.com") {
        return "instagram.com".to_string();
    }
    if clean == "reddit.com" || clean.ends_with(".reddit.com") {
        return "reddit.com".to_string();
    }
    if clean == "twitch.tv" || clean.ends_with(".twitch.tv") {
        return "twitch.tv".to_string();
    }
    if clean == "vimeo.com" || clean.ends_with(".vimeo.com") {
        return "vimeo.com".to_string();
    }
    if clean == "soundcloud.com" || clean.ends_with(".soundcloud.com") {
        return "soundcloud.com".to_string();
    }
    if clean == "bilibili.com" || clean.ends_with(".bilibili.com") {
        return "bilibili.com".to_string();
    }

    let parts: Vec<&str> = clean.split('.').filter(|p| !p.is_empty()).collect();
    if parts.len() <= 2 {
        return clean;
    }
    let last_two = format!("{}.{}", parts[parts.len() - 2], parts[parts.len() - 1]);
    if MULTI_PART_TLDS.contains(&last_two.as_str()) && parts.len() >= 3 {
        format!("{}.{}", parts[parts.len() - 3], last_two)
    } else {
        last_two
    }
}

pub fn site_label(root_domain: &str) -> String {
    let norm = normalize_root_domain(root_domain);
    match norm.as_str() {
        "youtube.com" => "YouTube".to_string(),
        "tiktok.com" => "TikTok".to_string(),
        "instagram.com" => "Instagram".to_string(),
        "x.com" => "X".to_string(),
        "facebook.com" => "Facebook".to_string(),
        "reddit.com" => "Reddit".to_string(),
        "twitch.tv" => "Twitch".to_string(),
        "vimeo.com" => "Vimeo".to_string(),
        "soundcloud.com" => "SoundCloud".to_string(),
        "bilibili.com" => "Bilibili".to_string(),
        _ => {
            let base = norm.split('.').next().unwrap_or(&norm);
            let mut chars = base.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => norm,
            }
        }
    }
}

pub fn parse_netscape_cookies(content: &str) -> Vec<CookieEntry> {
    let mut out = Vec::new();
    for raw_line in content.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let http_only = line.starts_with("#HttpOnly_");
        if line.starts_with('#') && !http_only {
            continue;
        }
        let body = if http_only {
            &line["#HttpOnly_".len()..]
        } else {
            line
        };
        let parts: Vec<&str> = body.split('\t').collect();
        if parts.len() < 7 {
            continue;
        }
        let raw_domain = parts[0].trim();
        let name = parts[5].trim();
        if raw_domain.is_empty() || name.is_empty() {
            continue;
        }
        let is_broken_sub = raw_domain.starts_with(".www.") || raw_domain.starts_with(".m.");
        let raw_include_sub = parts[1].trim().eq_ignore_ascii_case("TRUE");
        let clean_dom = raw_domain.trim_start_matches('.').to_ascii_lowercase();
        let is_broken_apex = !raw_domain.starts_with('.')
            && !raw_include_sub
            && !clean_dom.is_empty()
            && clean_dom == normalize_root_domain(&clean_dom);
        let (domain, include_subdomains) = if is_broken_sub {
            (raw_domain[1..].to_string(), false)
        } else if is_broken_apex {
            (format!(".{clean_dom}"), true)
        } else {
            (raw_domain.to_string(), raw_include_sub)
        };
        out.push(CookieEntry {
            domain,
            include_subdomains,
            path: {
                let p = parts[2].trim();
                if p.is_empty() { "/".to_string() } else { p.to_string() }
            },
            secure: parts[3].trim().eq_ignore_ascii_case("TRUE"),
            expires_epoch_sec: parts[4].trim().parse::<i64>().unwrap_or(0),
            name: name.to_string(),
            value: parts[6].to_string(),
            http_only,
        });
    }
    out
}

pub fn needs_cookie_jar_heal(content: &str) -> bool {
    for raw_line in content.lines() {
        let line = raw_line.trim_end_matches('\r');
        let body = line.strip_prefix("#HttpOnly_").unwrap_or(line);
        if body.is_empty() || body.starts_with('#') {
            continue;
        }
        let mut parts = body.split('\t');
        let Some(raw_domain) = parts.next().map(str::trim) else {
            continue;
        };
        let Some(sub_flag) = parts.next().map(str::trim) else {
            continue;
        };
        if raw_domain.starts_with(".www.") || raw_domain.starts_with(".m.") {
            return true;
        }
        if !raw_domain.starts_with('.') && !sub_flag.eq_ignore_ascii_case("TRUE") {
            let clean = raw_domain.to_ascii_lowercase();
            if !clean.is_empty() && clean == normalize_root_domain(&clean) {
                return true;
            }
        }
    }
    false
}

pub fn format_netscape_cookies(entries: &[CookieEntry]) -> String {
    let mut out = String::from("# Netscape HTTP Cookie File\n# Generated by Down-Play\n\n");
    let mut deduped: Vec<CookieEntry> = Vec::new();
    let mut index_by_key: HashMap<(String, String, String), usize> = HashMap::new();

    for entry in entries {
        if entry.name.trim().is_empty() || entry.domain.trim().is_empty() {
            continue;
        }
        let key = (
            entry.domain.clone(),
            entry.path.clone(),
            entry.name.clone(),
        );
        if let Some(&idx) = index_by_key.get(&key) {
            deduped[idx] = entry.clone();
        } else {
            index_by_key.insert(key, deduped.len());
            deduped.push(entry.clone());
        }
    }

    for entry in deduped {
        let prefix = if entry.http_only { "#HttpOnly_" } else { "" };
        let flag = if entry.include_subdomains { "TRUE" } else { "FALSE" };
        let secure = if entry.secure { "TRUE" } else { "FALSE" };
        let path = if entry.path.trim().is_empty() { "/" } else { entry.path.trim() };
        let name = entry.name.replace(['\t', '\r', '\n'], "");
        let value = entry.value.replace(['\r', '\n'], "");
        out.push_str(&format!(
            "{prefix}{}\t{flag}\t{path}\t{secure}\t{}\t{name}\t{value}\n",
            entry.domain,
            entry.expires_epoch_sec.max(0)
        ));
    }
    out
}

fn matches_site_group(entry_domain: &str, target_root: &str) -> bool {
    let entry_root = normalize_root_domain(entry_domain);
    if entry_root == target_root {
        return true;
    }
    target_root == "youtube.com" && GOOGLE_COMPANION_DOMAINS.contains(&entry_root.as_str())
}

fn file_modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(|| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0)
        })
}

pub fn list_connected_sites(path: &Path) -> ConnectedSitesStatus {
    list_connected_sites_with_source(path, "app")
}

pub fn list_connected_sites_with_source(path: &Path, source: &str) -> ConnectedSitesStatus {
    let Ok(content) = std::fs::read_to_string(path) else {
        return ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        };
    };
    let entries = parse_netscape_cookies(&content);
    if entries.is_empty() {
        return ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        };
    }

    let has_youtube = entries
        .iter()
        .any(|e| normalize_root_domain(&e.domain) == "youtube.com");
    let mut order: Vec<String> = Vec::new();
    let mut counts: HashMap<String, u32> = HashMap::new();

    for entry in &entries {
        let clean_host = entry.domain.trim_start_matches('.').to_ascii_lowercase();
        let root = normalize_root_domain(&clean_host);
        if root.is_empty() {
            continue;
        }
        if GOOGLE_COMPANION_DOMAINS.contains(&root.as_str()) || clean_host == "accounts.google.com" {
            if has_youtube {
                let c = counts.entry("youtube.com".to_string()).or_insert(0);
                if *c == 0 {
                    order.push("youtube.com".to_string());
                }
                *c += 1;
            }
            continue;
        }
        let c = counts.entry(root.clone()).or_insert(0);
        if *c == 0 {
            order.push(root);
        }
        *c += 1;
    }

    let updated_at_ms = file_modified_ms(path);
    let source_owned = source.to_string();
    let sites = order
        .into_iter()
        .map(|domain| ConnectedSite {
            label: site_label(&domain),
            cookie_count: counts.get(&domain).copied().unwrap_or(0),
            updated_at_ms,
            domain,
            source: source_owned.clone(),
            source_label: None,
        })
        .collect();

    ConnectedSitesStatus {
        cookies_file: Some(path.to_string_lossy().to_string()),
        sites,
    }
}

pub fn merge_site_cookies(
    path: &Path,
    root_domain: &str,
    incoming: Vec<CookieEntry>,
) -> Result<ConnectedSitesStatus, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create cookies directory: {e}"))?;
    }
    let target_root = normalize_root_domain(root_domain);
    let existing = std::fs::read_to_string(path)
        .map(|raw| parse_netscape_cookies(&raw))
        .unwrap_or_default();

    let mut merged: Vec<CookieEntry> = existing
        .into_iter()
        .filter(|e| !matches_site_group(&e.domain, &target_root))
        .collect();
    merged.extend(incoming);

    if merged.is_empty() {
        let _ = std::fs::remove_file(path);
        return Ok(ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        });
    }

    std::fs::write(path, format_netscape_cookies(&merged))
        .map_err(|e| format!("Failed to write cookies file: {e}"))?;
    Ok(list_connected_sites(path))
}

pub fn remove_site_cookies(path: &Path, root_domain: &str) -> Result<ConnectedSitesStatus, String> {
    if !path.is_file() {
        return Ok(ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        });
    }
    let target_root = normalize_root_domain(root_domain);
    let existing = std::fs::read_to_string(path)
        .map(|raw| parse_netscape_cookies(&raw))
        .unwrap_or_default();

    let remaining: Vec<CookieEntry> = existing
        .into_iter()
        .filter(|e| !matches_site_group(&e.domain, &target_root))
        .collect();

    if remaining.is_empty() {
        let _ = std::fs::remove_file(path);
        return Ok(ConnectedSitesStatus {
            cookies_file: None,
            sites: Vec::new(),
        });
    }

    std::fs::write(path, format_netscape_cookies(&remaining))
        .map_err(|e| format!("Failed to update cookies file: {e}"))?;
    Ok(list_connected_sites(path))
}

fn auth_cookie_names_for_domain(root_domain: &str) -> Option<&'static [&'static str]> {
    match root_domain {
        "youtube.com" => Some(&["SAPISID", "__Secure-3PSID", "__Secure-1PSID", "LOGIN_INFO"]),
        "tiktok.com" => Some(&["sessionid", "sessionid_ss", "sid_tt", "uid_tt"]),
        "instagram.com" => Some(&["sessionid", "ds_user_id"]),
        "x.com" => Some(&["auth_token", "twid"]),
        "facebook.com" => Some(&["c_user", "xs"]),
        "reddit.com" => Some(&["reddit_session", "token_v2"]),
        "twitch.tv" => Some(&["auth-token", "twilight-user"]),
        "vimeo.com" => Some(&["vimeo", "is_logged_in"]),
        "soundcloud.com" => Some(&["oauth_token"]),
        "bilibili.com" => Some(&["SESSDATA"]),
        _ => None,
    }
}

pub fn list_authenticated_browser_sites(content: &str, browser_label: &str) -> Vec<ConnectedSite> {
    let entries = parse_netscape_cookies(content);
    if entries.is_empty() {
        return Vec::new();
    }

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let mut order: Vec<String> = Vec::new();
    let mut counts: HashMap<String, u32> = HashMap::new();
    let mut authed: HashMap<String, bool> = HashMap::new();

    for entry in &entries {
        if entry.value.trim().is_empty() {
            continue;
        }
        let root = normalize_root_domain(&entry.domain);
        let Some(auth_names) = auth_cookie_names_for_domain(&root) else {
            continue;
        };
        let c = counts.entry(root.clone()).or_insert(0);
        if *c == 0 {
            order.push(root.clone());
        }
        *c += 1;
        if auth_names.iter().any(|&name| entry.name == name) {
            authed.insert(root, true);
        }
    }

    order
        .into_iter()
        .filter(|domain| authed.get(domain).copied().unwrap_or(false))
        .map(|domain| ConnectedSite {
            label: site_label(&domain),
            cookie_count: counts.get(&domain).copied().unwrap_or(0),
            updated_at_ms: now_ms,
            domain,
            source: "browser".to_string(),
            source_label: Some(browser_label.to_string()),
        })
        .collect()
}

pub fn site_jar_has_domain(path: &Path, url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url.trim()) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let target_root = normalize_root_domain(host);
    if target_root.is_empty() {
        return false;
    }
    list_connected_sites(path)
        .sites
        .iter()
        .any(|s| s.domain == target_root)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_cookie(domain: &str, name: &str, val: &str) -> CookieEntry {
        CookieEntry {
            domain: domain.to_string(),
            include_subdomains: true,
            path: "/".to_string(),
            secure: true,
            expires_epoch_sec: 1_900_000_000,
            name: name.to_string(),
            value: val.to_string(),
            http_only: true,
        }
    }

    #[test]
    fn merge_and_remove_preserve_other_sites() {
        let tmp = std::env::temp_dir().join(format!(
            "downplay_cookie_jar_test_{}.txt",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&tmp);

        let st1 = merge_site_cookies(
            &tmp,
            "tiktok.com",
            vec![sample_cookie(".tiktok.com", "sessionid", "tk1")],
        )
        .expect("merge tiktok");
        assert_eq!(st1.sites.len(), 1);
        assert_eq!(st1.sites[0].domain, "tiktok.com");
        assert_eq!(st1.sites[0].label, "TikTok");

        let st2 = merge_site_cookies(
            &tmp,
            "youtube.com",
            vec![
                sample_cookie(".youtube.com", "SAPISID", "yt1"),
                sample_cookie(".google.com", "SID", "g1"),
            ],
        )
        .expect("merge youtube");
        assert_eq!(st2.sites.len(), 2);
        assert!(site_jar_has_domain(&tmp, "https://www.tiktok.com/@a/video/1"));
        assert!(site_jar_has_domain(&tmp, "https://youtu.be/eHHQaoEW30Q"));
        assert!(!site_jar_has_domain(&tmp, "https://www.instagram.com/p/1"));

        let st3 = remove_site_cookies(&tmp, "tiktok.com").expect("remove tiktok");
        assert_eq!(st3.sites.len(), 1);
        assert_eq!(st3.sites[0].domain, "youtube.com");

        let st4 = remove_site_cookies(&tmp, "youtube.com").expect("remove youtube");
        assert!(st4.sites.is_empty());
        assert!(!tmp.exists());
    }

    #[test]
    fn list_authenticated_browser_sites_detects_logged_in_media_sites_only() {
        let content = "\
# Netscape HTTP Cookie File
.youtube.com\tTRUE\t/\tTRUE\t1900000000\tVISITOR_INFO1_LIVE\tv1
.youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tauth_yt
.tiktok.com\tTRUE\t/\tTRUE\t1900000000\tttwid\tguest_tk
.instagram.com\tTRUE\t/\tTRUE\t1900000000\tsessionid\tauth_ig
.example.com\tTRUE\t/\tTRUE\t1900000000\tsessionid\tignored
";
        let sites = list_authenticated_browser_sites(content, "Firefox");
        assert_eq!(sites.len(), 2);
        assert_eq!(sites[0].domain, "youtube.com");
        assert_eq!(sites[0].label, "YouTube");
        assert_eq!(sites[0].source, "browser");
        assert_eq!(sites[0].source_label.as_deref(), Some("Firefox"));
        assert_eq!(sites[1].domain, "instagram.com");
        assert_eq!(sites[1].label, "Instagram");
    }

    #[test]
    fn parse_netscape_cookies_heals_host_only_apex_domains() {
        let content = "\
# Netscape HTTP Cookie File
tiktok.com\tFALSE\t/\tTRUE\t1900000000\tsessionid\tabc
www.tiktok.com\tFALSE\t/\tTRUE\t1900000000\t_waftokenid\txyz
.www.tiktok.com\tTRUE\t/\tTRUE\t1900000000\ttheme\tdark
";
        assert!(needs_cookie_jar_heal(content));
        let parsed = parse_netscape_cookies(content);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].domain, ".tiktok.com");
        assert!(parsed[0].include_subdomains);
        assert_eq!(parsed[1].domain, "www.tiktok.com");
        assert!(!parsed[1].include_subdomains);
        assert_eq!(parsed[2].domain, "www.tiktok.com");
        assert!(!parsed[2].include_subdomains);

        let healed = format_netscape_cookies(&parsed);
        assert!(!needs_cookie_jar_heal(&healed));
    }
}
