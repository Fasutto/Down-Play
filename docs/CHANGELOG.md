# Changelog

All notable changes to **Down-Play** since the initial `v0.9.0` release are documented here.

---

## `[1.12.2]`

### Added
- **MediaSession PiP & OS Controls (`CustomVideoPlayer.tsx`)**: Added `MediaSession` metadata, action handlers (`play`, `pause`, `previoustrack`, `nexttrack`, `seekbackward`, `seekforward`, `seekto`), and live `setPositionState` syncing for Picture-in-Picture and Windows media controls.
- **Down-Play Mobile Links (`README.md`)**: Added Android APK download badge/link and updated platform support documentation.

### Changed
- **Seamless Audio Picture-in-Picture (`CustomVideoPlayer.tsx`, `downloader.rs`, `tauri.rs`, `platform.ts`)**: Switched audio PiP to a pre-warmed muted secondary `<video>` backed by a lightweight duration-matched video-only still-image MP4 (eliminating audio cuts and the "LIVE" indicator), synced play/pause/seek/rate with main playback, and refocused the app window when leaving PiP while playing.

---

## `[1.11.7]` — `chang_dev` Branch

### Added
- **Playlist & custom playlist multi-select (`LibraryView.tsx`)**: Enabled Select mode with checkboxes, Select all / Deselect all, and 3-second hold-to-confirm bulk deletion in both **By playlist** (grid & list) and **Custom** overviews.
- **Theme palette reference (`docs/THEMES.md`)**: Documented CSS tokens and color values for all 7 themes plus System auto-resolution.

### Changed
- **3-second hold-to-delete & tooltip polish (`HoldToConfirmButton.tsx`, `LibraryView.tsx`, all 9 locales)**: Shortened hold confirmation from `5s` to `3s` (including custom playlists), matched trash button heights, and portaled a centered theme-aware `Hold 3s` tooltip directly above the button.
- **Format-aware duplicate check (`PlaylistImportModal.tsx`)**: Matched each track against audio or video library entries based on its effective download format (`video` for Official MV, `audio` for Audio or `audio-fallback` YT Music tracks).
- **Light & Ice Cream contrast, hover, and spacing (`index.css`, `index.html`, `LibraryView.tsx`, `SegmentedPills.tsx`)**: Tuned Ice Cream strawberry pink palette and button contrast, made text `::selection` follow `--accent-pink`, fixed player prev/next arrow hover on light/accent themes, normalized library toolbar `12px` gaps, and applied concentric radii to import mode cards.
- **Smooth motion & modal compositing (`SegmentedPills.tsx`, `index.css`, `PlaylistImportModal.tsx`, `PlaylistOrderModal.tsx`)**: Preserved smooth pill glide across tab & Appearance theme switches, added tactile `scale: 0.965` button press feedback, and isolated modal `backdrop-blur-sm` scrims to prevent diagonal WebView2 compositing seams.

---

## `[1.11.6]` — `chang_dev` Branch

### Added
- **5-second hold-to-confirm deletion (`HoldToConfirmButton.tsx`)**: Replaced the delete confirmation modal in `LibraryView` with a `5000ms` linear `clip-path` hold-to-confirm button with tabular `5s`–`1s` countdown, quick-tap `"Hold 5s"` hint, and keyboard support.
- **Delete collapse, grid FLIP reflow, and multi-select bulk deletion (`LibraryView.tsx`)**: Added smooth `240ms` row collapse in list view, `220ms` scale-fade + `260ms` FLIP grid reflow on item removal, and a **Select** mode with Select All / Deselect All and 5-second hold-to-confirm bulk deletion across all 9 languages.

---

## `[1.11.5]` — `chang_dev` Branch

### Added
- **Expandable notification toast stack (`ToastStack.tsx`)**: Replaced single-toast replacement with a compressed layered stack (up to 5 toasts) that fans out smoothly (`360ms`) on hover or click/tap using measured card heights, pauses auto-dismiss timers while expanded, and supports per-toast dismiss or Clear All.

### Changed
- **Drag-lift & list parting (`PlaylistOrderModal.tsx`)**: Replaced live array splicing during pointer drag with direct DOM `translate3d` + `scale(1.025)` lift, growing elevated shadow, `200ms` sibling list parting around the dragged slot, edge auto-scroll, and a `180ms` settle-to-slot transition before committing the reorder.

---

## `[1.11.4]` — `chang_dev` Branch

### Added
- **Tap-pill-glide segmented controls (`SegmentedPills.tsx`)**: Added a directional sliding pill indicator where the leading edge launches immediately (`180ms`) and the trailing edge catches up (`280ms + 35ms` delay), wired into `LibraryView` (type & grouping filters), `QueueView` (status filters), `SettingsView` (Appearance, Language, SponsorBlock, Resume Playback), `PlaylistImportModal` (URL / Text tabs), and `PlaylistOrderModal` (Visual / JSON tabs).
- **Skeleton-handoff shimmer reveals (`SkeletonHandoff.tsx`)**: Replaced hard loading swaps with a continuous shimmer skeleton that sweeps off via a `380ms` `clip-path` wipe directly revealing live content in `AnalyzerView`, `LibraryView` (initial scan & async thumbnails), and `PlaylistImportModal`.

---

## `[1.11.3]` — `chang_dev` Branch

