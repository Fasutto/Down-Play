# Down-Play

**Down-Play** is a modern, lightweight desktop application for downloading, importing, organizing, and playing video and audio from YouTube and hundreds of supported platforms. It is built with **React + TypeScript** on the frontend and **Rust + Tauri v2** on the native backend.

For detailed technical notes, release procedures, and security boundaries, see:
- [Architecture & Implementation Notes](./docs/ARCHITECTURE.md)
- [Changelog](./docs/CHANGELOG.md)
- [Releasing Guide](./docs/RELEASING.md)
- [Security Policy](./SECURITY.md)

---

## 1. Key Features

1. **High-Quality Video, Audio, Playlist & Batch Downloads:**
   - Supports resolutions from **144p up to 4K UHD (2160p)** (`VP9` default or `H.264`/`AV1`) and high-quality `.mp3` audio.
   - Automatic metadata and real available quality extraction (including portrait and ultrawide `2:1` YouTube formats), clip trimming (`--download-sections`), SponsorBlock segment removal, and browser/file cookie authentication.
   - **Playlist & batch URL support:** Analyze playlists or paste multiple URLs at once, choose items selectively, and save playlist entries into dedicated sanitized subfolders.
2. **External Streaming Playlist Import:**
   - Import playlists/albums from **Spotify**, **Amazon Music**, **Apple Music**, and **Deezer** URLs, or local **CSV / M3U / TXT** tracklists.
   - Format-aware YouTube / YouTube Music matching with top-5 selectable alternatives per track, duplicate detection against your local library, and interactive WebView2 sign-in windows for private or regional playlists.
3. **Download Queue & Bandwidth Control:**
   - Pause/resume downloads (preserving `.part`/`.ytdl` progress), priority reordering (**Move to top / up / down**), bulk queue actions, configurable concurrency, custom speed limits, EMA-smoothed speed & ETA estimation, and automatic cookie-lock fallback retries.
4. **Local Library & Integrated Media Player:**
   - Recursive library scanning with sorting (`Imported order`, `Newest`, `Oldest`, `Name`, `Size`), visual playlist order editing, search, custom playlists, cover art resolution, and safe native Recycle Bin deletion (`trash`).
   - Unified playback across the docked `AudioPlayerBar`, full-screen `MediaModal` + `CustomVideoPlayer`, and on-demand audio Picture-in-Picture (PiP), with shuffle/repeat and global hardware media keys (`MediaTrackPrevious` / `MediaTrackNext`).
   - **Synced Lyrics & Subtitles:** Embedded/sidecar `.lrc` + LRCLIB synced lyrics (`LyricsStage`) with per-track `±0.5s` offset adjustment and manual search, plus customizable embedded/sidecar VTT/SRT subtitles (`SubtitleOverlay`).
5. **Themes, Languages, UI Zoom & Signed Auto-Updates:**
   - **8-mode theme switcher** in the top bar & Settings: `System`, `Light`, `Ice Cream`, `Dark`, `OLED`, `Midnight`, `Forest`, and `Amethyst`.
   - **9-language UI:** `Español` (`es`), `English` (`en`), `中文` (`zh`), `हिन्दी` (`hi`), `العربية` (`ar`), `Français` (`fr`), `Português` (`pt`), `한국어` (`ko`), and `日本語` (`ja`).
   - **Adjustable UI zoom:** `Ctrl + Mouse Scroll` / `Ctrl + +/-` / `Ctrl + 0` (`70%`–`200%`).
   - In-app signed updates via `tauri-plugin-updater` and silent/manual `yt-dlp` updates in **Settings**.

---

## 2. Tech Stack

### Frontend
| Technology | Version | Purpose |
| :--- | :--- | :--- |
| **React** | 18.3.1 | Component-based reactive UI |
| **TypeScript** | 5.7.3 | Static typing between UI and backend |
| **Vite** | 6.1.0 | Bundler, HMR dev server, and dev API middleware |
| **Tailwind CSS** | 3.4.19 | Utility styling and CSS theme variables |
| **Lucide React** | 0.475.0 | Vector icon set |

### Native Backend & Desktop
| Technology | Version | Purpose |
| :--- | :--- | :--- |
| **Rust** | Edition 2024 | Native backend, process management, concurrency |
| **Tauri** | 2.12.5 | Desktop shell bridging WebView2 and Rust |
| **Tokio** | 1.x | Async runtime for downloads, Range I/O, and blocking pools |
| **Axum** | 0.8 | Optional standalone HTTP + SSE server (`bin/server.rs`) |
| **Reqwest / Percent-Encoding** | 0.12 / 2.x | SSRF-guarded HTTP client and URL encoding |
| **Trash** | 5.x | Safe native Recycle Bin file deletion |
| **Tauri Plugins** | 2.x | `updater`, `process`, `dialog`, `opener`, `global-shortcut`, `log` |

### Media Engine & Packaging
| Tool | Purpose |
| :--- | :--- |
| **yt-dlp** | Metadata extraction and multi-fragment media downloading |
| **FFmpeg / FFprobe** | Video/audio muxing, MP3 conversion, metadata/cover embedding, thumbnail & subtitle extraction |
| **NSIS / WiX Toolset** | Windows `.exe` and `.msi` installers |

