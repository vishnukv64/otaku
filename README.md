<p align="center">
  <img src="docs/logo-kana.svg" alt="Otaku logo, the katakana オ" width="112" height="112">
</p>

<h1 align="center">Otaku</h1>
<p align="center">Watch anime and read manga on your Mac, phone and PC. One library, synced, with your phone as the remote.</p>

<p align="center">
  <a href="https://github.com/vishnukv64/otaku/releases/latest"><img src="https://img.shields.io/github/v/release/vishnukv64/otaku?style=flat-square&color=2747D6" alt="Latest Release"></a>
  <a href="https://github.com/vishnukv64/otaku/releases"><img src="https://img.shields.io/github/downloads/vishnukv64/otaku/total?style=flat-square&color=15151A" alt="Downloads"></a>
  <a href="https://github.com/vishnukv64/otaku/blob/main/LICENSE"><img src="https://img.shields.io/github/license/vishnukv64/otaku?style=flat-square" alt="License"></a>
</p>

<p align="center">
  <img src="docs/screenshots/home-screen.png" alt="Otaku home in the night theme" width="860">
</p>

Otaku is a cross-platform app for streaming anime and reading manga, built with Tauri, React and Rust. It runs on macOS, Windows, Linux, Android and iOS. The interface is laid out like a magazine (serif headings, plain rules, one cobalt accent) and comes in two themes: paper for the day and night for the evening.

---

## Highlights

- **Stream anime** from several sources behind one search, with HLS quality selection, sub/dub, skip intro and resume
- **Read manga** paged (left-to-right or right-to-left), as a double spread or as a webtoon scroll
- **Phone as remote** (experimental, opt-in): pair a phone with the Mac by QR code, then play, pause, seek and skip from the couch, or hand the episode over to the phone
- **Sync** (experimental, opt-in): library, watch progress and reading position move between paired devices over your Wi-Fi, or through a relay you host
- **Offline downloads** for episodes and chapters
- **Native notifications** for new episodes, finished downloads and updates, delivered to the system notification centre
- **Paper and night themes**, chosen by hand or following the system

---