### Added
- **Themed Settings dropdowns (`ThemedDropdown.tsx`)**: Replaced all 3 native `<select>` elements in `SettingsView.tsx` (Simultaneous downloads, Speed limit unit, Browser cookies) with custom theme-styled dropdowns matching the library sort selector, complete with origin-aware `180ms` entrance, keyboard navigation, and active checkmark.

### Changed
- **Concentric card & button border radii**: Updated `.ws-panel` to `20px`, `.btn-action-primary` to `7px`, and card buttons/inputs/thumbnails across `LibraryView`, `QueueView`, `AnalyzerView`, `SettingsView`, `AboutView`, `PlaylistImportModal`, and `PlaylistOrderModal` to concentric `rounded-[7px]` (and `rounded-t-[19px]` on flush grid card media).

---

## `[1.11.2]` — `chang_dev` Branch

### Fixed
- **Import modal top backdrop gap**: Portaled `PlaylistImportModal` and `PlaylistOrderModal` to `document.body` via `createPortal` so `fixed inset-0` covers `100vw × 100vh` without inheriting `space-y-5` top margin.
- **Light-theme contrast in `PlaylistOrderModal`**: Added `.light-theme .text-slate-100` contrast rule in `index.css` and switched row text, tab switcher, position input, and JSON `<textarea>` in `PlaylistOrderModal.tsx` to theme variables (`--text-primary`, `--text-secondary`, `--bg-card-subtle`, `--border-subtle`) so text and editor backgrounds render clearly in **Light** and **Ice Cream** themes.

---

## `[1.11.1]` — `chang_dev` Branch

### Added
- **`Ice Cream` pastel light theme**: Added `icecream` theme (`theme.ts`, `index.css`, `App.tsx`, `TopNavbar.tsx`, `SettingsView.tsx`, `ThemeSwitch.tsx`, all 9 locales, and `tests/theme.test.ts`) with warm vanilla/whipped-cream surfaces, pastel mint sidebar, buttercream subtle panels, and strawberry-pink accents.
- **Japanese (`ja`) UI language**: Added `src/shared/i18n/locales/ja.ts` (`日本語`) and registered `ja` in `Language` and `LANGUAGE_OPTIONS` (9 languages total).

### Fixed
- **Settings Appearance & Language wrapping**: Stacked the Appearance and Language cards in `SettingsView.tsx` so long status labels no longer squeeze theme/language buttons onto a second line.
- **Light-theme dark overlay contrast**: Preserved white text on dark overlay badges (`.bg-black/60`–`.bg-black/80`) and `.dark-surface.text-white` buttons (including `MediaModal` previous/next arrows) in **Light** and **Ice Cream** themes (`index.css`), and added `max-h-[70vh] overflow-y-auto` to `TopNavbar` dropdowns.

---

## `[1.11.0]` — `chang_dev` Branch

### Added
- **7-Theme System & TopNavbar Theme Selector**:
  - Added `oled` (pure black `#000000`), `midnight` (ocean cyan), `forest` (emerald pine), and `amethyst` (velvet violet) themes alongside `light`, `dark`, and `system` (`theme.ts`, `index.css`, `App.tsx`, `ThemeSwitch.tsx`, `tests/theme.test.ts`).
  - Moved the theme selector from `Sidebar.tsx` to a compact dropdown in `TopNavbar.tsx` next to the language dropdown, and added 1-click theme buttons in `SettingsView.tsx`.
- **8 UI Languages**: Added Simplified Chinese (`zh`), Hindi (`hi`), Arabic (`ar`), French (`fr`), Portuguese (`pt`), and Korean (`ko`) translations (`src/shared/i18n/locales/*.ts`, `translations.ts`, `types/index.ts`, `TopNavbar.tsx`, `SettingsView.tsx`).
- **UI Zoom (`Ctrl + Mouse Scroll` & Hotkeys)**: Added `70%`–`200%` (`10%` step) UI zoom via `Ctrl + Mouse Scroll`, `Ctrl/Cmd + +/-`, and `Ctrl/Cmd + 0` reset (`uiZoom.ts`, `App.tsx`, `platform.ts`, `storageKeys.ts`, `capabilities/default.json`, `tests/uiZoom.test.ts`), persisted across restarts with a clickable reset HUD pill.

### Changed
- **Non-blocking library scanning & low-end PC optimizations**:
  - Updated `scan_library_folder` (`tauri.rs`, `downloader.rs`, `platform.ts`, `LibraryView.tsx`) to return immediately with cached thumbnails (`check_cached_thumbnail`) and stream missing `ffmpeg` thumbnails asynchronously via batched `library-thumbs-ready` events.
  - Added an in-memory `(path, size, mtime)` MP3 ID3 artist cache (`artist_cache` in `tauri.rs`).
  - Added progressive chunked rendering (`60` items initially, `+60` via `IntersectionObserver`) and popover-safe `content-visibility: auto` in `LibraryView.tsx` and `PlaylistOrderModal.tsx`.

### Fixed
- **YouTube named subtitle track IDs**: Updated `validate_subtitle_lang` (`downloader.rs`) and `validateSubtitleLang` (`devApiMiddleware.ts`) to accept longer YouTube track subtags (e.g. `en-0hllRZe4s5s`, `zh-Hans-en-0hllRZe4s5s`).

---

## `[1.10.4]` — `chang_dev` Branch

