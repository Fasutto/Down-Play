# Architecture & Implementation Notes

## Overview

**Down-Play** uses a dual-runtime architecture unified behind [`src/services/platform.ts`](../src/services/platform.ts) (`PlatformService`):
- **Desktop (Tauri v2 + Rust)**: Native WebView2 UI communicating with Rust commands via Tauri `invoke` and event listeners (`download-progress`, `engine-status-updated`, `playlist-match-progress`).
- **Web Dev / Hybrid Mode (Vite + Axum / Node middleware)**: Browser UI communicating over HTTP + SSE via [`server/devApiMiddleware.ts`](../server/devApiMiddleware.ts) or the optional Axum server ([`src-tauri/src/bin/server.rs`](../src-tauri/src/bin/server.rs)).

---

## Key Subsystems

### 1. URL Analysis & Quality Normalization
- `yt-dlp --dump-single-json` extracts stream metadata for single videos, playlists, and batch URL inputs ([`src-tauri/src/downloader.rs`](../src-tauri/src/downloader.rs)).
- Frontend quality utilities ([`src/utils/videoQuality.ts`](../src/utils/videoQuality.ts)) filter audio-only/MHTML streams, normalize portrait dimensions (`min(width, height)`), and map ultrawide (`~2:1`) streams to standard YouTube tier labels using `formatNote` or width heuristics.
- Clipboard auto-paste validates incoming URLs against supported media platforms ([`src/utils/supportedPlatforms.ts`](../src/utils/supportedPlatforms.ts)) before triggering analysis.

### 2. Playlist & Download Queue Pipeline
- Playlists are analyzed as a batch and queued with optional per-playlist quality, codec (`VP9` default, `H.264`, `AV1`), clip trimming (`--download-sections`, bypassing `--sponsorblock-remove` when trimmed), and cookie settings.
- Playlist downloads route filenames into sanitized subfolders ([`src/utils/playlist.ts`](../src/utils/playlist.ts)) inside the user's download directory.
- **Pause, Resume & Priority Reordering**: `pause_download` preserves `.part` / `.ytdl` files for `--continue` resumption; waiting tasks can be reordered (**Move to top / up / down**) via [`src/utils/queueOrder.ts`](../src/utils/queueOrder.ts).
- **Progress, Retries & Caching**: EMA speed tracking ([`src/utils/downloadEma.ts`](../src/utils/downloadEma.ts)) smooths transient spikes for per-task and aggregate ETA; locked browser cookie DBs trigger clean cookie-less fallback retries; `OnceLock` caches avoid repeated `yt-dlp`/`node` binary probing, and `engine-status-updated` events replace periodic polling.

### 3. External Playlist Import & WebView2 Zero-IPC Bridge
- **HTTP & File Importers** ([`src-tauri/src/playlist_import.rs`](../src-tauri/src/playlist_import.rs)):
  - Fetches public **Spotify**, **Amazon Music** (including regional domains), **Apple Music**, and **Deezer** playlists/albums through `ssrf_safe_client` (explicit host allowlists, redirect blocking, cached `OnceLock` client).
  - Parses local **CSV**, **M3U/M3U8**, and **TXT** tracklists.
- **Format-Aware YouTube Music Matcher**:
  - Uses `PreparedTrackQuery` and bounded concurrency to match tracks against YouTube Music (Innertube) / YouTube search, returning up to 5 ranked `alternatives` per track and detecting duplicates already in the local library ([`src/utils/importDuplicates.ts`](../src/utils/importDuplicates.ts)).
- **WebView2 Scraper & Login Windows** ([`src-tauri/src/webview_import.rs`](../src-tauri/src/webview_import.rs) & [`src-tauri/src/scrapers/`](../src-tauri/src/scrapers/)):
  - Loads **Amazon Music**, **Apple Music**, and **Spotify** in isolated zero-IPC WebView2 windows using injected scripts (`bridge_prelude.js`, `amazon.js`, `apple.js`, `spotify.js`).
  - Posts extracted tracks back to an ephemeral localhost HTTP listener authenticated with a per-run random nonce, enforces provider navigation allowlists, supports interactive sign-in for private playlists, and exposes `clear_webview_logins` in Settings.

