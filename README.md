![Crust: videos, music and photos from your computer to your TV, via Chromecast, AirPlay and DLNA](docs/title.en.png)

**English** | [Italiano](README.it.md)

# Crust

[![Latest version](https://img.shields.io/github/v/release/riccardogrossano/crust?label=version&color=blue)](https://github.com/riccardogrossano/crust/releases/latest)
[![Tests](https://github.com/riccardogrossano/crust/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/riccardogrossano/crust/actions/workflows/test.yml)
[![Release builds](https://github.com/riccardogrossano/crust/actions/workflows/release.yml/badge.svg)](https://github.com/riccardogrossano/crust/actions/workflows/release.yml)
[![License](https://img.shields.io/github/license/riccardogrossano/crust?color=blue)](LICENSE)

A desktop app that sends the videos, music and photos on your computer to your TV, via Chromecast, AirPlay or DLNA.

Developed and tested on macOS. The code is meant to support Windows and Linux too, but it has not been tried there yet. The interface is in English, Italian, Spanish, French or German, like your computer; you can change it in the settings.

## Download

Get the latest version from the [releases page](https://github.com/riccardogrossano/crust/releases/latest):

| System | File |
|---|---|
| Mac with an Apple chip (M1 or later) | `aarch64.dmg` |
| Mac with an Intel chip | `x64.dmg` |
| Windows | `x64-setup.exe` |
| Debian, Ubuntu | `.deb` |
| Fedora, openSUSE | `.rpm` |
| Other Linux systems | `.AppImage` |

The app is not signed with a paid certificate, so your system shows a warning the first time:

- **macOS:** try to open Crust once, then go to *System Settings → Privacy & Security* and choose *Open Anyway*.
- **Windows:** choose *More info → Run anyway*.

The computer and the TV must be on the same network. The first time you open Crust, macOS may ask for access to the local network and for incoming connections: allow both, otherwise the TV does not show up or cannot receive the file.

The TV downloads the file from your computer, so Crust must stay open. Closing it also stops playback.

## Features

- **Queue:** add files with the button or by dropping them, reorder them and switch between them, even while casting. Videos and music move on by themselves, photos by hand.
- **Seek bar with frames:** shows the frame under the pointer, both to move through a video and to choose where to start.
- **Recent files:** the last 20 files you opened, with the point you reached in videos. Files that no longer exist disappear on their own.
- **Subtitles:** `.srt` and `.vtt` files next to the video (`film.srt`, `film.en.srt`), picked by hand or embedded in the video.
- **Audio language and speed:** change them while watching; playback resumes from the same point.
- **Light or dark:** follows the computer; you can choose one in the settings.
- **Keyboard:** while casting, space to pause and the left and right arrows to skip 10 seconds. The same commands, and a few more, are in the *Playback* menu.
- **Locked screen:** the computer does not go to sleep on its own while casting (Linux needs systemd). Closing the lid still interrupts playback.
- **Torrents:** open a magnet link or a `.torrent` file and watch a video while it downloads. See [Torrents](#torrents).
- **Updates:** at startup Crust asks GitHub whether there is a newer version, and installs it only if you choose to. You can also check at any time from the menu, with *Help → Check for Updates*, or in the settings. Nothing else is sent.

## Torrents

**Use only legal and safe files:** free works, in the public domain or that you have the right to download, from sources you trust. Crust does not check the content: you are responsible for it.

- Everyone in the same torrent can see your IP address, as with any torrent app. Crust does not hide it.
- Crust only downloads: it does not send the files to others and accepts no connections from them.
- It lists only videos, music and photos, and downloads about 300 MB after the point you are watching. You can choose to download the whole file at once, while watching. The files take up space on the disk and are deleted when Crust closes or no torrent is left in the queue. They do not appear in the recent files.
- With few people sending the file, playback may stop to wait, above all after a jump. Embedded subtitles and audio language come when the file is complete; the frames on the seek bar, where it has already been downloaded.

## What works with what

| | Chromecast | AirPlay | DLNA |
|---|---|---|---|
| System | all | macOS only | all |
| Videos | yes | yes, except MKV and WebM | yes |
| Music | yes | yes, except OGG | yes |
| Photos | yes | no | depends on the TV |
| Audio language | yes | no | yes |
| Subtitles | yes | no | embedded ones, if the TV handles them |
| Speed | yes | no | no |

By default Crust prefers Chromecast, then AirPlay, then DLNA. Google speakers are picked by themselves only for music. You can choose another device from the menu, and Crust remembers it: when it is not available, Crust says so instead of using another one.

Supported formats are MP4, M4V, MOV, WebM, MKV, MP3, M4A, AAC, FLAC, WAV, OGG, JPG, PNG, GIF and WebP. Video is never re-encoded, so the TV must support its format: MP4 with H.264 and AAC is the safest choice.

## Building from source

You need Node.js, Rust 1.94 or later and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev     # development
npm run tauri build   # installable app
```

The released apps include a reduced [FFmpeg](https://ffmpeg.org), with [dav1d](https://code.videolan.org/videolan/dav1d) for AV1. Crust uses it for the frames on the seek bar, embedded subtitles, the audio language, and the speed of files whose audio the TV cannot speed up, such as AC3. An app built as above uses the FFmpeg installed on your computer, if any. To build and use the reduced one:

```sh
scripts/ffmpeg.sh     # needs meson, ninja, pkg-config and, on Intel, nasm
npm run tauri build -- --config '{"bundle":{"externalBin":["binaries/crust-ffmpeg","binaries/crust-ffprobe"]}}'
```

To change language or speed, Crust may create a temporary copy, about as big as the video. It deletes the copy when you open another file or close the app.

## Tests

```sh
npx playwright install webkit      # first time only
npm test                           # interface, with a simulated TV
cd src-tauri && cargo test --lib   # Rust code
```

## How it works

The interface is written in React and TypeScript (`src/`), the rest in Rust with Tauri 2 (`src-tauri/src/`).

- `media.rs`: the HTTP server the TV downloads the file from. It exposes only the open file and its subtitles to the network, behind a random address.
- `chromecast.rs`: device discovery (mDNS) and Google Cast commands.
- `dlna.rs`: device discovery (SSDP) and DLNA commands.
- `ffmpeg.rs`: everything that uses FFmpeg.
- `src/airplay.ts`: AirPlay, through the macOS system menu.

Technical decisions and the tests done on a real TV are in [CLAUDE.md](CLAUDE.md), in Italian.

## License

Copyright © 2026-2027 Riccardo Grossano. Crust is free software under the [GNU GPL 3.0](LICENSE) or any later version, and comes with no warranty: you can use, change and share it, and whoever gets your version must be able to get its code under the same license.

The app includes the licenses of the libraries it uses, in `licenses.txt`.
