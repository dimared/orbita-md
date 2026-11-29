# OrbitaMD

[![Build](https://github.com/dimared/orbita-md/actions/workflows/build.yml/badge.svg)](https://github.com/dimared/orbita-md/actions/workflows/build.yml)
[![Release](https://img.shields.io/badge/release-v0.9.0-blue)](https://github.com/dimared/orbita-md/releases/tag/v0.9.0)
[![Release date](https://img.shields.io/badge/released-2026--11--29-lightgrey)](https://github.com/dimared/orbita-md/releases/tag/v0.9.0)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Downloads: binaries and source](https://img.shields.io/badge/Downloads-binaries_%26_source-orange)](https://github.com/dimared/orbita-md/releases/latest)

`Languages` | <span title="English documentation">EN</span> <span title="Russian interface">RU</span>

OrbitaMD is a local Markdown editor that runs in your browser. Open a folder, edit in Live Preview or side by side with the source, search your notes, and commit or sync with Git. Your notes stay ordinary files on disk.

## Install a binary

Download the ZIP for your computer from [GitHub Releases](https://github.com/dimared/orbita-md/releases/latest). Extract the **whole archive** into a folder you own and keep its contents together. Node.js is bundled. Install Git separately to use version control.

| Download | Processor | Run |
| --- | --- | --- |
| [macOS](https://github.com/dimared/orbita-md/releases/download/v0.9.0/orbita-md-0.9.0-darwin-arm64.zip) | Apple Silicon | `./OrbitaMD` |
| [macOS](https://github.com/dimared/orbita-md/releases/download/v0.9.0/orbita-md-0.9.0-darwin-x64.zip) | Intel | `./OrbitaMD` |
| [Windows](https://github.com/dimared/orbita-md/releases/download/v0.9.0/orbita-md-0.9.0-win32-x64.zip) | Intel/AMD 64-bit | `OrbitaMD.exe` |
| [Linux (glibc)](https://github.com/dimared/orbita-md/releases/download/v0.9.0/orbita-md-0.9.0-linux-x64.zip) | Intel/AMD 64-bit | `./OrbitaMD` |

The launcher starts the server on loopback and opens your browser. Keep it running while editing. If port 8080 is already in use, stop the other instance or set the `PORT` environment variable. Linux native file dialogs use Zenity or KDialog, and trash uses GIO. The macOS and Windows packages do not carry a publisher certificate.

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

A small version button appears when a newer stable release is available. In a binary installation, confirm to download the matching archive, check its SHA-256 against GitHub's release metadata, save your open files and restart. The launcher checks the new server before switching versions and cleaning up the previous runtime. Source checkouts link to the release. For **private** releases, sign in with the GitHub CLI (`gh auth login`) using an account with repository read access. Public releases need no account.

The portable launcher keeps project settings and the Git journal in the user's configuration directory under `OrbitaMD`. Browser settings belong to the local origin. Reuse the same hostname and port to restore your tabs.

## Maintainers

Set the version in `package.json`, update the release badges and download links above, and push the matching `vX.Y.Z` tag. GitHub Actions builds the frontend once, packages four platforms and publishes the ZIPs and `SHA256SUMS` together. Regular pushes and pull requests run the frontend build. [Build workflow](.github/workflows/build.yml)
