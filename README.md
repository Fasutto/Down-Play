# Down-Play v1.0.1

**Down-Play** is a modern, lightweight desktop application for downloading, organizing, and playing video and audio from YouTube and hundreds of supported platforms. It is built with **React + TypeScript** on the frontend and **Rust + Tauri v2** on the native backend.

For detailed technical notes and change history, see:
- [Architecture & Implementation Notes](./docs/ARCHITECTURE.md)
- [Changelog](./docs/CHANGELOG.md)

---

## 1. Key Features

1. **High-Quality Video, Audio & Playlist Downloads:**
   - Supports resolutions from **144p up to 4K UHD (2160p)** in `.mp4` and high-quality `.mp3` audio.
   - Automatic metadata and real available quality extraction (including portrait and ultrawide `2:1` YouTube formats) on URL paste.
   - **Playlist support:** Analyze full playlists and download all entries into a dedicated, sanitized subfolder inside your download directory.
2. **Download Queue & Bandwidth Control:**
   - Multi-fragment downloads (`--concurrent-fragments 4`) with configurable concurrency (1, 3, 5, or unlimited).
   - Custom bandwidth speed limit support and EMA-smoothed live speed & ETA estimation.
   - Automatic thumbnail and metadata embedding (`--embed-thumbnail`, `--embed-metadata`).
3. **Local Library & Integrated Media Player:**
   - Automatic recursive library scanning with `ffmpeg`-cached thumbnails in both Grid and List views.
   - **Set-based player navigation:** Auto-advances to the next item on completion, wraps around from last to first (and first to last), and provides floating modal side arrows, player control bar Previous/Next buttons, and `Shift+P` / `Shift+N` shortcuts.
   - **Keyboard playback controls:** `0`–`9` to jump to `0%`–`90%` of the video, `,` / `.` for frame-by-frame stepping, and `Shift+,` / `Shift+.` to decrease/increase playback speed.
   - **Fullscreen preservation:** Switching to the next/previous video keeps fullscreen active without exiting.
   - **Responsive modal:** Scales to `80vw` (10% side margins) with double-click fullscreen toggle and persistent **Picture-in-Picture (PiP)** mode.
4. **Themes, Languages & Auto-Updates:**
   - **3-mode theme switcher:** `System`, `Light`, and `Dark`.
   - **Bilingual UI:** Full **English** and **Spanish** support.
   - Silent `yt-dlp` updates on startup plus manual update trigger in **Settings**.

---

## 2. Tech Stack

### Frontend
| Technology | Version | Purpose |
| :--- | :--- | :--- |
| **React** | 18.3 | Component-based reactive UI |
| **TypeScript** | 5.7 | Static typing between UI and backend |
| **Vite** | 6.x | Fast bundler and HMR dev server |
| **Tailwind CSS** | 3.4 | Utility styling and CSS theme variables |
| **Lucide React** | 0.475 | Vector icon set |

### Native Backend & Desktop
| Technology | Version | Purpose |
| :--- | :--- | :--- |
| **Rust** | Edition 2024 | Native backend, process management, concurrency |
| **Tauri** | 2.12 | Desktop shell bridging WebView2 and Rust |
| **Tokio** | 1.x | Async runtime for downloads and background tasks |
| **Axum** | 0.8 | Embedded HTTP server (`bin/server.rs`) for web/hybrid mode with SSE |
| **Serde / Serde JSON** | 1.0 | Serialization between Rust, `yt-dlp`, and React |

### Media Engine & Packaging
| Tool | Purpose |
| :--- | :--- |
| **yt-dlp** | Metadata extraction and multi-fragment media downloading |
| **FFmpeg / FFprobe** | Video/audio muxing, MP3 conversion, metadata/cover embedding, thumbnail extraction |
| **NSIS / WiX Toolset** | Windows `.exe` and `.msi` installers |

---

## 3. Project Structure

```text
Down-Play/
├── bin/                                # Bundled external binaries (yt-dlp.exe, ffmpeg.exe, ffprobe.exe)
├── docs/                               # Project documentation
│   ├── ARCHITECTURE.md                 # Subsystems and implementation notes
│   └── CHANGELOG.md                    # Detailed change history
├── tests/                              # Node unit tests (node --test tests/*.test.ts)
├── src/                                # Frontend source (React + TypeScript)
│   ├── components/
│   │   ├── TopNavbar.tsx               # Custom titlebar and window controls
│   │   ├── Sidebar.tsx                 # Navigation menu and engine status
│   │   ├── DownloadView.tsx            # URL analyzer, playlist preview, and format picker
│   │   ├── QueueView.tsx               # Active, paused, and completed download queue
│   │   ├── LibraryView.tsx             # Local media library (Grid & List) with search/filters
│   │   ├── MediaModal.tsx              # Playback modal, set navigation, and PiP state
│   │   ├── CustomVideoPlayer.tsx       # Custom video player with keyboard shortcuts
│   │   ├── SettingsView.tsx            # Theme, language, folder, concurrency, and updates
│   │   └── AboutView.tsx               # Version and stack information
│   ├── i18n/                           # English / Spanish translations and context
│   ├── services/                       # Tauri IPC (platform.ts) & web fallback (api.ts)
│   ├── utils/                          # Navigation, quality, speed EMA, theme, URL helpers
│   ├── App.tsx                         # Root state, concurrency queue, and routing
│   └── types.ts                        # Shared TypeScript interfaces
└── src-tauri/                          # Native backend (Rust + Tauri v2)
    └── src/
        ├── lib.rs                      # Tauri command registration and auto-update
        ├── downloader.rs               # yt-dlp/FFmpeg runner, progress parsing, library scan
        ├── media_protocol.rs           # local-media:// protocol with HTTP Range support
        └── bin/server.rs               # Optional Axum HTTP + SSE server
```

---

## 4. Prerequisites & Development

### System Requirements
1. **Node.js** (v18+) and **pnpm**
2. **Rust & Cargo** via [rustup](https://rustup.rs/)
3. **Microsoft Visual Studio C++ Build Tools** and **WebView2 Runtime**
4. `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` inside `bin/`

### Running in Development

```powershell
pnpm install
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:dev
```

### Running Tests & Verification

```powershell
node --test tests/*.test.ts
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```

---

## 5. Production Build

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:build
```

Generated Windows installers and binaries:
- **NSIS Installer (`.exe`):** `src-tauri/target/release/bundle/nsis/Down-Play_1.0.1_x64-setup.exe`
- **MSI Installer (`.msi`):** `src-tauri/target/release/bundle/msi/Down-Play_1.0.1_x64_en-US.msi`
- **Standalone Executable:** `src-tauri/target/release/app.exe`