### Added
- **Hidden `.downplay-order.json` playlist order manifest**:
  - Replaced numeric filename prefixes (`01 - ...`) with a per-folder `.downplay-order.json` manifest (`record_playlist_order_entry` / `load_playlist_order_map` in `downloader.rs`), wired into `tauri.rs`, `server.rs`, `devApiMiddleware.ts`, `App.tsx`, and `DownloadTask.playlistIndex`.
  - Added a dedicated **Imported order** / **Orden importado** (`playlist`) sort mode in `librarySort.ts` and `LibraryView.tsx` (including **Single downloads** when a manifest exists), while keeping `newest`/`oldest` strictly date-sorted.
- **Visual playlist order editor (`PlaylistOrderModal.tsx`)**: Added an **Edit order** modal inside playlist folders (including **Single downloads**) with pointer-event drag-and-drop, move up/down buttons, clickable position numbers, A–Z sort, reverse, and a **JSON** tab; saving writes `.downplay-order.json` atomically via `get_playlist_order_json` / `save_playlist_order_json` (Tauri) and `/api/playlist-order` (dev server), switches the sort selector to **Imported order**, and rescans the library.
- **Library search clear button**: Added an `X` button inside the library search bar (`LibraryView.tsx`) to clear the query.

### Changed
- **Playlist import modal persistence**: Kept `PlaylistImportModal` mounted across closes in `AnalyzerView.tsx` and persisted its draft state (including file/text textarea, URL input, loaded playlist, and matches) across closes and tab switches; state now resets only after starting a download or after 5 minutes closed.
- **Native-script lyrics preference**: Updated LRCLIB scoring (`lyrics.rs`, `devApiMiddleware.ts`) to prefer Hangul/Kana/CJK native-script lyrics over romanized ones and avoid short-circuiting `/api/get` when it returns Latin-only lyrics.

### Fixed
- **Stale temp media artifacts & task titles**: Added `is_temp_media_file` and `cleanup_stale_temp_artifacts` (`downloader.rs`, `server.rs`, `tauri.rs`) to filter out intermediate/temp files during library scans and clean up stale artifacts; preserved non-empty task titles on completion in `App.tsx`.
- **Bilingual duplicate detection**: Added mixed CJK/Hangul/Kana + Latin title variant extraction in `importDuplicates.ts` so bilingual local filenames match their imported titles.
- **Modal backdrop close on text selection**: Required both `mousedown` and `click` on the backdrop (`PlaylistImportModal.tsx`, `PlaylistOrderModal.tsx`) so dragging a selection outside the modal does not close it.

---

## `[1.10.3]` — `chang_dev` Branch

### Changed
- **Clean Architecture folder migration**: Reorganized `src/` into Feature-Sliced Clean Architecture (`app/`, `shared/`, `infrastructure/`, `features/{analyzer,playlist-import,queue,library,player,settings}/`) and `src-tauri/src/` into layered modules (`application/`, `infrastructure/`, `delivery/`).

### Fixed
- **Original playlist download & save order**:
  - Added `formatPlaylistTrackTitle` (`src/features/analyzer/domain/playlist.ts`) and wired `playlistIndex` / `playlistTotal` from `AnalyzerView` and `PlaylistImportModal` (explicitly sorted by `m.index`) into `App.tsx` so playlist tracks save with zero-padded numeric prefixes (`01 - ...`, `02 - ...`) matching their original playlist position.
  - Updated `buildExistingDuplicateKeySet` (`importDuplicates.ts`) to also match numbered track filenames against source/matched titles.
  - Updated `sortPlaylistGroups` (`librarySort.ts`) to preserve numeric track order (`01, 02, 03...`) inside numbered playlist folders under the default `newest` sort.

---

## `[1.10.2]` — `chang_dev` Branch

### Fixed
- **Spotify playlist artist extraction & recommended tracks exclusion**:
  - Updated `src-tauri/src/scrapers/spotify.js` to match `a[href*="/artist/"]`, added title-cell artist fallbacks and album extraction, scoped DOM scraping to `[data-testid="playlist-tracklist"], [data-testid="track-list"]` (excluding recommended sections and capping at `totalTracksHint`), and restricted `extractSpotifyApi()` to playlist/album payloads.

---

## `[1.10.1]` — `chang_dev` Branch

### Changed
- **Player & Library memory optimization**: Switched the main `<video>` in `CustomVideoPlayer.tsx` from `preload="auto"` to `preload="metadata"`, created audio canvas PiP DOM elements on demand (`ensureAudioPipElements` / `teardownAudioPipElements`) instead of keeping them mounted permanently, and added `decoding="async"` to `LibraryView.tsx` thumbnails.

### Fixed
- **Player control bar hover recovery**: Synced `showControlsRef` and cleared the hide timer in `CustomVideoPlayer.tsx` `onMouseLeave` so moving the mouse out of a playing video and back in reliably restores the control bar.

---

## `[1.10.0]` — `chang_dev` Branch

### Added
- **Apple Music private playlist WebView login**: Added `open_apple_login_webview` (`open_apple_login_window`, `APPLE_LOGIN_WATCHER_SCRIPT`), `AUTH_REQUIRED` detection and row scrolling in `src-tauri/src/scrapers/apple.js`, HTTP->WebView fallback for Apple Music errors, and the **Sign in to Apple Music** button in `PlaylistImportModal.tsx`.
- **Spotify third-party OAuth login**: Allowed Google (including regional `CheckCookie` / `SetSID` domains), Apple, and Facebook OAuth hosts and popups inside `open_spotify_login_window` (`webview_import.rs`).