---

## 3. Project Structure

```text
Down-Play/
├── bin/                                # Bundled external binaries (yt-dlp.exe, ffmpeg.exe, ffprobe.exe)
├── docs/                               # Project documentation
│   ├── ARCHITECTURE.md                 # Subsystems, layers and implementation notes
│   ├── CHANGELOG.md                    # Detailed change history
│   └── RELEASING.md                    # Release checklist and CI workflow guide
├── scripts/
│   └── bump-version.mjs                # Syncs version across package.json, tauri.conf.json, Cargo.toml/lock
├── server/
│   └── devApiMiddleware.ts             # Vite dev HTTP + SSE API middleware
├── tests/                              # Node unit tests (node --test tests/*.test.ts)
├── src/                                # Frontend source (Feature-Sliced Clean Architecture)
│   ├── app/                            # Composition root (App.tsx, main.tsx, index.css, providers/LanguageContext.tsx)
│   ├── shared/                         # Cross-cutting code (constants/, i18n/, lib/, types/, ui/)
│   ├── infrastructure/                 # External adapters (platform/platform.ts, storage/*)
│   └── features/                       # Vertical slices (domain/ + hooks/ + ui/)
│       ├── analyzer/                   # URL/batch analysis, clip trim, quality & SubtitlePicker
│       ├── playlist-import/            # External playlist import, duplicate check & PlaylistImportModal
│       ├── queue/                      # Download queue, EMA speed, priority ordering & QueueView
│       ├── library/                    # Local library sorting & LibraryView
│       ├── player/                     # MediaModal, CustomVideoPlayer, AudioPlayerBar, LyricsStage, subtitles
│       └── settings/                   # SettingsView & AboutView (in-app signed updater)
└── src-tauri/                          # Native backend (Layered Rust + Tauri v2)
    └── src/
        ├── lib.rs                      # Crate root & layer re-exports
        ├── main.rs                     # Desktop binary entry point
        ├── application/                # Core services (downloader.rs, lyrics.rs, playlist_import.rs)
        ├── infrastructure/             # OS & I/O adapters (media_protocol.rs, webview/mod.rs + webview/scrapers/)
        ├── delivery/                   # Transport layer (tauri.rs commands & plugin wiring)
        └── bin/server.rs               # Optional standalone Axum HTTP + SSE server
```

---

## 4. Prerequisites, Development & Testing

### System Requirements
1. **Node.js** (v18+, CI uses Node 24) and **pnpm**
2. **Rust & Cargo** (1.90+, Edition 2024) via [rustup](https://rustup.rs/)
3. **Microsoft Visual Studio C++ Build Tools** and **WebView2 Runtime**
4. `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` inside `bin/`

### Running in Development

```powershell
pnpm install
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:dev
```

### Running Tests, Verification & Version Bumps

```powershell
# Node unit tests (67 tests across 20 files)
node --test tests/*.test.ts

# TypeScript + Vite production bundle
pnpm build

# Rust unit tests (45 tests) and full target check
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --all-targets --manifest-path src-tauri/Cargo.toml

# Bump version across package.json, tauri.conf.json, Cargo.toml, and Cargo.lock
pnpm version:bump patch --dry-run
pnpm version:bump patch
```

---

## 5. Keyboard Shortcuts & Troubleshooting

### Player Shortcuts
- `Space` / `K`: Play / Pause
- `ArrowLeft` / `ArrowRight` (or `J` / `L` in video): Seek backward / forward
- `0`–`9`: Jump to `0%`–`90%` of the current media
- `,` / `.`: Frame-step backward / forward (paused video)
- `Shift+,` / `Shift+.`: Decrease / increase playback speed
- `ArrowUp` / `ArrowDown`: Adjust volume
- `M`: Mute / unmute
- `F`: Toggle fullscreen
- `Shift+P` / `Shift+N`: Previous / Next item in the active playback queue
- `Esc`: Exit fullscreen or close modal

### Troubleshooting
- **Missing or outdated `yt-dlp` / `ffmpeg`:** Place `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` in `bin/`, or trigger a `yt-dlp` update from **Settings**.
- **Locked browser cookie database on Windows:** Chromium-based browsers lock their SQLite cookie DB while running; export cookies to a Netscape `cookies.txt` file or close the browser if cookie extraction fails (Down-Play automatically retries without cookies when appropriate).
- **Private or regional playlists (Spotify / Amazon Music / Apple Music):** When prompted, use the built-in **Sign in** button inside Playlist Import, then click **Retry**. Saved WebView sessions can be cleared anytime in **Settings -> Clear logins**.

---

## 6. Production Build

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:build
```

Generated Windows installers and binaries:
- **NSIS Installer (`.exe`):** `src-tauri/target/release/bundle/nsis/Down-Play_<version>_x64-setup.exe`
- **MSI Installer (`.msi`):** `src-tauri/target/release/bundle/msi/Down-Play_<version>_x64_en-US.msi`
- **Standalone Executable:** `src-tauri/target/release/app.exe`
