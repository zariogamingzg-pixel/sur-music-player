# SUR · Pocket Music 2.0

SUR is a local MP3 library and installable web player. Its static client uses HTML, CSS, native JavaScript modules, HTML audio, Media Session and IndexedDB. Local playback works without an account, API key or application server. Optional YouTube search uses a Netlify function. Listening data remains on this device.

## Run and verify

Use Node 22 or later. Start the local preview with `npm start` and open http://127.0.0.1:4173/. No npm install or bundling is required for the player or the default tests. The preview binds to loopback. Use the same HTTPS origin and Home Screen installation to test existing iPhone data.

- `npm test` runs the three retained regression scripts and the Node tests, including storage, queue, listening, YouTube and Media Session scenarios.
- To test the older ID fallback in PowerShell, run `$env:SUR_NO_UUID='1'`, then `node check.cjs`, then `Remove-Item Env:SUR_NO_UUID`.
- Optional browser acceptance test — install Playwright Core in a temporary directory, keep the local preview running, and use Chrome in a clean test context. This uses silent MP3 frames and a simulated YouTube player. It never contacts YouTube for music.

```powershell
npm install --prefix "$env:TEMP/sur-validation" playwright-core
$env:NODE_PATH="$env:TEMP/sur-validation/node_modules"
node scripts/browser.cjs
```

The production site is served directly from the repository root. Include the entire src directory, the icons, manifest, service worker, CSS and root scripts. Netlify detects netlify/functions/youtube.mjs. There is no TypeScript or production compilation step. No deployment is performed by these tests.

## Using the player

- Add music copies MP3s from Files. Keep the originals. SUR never edits the source files. The optional duplicate filter compares name, size and modification date. Metadata reads are bounded to the first 4 MB for common ID3v2.3/2.4 frames. JPEG and PNG artwork up to 2 MB, album artist, track number, genre, release year and USLT lyrics are supported. Unsupported tags fall back to the filename (Artist - Title.mp3) or an unknown group. Browser metadata supplies duration when available. Use Settings → Refresh metadata for older imports. Folder contents do not sync.
- Browse groups by album, artist, genre and playlist folder. Search narrows the selected collection. The primary Shuffle starts the visible songs immediately and avoids the current track when possible. The player’s Shuffle icon also starts a shuffled session when idle or paused. While playing, that icon toggles shuffle without restarting the track. Repeat cycles through off, collection and song. Manual Next and Previous still move tracks. Previous follows the playback stack when recording is on.
- Select ••• to view details, pin a track, queue it or search for the artist and title on YouTube. Queue all adds the visible collection. Queue actions move existing entries to avoid duplicates. Up Next supports dragging, touch and keyboard arrows, removal, clearing, and replay from the last 200 history entries.
- Choose a playlist, then Edit playlist to change the cover, name, description or folder, mark it as a favourite, duplicate or delete it, change play order or apply a bulk selection. Save details and Apply selection commit their respective sections separately. Use ••• on a song for playlist membership and removal. On desktop, hovering or focusing a row also reveals shortcuts. Playlist search uses the library search box.
- Tap the mini player or swipe up to expand. Swipe down, press Escape or use the top control to minimise. Lyrics accepts user-authorised text and LRC files up to 500 KB. Tap a timed line to seek. Manual scrolling temporarily suspends follow mode. SUR does not fetch lyrics. A future licensed source can supply text to the same parser.
- Settings includes appearance, metadata, sort, playback and privacy controls. Reduced motion follows the OS even with animations enabled. Sleep timers operate on local playback. Browser suspension may delay a timed callback. End of song takes precedence over repeat.
- Settings → Export personal data downloads JSON containing preferences, playlists, covers, favourite and pinned flags, custom lyrics, bookmarks, searches, history and listening records. Backups contain private information. Audio files are excluded. Reimport the matching originals first, then import the JSON. Matching relies on unchanged file fingerprints. Restore replaces the listed personal data after confirmation.

## YouTube configuration

The YouTube tab displays search results and plays video with sound inside SUR. Tap a result, then press Play in the embedded player if the browser blocks automatic playback. Back to results and the × close button stop playback and keep the list. Without search credentials, a pasted YouTube video URL or an existing bookmark still opens the official player in SUR.