### Fixed
- **Amazon Music sign-in & profile selection**: Guarded `/login-ok` bridge signals with `should_accept_login_ok` and updated `update_amazon_signin_state` + `AMAZON_LOGIN_WATCHER_SCRIPT` so the sign-in window waits for both login and profile selection before closing.
- **Private playlist error messages**: Updated `ERR_AMAZON_AUTH_REQUIRED`, `ERR_AMAZON_EMPTY_PLAYLIST`, `ERR_SPOTIFY_PRIVATE_OR_EMPTY`, `ERR_APPLE_EMPTY`, and `ERR_APPLE_AUTH_REQUIRED` (`es`/`en`) to guide users to sign in first before falling back to CSV/TXT import.
- **Library search bar width**: Split the toolbar in `LibraryView.tsx` into two rows so the search input keeps full width across Spanish and English UI labels.

---

## `[1.9.0]` — `chang_dev` Branch

### Removed
- **Dead code & legacy config cleanup**: Deleted unused Spotify Web API OAuth helpers (`parse_is_music_meta_line` and leftover client credentials flow), unused TypeScript types/props/translations, dead frontend utility exports, and leftover Electron configuration.

### Changed
- **Extracted WebView2 scraper scripts**: Moved inline Amazon Music, Apple Music, and Spotify scraper JS into standalone files under `src-tauri/src/scrapers/` (`bridge_prelude.js`, `amazon.js`, `apple.js`, `spotify.js`), fixing Spotify UTF-16 chunk slicing and unifying provider login window creation (`open_provider_login_window`).
- **Module rename**: Renamed `src-tauri/src/amazon_webview.rs` to `src-tauri/src/webview_import.rs` to reflect multi-provider playlist scraping and login support.
- **Rust & React deduplication**: Shared `parse_range`, `percent_encoding`, `new_std_command`, `parse_deezer_track`, and split `parse_playlist_text` on the backend; shared `formatDuration`, `keyboard.ts`, `useTimelineScrubber.ts`, `readSseJsonStream`, `finalizeTask*`, and `pruneMissingFiles` on the frontend.

### Fixed
- **Shuffle-aware player navigation & volume persistence**: Fixed previous/next track navigation when shuffle is enabled and persisted volume/mute state from `LyricsStage`.
- **Web playlist matcher parity**: Forwarded `cookiesFile` in Web/dev `matchImportedTracks` requests.

---

## `[1.8.3]` — `chang_dev` Branch

### Changed
- **Centralized constants, storage keys & i18n**: Consolidated localStorage keys into `src/utils/storageKeys.ts`, shared frontend constants into `src/constants/app.ts`, shared backend user-agent/limits/origins constants, and localized previously hardcoded labels in `Sidebar`, `PlayerSettingsMenu`, and `translations.ts`.
- **Provider-accurate WebView error codes**: Standardized `ERR_AMAZON_*`, `ERR_APPLE_*`, and `ERR_SPOTIFY_*` error codes and `__DOWNPLAY_BRIDGE_HOST__` bridge templating.

### Fixed
- **Vite dev middleware crashes**: Fixed `cookiesFile`/`trimmed` `ReferenceError` bugs and removed hardcoded legacy sibling paths in `server/devApiMiddleware.ts`.

---

## `[1.8.2]` — `chang_dev` Branch

### Changed
- **Native Recycle Bin deletion**: Switched local file deletion from permanent `fs::remove_file` to the OS Recycle Bin via the `trash` crate inside `spawn_blocking`.
- **Backend performance & caching**: Added `OnceLock` caches for `ssrf_safe_client`, `node`, `yt-dlp --version`, and `server.rs` binary resolution; single-pass embedded FFmpeg metadata reading; $O(1)$ sibling cover art stem matching; and `PreparedTrackQuery` precomputation in the YouTube Music matcher.
- **Async I/O & event-driven engine status**: Moved video subtitle remuxing and Axum library scans to `spawn_blocking`, switched `media_protocol.rs` Range reads to `tokio::fs`, and replaced periodic 12-second engine status polling with `engine-status-updated` events.

---

## `[1.8.1]` — `chang_dev` Branch

### Changed
- **Frontend render & storage performance**: Memoized `LanguageContext`, `completedTasks`, and `QueueTaskRow`; moved `useSyncedLyrics` into `LyricsStage`; skipped minimized `CustomVideoPlayer` `timeupdate` work; generated audio Picture-in-Picture MP4s on demand; throttled the player controls hide timer; added an in-memory cache in `playbackProgress.ts`; reduced `QueueView` grouping to a single pass; and precomputed the duplicate key set in `PlaylistImportModal`.

---

## `[1.8.0]` — `chang_dev` Branch

### Added
- **Spotify WebView importer & interactive login**: Replaced legacy Spotify Client ID/Secret API credentials with a full WebView scraper (`import_spotify_via_webview`) supporting playlists >100 songs and an interactive **Sign in to Spotify** window (`open_spotify_login_webview`) for private playlists (`amazon_webview.rs`, `lib.rs`, `PlaylistImportModal.tsx`).
- **Fast private Amazon playlist detection & auto-closing sign-in**: Detects Amazon Music sign-in and private/unavailable messages in ~4s and automatically closes the sign-in window and reloads the playlist once sign-in finishes.
- **Clear saved WebView logins in Settings**: Added a **Clear logins** (`clear_webview_logins`) control in `SettingsView` to wipe stored Amazon / Apple / Spotify WebView cookies and sessions.