### 4. Local Media Streaming, Metadata & Library
- **Desktop Protocol** ([`src-tauri/src/media_protocol.rs`](../src-tauri/src/media_protocol.rs)): Serves `local-media://localhost/<encoded-path>` with canonicalized root confinement, `ALLOWED_ORIGINS` checks, and async `tokio::fs` HTTP `206 Partial Content` Range streaming.
- **Library Scanner & Safe Deletion**: Recursively scans `.mp4`, `.mkv`, `.webm`, `.mp3`, `.m4a`, `.flac`, and `.wav` with single-pass embedded FFmpeg metadata reading, $O(1)$ sibling cover art lookup, sorting ([`src/utils/librarySort.ts`](../src/utils/librarySort.ts)), custom playlists ([`src/utils/customPlaylists.ts`](../src/utils/customPlaylists.ts)), and safe Recycle Bin deletion via the `trash` crate in `spawn_blocking`.

### 5. Unified Media Player, Synced Lyrics & Subtitles
- **Shared Playback Surface**: [`MediaModal.tsx`](../src/components/MediaModal.tsx), [`CustomVideoPlayer.tsx`](../src/components/CustomVideoPlayer.tsx), and the docked [`AudioPlayerBar.tsx`](../src/components/AudioPlayerBar.tsx) coordinate video, audio, and on-demand Picture-in-Picture (PiP) MP4 generation, persisting playback progress in an in-memory cached store ([`src/utils/playbackProgress.ts`](../src/utils/playbackProgress.ts)).
- **Queue Navigation & Media Keys**: [`src/utils/playerNavigation.ts`](../src/utils/playerNavigation.ts) supports wrap-around next/previous, shuffle/repeat modes, fullscreen preservation across track switches, and global `MediaTrackPrevious` / `MediaTrackNext` shortcuts via `tauri-plugin-global-shortcut`.
- **Synced Lyrics** ([`src-tauri/src/lyrics.rs`](../src-tauri/src/lyrics.rs), [`useSyncedLyrics.ts`](../src/hooks/useSyncedLyrics.ts), [`LyricsStage.tsx`](../src/components/LyricsStage.tsx)): Resolves embedded LRC/SYLT/USLT tags, sidecar `.lrc` files, and LRCLIB API candidates with per-track `±0.5s` offset persistence ([`src/utils/lyricsOffset.ts`](../src/utils/lyricsOffset.ts)) and manual candidate search.
- **Subtitles** ([`SubtitlePicker.tsx`](../src/components/SubtitlePicker.tsx), [`SubtitleOverlay.tsx`](../src/components/player/SubtitleOverlay.tsx)): Extracts embedded subtitle tracks (via `spawn_blocking`) and renders sidecar/embedded VTT/SRT cues with customizable styling ([`src/utils/subtitleStyle.ts`](../src/utils/subtitleStyle.ts)).

### 6. Signed Auto-Updater, Versioning, Theming & i18n
- **Auto-Updater**: `tauri-plugin-updater` + `tauri-plugin-process` check GitHub Releases `latest.json` from [`AboutView.tsx`](../src/components/AboutView.tsx).
- **Automated Versioning**: [`scripts/bump-version.mjs`](../scripts/bump-version.mjs) (`pnpm version:bump`) keeps `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` synchronized; UI reads `package.json` via [`src/utils/appVersion.ts`](../src/utils/appVersion.ts) and Rust uses `env!("CARGO_PKG_VERSION")`.
- **Theming & i18n**: `system`, `light`, and `dark` themes via CSS custom properties, plus runtime English (`en`) and Spanish (`es`) dictionaries in [`src/i18n/translations.ts`](../src/i18n/translations.ts).

---

## Testing

- **Frontend / Utilities (`node --test tests/*.test.ts`)**: 65 tests across 20 test files covering EMA speed/ETA, player navigation, playlist sanitization, speed limits, URL validation, themes, video quality, batch URLs, clip time ranges, LRC parsing & offsets, library sorting, queue ordering, duplicate detection, custom playlists, subtitle styles, and playback progress.
- **Rust Backend (`cargo test --manifest-path src-tauri/Cargo.toml`)**: 44 unit tests covering HTTP Range parsing, SSRF URL/host validation, playlist CSV/M3U/TXT/Deezer parsers, YouTube Music track scoring, subtitle/lyrics parsing, and `yt-dlp` progress/error parsing.