1. Enable [YouTube Data API v3](https://developers.google.com/youtube/v3/getting-started) in a Google Cloud project. Create a server key restricted to this API. Restrict source IPs when your deployment has fixed egress. Review quotas, set alerts and protect private sites with hosting access controls.
2. For local use, put `YOUTUBE_API_KEY=your_key` in the git-ignored .env beside package.json. Use `npm start` and open http://127.0.0.1:4173/. The preview runs the same search function as Netlify, reads .env on every query, and gives a process environment variable priority. Never upload the .env file. For Netlify, set **YOUTUBE_API_KEY** in the Functions environment and redeploy. Keep npm start running while using VS Code Live Server on localhost or 127.0.0.1 at port 5500. Those two local previews use the search handler on 127.0.0.1:4173. Other hosts need their own /api/youtube endpoint. Libraries remain separate across ports.
3. Verify a music query, pagination, quota handling, bookmarks, embedding and the external fallback on HTTPS. Confirm the [Netlify rate limit](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/) is active in the deploy logs. The function declares 12 requests per minute by IP and domain. This public endpoint consumes project quota. Monitor usage.

The same-origin GET /api/youtube endpoint validates query and page token, restricts [search.list](https://developers.google.com/youtube/v3/docs/search/list) to embeddable music videos available outside YouTube and uses videos.list to filter likely Shorts. SUR hides Shorts hashtags and videos up to three minutes long unless the player dimensions confirm a landscape format. Older square or vertical music videos may also be hidden. The client debounces requests for 600 ms, cancels obsolete searches and reuses up to 20 result pages in memory for five minutes. The worker excludes API responses. Bookmarks persist only video IDs. Results, thumbnails and embeds need internet. Queries can appear in hosting logs and are sent to Google. Opening a video loads the official [IFrame Player](https://developers.google.com/youtube/iframe_api_reference) and may show ads. Opening the visible player pauses local audio so its native controls can work even if the JavaScript API fails to load. If startup stalls, use **Try manual playback** and press Play in the YouTube frame. Manual mode uses the official embed without scripted playback. YouTube’s availability rules still apply. Returning to local playback, closing the dialog or hiding the page destroys the video. Embedded playback can be restricted by the uploader, network or browser. SUR filters known restrictions using videos.list metadata. Netlify supplies the viewer country when available. The local preview uses ZA for the Africa/Johannesburg time zone and accepts a SUR_REGION process environment override. YouTube can still reject a video at playback time. SUR displays the player error code and offers other results in the dialog when possible.

### Diagnosing embedded playback

Open the YouTube tab with an empty search, or visit `/#youtube-check`, and choose **Test YouTube playback**. This user-initiated comparison plays a short spoken clip through the same embedded player without a search request. Error 150 is an embed refusal from YouTube. Compare the test clip in the affected Chrome profile and a Guest window on the same computer and network. A successful test establishes that the player works for that clip only. It does not establish that every music video will play. Set `SUR_LIVE_EMBED=1` for the optional Chrome test to verify real playback and teardown. Use `SUR_LIVE_EMBED=manual` to check playback when the controller script fails.

## Architecture and data

- app.js loads src/app.js, the composition root. src/core/app-state.js holds one app's state. Services own mutations. The UI uses DOM controls, dialogs and callbacks.
- services/audio.js owns commands, playback intent, timers, active source and object URL cleanup. services/queue.js maintains one ordered ID array and cursor. An original-rank map supports unshuffle. Fisher–Yates produces a fresh cycle on repeat all. Media Session keeps stable play, pause, previous, next and absolute seek callbacks. Interval-seek handlers remain null. The OS chooses the actual controls.
- services/transitions.js optionally prepares the following source on visible non-touch desktop Chromium. Crossfade defaults to off. Short songs cap overlap to one third of either track. The active player changes only after the incoming source starts. On mobile, background or unsupported paths SUR reuses standard HTML audio. Local Blob references avoid an extra asynchronous read on Shuffle and gapless-enabled advancement. Exact sample continuity and background scheduling cannot be guaranteed.
- services/library.js serializes library edits. collections.js builds live filters and smart playlists. Recently Added lists the latest 50. Forgotten Favourites uses 30 days since last qualified play or import. Top lists exclude unplayed tracks.
- services/listening.js records playback progression between playing and pause, buffering or end events. It excludes seeks, qualifies one play at 30 seconds or half the song, whichever is earlier, and stores compact local listening buckets. During overlap only the active track is credited. Replay reports calendar periods in local time and displays the latest 31 entries per calendar chart. Clear playback history removes the navigation stack. Reset statistics clears Replay and listening-derived smart lists. Search history has separate controls.
- services/database.js retains database **sur-music**, version **1**, stores **tracks**, **audio** and **settings**, and the **playlists** settings key. New fields are optional. The new **profile** key holds preferences, listening data, bookmarks and session information. Existing music is not migrated or cleared. Track/audio import and removal are transactional. Session checkpoints are periodic and on pause, page hide and changes. A hard shutdown can lose the most recent seconds. Restoration is paused. Avoid concurrent editing in multiple tabs.
- The client retains Blob references for immediate tap playback. Large libraries, artwork and long listening histories increase resource usage. Browser storage can be evicted. Keep backups and the originals.

## Service worker and application updates

The worker stays a classic worker at `./sw.js`, with the same registration scope. It caches only the static shell, including every reachable ES module, CSS, manifest, and icons. User audio stays exclusively in IndexedDB; it is never duplicated in Cache Storage.

`SHELL` and `CACHE` in `sw.js` are the only shell asset/version definitions. Installation uses `cache.addAll()` before activation. Activation removes only older `sur-shell-*` caches, after the new shell has installed, and never touches IndexedDB or other applications' caches. Existing network-first fetch behavior is retained, with saved-asset fallback for network/HTTP errors and navigation fallback to the saved HTML.

Keep offline waits for an active registration and asks that worker to verify every shell asset through a MessageChannel. Missing modules, an older worker that cannot answer yet, or a timeout produce the existing setup-failed message. Stay online, reload, and retry after the new worker activates. Verification timers and message ports are cleaned up.

For future module additions, add every new file to `SHELL`, bump `CACHE`, and deploy all files together at the existing URL. The module-graph regression test detects uncached imports. No cache version needs to be copied into app code.

## Install and manually verify on iPhone

1. Keep the current HTTPS origin, app identity, and Home Screen installation for update testing. Do not clear website data or reinstall to test whether the existing library survives.
2. Before deploying an update, record a few existing songs, favourites, and playlist memberships. After the complete update activates, reopen the same app and verify those items and audio playback.
3. For a fresh installation, open the HTTPS site in Safari, choose Share → Add to Home Screen, and open that app before importing. Its storage may be separate from Safari.
4. Download iCloud-only MP3s in Files. Import two short songs and a larger file; verify counts, duplicate detection, search, sort, favourites, and playlist membership. Close/reopen and verify persistence.
5. Test play/pause, seeking, next/previous, shuffle, repeat collection, and repeat song. Previous must change tracks even midway through a song.
6. Lock the phone during playback. Confirm audible playback continues, automatic advancement works, and lock-screen, Control Center and headset play/pause/next/previous work.
7. Tap Keep offline, wait for confirmation, enable airplane mode, reopen the same Home Screen app, and play the imported songs.
8. Start Shuffle while paused, in an album and in a playlist. Test Previous across a shuffle boundary, toggle shuffle without a restart, and verify no early repeats. Test Bluetooth controls, volume, interruptions and metadata after locking again.
9. Rotate the phone, inspect safe areas, swipe to expand and minimise, reorder songs by touch and check lyric seeking, sleep timer and reduced motion. Test offline restoration of the queue and position without autoplay.
10. Online, test YouTube search and a permitted embed on a configured deployment. Verify local audio pauses and YouTube stops on backgrounding. Return to the local position.
11. Cancel a removal, then confirm a removal; verify playlist cleanup and that the original file in Files remains untouched.

Background audio, automatic advancement while locked, storage persistence/eviction, native file-provider behavior, PWA installation, and browser-specific system controls require physical iPhone testing. A web app cannot promise native-app background guarantees. When reporting failures, include iOS version, Safari versus Home Screen mode, exact message, and reproduction steps.