### Removed
- **Spotify API credentials settings**: Removed `spotifyClientId` and `spotifyClientSecret` inputs, IPC parameters, and Settings fields across frontend and backend (`AppSettings`, `SettingsView`, `lib.rs`, `bin/server.rs`, `devApiMiddleware.ts`).

---

## `[1.7.2]` — `chang_dev` Branch

### Added
- **Queue bulk controls**: Added **Pause all**, **Resume all**, **Cancel all**, and **Clear cancelled** actions to the Queue toolbar (`QueueView.tsx` / `App.tsx`).

### Fixed
- **Unified UI version**: Read `APP_VERSION` from `package.json` across `TopNavbar` and `AboutView` instead of hardcoded version labels (`1.3.0` / `1.5.0`).
- **Playlist selection persistence**: Kept unchecked playlist entries across tab switches in `AnalyzerView`.
- **Queue priority ordering**: Wired `onMoveTaskToTop`, `onMoveTaskUp`, and `onMoveTaskDown` into `QueueView` and respected current queue order in the download scheduler and playlist/batch prepends.

---

## `[1.7.1]` — `chang_dev` Branch

### Added
- **Download Pause & Resume**: Added `pause_download` (`downloader.rs` / `lib.rs`) preserving `.part` / `.ytdl` files with `--continue`, `paused` task status, and **Pause** / **Resume** controls on downloading, waiting, and paused rows in `QueueView`.
- **Queue priority reordering**: Added **Move to top**, **Move up**, and **Move down** actions on waiting tasks (`src/utils/queueOrder.ts` + `QueueView`).

### Fixed
- **Thumbnail embedding toggle (`embedThumbnails`)**: Decoupled `embedThumbnails` from `embedMetadata` end-to-end across `PlatformService`, `downloader.rs`, `bin/server.rs`, and `devApiMiddleware.ts`.

---

## `[1.7.0]` — `chang_dev` Branch

### Added
- **Library sorting**: Added `Newest`, `Oldest`, `Name`, and `Size` sort modes persisted across Flatten, Playlist folders, and Custom playlists (`src/utils/librarySort.ts`).
- **Synced lyrics offset & manual LRCLIB search**: Added per-track `±0.5s` lyric offset controls (`src/utils/lyricsOffset.ts`), live LRCLIB candidate search/apply (`search_lrclib_candidates`, `save_manual_lyrics_for_file`), and fixed top overlay clickability in embedded player mode.
- **Global Previous/Next media keys**: Registered hardware `MediaTrackPrevious` and `MediaTrackNext` shortcuts via `tauri-plugin-global-shortcut` strictly while a playback session is open.

---

## `[1.6.0]` — `chang_dev` Branch

### Added
- **Top-5 match alternatives picker**: Returns up to 5 ranked YouTube/YT Music candidates per track in `MatchedTrack.alternatives` (`src-tauri/src/playlist_import.rs`) with an inline swap/pick selector per row in `PlaylistImportModal`.
- **Duplicate detection in Playlist Import**: Scans the destination download folder to flag already-downloaded tracks (`In library`) with a **Skip/Include existing** toggle (`src/utils/importDuplicates.ts`).
- **Apple Music hidden WebView fallback**: Refactored the hidden scraper WebView lifecycle (`src-tauri/src/amazon_webview.rs`) to fall back on Apple Music when static HTML returns `ERR_APPLE_EMPTY`.
- **Interactive Amazon Music sign-in window**: Added `open_amazon_login_webview` and an inline **Sign in to Amazon Music** + **Retry** recovery bar when `ERR_AMAZON_AUTH_REQUIRED` occurs.

---

## `[1.5.0]` — `chang_dev` Branch

### Added
- **Streaming Playlist Import ("Tune My Music" style)** across Tauri (`src-tauri/src/playlist_import.rs`), Axum server, and Vite dev middleware:
  - Supports public **Spotify**, **Amazon Music** (including regional domains `.com`, `.es`, `.com.mx`, `.co.uk`, `.de`, `.fr`, `.it`, `.co.jp`, `.ca`, `.com.br`, `.in`, `.com.au`), **Apple Music**, and **Deezer** playlist/album URLs under strict SSRF host/redirect validation, plus **CSV** (Exportify, Tune My Music, Tidal, Amazon exports), **M3U/M3U8**, and **TXT** tracklists.
  - **Format-aware YouTube matcher** (`4`-worker bounded concurrency with live progress & cancel support): **Audio (MP3)** prioritizes clean YouTube Music studio tracks (`Artist - Topic`, Auto-generated audio within `±3s`) over music videos/live covers, while **Video (MP4)** prioritizes Official Music Videos (`M/V`, `Official Video`, `VEVO`).
  - **Hidden Tauri WebView Amazon Music importer (`src-tauri/src/amazon_webview.rs`)**: Loads public Amazon Music playlists and albums in an isolated zero-IPC WebView2 window with GraphQL `afterCursor` pagination, Hornet/React Native Web DOM fallback, strict navigation allowlists, and localized error codes (`es`/`en`).
