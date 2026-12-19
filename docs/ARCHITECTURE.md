# Architecture & Implementation Notes

## Overview

**Down-Play** uses a **Feature-Sliced Clean Architecture** on the frontend (`src/app`, `src/shared`, `src/infrastructure`, `src/features`) and a **Layered Architecture** on the Rust backend (`src-tauri/src/{application,infrastructure,delivery}`), unified behind a dual-runtime platform adapter ([`src/infrastructure/platform/platform.ts`](../src/infrastructure/platform/platform.ts), `PlatformService`):
- **Desktop (Tauri v2 + Rust)**: Native WebView2 UI communicating with Rust commands in [`src-tauri/src/delivery/tauri.rs`](../src-tauri/src/delivery/tauri.rs) via Tauri `invoke` and event listeners (`download-progress`, `engine-status-updated`, `import-match-progress`).
- **Web Dev / Hybrid Mode (Vite + Axum / Node middleware)**: Browser UI communicating over HTTP + SSE via [`server/devApiMiddleware.ts`](../server/devApiMiddleware.ts) or the optional Axum server ([`src-tauri/src/bin/server.rs`](../src-tauri/src/bin/server.rs)).

---

## Key Subsystems

### 1. URL Analysis & Quality Normalization (`features/analyzer`)
- `yt-dlp --dump-single-json` extracts stream metadata for single videos, playlists, and batch URL inputs ([`src-tauri/src/application/downloader.rs`](../src-tauri/src/application/downloader.rs)).
- Frontend domain utilities ([`src/features/analyzer/domain/videoQuality.ts`](../src/features/analyzer/domain/videoQuality.ts)) filter audio-only/MHTML streams, normalize portrait dimensions (`min(width, height)`), and map ultrawide (`~2:1`) streams to standard YouTube tier labels using `formatNote` or width heuristics.
- Clipboard auto-paste validates incoming URLs against supported media platforms ([`src/features/analyzer/domain/supportedPlatforms.ts`](../src/features/analyzer/domain/supportedPlatforms.ts)) before triggering analysis.

### 2. Playlist & Download Queue Pipeline (`features/queue`)
- Playlists are analyzed as a batch and queued with optional per-playlist quality, codec (`VP9` default, `H.264`, `AV1`), clip trimming (`--download-sections`, bypassing `--sponsorblock-remove` when trimmed), and cookie settings.
- Playlist downloads route filenames into sanitized subfolders ([`src/features/analyzer/domain/playlist.ts`](../src/features/analyzer/domain/playlist.ts)) inside the user's download directory.
- **Pause, Resume & Priority Reordering**: `pause_download` preserves `.part` / `.ytdl` files for `--continue` resumption; waiting tasks can be reordered (**Move to top / up / down**) via [`src/features/queue/domain/queueOrder.ts`](../src/features/queue/domain/queueOrder.ts).
- **Progress, Retries & Caching**: EMA speed tracking ([`src/features/queue/domain/downloadEma.ts`](../src/features/queue/domain/downloadEma.ts)) smooths transient spikes for per-task and aggregate ETA; locked browser cookie DBs trigger clean cookie-less fallback retries; `OnceLock` caches avoid repeated `yt-dlp`/`node` binary probing, and `engine-status-updated` events replace periodic polling.

### 3. External Playlist Import & WebView2 Zero-IPC Bridge (`features/playlist-import`)
- **HTTP & File Importers** ([`src-tauri/src/application/playlist_import.rs`](../src-tauri/src/application/playlist_import.rs)):
  - Fetches public **Spotify**, **Amazon Music** (including regional domains), **Apple Music**, and **Deezer** playlists/albums through `ssrf_safe_client` (explicit host allowlists, redirect blocking, cached `OnceLock` client).
  - Parses local **CSV**, **M3U/M3U8**, and **TXT** tracklists.
- **Format-Aware YouTube Music Matcher**:
  - Uses `PreparedTrackQuery` and bounded concurrency to match tracks against YouTube Music (Innertube) / YouTube search, returning up to 5 ranked `alternatives` per track and detecting duplicates already in the local library ([`src/features/playlist-import/domain/importDuplicates.ts`](../src/features/playlist-import/domain/importDuplicates.ts)).
- **WebView2 Scraper & Login Windows** ([`src-tauri/src/infrastructure/webview/mod.rs`](../src-tauri/src/infrastructure/webview/mod.rs) & [`src-tauri/src/infrastructure/webview/scrapers/`](../src-tauri/src/infrastructure/webview/scrapers/)):
  - Loads **Amazon Music**, **Apple Music**, and **Spotify** in isolated zero-IPC WebView2 windows using injected scripts (`bridge_prelude.js`, `amazon.js`, `apple.js`, `spotify.js`).
  - Posts extracted tracks back to an ephemeral localhost bridge authenticated with a per-run random nonce, enforces provider navigation allowlists, supports interactive sign-in for private playlists (including third-party OAuth for Spotify and profile-picker waiting for Amazon Music), and exposes `clear_webview_logins` in Settings.

