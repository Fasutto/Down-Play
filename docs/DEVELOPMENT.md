# Development & Build Guide

Technical reference for developing, testing, and packaging **Down-Play**.

For deeper documentation, see:
- [Architecture & Implementation Notes](./ARCHITECTURE.md)
- [Themes Reference](./THEMES.md)
- [Releasing Guide](./RELEASING.md)
- [Changelog](./CHANGELOG.md)
- [Security Policy](../SECURITY.md)

---

## Tech Stack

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

## Project Structure

```text
Down-Play/
├── bin/                                # Bundled external binaries (yt-dlp.exe, ffmpeg.exe, ffprobe.exe)
├── docs/                               # Project documentation & README screenshots
│   ├── ARCHITECTURE.md                 # Subsystems, layers and implementation notes
│   ├── CHANGELOG.md                    # Detailed change history
│   ├── DEVELOPMENT.md                  # Tech stack, dev setup, testing and build guide
│   ├── RELEASING.md                    # Release checklist and CI workflow guide
│   ├── THEMES.md                       # Theme tokens and palette reference
│   └── images/                         # Screenshots used in README.md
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
│       ├── analyzer/                   # URL/batch analysis, millisecond trim, quality & SubtitlePicker
│       ├── playlist-import/            # External playlist import, duplicate check & PlaylistImportModal
│       ├── queue/                      # Download queue, EMA speed, priority ordering & QueueView
│       ├── library/                    # Local library sorting, batch lyrics modal, order editor & LibraryView
│       ├── player/                     # MediaModal, CustomVideoPlayer, AudioPlayerBar, LyricsStage, subtitles
│       └── settings/                   # SettingsView (cookie tester) & AboutView (signed updater)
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

## Prerequisites & Local Setup

### System Requirements
1. **Node.js** (v22.18+ or v24+, required for built-in TypeScript stripping; CI uses Node 24) and **pnpm**
2. **Rust & Cargo** (1.90+, Edition 2024) via [rustup](https://rustup.rs/)
3. **Microsoft Visual Studio C++ Build Tools** and **WebView2 Runtime**
4. `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` inside `bin/`

### Running in Development

```powershell
pnpm install
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:dev
```

---

## Testing, Verification & Version Bumps

```powershell
# Node frontend unit tests (70 tests; requires Node.js 22.18+ or 24+)
node --test tests/*.test.ts

# TypeScript + Vite production bundle
pnpm build

# Rust unit tests (52 tests) and full target check
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --all-targets --manifest-path src-tauri/Cargo.toml

# Optional live cookie diagnostic against local browsers
cargo test --manifest-path src-tauri/Cargo.toml live_yt_dlp_browser_cookies_diagnostic -- --ignored --nocapture

# Bump version across package.json, tauri.conf.json, Cargo.toml
pnpm version:bump patch --dry-run
pnpm version:bump patch
```

---

## Production Build

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
pnpm tauri:build
```

Generated Windows installers and binaries:
- **NSIS Installer (`.exe`):** `src-tauri/target/release/bundle/nsis/Down-Play_<version>_x64-setup.exe`
- **MSI Installer (`.msi`):** `src-tauri/target/release/bundle/msi/Down-Play_<version>_x64_en-US.msi`
- **Standalone Executable:** `src-tauri/target/release/app.exe`