- **Fullscreen lyrics playback hotkeys**: Supports `ArrowLeft`/`ArrowRight`, `j`/`k`/`l`, `0`–`9` seek, and volume hotkeys inside standalone fullscreen `LyricsStage`.
- **Import playlist button** and automatic streaming URL detection in `AnalyzerView` opening `PlaylistImportModal`.
- **Signed app self-updater & CI release pipeline**: Configured `tauri-plugin-updater` + `tauri-plugin-process` with `AboutView` in-app update controls (`Check for updates` -> `Download & Install` -> `Restart now`) and `.github/workflows/release.yml` for publishing signed `latest.json` releases.

### Changed
- **Default compatibility codec**: Changed the default video codec selector to `VP9` (High quality) across `AnalyzerView`, `PlaylistImportModal`, and `AppSettings`.
- **Code splitting**: Lazy-loaded `LyricsStage` inside `CustomVideoPlayer` to eliminate mixed static/dynamic chunk warnings.

### Fixed
- **Trimmed clip downloads (`--download-sections`)**: Skips `--sponsorblock-remove` when a manual time-range clip trim is active so SponsorBlock no longer truncates trimmed clips.
- **Lyrics auto-scroll reset**: Resets playback time and scroll position back to the top when advancing to the next song.
- **Spotify >100-song playlists & Deezer pagination**: Added optional Spotify Web API OAuth2 (`client_credentials`) pagination in Settings + truncation notice with quick CSV/TXT fallback when Spotify's unauthenticated embed preview stops at 100 tracks; added automatic Deezer `tracks.next` pagination and larger SSE channel capacity (`1024`).
- **Fan-made MV rejection & YT Music fallback**: Rejects `FM/V`, `FMV`, fan channels, lyric/color-coded uploads, and unrequested language/edition tags (`Japanese Ver.`, `Remix`, `Live`); when Video mode finds no credible Official Music Video, automatically falls back cleanly to YouTube Music studio audio instead of fan-made videos.
- **Large TXT playlist matching speed & SSE stability**: Uses pooled YouTube HTTP search (`var ytInitialData`) with `yt-dlp` fallback and 6 concurrent workers, fixes Unicode/CJK tokenization and premature SSE cancellation on 300+ song lists in Vite dev mode, and surfaces incomplete-stream errors with retry.
- **Direct YouTube Music Songs API matching**: Queries YouTube Music's Songs Innertube endpoint (`music.youtube.com`) directly in Audio mode and Video-mode audio fallback so imported playlists receive clean official studio tracks instead of MVs, track videos, or fan-made edits (`SUBTITULADA AL ESPAÑOL`, `Empty Arena Effect`), and improves core title/edition scoring for Tune My Music TXT exports.
- **Automatic cookie-less retry on Windows browser DB lock**: Automatically retries `yt-dlp` metadata and download runs without `--cookies-from-browser` when Chromium/Windows locks or fails DPAPI decryption on a browser cookie database, and deduplicates repeated stderr error lines.

---

## `[1.4.0]` — `chang_dev` Branch

### Added
- **Batch multi-URL queueing**: Detects multi-line pasted links or dropped `.txt` URL lists in `AnalyzerView`, previewing extracted URLs in a compact Batch Queue Banner with Video/Audio quick selection and one-click **Queue all N links** (`src/utils/batchUrls.ts`).
- **Custom virtual playlists in Library**: Adds a **Custom** grouping tab in `LibraryView`, persistent playlist CRUD (`src/utils/customPlaylists.ts` in `localStorage`), quick-add `+` (`ListPlus`) popovers on every library card/row, rename/delete controls, and automatic pruning of files deleted from disk without duplicating files.

---

## `[1.3.0]` — `chang_dev` Branch

### Added
- **Video subtitles (`CC`)**: Extracts available manual & auto-caption language codes on analysis, offers an optional Subtitles selector in `AnalyzerView` (`--write-subs --write-auto-subs --sub-langs <lang> --convert-subs vtt --embed-subs`), discovers sibling `.vtt` sidecars via `local-media` / `/api/sidecars`, and adds a `CC` menu in `CustomVideoPlayer` loaded via safe `Blob` URLs.
- **Automatic synced lyrics (`.lrc`)**: Queries LRCLIB (`get` then `search` matched by duration) with a YouTube captions `.vtt`-to-`.lrc` fallback when downloading audio, saving `<stem>.lrc` next to the MP3; adds a `Mic2` synced lyrics drawer above `AudioPlayerBar` with live line highlighting, auto-scroll, and click-to-seek.

---

## `[1.2.0]` — `chang_dev` Branch

### Added
- **Trim clip (time range)** on single-video downloads (`--download-sections` + `--force-keyframes-at-cuts`) with `MM:SS` / `HH:MM:SS` validation (`src/utils/timeRange.ts`).
- **Split by chapters**: detects YouTube chapters in video metadata and splits multi-chapter uploads into numbered files inside a dedicated subfolder (`--split-chapters`), grouped cleanly in Library.

---

## `[1.1.0]` — `chang_dev` Branch

### Added
- **SponsorBlock presets** (`Off`, `Sponsors`, `Clean Music`, `All`) in Settings (`--sponsorblock-remove`), cutting sponsored segments and non-music intros/outros during download with `[ModifyChapters]` progress state.
- **Browser cookies selector** (`None`, `Chrome`, `Edge`, `Firefox`, `Brave`, `Opera`) passed to metadata lookup and downloads (`--cookies-from-browser`) for restricted links and private playlists, with actionable cookie-lock error hints.

