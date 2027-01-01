<div align="center">

<img src="docs/logo.png" alt="TubeNest logo" width="120">

# TubeNest

**YouTube on your Fire TV Stick with Vega OS, without the ads.**<br>
SponsorBlock, phone control and your own videos. Fire TV Sticks based on Android are not supported.

  <a href="https://github.com/abhaykpatel4/tubenest/releases/latest"><img src="https://img.shields.io/github/v/release/abhaykpatel4/tubenest?label=release&color=e8317a" alt="Latest release"></a>
  <a href="https://github.com/abhaykpatel4/tubenest/releases"><img src="https://img.shields.io/github/downloads/abhaykpatel4/tubenest/total?label=downloads&color=e8317a" alt="Total downloads"></a>
  <a href="https://github.com/abhaykpatel4/tubenest/stargazers"><img src="https://img.shields.io/github/stars/abhaykpatel4/tubenest?style=flat&label=stars&color=e8317a" alt="GitHub stars"></a>
  <img src="https://img.shields.io/badge/Fire%20TV-Vega%20OS-b52bd6" alt="Fire TV with Vega OS">
  <img src="https://img.shields.io/badge/React%20Native-for%20Vega-b52bd6" alt="Built with React Native for Vega">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-b52bd6" alt="MIT licence"></a>

