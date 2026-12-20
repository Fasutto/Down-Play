# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.10.x` | Yes |
| `< 1.10.0` | No (please upgrade via the in-app updater or latest release) |

---

## Security Architecture & Trust Boundaries

**Down-Play** processes untrusted external URLs, local media paths, and third-party web pages using explicit isolation boundaries:

1. **SSRF & Outbound Network Allowlists** ([`src-tauri/src/application/playlist_import.rs`](./src-tauri/src/application/playlist_import.rs)):
   - External playlist fetching uses `ssrf_safe_client` with HTTP redirects disabled (`redirect::Policy::none()`) and explicit host allowlists for supported providers (Spotify, Amazon Music, Apple Music, Deezer) and LRCLIB/YouTube Music endpoints.
2. **Local Media Protocol Confinement** ([`src-tauri/src/infrastructure/media_protocol.rs`](./src-tauri/src/infrastructure/media_protocol.rs)):
   - Custom `local-media://` requests canonicalize target file paths and enforce confinement to registered download/library roots alongside `ALLOWED_ORIGINS` validation.
3. **WebView2 Zero-IPC Nonce Bridge** ([`src-tauri/src/infrastructure/webview/mod.rs`](./src-tauri/src/infrastructure/webview/mod.rs)):
   - Playlist scraping and sign-in windows for Amazon Music, Apple Music, and Spotify run in isolated WebView2 windows with no Tauri IPC access (`with_initialization_script` only, no `window.__TAURI__` bridge).
   - Navigation is restricted to provider-specific allowlists, and scraped track payloads are posted to an ephemeral localhost HTTP listener authenticated with a per-run random nonce.
   - Stored WebView2 cookies/sessions can be cleared at any time from **Settings -> Clear logins** (`clear_webview_logins`).
4. **Safe Deletion & Subprocess Execution** ([`src-tauri/src/application/downloader.rs`](./src-tauri/src/application/downloader.rs)):
   - Library deletions move files to the OS Recycle Bin via the `trash` crate rather than permanently unlinking files.
   - `yt-dlp`, `ffmpeg`, and `ffprobe` are executed directly with `Command` argument arrays (no shell interpolation).

---

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not open a public GitHub issue** with exploit details.

Instead, report it privately via **GitHub Security Advisories** on the repository (or contact the repository maintainer directly) and include:
- A clear description of the vulnerability and affected component/file
- Reproduction steps or proof-of-concept
- Affected Down-Play version (e.g., `v1.10.0`) and OS details