---

## `[1.0.1]` — `chang_dev` Branch

### Added
- **Queue controls**: Cancel (kills the full `yt-dlp`/`ffmpeg` process tree), Retry and Remove buttons; new `cancelled` status and a `Merging...` stage while audio/video are muxed.
- **Persistent queue**: pending, failed, cancelled and completed tasks survive app restarts (`localStorage`).
- **Library playlist view**: toggle between *Flatten* and *By playlist*; playlist folder cards with cover, item count, **Play playlist** and drill-down. Folder badges in flatten mode.
- **Cached library thumbnails**: generated once with `ffmpeg` (480px JPEG) into the app cache instead of decoding every video on each scan.
- **Real engine status**: sidebar shows the installed `yt-dlp` version and FFmpeg availability.
- **Custom file names** for single downloads are now honored by the backend.
- **Title hover tooltips**: portal-based tooltips (`TitleTooltip`) across playlist entries, queue rows, library cards/folders, and the media player so truncated titles can be read in full.
- **Bottom docked audio & minimized video bar**: Spotify-style `AudioPlayerBar` with Shuffle, Previous/Next, Play/Pause (`Space`), Repeat (`off` / `all` / `one`), scrubbable seek bar, volume/`m` mute, Maximize button (showing thumbnail for audio), and zero-gap transitions when minimizing unpaused videos or advancing across mixed playlists.
- **Resume playback (`Off` / `Non-music` / `On`) & music detection**: detects music videos at download time via `yt-dlp` metadata, saves playback progress per file, pauses with a closable *"Continue from MM:SS?"* prompt on reopen, and skips the prompt when auto-advancing after a track ends.

### Changed
- **Error notifications**: error toasts now stay visible for `60s` and wrap long messages cleanly without clipping.
- **Light Mode hover & `m` mute shortcut**: fixed white-on-light hover contrast on tabs/pills and ensured `m` mutes/unmutes reliably even when the volume slider has focus.
- **Stabilized multi-video queue ETA**: added queue-level speed/ETA smoothing (`1.2s` display buckets + deadband), cumulative video+audio `totalBytes` preservation, `Merging...` network exclusion, duration-weighted session-median size estimation for pending items, and TCP slow-start / slot-turnover warm-up handling.
- **Playlist selection & YouTube Mix deduplication**: playlist selection tracks row indices so *Select all* / *Deselect all* always work on large playlists, and overlapping YouTube Mix (`RD...`) entries are deduplicated by video ID.
- **Authoritative disk sync in Library**: removed ghost re-injection of deleted files from persisted queue history and added automatic folder rescan on window focus.
- **Settings auto-save** on every change (manual *Save changes* button removed).
- Monotonic two-pass progress (video 0–90%, audio 90–99%) so the bar no longer resets mid-download.
- Library scan runs off the main thread (`spawn_blocking`) and recurses one level into playlist subfolders.
- Scheduler no longer re-runs on every progress tick; toast timers no longer overlap.
- Theme transitions only animate during a theme switch; removed per-row `backdrop-filter` for smoother scrolling.
- Window controls are hidden in web mode; Light Mode contrast fixes for scrollbar, speed pill, About tooltip and audio player.

### Removed
- Unused Capacitor, `plugin-deep-link`, `plugin-shell` dependencies and `capacitor.config.ts`.

---

## `[1.0.0]` — `chang_dev` Branch

### Added
- **Set-Based Player Navigation** ([`src/utils/playerNavigation.ts`](../src/utils/playerNavigation.ts), [`src/components/MediaModal.tsx`](../src/components/MediaModal.tsx), [`src/components/CustomVideoPlayer.tsx`](../src/components/CustomVideoPlayer.tsx)):
  - Wrap-around `getWrappedIndex` and `getAdjacentTask` helpers (`last -> first`, `first -> last`).
  - Automatic advance to the next item when a local video or audio track ends (`onEnded`).
  - Floating `<ChevronLeft>` / `<ChevronRight>` navigation buttons on the sides of `MediaModal`, plus `currentIndex / total` badge in the modal header.
  - Previous (`SkipBack`) and Next (`SkipForward`) buttons on the `CustomVideoPlayer` control bar.
  - Global `Shift+P` (Previous) and `Shift+N` (Next) keyboard shortcuts while the player modal is open (with `Shift+P` guarded against triggering Picture-in-Picture).
  - Additional player keyboard shortcuts in [`src/components/CustomVideoPlayer.tsx`](../src/components/CustomVideoPlayer.tsx): `0`–`9` for percentage bar seek (`0%`–`90%`), `,` / `.` for frame-by-frame stepping, and `Shift+,` / `Shift+.` to decrease/increase playback speed.
  - Active list/grid set wiring from [`LibraryView.tsx`](../src/components/LibraryView.tsx) and completed items from [`QueueView.tsx`](../src/components/QueueView.tsx) through [`App.tsx`](../src/App.tsx).
  - Unit tests in [`tests/playerNavigation.test.ts`](../tests/playerNavigation.test.ts).
  - Persistent player volume & mute state across videos and sessions via [`src/utils/playerVolume.ts`](../src/utils/playerVolume.ts) (`downplay_player_volume` in `localStorage`).
- **Playlist Analysis & Subfolder Downloads** (`a2ad723`):
  - Support for analyzing YouTube/media playlists and queuing all items in batch.
  - Saves playlist downloads inside a sanitized subfolder named after the playlist under the configured download directory.

