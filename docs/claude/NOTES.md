# Notes for developers

Why things are the way they are, and what was tried. The short version is in [CLAUDE.md](../../CLAUDE.md).

## The stick and the SDK

- Vega SDK 2.0 (built with 2.0.15159, CLI 1.4.10) runs on Linux and macOS; on Windows use WSL. Build in the Linux home
  folder, the Windows drive is slow. The CLI needs a keyring for `vega devmode login`; in WSL start gnome-keyring yourself.
- Connect over Wi-Fi with `vega exec vda connect <ip>:5555`. "No route to host": wake the stick. "Device offline":
  disconnect and connect again. Don't run a normal adb server next to it.
- Keys: `vega exec vda shell "inputd-cli button_press KEY_MENU"` (also `KEY_BACK`, `KEY_ENTER`, `KEY_UP` ...), one per call.
- Logs: `vega exec vda shell "loggingctl log -f"`. Older lines are overwritten within seconds, so start it before the test.
- Quotes and pipes get lost in `vda shell "..."`: push a script file and run that.
- The screensaver starts after seconds without keys and suspends the app. Press a harmless key now and then.
- In the background during playback the app is killed for memory. That is normal.
- System limits: apps can't open without internet, the Home button and the remote's YouTube button can't be changed,
  a custom launcher needs Amazon's signature, and `com.amazon.*` apps can't be uninstalled.

## Inspecting and testing

- `tools/dev/dev.sh <build>` installs a version whose page can be inspected; `tools/dev/cdp.js` drives it. It can crash at
  launch when YouTube can't load; the normal build doesn't. DevTools pictures leave out native views and video.
- `tools/dev/tv-shot.sh` takes a real picture of the TV. Run it in a loop to find blank moments.
- To test being offline without losing the connection to the stick, let `checkOnline` in `App.tsx` answer `false` for some
  seconds after the start, only in a throwaway copy.
- `youtube.js` also runs in desktop Chrome with the TV user agent, in front of YouTube's code, which is handy for layout.

## Changing YouTube (`youtube.js`)

- It runs before YouTube's own code. A `JSON.parse` hook edits the data as it arrives: menu, settings, ads, Shorts. Deleting
  things from the data is more reliable than hiding them.
- `command()` runs YouTube's own commands through `_yttv[...].instance.resolveCommand`; `SOFT_RELOAD_PAGE` reloads a page.
- **Microphone:** `getUserMedia` gives NotSupportedError and speech recognition `audio-capture`, even with the microphone
  privilege. Vega still lists one, so `enumerateDevices` leaves out `audioinput` and YouTube drops its mic button. Hiding
  the button with CSS left an invisible focus trap (the bug in 0.7.4).
- **Settings:** YouTube's categories are folded into our panel by `categoryId` (`GROUPS`). "Clear history" and "Reset app"
  start on the confirming button and can appear late, so an early OK is ignored.
- **Watch later and History** are separate full screens in YouTube. Under made-up `FEtopics_tubenest_*` ids they open beside
  the menu; a `JSON.stringify` hook puts the real id into the request.
- **Skip marks:** the timeline is built differently with and without chapters. `findTrack()` takes the last thin element
  as wide as the bar.
- **Search by address:** `#/search?q=...` fills the box and shows results; `#/watch?v=...&t=45` starts at a second.
- The page posts `shown` once something is really visible; until then the app shows its loading screen.

## Starting, blank screens and no internet (`App.tsx`)

- A new WebView sometimes fires `loadstart` and then nothing. One that is silent for 4 s is opened again (then 8, 16, 32 s).
- `checkOnline()` asks `generate_204`. Two failures in a row count as offline. With YouTube open: the popup appears over it,
  over a video only once the loaded part is used up, and a red bar stays until the connection is back.
- If YouTube can't open at all, `offline.html` shows the same popup over the loading picture. `?game=1` starts the game.

## Phone page and server

- `http://<stick>:8080/<code>`. Other devices need the code for everything (`k=<code>`); the stick itself doesn't. Wrong
  codes are answered slowly, one at a time. The code is in `.phonekey` in the videos folder.
- Phone to TV: `POST /api/send`, which the app collects by waiting on `GET /api/events`. TV to phone: the app posts its
  state, but only while a phone is looking.
- **Play on the TV** keeps the file on the phone: the player asks the server for pieces of 1 MB, the page sends them.
- It is plain HTTP, so the browser offers no wake lock and no microphone. The phone keyboard's own mic works.

## Saved videos

- Stored in `$HOME/videos`, sometimes unset right after an install, hence the search through several folders. Next to
  `movie.mp4`: `.thumb.jpg`, `.sub.srt` or `.sub.vtt`, `.audio.mp3`.
- The WebView can't play them; `@amazon-devices/react-native-w3cmedia` does. It needs the undocumented
  `[network-traffic-policy.cleartext]` in `manifest.toml` to reach the local server.
- H.264 works. 4K HEVC "high tier" from phones doesn't. The audio player doesn't always report unreadable files, hence a
  time limit. The player keeps its first addresses, so a network change doesn't restart it.

## Publishing

- A push over about 1 MB can fail with HTTP 401: `git -c http.postBuffer=20000000 push`.
- The website is branch `gh-pages`. Keep the `google*.html` file there, or Google's verification is lost.
- Search words belong in the README, the repo description and the topics (20 at most). Say "similar to", never as if it were
  one of the other apps.
