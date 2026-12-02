# OrbitaMD

[![Build](https://github.com/dimared/orbita-md/actions/workflows/build.yml/badge.svg)](https://github.com/dimared/orbita-md/actions/workflows/build.yml)
[![v0.9.4 | 2026-12-02](https://img.shields.io/badge/v0.9.4-2026--12--02-blue?style=plastic)](https://github.com/dimared/orbita-md/releases/tag/v0.9.4)
[![License](https://img.shields.io/badge/license-MIT-green?style=plastic)](LICENSE)
[![Downloads | macOS · Windows · Linux](https://img.shields.io/badge/Downloads-macOS_%C2%B7_Windows_%C2%B7_Linux-orange?style=plastic&logo=github&logoColor=white)](https://github.com/dimared/orbita-md/releases/latest)

`Languages` | EN · RU

OrbitaMD is a local Markdown editor that runs in your browser. Open a folder on your computer and start writing. Your notes stay ordinary files on disk.

![OrbitaMD’s start screen in the Default black theme](docs/screenshots/welcome.jpg)

## Features

- **Four editor modes.** Write in Live Preview, edit the Markdown source, open a side-by-side preview, or switch to reading mode.
- **Mermaid diagrams.** Render diagrams offline. In Live Preview, click a diagram or move the cursor into it to edit its source. Move the cursor out to see the diagram again.
- **Visual tables.** Edit cells directly, move between them with Tab, add or remove rows and columns, and change column alignment. The result is a regular Markdown table.
- **Projects and loose files.** Search a folder, move and rename notes, or open an external file in its own tab alongside the project. Paste or drop an image to save it next to the note.
- **Git in the sidebar.** Review diffs, stage changes, switch branches, commit, pull and push. For automatic sync, choose whether to commit staged changes or all changes, then enable push or fast-forward pull as needed.
- **Themes and interface scale.** Choose a light or dark palette, follow the system appearance, and adjust the size of text and controls together.
- **Local startup.** Start the server at login on macOS, Windows or Linux. Choose whether it also opens a browser tab.

| Git sidebar | Editing a table in Live Preview |
| --- | --- |
| ![Git sidebar with one outgoing commit, a staged file and an untracked note](docs/screenshots/git.jpg) | ![An active time cell with row, column and alignment controls above the table](docs/screenshots/table.jpg) |

## Install a binary

**macOS.** Download the app ZIP for your Mac, unzip it and drag **OrbitaMD.app** to **Applications**. Open it from Finder or the Dock. The app includes Node.js. You can enable **Start at login** in Settings.

**Portable editions.** Extract the whole ZIP into a writable folder, keep its contents together and run the launcher below. All editions use your system Git for version control. [All downloads and source archives](https://github.com/dimared/orbita-md/releases/latest)

| Download | Processor | Run |
| --- | --- | --- |
| [macOS app](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-macos-arm64-app.zip) | Apple Silicon | Open `OrbitaMD.app` |
| [macOS app](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-macos-x64-app.zip) | Intel | Open `OrbitaMD.app` |
| [macOS portable](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-darwin-arm64.zip) | Apple Silicon | `./OrbitaMD` |
| [macOS portable](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-darwin-x64.zip) | Intel | `./OrbitaMD` |
| [Windows](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-win32-x64.zip) | Intel/AMD 64-bit | `OrbitaMD.exe` |
| [Linux (glibc)](https://github.com/dimared/orbita-md/releases/download/v0.9.4/orbita-md-0.9.4-linux-x64.zip) | Intel/AMD 64-bit | `./OrbitaMD` |

The launcher starts the server on loopback and opens your browser. Keep it running while editing. If port 8080 is already in use, stop the other instance or set the `PORT` environment variable. Linux native file dialogs use Zenity or KDialog, and trash uses GIO. The macOS and Windows packages do not carry a publisher certificate.

## Browser access

Opening OrbitaMD from the Dock or portable launcher connects the default browser automatically. On first use, a bookmark can open a second tab in that browser to complete the connection. Use **Get a code** to connect a different browser or profile. Match the request ID in the tab with the ID in the system dialog or interactive terminal. On Linux, automatic opening uses Python 3 and GIO, and the code dialog uses Zenity.

OrbitaMD sends a single-use link through the operating system. The ticket expires in one minute. Each browser session is specific to its hostname and port. It ends when the server stops or after 90 days. The server checks it before serving notes, attachments, file events, Git and settings. Entering a new path outside previously opened locations requires local approval. Restart OrbitaMD to revoke all current sessions.

## Build from source

Install Node.js 24 LTS, then run the following in the repository on Linux, Windows or macOS:

```sh
npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open [localhost:8080](http://localhost:8080). For live development, run `pnpm dev`. On macOS, `pnpm app:macos` also builds a Dock launcher linked to your checkout and local Node.js installation.

## Updates

OrbitaMD checks this repository for new releases automatically. To check now, choose **Settings → Check for updates**.
