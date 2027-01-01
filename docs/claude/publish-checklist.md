# Before publishing

Push or release only when the owner asks for it.

1. **Test** on a real stick with a clean build; `tsc` and the unit tests pass; nothing of a test build is left.
2. **Version:** raise `version` and `build-number` in `app/manifest.toml`.
3. **Screenshots** in `docs/screenshots/`: retake only pages that changed. Sample content only (Blender open movies, address
   `192.168.1.50:8080/abc234`), never a real name, photo, suggestion, address or code. Add new ones to the README.
4. **README, INSTALL.md** match the features.
5. **Search words** in the README, the repo description and the topics (20 at most, lowercase with hyphens):
   fire-stick, firestick, fire-tv, fire-tv-stick, vega-os, sideload, youtube, youtube-tv, ad-skip, adblock, sponsorblock,
   video-player, react-native, and similar apps: snaptube, newpipe, smarttube, revanced. Say "similar to", never as if it
   were one of them.
6. **Look for private details** in everything that will be committed.
7. **Release:** armv7 and aarch64 `.vpkg`, `SHA256SUMS.txt`, and notes that say what is new, what is fixed and how to update.
   Say that aarch64 is untested until someone has tried it.
8. **Website** (branch `gh-pages`): `softwareVersion`, features, pictures, `lastmod` in the sitemap. Keep the `google*.html` file.
9. **Check it publicly:** download the packages and compare the checksums, open the README pictures and the website.
