<div align="center">

<img src="./src-tauri/icons/128x128@2x.png" alt="Down-Play" width="88" height="88" />

# Down-Play

Desktop application for downloading, organizing, and playing local video and audio with synced lyrics.

[![Latest Release](https://img.shields.io/github/v/release/Fasutto/Down-Play?style=for-the-badge&color=f43f5e&label=Download)](https://github.com/Fasutto/Down-Play/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/Fasutto/Down-Play/total?style=for-the-badge&color=334155)](https://github.com/Fasutto/Down-Play/releases)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Fasutto/Down-Play/releases/latest)
[![Languages](https://img.shields.io/badge/Languages-9-10b981?style=for-the-badge)](#-themes--languages)

[**⬇ Download Installer (.exe)**](https://github.com/Fasutto/Down-Play/releases/latest) &nbsp;·&nbsp; [**📦 Download Portable (.zip)**](https://github.com/Fasutto/Down-Play/releases/latest) &nbsp;·&nbsp; [**📱 Android APK**](https://github.com/luischang07/Down-Play-Mobile/releases/latest) &nbsp;·&nbsp; [**📋 Changelog**](./docs/CHANGELOG.md)

<br />

<img src="./docs/images/library-oled.jpg" alt="Down-Play Library in OLED Theme" width="100%" />

</div>

---

## 🎵 Player & Synced Lyrics

Built-in audio and video player with a docked bottom control bar, full-screen view, Picture-in-Picture, shuffle with back/forward history, and synchronized lyrics:

- **Lyrics translation:** Switch between **Original**, **Dual** (translation underneath each line), or **Translated** across 9 languages.
- **Sync & manual lyrics:** Per-track `±0.5s` offset adjustment, LRCLIB manual search, and `.lrc` file import.
- **Batch lyrics download:** Download missing lyrics for a playlist and review unresolved tracks in a carousel.

<div align="center">
  <img src="./docs/images/lyrics-dual.jpg" alt="Synced lyrics with dual translation" width="100%" />
</div>

---

## ⬇ Downloads & Clip Trimming

- **Video & audio:** Download up to 4K UHD (2160p) `MP4` video or `MP3` audio with embedded cover art and metadata.
- **Clip trimming:** Zoomable range slider and millisecond (`MM:SS.mmm`) start/end controls.
- **Extra options:** SponsorBlock, subtitle selection, chapter splitting, batch URLs, speed limits, and pause/resume queue management.

<div align="center">
  <img src="./docs/images/downloader-trim.jpg" alt="Downloader with millisecond clip trimming" width="100%" />
</div>

---

## 📥 Playlist Import

Import playlists from **Spotify**, **Apple Music**, **Amazon Music**, **Deezer**, or local **CSV / M3U / TXT** files:

- Matches studio audio or official music videos with selectable alternatives per track.
- Detects duplicates already present in your local library.
- Includes a sign-in window for private or regional playlists.

<div align="center">
  <img src="./docs/images/playlist-import.jpg" alt="Import external playlist modal" width="90%" />
</div>

---

## 🎨 Themes & Languages

Includes **7 themes** (plus System auto) and **9 languages** (`EN`, `ES`, `ZH`, `HI`, `AR`, `FR`, `PT`, `KO`, `JA`), with adjustable UI zoom (`Ctrl + Scroll`).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/images/library-oled.jpg" alt="OLED Theme" width="100%" />
      <br />
      <sub><b>OLED</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/images/library-icecream.jpg" alt="Ice Cream Theme" width="100%" />
      <br />
      <sub><b>Ice Cream</b></sub>
    </td>
  </tr>
</table>

> Also includes **Light**, **Dark**, **Midnight**, **Forest**, and **Amethyst** — see [Themes Reference](./docs/THEMES.md).

---

## 🚀 Getting Started

1. Open the [**Latest Release**](https://github.com/Fasutto/Down-Play/releases/latest) page.
2. Download either:
   - **Installer (`Down-Play_*_x64-setup.exe`)** — standard Windows installation with automatic in-app updates.
   - **Portable (`Down-Play_*_x64_portable.zip`)** — unzip and run `Down-Play.exe` directly.
3. Paste a link or import a playlist — `yt-dlp` and `FFmpeg` are bundled inside.

---

<details>
<summary><b>⌨️ Keyboard Shortcuts</b></summary>

<br />

| Shortcut | Action |
| :--- | :--- |
| `Space` / `K` | Play / Pause |
| `←` / `→` (or `J` / `L`) | Seek backward / forward |
| `0` – `9` | Jump to `0%` – `90%` of track |
| `,` / `.` | Step frame backward / forward (paused video) |
| `Shift + ,` / `Shift + .` | Decrease / increase playback speed |
| `↑` / `↓` | Volume up / down |
| `M` | Mute / unmute |
| `F` or Double-click | Toggle fullscreen |
| `Shift + P` / `Shift + N` | Previous / Next track |
| `Ctrl + Scroll` / `Ctrl + 0` | Zoom UI / Reset zoom |
| `Esc` | Exit fullscreen or close modal |

</details>

<details>
<summary><b>💡 Tips & Troubleshooting</b></summary>

<br />

- **Preventing YouTube blocks, age-restricted videos, or private playlists:** Using browser cookies is recommended to avoid YouTube bot-check / rate-limit blocks (especially when downloading playlists). In **Settings → Browser cookies**, select **Firefox** (recommended on Windows) or load an exported `cookies.txt` file, then verify with the **Test cookies** button.
- **Private Spotify / Apple Music / Amazon Music playlists:** Use the **Sign in** button inside **Import playlist**, then retry. Saved sessions can be cleared in **Settings → Clear logins**.
- **Updates:** The download engine updates automatically on startup (or manually in **Settings**), and app updates can be checked in **About**.

</details>

---

## 🖥️ Platform Support

- **Windows (10 / 11):** Available now (Installer & Portable).
- **Android (8.0+ / API 26):** Available now — [**Down-Play Mobile**](https://github.com/luischang07/Down-Play-Mobile) ([**Download APK**](https://github.com/luischang07/Down-Play-Mobile/releases/latest)).
- **Linux:** In development.

---

<div align="center">

<sub>
  <b>For Developers:</b>
  <a href="./docs/DEVELOPMENT.md">Development &amp; Build</a> ·
  <a href="./docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="./docs/RELEASING.md">Releasing</a> ·
  <a href="./docs/CHANGELOG.md">Changelog</a> ·
  <a href="./SECURITY.md">Security</a>
</sub>

</div>