[**Download**](https://github.com/abhaykpatel4/tubenest/releases/latest) · [**How to install**](INSTALL.md) · [**Website**](https://abhaykpatel4.github.io/tubenest/) · [**Screenshots**](#screenshots)

<img src="docs/screenshots/home.jpg" alt="TubeNest home screen on a Fire TV Stick" width="820">

</div>

## What it does

TubeNest is a lightweight YouTube TV experience for Fire TV devices running **Vega OS**, Amazon's Linux-based Fire TV
system. It opens `youtube.com/tv` and adds what the standard app doesn't have:

- **Ad skipping** – video ads and sponsored tiles are removed.
- **SponsorBlock** – sponsors, self-promo, "like & subscribe" reminders, intros and end screens are
  skipped using the public [SponsorBlock](https://sponsor.ajay.app) data; previews, non-music parts
  and filler are optional. Each one can be switched in *Settings → Skip settings*. Skipped parts are
  marked on the timeline, in a different colour for each type.
- **Player options** – the gear button (or **☰** during a video) opens quality, shuffle / repeat /
  loop playlist, audio language, subtitles, speed and skip settings.
- **Cleaner menu** – Shorts, Podcasts, Live, Movies & TV, Gaming and Sports are hidden; Watch later
  and History are in the menu; every item (plus News) can be switched on or off in
  *Settings → Left menu*; YouTube's settings are grouped into short sections. *Settings → About TubeNest* shows the version.
- **Home screen** – smaller video rows so more fit, a larger search bar and a clock with seconds.
- **Search from your phone** – scan the small QR code beside the clock and type, or speak with the mic
  on your phone's keyboard; the TV follows as you type. (Vega OS gives web pages no microphone, so
  YouTube's own voice search can't work and its button is hidden.)
- **Phone controls** – the same page shows what is playing, with play/pause, 10-second skips, a seek bar and next.
- **Play from your phone** – *Play on the TV* sends a video from the phone while it plays, without saving it on
  the stick (keep the page open and the phone's screen on).
- **No internet** – when the connection drops, a see-through popup appears over YouTube, which stays as it is and
  carries on by itself afterwards. Meanwhile you can play Snake or open My Videos. Leaving the app asks first, because
  Vega OS doesn't open apps without internet.
- **My Videos** – upload your own videos to the Fire Stick from a phone or PC on the same Wi-Fi
  and play them on the TV:
  - a built-in web server (port `8080`) runs while the app is open;
  - the YouTube home screen shows the phone page's address and QR code, and **☰** opens *My Videos* with a QR code;
  - the phone page (phone or PC) uploads, lists and deletes videos, makes thumbnails, and starts a saved video on the TV;
  - **Manage** on the TV deletes videos, or only their subtitles / added audio;
  - optional extras for a video: subtitles (`.srt` / `.vtt`) and an `.mp3` that plays instead of the video's own sound;
  - playback uses Vega's native media player (OK = play/pause, ◀ ▶ = 10 s, ▼ = next, Back = close);
  - **▲** switches between loop all, shuffle, repeat one and play once.

> Not affiliated with or endorsed by Google or YouTube. "YouTube" is a trademark of Google LLC.
> This is a personal project; use it in line with YouTube's Terms of Service.

## Screenshots

| | |
|---|---|
| ![Home screen](docs/screenshots/home.jpg) Home | ![Left menu](docs/screenshots/menu.jpg) Left menu |
| ![Skipped parts on the timeline](docs/screenshots/timeline.jpg) Skipped parts in colour (sample marks) | ![Player options](docs/screenshots/player-options.jpg) Player options |
| ![Search](docs/screenshots/search.jpg) Search | ![My Videos](docs/screenshots/my-videos.jpg) My Videos |
| ![Manage a video](docs/screenshots/manage-video.jpg) Manage a saved video | ![Skip settings](docs/screenshots/skip-settings.jpg) Skip settings |
| ![Left menu settings](docs/screenshots/left-menu-settings.jpg) Left menu settings | ![Link TV and phone](docs/screenshots/link-tv-phone.jpg) Link TV & phone |
| ![About TubeNest](docs/screenshots/about.jpg) About TubeNest | <img src="docs/screenshots/phone-page.jpg" alt="Phone page with search, playback controls and Play on the TV" width="330"><br>Phone page |
| <img src="docs/screenshots/phone-videos.jpg" alt="Saved videos on the phone page, each with Play on TV, Play here and Delete" width="330"><br>Saved videos on the phone page | ![No internet popup](docs/screenshots/no-internet.jpg) No internet popup<br><br>![Snake](docs/screenshots/snake.jpg) Snake |

Sample content: open movies by the [Blender Foundation / Blender Studio](https://studio.blender.org/films/).

## Is this what you're looking for?

A sideloaded YouTube app for the **Amazon Fire TV Stick** (Firestick) on **Vega OS**, such as the
Fire TV Stick 4K Select, with ad skipping, SponsorBlock and playback of your own videos. People who
use **SmartTube**, **NewPipe**, **SnapTube** or **ReVanced** on Android often look for something
similar here, because Android apps (APKs) don't run on Vega OS. TubeNest is a separate project, not
connected to any of them, and it does not download videos from YouTube.

## Install

Download the `.vpkg` from **Releases** and follow **[INSTALL.md](INSTALL.md)**: it walks through
enabling Developer Mode on the stick and sending the package from a computer.

## Repository layout

| Folder | What it is |
|---|---|
| `app/` | The React Native for Vega app (WebView, injected YouTube script, My Videos, native player). |
| `app/youtube/youtube.js` | The script injected into YouTube; `embed.js` turns it into `src/youtubeScript.ts` on every build. |
| `native-server/` | `@amazon-devices/sockserver`, a small C++ turbo module: threaded HTTP server for upload / list / delete / range streaming, and the device's Wi-Fi IP. |
| `tools/make_icons.py` | Generates the app icon and splash screen (Pillow). |

## Building

Requirements: the [Vega SDK](https://developer.amazon.com/docs/vega/latest/) (Linux / WSL), Node.js,
and a Fire TV Stick with Vega OS in developer mode.

```bash
# 1. Build and pack the native server module
cd native-server
npm install
npm run build
npm pack --ignore-scripts          # -> amazon-devices-sockserver-0.1.7.tgz

# 2. Build the app (it depends on the packed .tgz above)
cd ../app
npm install
npm run build:release              # -> build/armv7-release/tubenest_armv7.vpkg

# 3. Install on the stick (connected with `vega exec vda connect <stick-ip>:5555`)
vega device install-app --packagePath build/armv7-release/tubenest_armv7.vpkg
vega device launch-app --appName com.abhay.tubenest.main
```

Use `install-app` for updates (raise `build-number` in `manifest.toml`): it keeps uploaded
videos. Uninstalling the app deletes them.

> Up to v0.4 this project was called **Youtube-tv-VegaOS** and the app *YouTube TV (Ad-skip)*
> (`com.abhay.yttv`). See [INSTALL.md](INSTALL.md#moving-from-youtube-tv-ad-skip) for moving over.

## Notes and limits

- **Formats:** H.264 MP4 plays best. Phone 4K HEVC "high tier" recordings are not decoded by the
  stick's player.
- **Cleartext HTTP:** the native player only reaches the local server because `manifest.toml`
  allows cleartext to `127.0.0.1` / `localhost` (`[network-traffic-policy.cleartext]`).
- **Video layer:** Vega draws video below the app window, so the player keeps every view
  transparent and unmounts the WebView while playing.
- **Remote's YouTube button:** it opens the App Store entry for YouTube's store ID, so it can't be
  pointed at a sideloaded app. Pin this app in *Your Apps* instead.
- **Offline:** Vega OS blocks all apps with a system "network unavailable" screen when there is
  no internet. Saved videos play locally (almost no data) but the stick needs a connection.
- **Security:** the phone page has a private link; without its code the stick refuses everything. *Settings →
  Link TV & phone → Phone link* makes a new one. The connection itself is plain HTTP, not encrypted, so use it
  on a Wi-Fi network you trust.

## Licence

[MIT](LICENSE). `app/assets/qrcode.js` is by Kazuhiko Arase, also under the MIT licence. YouTube, Fire TV and
SponsorBlock belong to their owners and aren't covered by it.