### 4. Local Media Streaming, Metadata & Library (`features/library`)
- **Desktop Protocol** ([`src-tauri/src/infrastructure/media_protocol.rs`](../src-tauri/src/infrastructure/media_protocol.rs)): Serves `local-media://localhost/<encoded-path>` with canonicalized root confinement, `ALLOWED_ORIGINS` checks, and async `tokio::fs` HTTP `206 Partial Content` Range streaming.
- **Library Scanner & Safe Deletion**: Recursively scans `.mp4`, `.mkv`, `.webm`, `.mp3`, `.m4a`, `.flac`, and `.wav` with non-blocking cached thumbnail resolution and background `library-thumbs-ready` streaming, in-memory ID3 artist caching, $O(1)$ sibling cover art lookup, `.downplay-order.json` manifest ordering, sorting ([`src/features/library/domain/librarySort.ts`](../src/features/library/domain/librarySort.ts)), custom playlists ([`src/infrastructure/storage/customPlaylists.ts`](../src/infrastructure/storage/customPlaylists.ts)), and safe Recycle Bin deletion via the `trash` crate in `spawn_blocking`.

### 5. Unified Media Player, Synced Lyrics & Subtitles (`features/player`)
- **Shared Playback Surface**: [`MediaModal.tsx`](../src/features/player/ui/MediaModal.tsx), [`CustomVideoPlayer.tsx`](../src/features/player/ui/CustomVideoPlayer.tsx), and the docked [`AudioPlayerBar.tsx`](../src/features/player/ui/AudioPlayerBar.tsx) coordinate video, audio, and on-demand Picture-in-Picture (PiP) generation, persisting playback progress in an in-memory cached store ([`src/infrastructure/storage/playbackProgress.ts`](../src/infrastructure/storage/playbackProgress.ts)).
- **Queue Navigation & Media Keys**: [`src/features/player/domain/playerNavigation.ts`](../src/features/player/domain/playerNavigation.ts) supports wrap-around next/previous, shuffle/repeat modes, fullscreen preservation across track switches, and global `MediaTrackPrevious` / `MediaTrackNext` shortcuts via `tauri-plugin-global-shortcut`.
- **Synced Lyrics** ([`src-tauri/src/application/lyrics.rs`](../src-tauri/src/application/lyrics.rs), [`useSyncedLyrics.ts`](../src/features/player/hooks/useSyncedLyrics.ts), [`LyricsStage.tsx`](../src/features/player/ui/LyricsStage.tsx)): Resolves embedded LRC/SYLT/USLT tags, sidecar `.lrc` files, and LRCLIB API candidates with per-track `±0.5s` offset persistence ([`src/infrastructure/storage/lyricsOffset.ts`](../src/infrastructure/storage/lyricsOffset.ts)) and manual candidate search.
- **Subtitles** ([`SubtitlePicker.tsx`](../src/features/analyzer/ui/SubtitlePicker.tsx), [`SubtitleOverlay.tsx`](../src/features/player/ui/SubtitleOverlay.tsx)): Extracts embedded subtitle tracks (via `spawn_blocking`) and renders sidecar/embedded VTT/SRT cues with customizable styling ([`src/features/player/domain/subtitleStyle.ts`](../src/features/player/domain/subtitleStyle.ts)).

### 6. Signed Auto-Updater, Versioning, Theming & i18n (`features/settings` & `shared`)
- **Auto-Updater**: `tauri-plugin-updater` + `tauri-plugin-process` check GitHub Releases `latest.json` from [`AboutView.tsx`](../src/features/settings/ui/AboutView.tsx).
- **Automated Versioning**: [`scripts/bump-version.mjs`](../scripts/bump-version.mjs) (`pnpm version:bump`) keeps `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and `src-tauri/Cargo.lock` synchronized; UI reads `package.json` via [`src/shared/lib/appVersion.ts`](../src/shared/lib/appVersion.ts) and Rust uses `env!("CARGO_PKG_VERSION")`.
- **Theming, Zoom & i18n**: 8 themes (`system`, `light`, `icecream`, `dark`, `oled`, `midnight`, `forest`, `amethyst`) via CSS custom properties, persistent WebView UI zoom ([`src/shared/lib/uiZoom.ts`](../src/shared/lib/uiZoom.ts)), and 9 languages (`es`, `en`, `zh`, `hi`, `ar`, `fr`, `pt`, `ko`, `ja`) across [`src/shared/i18n/translations.ts`](../src/shared/i18n/translations.ts) and `src/shared/i18n/locales/`.

---

## Testing

- **Frontend / Domain (`node --test tests/*.test.ts`)**: 69 tests across 21 test files covering EMA speed/ETA, player navigation, playlist sanitization, speed limits, URL validation, themes, UI zoom, video quality, batch URLs, clip time ranges, LRC parsing & offsets, library sorting, queue ordering, duplicate detection, custom playlists, subtitle styles, and playback progress.
- **Rust Backend (`cargo test --manifest-path src-tauri/Cargo.toml`)**: 45 unit tests covering HTTP Range parsing, SSRF URL/host validation, playlist CSV/M3U/TXT/Deezer parsers, YouTube Music track scoring, WebView login/navigation guards, subtitle/lyrics parsing, and `yt-dlp` progress/error parsing.
