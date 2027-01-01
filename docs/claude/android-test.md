# Android TV test (December 2026, paused)

A small Android TV version was tried: an Activity with a WebView, `youtube.js` unchanged through `androidx.webkit`
(`addDocumentStartJavaScript`, `addWebMessageListener`), the same TV user agent, SponsorBlock fetched in Java.

- Worked on an Android 14 TV emulator, signed out: menu, clock, settings, ad skipping, SponsorBlock, unprotected videos.
- **Didn't work:** copy-protected (Widevine) videos, 7 of 8 sampled. They stop after `setMediaKeys` and never ask for a
  licence, also without our script. Whether that is the emulator or Android's WebView is unknown.
- If taken up again, test on a real Android TV first. TubeNest stays Vega OS only for now. The code isn't in this repository.