### Changed
- **Security Hardening Across All Runtimes**:
  - Validated `http://` / `https://` URLs, inserted `--` before positional URLs in `yt-dlp`, and validated `--limit-rate` numerically across [`downloader.rs`](../src-tauri/src/downloader.rs), [`server.rs`](../src-tauri/src/bin/server.rs), and [`vite.config.ts`](../vite.config.ts).
  - Confined filesystem paths (`local-media://`, `open_media_file`, `scan_library_folder`, `start_download`, `/api/stream`, `/api/library`, `/api/open-location`, `/api/download`) to canonicalized safe user media roots and enforced strict media/image extension allowlists.
  - Bound [`server.rs`](../src-tauri/src/bin/server.rs) to `127.0.0.1` by default with optional `DOWNPLAY_API_TOKEN` auth, replaced wildcard CORS with explicit local/Tauri origins, enforced `Host`/`Origin` + `Content-Type: application/json` on Vite POST endpoints, and streamed non-Range responses in bounded chunks.
  - Synchronized `yt-dlp -U` updates with an async `RwLock` into writable `app_local_data_dir()/bin/`, gated debug binary paths behind `#[cfg(debug_assertions)]`, enabled a strict WebView2 CSP in [`tauri.conf.json`](../src-tauri/tauri.conf.json), and removed unused Tauri plugins and dead Electron/Capacitor shims.
- **Updated App Icons & Logo Presentation**:
  - Refreshed application icons across desktop/mobile bundles (`public/`, `src-tauri/icons/`) and removed white background padding in [`TopNavbar.tsx`](../src/components/TopNavbar.tsx) and [`AboutView.tsx`](../src/components/AboutView.tsx).
- **Responsive Player Modal Sizing**:
  - Replaced the fixed `max-w-4xl` modal width in [`MediaModal.tsx`](../src/components/MediaModal.tsx) with `sm:w-[80vw]` (10% margin on each side) and `max-h-[calc(92vh-7rem)]` on the video viewport so the player scales with the application window without clipping controls or footer.
- **Double-Click Behavior in Video Player**:
  - Simplified `handleVideoDoubleClick` in [`CustomVideoPlayer.tsx`](../src/components/CustomVideoPlayer.tsx) to toggle fullscreen anywhere on the video surface, removing side-area 10-second seek on double-click.

### Fixed
- **4K Playlist & `Best` Quality Selection with `Standard (H264)` Compatibility**:
  - Switched codec preference to `yt-dlp` `-S "res,fps,vcodec:<codec>"` so highest resolution (e.g., 4K VP9/AV1) always takes priority over H.264's 1080p ceiling while still preferring H.264 at `<=1080p`.
- **Download Speed & Remaining Time Stabilization**:
  - Widened EMA smoothing (`8s` window) with burst spike clamping, `800ms` synchronized display buckets, `0.5s` backend progress delta, and non-flip-flopping batch ETA estimation in [`downloadEma.ts`](../src/utils/downloadEma.ts).
- **Fullscreen Preservation Across Track Changes** (`8922fb9`):
  - Removed `key={task.filePath}` from `<CustomVideoPlayer>` in [`MediaModal.tsx`](../src/components/MediaModal.tsx) so switching to the next/previous video keeps the fullscreen container mounted instead of exiting fullscreen.
  - Reset playback progress, buffering, and error states on `src` changes while preserving playback speed and autoplay.

---

## `main` Branch — Post-`v0.9.0` Improvements

### Added
- **3-Mode Theme Switcher** (`d3a99fb`):
  - Added `system` / `light` / `dark` theme cycling with OS `prefers-color-scheme` resolution.
- **Internationalization (EN / ES)** (`6405170`):
  - Added full English and Spanish translations via [`src/i18n/translations.ts`](../src/i18n/translations.ts) and language selectors.
- **Custom Speed Limit & Unlimited Concurrency** (`66c4d63`):
  - Added custom bandwidth speed limit parsing/formatting and unlimited concurrent downloads option; removed channel subfolder grouping.
- **EMA Speed & ETA Estimation** (`4b22f61`):
  - Added time-weighted Exponential Moving Average (EMA) speed smoothing and aggregate queue ETA calculation.

### Fixed
- **Web Dev Mode Streaming & Folder Actions** (`197cead`, `8ac83e7`):
  - Improved local video HTTP Range streaming smoothness in web mode.
  - Enabled `/api/open-location` and `/api/pick-folder` endpoints in web dev mode and properly quoted `explorer.exe /select,<path>` on Windows using `windowsVerbatimArguments`.
- **Video Quality Extraction & Error Reporting** (`addd074`, `03809ed`):
  - Extracted real available resolutions from `yt-dlp` metadata, matched YouTube quality labels for portrait and ultrawide (`2:1`) videos, surfaced real analyzer errors, and filtered clipboard auto-paste to supported URLs.
- **Library, Player & Backend Polish** (`f009647`, `a2d2d06`, `ea45fe5`, `7295e89`):
  - Resolved `ffmpeg` PATH lookup and cleaned Rust compiler warnings.
  - Rendered video thumbnails in Library list view.
  - Updated keyboard arrow seek step to 5 seconds, fixed system player fallback, and removed redundant external player button.
  - Removed personal developer metadata from UI and docs.
