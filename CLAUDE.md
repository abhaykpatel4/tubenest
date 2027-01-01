# TubeNest

A sideloaded app for Fire TV Sticks with **Vega OS** (Linux, not Android; 32-bit armv7). It shows `youtube.com/tv` in a
WebView and changes it: ad skipping, SponsorBlock, own settings, phone control, and playback of the user's own videos.
React Native for Vega + one injected script + a small C++ web server. App ID `com.abhay.tubenest`.

This file and `docs/claude/` are public. Private facts (addresses, link codes, names, local paths) go only into
`CLAUDE.local.md`, which is never committed.

Details, reasons and dead ends are in [docs/claude/NOTES.md](docs/claude/NOTES.md): read the matching section before
changing something there. The other files are listed in
[docs/claude/README.md](docs/claude/README.md).

## Where things are

| File | What it does |
|---|---|
| `app/src/App.tsx` | The app: switches between `youtube`, `videos` and `offline`, remote keys, connection checks, messages to and from the page and the server |
| `app/youtube/youtube.js` | Everything that changes YouTube: data edits, styles, skipping, panels, settings, clock, No internet popup. Plain ES5-style JavaScript |
| `app/src/youtubeScript.ts` | **Generated** from `youtube.js` by `embed.js` on every build. Don't edit |
| `app/src/NativePlayer.tsx` | Player for saved videos and videos sent from a phone; `extras.ts` = subtitles and extra audio, `playMode.ts` = loop and shuffle |
| `app/assets/videos.html` | My Videos on the TV |
| `app/assets/offline.html` | Popup when YouTube can't open, and the Snake game |
| `app/src/uploadPage.ts` | The phone page. One template string: backslashes are doubled |
| `native-server/kepler/turbo-modules/SockServer.cpp` | Web server on port 8080. The API is listed at the top of the file |
| `tools/` | `make_icons.py` (icon, splash); `dev/` (inspect the page, TV screenshots) |

## Commands (Linux or WSL, `~/vega/bin` on PATH)

```bash
vega exec vda connect <stick-ip>:5555        # wake the stick first
cd app && npx tsc --noEmit && npx jest test/extras.spec.ts test/playMode.spec.ts
npm run build:release                        # raise build-number in manifest.toml first
vega device install-app --packagePath build/armv7-release/tubenest_armv7.vpkg
vega device launch-app --appName com.abhay.tubenest.main
```

After a change in `native-server/`: raise its version, `npm run build:native:release`, `npm pack --ignore-scripts`, put the
new version in `app/package.json`, `npm install` there. npm keeps the old module if the version stays the same.

## Rules

- **Never uninstall the app or use `run-app`:** both delete the videos and the sign-in on the stick. Only `install-app`.
- **Never change the phone link code.** Only the user does, with *Phone link* in Settings. Don't post `new-link`.
- **Push and release only when the user says so.** Releases: armv7 + aarch64 packages, `SHA256SUMS.txt`, notes; then
  update the website (branch `gh-pages`) and its version.
- **Screenshots:** retake only pages that changed. Sample videos, address `192.168.1.50:8080/abc234`; never the user's name,
  photo, suggestions, real address or code.
- **Test on the real stick** and look at the result. Before every OK from a script, check what is highlighted: a stray OK
  starts videos in the user's history or confirms "Clear history" and "Reset app".
- After an inspectable or faked test build, install a clean build again and check that nothing of the test is left.
- Keep it minimal. No internet = a popup over YouTube, not a separate page (except for the game).
- Vega OS only. Don't add ways around YouTube's bot checks or on-device downloading from YouTube.

## Traps

- YouTube's page blocks `innerHTML`, `<style>` tags and requests to other sites: build nodes by hand, use constructed
  stylesheets, let the app fetch.
- YouTube's class names are minified and change. Use tag names, data fields and `_yttv` commands.
- Don't hide YouTube's focusable parts with CSS: the highlight gets stuck on them. Find the flag or data that removes them.
- Web pages get no microphone on Vega, and apps can't catch the Home button or open without internet. Don't retry.
- About 1 in 6 WebViews never starts; `App.tsx` opens silent ones again. Every page must post a message when it is up.
- Native video is drawn below the app window: while it plays, unmount the WebView and keep all backgrounds transparent.
