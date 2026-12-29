<img src="public/favicon.svg" width="72" alt="">

# Synkro

Play your computer's sound on everyone's phone and earbuds, together, over your own Wi-Fi.
Watch a film without speakers, run a silent disco, or let someone listen at their own volume.
Listeners scan a QR code; they install nothing.

![The Synkro dashboard](docs/dashboard.png)

## Install the app

| Computer | File | Do this |
| --- | --- | --- |
| Windows 10 or 11 | [Synkro-Setup.exe](https://github.com/AthinNazmul/synkro/releases/latest/download/Synkro-Setup.exe) | Double-click it |
| Ubuntu, Debian, Mint | [Synkro-linux-amd64.deb](https://github.com/AthinNazmul/synkro/releases/latest/download/Synkro-linux-amd64.deb) | Open it with the software installer, or `sudo apt install ./Synkro-linux-amd64.deb` |
| Other Linux | [Synkro-linux-x86_64.AppImage](https://github.com/AthinNazmul/synkro/releases/latest/download/Synkro-linux-x86_64.AppImage) | Allow it to run as a program, then double-click it |

Nothing else is needed, not even Node.js. Closing the window stops Synkro.
Old versions of AppImageLauncher cannot open the AppImage; use the `.deb` there.
Windows warns about an unknown publisher until the installer is signed.
Sharing a single browser tab opens a Chrome or Edge window, because only a browser can record its own tabs.

## Or run it from the source

You need [Node.js](https://nodejs.org) 20 or newer.

| Computer | Do this |
| --- | --- |
| Windows | Double-click `start.bat` |
| macOS | Double-click `start.command` |
| Linux | Run `./start.sh` |

The first start installs what it needs from the internet. After that Synkro works offline.
The dashboard opens at <http://localhost:3001>. Press Ctrl+C in the terminal window to stop.

1. Friends join the same Wi-Fi, scan the QR code and tap **Start listening**.
2. Choose what to share.
3. Anyone with Bluetooth earbuds taps **Match my earbuds** once. The phone remembers it.

## What you can share

| Source | Linux | Windows | macOS |
| --- | --- | --- | --- |
| Movie or music file, any format (picture matched to sound) | yes | yes | yes |
| VLC, with all its subtitle and playback tools | one click | one click in the app | opens VLC, then share system audio |
| Everything on the computer | one click | one click in the app | recent macOS and Chrome only |
| One browser tab (picture matched to sound) | Chrome or Edge | Chrome or Edge | Chrome or Edge |
| Microphone or line-in | yes | yes | yes |

One-click sharing on Linux uses PulseAudio or PipeWire through `parec` (package `pulseaudio-utils`), or `ffmpeg`.

## Limits worth knowing

- **Sound arrives late, by design.** Devices can only play together if they all wait a moment (0.15 to 0.6 s). For films, open the file in Synkro: it holds the picture back to match. For YouTube and similar sites, share the browser tab and watch it on the dashboard, which does the same. VLC and mpv can also play sound early; the dashboard shows the exact number.
- **Bluetooth adds its own delay**, often 100 to 300 ms, and browsers cannot always see it. That is what *Match my earbuds* is for.
- **Locked phones.** On Android, Synkro plays like a music app, with controls on the lock screen. If a phone still stops it, set the browser's battery use to *Unrestricted* in the phone's settings. On iPhone, keep the screen on if the sound stops.
- **Wi-Fi load** is about 1.6 Mbit/s per listener. Prefer 5 GHz for bigger groups. The limit is 50.
- MP4, WebM and common music files open at once. Others (MKV, AVI, WMV and so on) are first converted on this computer with ffmpeg, into a temporary copy that is deleted when you stop. MKV files usually only need repackaging, which is quick; old or unusual formats are re-encoded, which can take many minutes for a full film. VLC plays those right away.
- Picture-based subtitles (from Blu-ray and DVD) only work through VLC.
- Copy-protected streams (Netflix, for example) may show a black picture or refuse to be shared.

## Privacy

Sound goes straight from your computer to the listeners, and nothing leaves your network. Listeners need the
room code, only a browser on the host computer can control the room, and you can remove people or change the code.
The connection is not encrypted, so someone able to intercept traffic on the same Wi-Fi could listen.

## Media tools

Synkro uses the computer's own `ffmpeg` if there is one, and otherwise the copy that `npm install` downloads
(`ffmpeg-static`, GPL). The VLC tile needs [VLC](https://www.videolan.org) and offers to get it if it is missing.

## Building the installers

    npm install
    npm run installer:linux
    npm run installer:windows

The files appear in `release/`. Both can be built on Linux (the Windows one may need Wine).
The app window is `desktop/main.js`; packaging settings are in `desktop/electron-builder.yml`.
The installers include ffmpeg, which is GPL software; its licence is next to it in `resources/ffmpeg`.

## Publishing a new version

Raise `version` in `package.json`, commit, then push a matching tag (`git tag v2.0.1 && git push origin v2.0.1`).
GitHub builds every installer and prepares a draft release; check it, then press Publish.
The website is `docs/index.html`, served by GitHub Pages.

## Development

    npm install
    npm run dev     # dashboard at http://localhost:5173 with live reload (stop Synkro first)
    npm test

`PORT=4000 npm start` picks another port; `npm start -- --no-open` does not open a browser.

How sync works: the server stamps every 20 ms of sound with its capture time. Each listener estimates the
server's clock from its fastest pings, plays each piece at *capture time + room delay − its own output delay*,
and stretches playback by up to 0.3 % to stay there. See `src/lib/player.js` and `server/packetizer.js`.

## Licence

Synkro is [MIT licensed](LICENSE), © 2026 Nazmul Hasan Athin. It ships with other people's work: see [THIRD-PARTY.md](THIRD-PARTY.md).