## Table of Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [System Requirements](#system-requirements)
- [Installation](#installation)
  - [Download Pre-built Binaries](#download-pre-built-binaries)
  - [Windows Installation](#windows-installation)
  - [macOS Installation](#macos-installation)
  - [Linux Installation](#linux-installation)
  - [Android and iOS](#android-and-ios)
- [Building from Source](#building-from-source)
- [Usage Guide](#usage-guide)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Configuration](#configuration)
- [Extension System](#extension-system)
- [Troubleshooting](#troubleshooting)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [License](#license)
- [Disclaimer](#disclaimer)

---

## Features

### Anime Streaming

- Sources: **KickAssAnime** and **Anikoto**; with the extended catalog turned on, restricted titles come from **hstream**, with **haho.moe** as its fallback
- Full HLS (HTTP Live Streaming) support with automatic quality adjustment
- Manual quality selection: 1080p, 720p, 480p, 360p
- Multiple servers per episode with easy switching
- Sub and dub where the source has both; skip-intro button
- Next/previous episode controls and automatic progress saving with resume
- Picture-in-picture mini player and native fullscreen
- Download episodes for offline viewing

### Manga Reading

- Source: **Mangakakalot**
- Reading modes:
  - **Paged** left-to-right or right-to-left
  - **Double page** (manga spread view)
  - **Webtoon** continuous vertical scroll
- Tap zones on the phone (left 30% / centre 40% / right 30%), pinch to zoom and pan
- Chapter navigation with progress tracking and resume
- Download chapters for offline reading

### Phone as Remote and Sync (experimental)

Off by default. Turn it on in **Settings → Pair & sync** on both the Mac and the phone; while it is off, Otaku opens no sync listener, advertises nothing on the network and contacts no relay.

- Pair a phone with the Mac from the **Pair** page by scanning a QR code
- The phone shows what the Mac is playing and controls it: play/pause, seek, ±10 s, skip intro, volume and fullscreen
- Hand an episode over from the Mac to the phone, or back, at the same position
- Library, favourites, watch progress and reading position sync between paired devices
- Works over the local network (found again over Bonjour when the Mac's IP changes)
- There is no hosted relay. To sync when the devices are on different networks, set the URL of a relay you run (`wss://…`) in Settings → Pair & sync

### Library Management

- Unified library for both anime and manga
- Status tracking: Watching/Reading, Completed, Plan to Watch/Read, On Hold, Dropped
- Favourites and custom tags
- Watch/read history across all episodes and chapters
- Continue watching and continue reading on the home page

### Notifications

- **Native system notifications** for new episodes and chapters, finished or failed downloads and app updates (macOS, Windows, Linux, Android and iOS)
- **Release checks** run in the background for ongoing series in your library (6h, 12h, 24h or 48h), with a "Check now" button
- Every notification is also kept in the in-app notification list until you clear it
- Quick confirmations (added to library, status changed) stay silent instead of popping up

### Discovery and Search

- Spotlight search (`Cmd/Ctrl + K`) with results as you type
- Browse anime and manga separately; trending, top rated, this season and by genre
- Weekly airing schedule
- Multi-genre filtering
- Recommendations based on what you watch

### Download Manager

- Download single episodes, selected episodes or whole series
- Real-time progress, pause, resume and cancel
- Optional auto-delete of watched episodes
- Storage usage per series

### Interface

- **Paper** (light) and **night** themes, set by hand or following the system
- Serif editorial layout with one cobalt accent, the same on desktop and phone
- Phone layout with a bottom tab bar, a landscape player and a full-screen reader
- Keyboard-first navigation on desktop

### Technical Highlights

- Native performance with a Rust backend and a small memory footprint compared to Electron apps
- SQLite database for local data
- Modular extension system for content sources, run in a sandbox
- Automatic app updates with changelog notifications

---

## Screenshots

### Desktop

| Home (night)                                       | Anime detail                                               |
| -------------------------------------------------- | ---------------------------------------------------------- |
| ![Home](docs/screenshots/home-screen.png)          | ![Anime detail](docs/screenshots/anime-details-modal.png)  |
| **Video player**                                   | **Manga reader**                                           |
| ![Video player](docs/screenshots/video-player.png) | ![Manga reader](docs/screenshots/manga-reader.png)         |
| **Anime browser**                                  | **Manga detail**                                           |
| ![Anime](docs/screenshots/anime-browser.png)       | ![Manga detail](docs/screenshots/manga-details.png)        |
| **Library**                                        | **Downloads**                                              |
| ![Library](docs/screenshots/library-view.png)      | ![Downloads](docs/screenshots/download-manager.png)        |
| **Home (paper theme)**                             | **Settings**                                               |
| ![Paper](docs/screenshots/continue-watching.png)   | ![Settings](docs/screenshots/settings-page.png)            |
| **Search**                                         | **Notifications**                                          |
| ![Search](docs/screenshots/search-results.png)     | ![Notifications](docs/screenshots/notification-center.png) |

### Phone

| Home                                                                            | Detail                                                                              | Reader                                                                              | Remote                                                                              |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| <img src="docs/screenshots/phone-home-night.webp" width="200" alt="Phone home"> | <img src="docs/screenshots/phone-detail-night.webp" width="200" alt="Phone detail"> | <img src="docs/screenshots/phone-reader-night.webp" width="200" alt="Phone reader"> | <img src="docs/screenshots/phone-remote-night.webp" width="200" alt="Phone remote"> |

<p align="center"><img src="docs/screenshots/phone-player-night.webp" width="600" alt="Phone player in landscape"></p>

---

## System Requirements

### Minimum Requirements

| Component        | Windows                  | macOS                  | Linux                     |
| ---------------- | ------------------------ | ---------------------- | ------------------------- |
| Operating System | Windows 10 version 1803+ | macOS 10.15 Catalina+  | Ubuntu 20.04, Fedora 33+  |
| Processor        | 64-bit Intel or AMD      | Intel or Apple Silicon | 64-bit Intel, AMD, or ARM |
| Memory           | 4 GB RAM                 | 4 GB RAM               | 4 GB RAM                  |
| Storage          | 200 MB for application   | 200 MB for application | 200 MB for application    |
| Display          | 1280 x 720 minimum       | 1280 x 720 minimum     | 1280 x 720 minimum        |
| Network          | Broadband connection     | Broadband connection   | Broadband connection      |

### Recommended Requirements

| Component | Specification                            |
| --------- | ---------------------------------------- |
| Memory    | 8 GB RAM or more                         |
| Storage   | SSD with 20 GB+ free space for downloads |
| Display   | 1920 x 1080 or higher resolution         |
| Network   | 25 Mbps or faster for HD streaming       |

### Platform-Specific Requirements

**Windows:**

- Microsoft Edge WebView2 Runtime (automatically installed if not present)
- Visual C++ Redistributable (included with installer)

**macOS:**

- No additional runtime dependencies required
- Rosetta 2 for Apple Silicon when running Intel builds (automatic)

**Linux:**

- WebKitGTK 4.1
- libappindicator3 or libayatana-appindicator3
- GStreamer with appropriate codecs for media playback

---

## Installation

### Download Pre-built Binaries

Pre-built installers and packages are available for all supported platforms on the GitHub Releases page.

**Latest Release:** [https://github.com/vishnukv64/otaku/releases/latest](https://github.com/vishnukv64/otaku/releases/latest)

**All Releases:** [https://github.com/vishnukv64/otaku/releases](https://github.com/vishnukv64/otaku/releases)

### Available Downloads

| Platform | Architecture          | Filename                       | Description                                         |
| -------- | --------------------- | ------------------------------ | --------------------------------------------------- |
| Windows  | x64 (Intel/AMD)       | `otaku_VERSION_x64-setup.exe`  | NSIS installer with automatic WebView2 installation |
| Windows  | x64 (Intel/AMD)       | `otaku_VERSION_x64_en-US.msi`  | MSI package for enterprise deployment               |
| macOS    | ARM64 (Apple Silicon) | `otaku_VERSION_aarch64.dmg`    | Disk image for M1, M2, M3 Macs                      |
| macOS    | x64 (Intel)           | `otaku_VERSION_x64.dmg`        | Disk image for Intel-based Macs                     |
| Linux    | x64 (Intel/AMD)       | `otaku_VERSION_amd64.deb`      | Debian package for Ubuntu, Debian, and derivatives  |
| Linux    | x64 (Intel/AMD)       | `otaku_VERSION_amd64.rpm`      | RPM package for Fedora, RHEL, and derivatives       |
| Linux    | x64 (Intel/AMD)       | `otaku_VERSION_amd64.AppImage` | Portable AppImage requiring no installation         |

Replace `VERSION` with the actual version number (e.g., `0.2.0`).

---

### Windows Installation

#### Method 1: NSIS Installer (Recommended)

1. Download `otaku_VERSION_x64-setup.exe` from the releases page
2. Run the downloaded installer
3. If prompted by Windows SmartScreen, click "More info" then "Run anyway"
4. Follow the installation wizard
5. Launch Otaku from the Start Menu or desktop shortcut

The installer will automatically download and install Microsoft Edge WebView2 Runtime if not present.

#### Method 2: MSI Package

**Silent Installation (Command Line):**

```powershell
msiexec /i otaku_VERSION_x64_en-US.msi /quiet
```

---

### macOS Installation

#### Homebrew (Recommended)

Otaku ships a Homebrew Cask (via the [`vishnukv64/homebrew-otaku`](https://github.com/vishnukv64/homebrew-otaku) tap) that auto-selects the right DMG for your Mac's architecture:

```bash
brew tap vishnukv64/otaku
brew install --cask otaku
```

Or, in a single command:

```bash
brew install --cask vishnukv64/otaku/otaku
```

To upgrade later:

```bash
brew upgrade --cask otaku
```

The app also self-updates via the in-app updater.

#### Manual DMG Install

1. Determine your Mac's architecture: Apple menu → "About This Mac" → "Chip"
   - "Apple M1/M2/M3" → download `aarch64.dmg`
   - "Intel Core" → download `x64.dmg`
2. Double-click to mount, drag Otaku to Applications
3. On first launch, if blocked by Gatekeeper, run:
   ```bash
   xattr -cr /Applications/otaku.app
   ```

---

### Linux Installation

#### Debian/Ubuntu

```bash
sudo apt install ./otaku_VERSION_amd64.deb
```

#### Fedora

```bash
sudo dnf install ./otaku_VERSION_amd64.rpm
```

#### AppImage (Universal)

```bash
chmod +x otaku_VERSION_amd64.AppImage
./otaku_VERSION_amd64.AppImage
```

---

### Android and iOS

**Android:** download `otaku_VERSION_aarch64.apk` from the releases page and open it on the phone. Allow installing from your browser or file manager when Android asks.

**iOS:** an IPA is attached to releases that were built with Apple signing. Install it with your usual sideloading tool. Once installed, open **Pair** on the Mac and scan the QR code with the phone to use it as a remote and to sync your library.

---

## Building from Source

### Prerequisites

| Tool    | Minimum Version | Purpose                |
| ------- | --------------- | ---------------------- |
| Node.js | 18.0            | JavaScript runtime     |
| pnpm    | 8.0             | Package manager        |
| Rust    | 1.70            | Backend compilation    |
| Git     | 2.0             | Source code management |

### Platform-Specific Dependencies

**Ubuntu/Debian:**

```bash
sudo apt install -y build-essential libssl-dev libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf
```

**Fedora:**

```bash
sudo dnf groupinstall "Development Tools"
sudo dnf install openssl-devel webkit2gtk4.1-devel libappindicator-gtk3-devel librsvg2-devel
```

**macOS:**

```bash
xcode-select --install
```

### Building

```bash
# Clone the repository
git clone https://github.com/vishnukv64/otaku.git
cd otaku

# Install dependencies
pnpm install

# Run in development mode
pnpm tauri dev

# Build for production
pnpm tauri build
```

---

## Usage Guide

### Browsing and Searching

1. Click **Anime** or **Manga** in the navigation bar
2. Use the search bar to find specific titles
3. Click genre tags to filter content
4. Select multiple genres for combined filtering

### Watching Anime

1. Click on any anime card to open details
2. Click "Watch Now" or select a specific episode
3. In the video player:
   - Use quality/server buttons to change source
   - Press **N**/**P** for next/previous episode
   - Progress auto-saves for resuming later

### Reading Manga

1. Click on any manga card to open details
2. Click "Read Now" or select a specific chapter
3. In the manga reader:
   - Use arrow keys or click to navigate pages
   - Press **M** to change reading mode
   - Progress auto-saves for resuming later

### Managing Your Library

1. Navigate to **Library** in the navigation bar
2. Toggle between Anime and Manga tabs
3. Filter by status: Watching, Completed, Plan to Watch, etc.
4. Add items from their detail modals
5. Right-click items to change status

### Release Notifications

1. Click the **bell icon** in the navigation bar
2. Switch to **Releases** tab for new episode/chapter alerts
3. Configure auto-check interval via the settings gear
4. Click "Check Now" for immediate checking
5. Click notification actions to jump directly to new content

### Downloading Content

1. Open anime/manga details
2. Click "Download All" or "Select Episodes/Chapters"
3. Monitor progress in the Downloads section
4. Downloaded content shows a green indicator
5. Access offline content anytime without internet

---

## Keyboard Shortcuts

### Global

| Shortcut       | Action                         |
| -------------- | ------------------------------ |
| `Cmd/Ctrl + K` | Open spotlight search          |
| `/`            | Focus search bar               |
| `Escape`       | Close modal or exit fullscreen |

### Video Player

| Shortcut      | Action             |
| ------------- | ------------------ |
| `Space` / `K` | Toggle play/pause  |
| `F`           | Toggle fullscreen  |
| `M`           | Toggle mute        |
| `←` / `→`     | Seek -10s / +10s   |
| `↑` / `↓`     | Volume +10% / -10% |
| `N`           | Next episode       |
| `P`           | Previous episode   |
| `0-9`         | Seek to 0%-90%     |

### Manga Reader

| Shortcut  | Action               |
| --------- | -------------------- |
| `←` / `→` | Previous / Next page |
| `Space`   | Next page            |
| `M`       | Cycle reading mode   |
| `F`       | Toggle fullscreen    |
| `N`       | Next chapter         |
| `P`       | Previous chapter     |
| `Escape`  | Exit reader          |

---

## Configuration

### Data Storage Locations

**Windows:**

```
%APPDATA%\com.otaku.player\
```

**macOS:**

```
~/Library/Application Support/com.otaku.player/
```

**Linux:**

```
~/.config/com.otaku.player/
~/.local/share/com.otaku.player/
```

### Database

Otaku uses SQLite for local data storage containing:

- Watch and reading history with progress
- Library entries and status
- Media metadata cache
- Download records
- Notification history
- Release tracking data

---

## Extension System

Otaku uses a modular extension system to support multiple content sources.

### Security Model

- Extensions run in a QuickJS sandbox without filesystem access
- Network requests are limited to whitelisted domains
- No access to Node.js or browser APIs
- All communication through a defined interface

### Extension Interface

| Method                             | Purpose                         |
| ---------------------------------- | ------------------------------- |
| `search(query, page)`              | Search for anime/manga by title |
| `discover(page, sortType, genres)` | Browse with filters             |
| `getDetails(id)`                   | Get detailed information        |
| `getSources(episodeId)`            | Get video sources (anime)       |
| `getChapterImages(chapterId)`      | Get chapter images (manga)      |
| `getTags(page)`                    | Get available genres and tags   |

---

## Troubleshooting

### Application Won't Start

**Windows:** Ensure WebView2 Runtime is installed. Reinstall if necessary.

**macOS:** Run `xattr -cr /Applications/otaku.app` to remove quarantine.

**Linux:** Verify dependencies are installed. Run from terminal to see errors.

### Video/Manga Won't Load

1. Check your internet connection
2. Try switching to a different server
3. Try a lower quality setting
4. Wait and retry (server may be temporarily unavailable)

### Downloads Fail

1. Ensure sufficient disk space
2. Check downloads folder is writable
3. Try a different server source

### Reset Application

**Warning:** This deletes all data including library and history.

```bash
# macOS
rm -rf ~/Library/Application\ Support/com.otaku.player

# Linux
rm -rf ~/.config/com.otaku.player ~/.local/share/com.otaku.player

# Windows (PowerShell)
Remove-Item -Recurse -Force "$env:APPDATA\com.otaku.player"
```

### Reporting Bugs

Include: OS version, app version, steps to reproduce, expected vs actual behavior, logs/screenshots.

Submit issues: [https://github.com/vishnukv64/otaku/issues](https://github.com/vishnukv64/otaku/issues)

---

## Tech Stack

### Frontend

| Technology      | Purpose               |
| --------------- | --------------------- |
| React 18        | UI framework          |
| TypeScript 5    | Type-safe JavaScript  |
| Tailwind CSS 4  | Utility-first styling |
| Zustand 5       | State management      |
| TanStack Router | Client-side routing   |
| Vite 6          | Build tool            |
| HLS.js          | HTTP Live Streaming   |

### Backend

| Technology | Purpose                           |
| ---------- | --------------------------------- |
| Tauri 2    | Desktop application framework     |
| Rust       | Backend language                  |
| SQLite     | Local database                    |
| QuickJS    | JavaScript sandbox for extensions |
| Tokio      | Async runtime                     |
| Axum       | HTTP server for video streaming   |
| SQLx       | Database toolkit                  |

---

## Project Structure

```
otaku/
├── src/                        # Frontend source
│   ├── components/
│   │   ├── layout/             # AppShell, TopNav
│   │   ├── media/              # MediaCard, MediaDetailModal, MangaDetailModal
│   │   ├── player/             # VideoPlayer, DownloadManager
│   │   ├── reader/             # MangaReader
│   │   └── notifications/      # NotificationCenter
│   ├── routes/                 # Page components
│   ├── store/                  # Zustand stores
│   ├── hooks/                  # Custom React hooks
│   └── utils/                  # Utilities, Tauri commands
├── src-tauri/                  # Backend source
│   ├── src/
│   │   ├── commands.rs         # Tauri command handlers
│   │   ├── extensions/         # Extension system
│   │   ├── database/           # SQLite operations
│   │   ├── downloads/          # Download manager
│   │   ├── notifications.rs    # Notification system
│   │   ├── release_checker.rs  # Release tracking
│   │   └── video_server.rs     # Local video server
│   ├── migrations/             # Database migrations
│   └── extensions/             # Bundled extensions
└── docs/                       # GitHub Pages landing page
    ├── index.html              # Landing page
    ├── styles.css              # Styling
    ├── script.js               # OS detection and downloads
    └── screenshots/            # Application screenshots
```

---

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.

---

## Disclaimer

This application is intended for educational and personal use only. The developers do not host, store, or distribute any copyrighted content. All media content is retrieved from third-party sources through user-installed extensions. Users are solely responsible for ensuring they have the legal right to access content in their jurisdiction.

By using this application, you agree to comply with all applicable laws and regulations regarding digital media consumption.

---

## Acknowledgments

- [Tauri](https://tauri.app/) — Cross-platform desktop framework
- [React](https://react.dev/) — UI library
- [Rust](https://www.rust-lang.org/) — Backend language
- [Tailwind CSS](https://tailwindcss.com/) — CSS framework
- [HLS.js](https://github.com/video-dev/hls.js/) — HLS playback
- [QuickJS](https://bellard.org/quickjs/) — JavaScript sandbox

Special thanks to the open-source community for their continuous contributions.
