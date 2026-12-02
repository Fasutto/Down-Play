# Architecture & Implementation Notes

## Overview

**Down-Play** uses a dual-runtime architecture:
- **Desktop (Tauri v2 + Rust)**: Native WebView2 UI communicating with Rust commands via [`src/services/platform.ts`](../src/services/platform.ts).
- **Web Dev / Hybrid Mode (Vite + Axum / Node middleware)**: Browser UI communicating over HTTP + SSE via [`src/services/api.ts`](../src/services/api.ts).

---

## Key Subsystems

### 1. URL Analysis & Quality Normalization
- `yt-dlp --dump-single-json` extracts stream metadata for single videos and playlists.
- Frontend quality utilities filter out audio-only/MHTML streams, normalize portrait dimensions (`min(width, height)`), and map ultrawide (`~2:1`) streams to standard YouTube tier labels using `formatNote` or width heuristics.
- Clipboard auto-paste validates incoming URLs against supported media platforms before triggering analysis.

### 2. Playlist & Download Queue Pipeline
- Playlists are analyzed as a batch and queued with optional per-playlist quality selection.
- When downloading a playlist, filenames are routed into a sanitized subfolder (`sanitizeFolderName`) inside the user's download directory.
- Download progress uses an Exponential Moving Average (EMA) speed tracker to smooth transient spikes/dips and compute per-task and aggregate queue ETA.
- Concurrency limits (including unlimited) and custom speed limits (`K`/`M` units) are enforced per task.

### 3. Local Media Streaming & Folder Integration
- **Desktop**: Uses a custom `local-media://localhost/<encoded-path>` protocol ([`src-tauri/src/media_protocol.rs`](../src-tauri/src/media_protocol.rs)) with HTTP `206 Partial Content` Range support for instant seeking.
- **Web Dev Mode**: Serves local files with HTTP Range support and exposes folder picker / `explorer.exe /select` endpoints with Windows-safe argument quoting (`windowsVerbatimArguments`).
- **Library Scanner**: Recursively scans the download folder for `.mp4`, `.mkv`, `.webm`, `.mp3`, `.m4a`, `.flac`, and `.wav`, caching extracted thumbnails via `ffmpeg`.

### 4. Integrated Media Player & Set-Based Navigation
- [`MediaModal.tsx`](../src/components/MediaModal.tsx) wraps [`CustomVideoPlayer.tsx`](../src/components/CustomVideoPlayer.tsx) (for video), `<audio>` (for local audio), and YouTube embeds.
- **Set-Based Navigation**:
  - [`src/utils/playerNavigation.ts`](../src/utils/playerNavigation.ts) provides `getWrappedIndex` and `getAdjacentTask` so `next` wraps from the last item to the first and `previous` wraps from the first to the last.
  - Controls are available via floating side arrows on `MediaModal`, `SkipBack`/`SkipForward` buttons on the `CustomVideoPlayer` control bar, `Shift+P`/`Shift+N` keyboard shortcuts, and automatic `onEnded` advance.
- **Fullscreen Preservation**:
  - `CustomVideoPlayer` stays mounted across video switches (no `key={task.filePath}` remount) so `document.fullscreenElement` remains active when advancing tracks.
  - `src` changes reset time/duration/buffer/error state while preserving `playbackRate` and `volume`.
- **Picture-in-Picture (PiP)**:
  - Closing the modal while PiP is active minimizes the modal (`isMinimizedToPip`) without unmounting `<video>`, allowing continued background playback.
- **Responsive Modal Layout**:
  - Sized at `sm:w-[80vw]` (10% side margins) with `max-h-[calc(92vh-7rem)]` on the media viewport.

### 5. Theming & Internationalization
- **Themes**: `system`, `light`, and `dark` modes backed by CSS custom properties and `prefers-color-scheme` resolution.
- **i18n**: Runtime English (`en`) and Spanish (`es`) dictionaries in [`src/i18n/translations.ts`](../src/i18n/translations.ts).

---

## Testing

Unit tests run via Node's built-in test runner (`node --test tests/*.test.ts`):
- Queue EMA speed & ETA calculations
- Set-based player navigation (`getWrappedIndex`, `getAdjacentTask`)
- Playlist detection, folder sanitization, and path joining
- Speed limit serialization/parsing
- URL validation
- Theme mode resolution & cycling
- Video quality extraction & ultrawide tier mapping
