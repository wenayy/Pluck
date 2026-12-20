# Pluck – Instagram Reels & Twitter Video Downloader

**Pluck is a free Chrome extension that downloads Instagram reels, stories, highlights and posts, and Twitter/X videos and GIFs, in the original HD quality with one click.** It also works on Threads, LinkedIn and Reddit. No sign-up, no watermark, no data collected: everything runs in your browser.

[Website & FAQ](https://wenayy.github.io/Pluck/) · [Privacy](https://wenayy.github.io/Pluck/privacy.html) · [☕ Buy me a coffee](https://buymeacoffee.com/wenayy)

![Pluck downloading an Instagram reel in one click](docs/img/screenshot-1.png)

## [Pluck 1.7.1](https://github.com/wenayy/Pluck/releases/tag/v1.7.1)

[Download the Chrome ZIP](https://github.com/wenayy/Pluck/releases/download/v1.7.1/Pluck-1.7.1.zip) · [Installation instructions](#install-developer-mode)

- Save Reddit photos, galleries and direct MP4s. A video can be silent when Reddit serves its audio separately.
- Open Pluck to rank loaded media by date, views, likes, comments or matching file count. Reddit uses score and comments. Missing counts appear last. The website controls which numbers it provides.
- Browse the results in pages of 40. **Save page** saves the displayed page. **Bulk download** lets you preview a larger selection, filter it by date or type, and choose how many top posts to keep.
- In **Settings & history**, search your downloads and sort by date, size, file name, site or author.

## Features

- **Instagram downloader:** reels, posts, carousels (one item or all), stories and highlights in full quality.
- **Twitter / X video downloader:** videos and GIFs as MP4 at the highest bitrate, photos at original size. No X Premium needed.
- **Threads, LinkedIn and Reddit:** videos and images.
- **Video speed control:** − / + buttons on videos, 0.25× to 3×.
- **Bulk download:** a whole profile, all stories or highlights, sorted by most viewed or most liked.
- **Bulk delete (your own account):** X posts, replies, reposts and likes; Instagram posts, reels and stories. Preview first, keep pinned posts, stop any time.

## How do I download an Instagram reel or a Twitter video?

1. Install Pluck in Chrome (Edge and Brave work too).
2. Hover the reel, story, photo or video on instagram.com or x.com.
3. Click **Download**. The file is saved in the best quality the site serves.

## FAQ

**How do I download Instagram reels on a computer?** Install Pluck, open the reel on instagram.com, hover it and click Download. The MP4 is saved in original quality, without a watermark.

**How do I download a video from Twitter (X)?** Hover the video or GIF on x.com and click Download. Pluck saves the highest-bitrate MP4. You don't need X Premium.

**Can I download Instagram stories and highlights?** Yes, one by one or all at once with Bulk download.

**Is Pluck free and safe?** Yes. It is open source (MIT), has no servers, needs no account and collects no data.

**Can I delete all my tweets or Instagram posts at once?** Yes, for your own account, with filters (date, least viewed, least liked), a preview, pinned-post protection and a Stop button.

---

> **pluck** (verb): to pull something off quickly, like picking a fruit.
> Hover a photo or video, click once, and it is saved.

Pluck is a Chrome extension (Manifest V3) for **Instagram, Threads, X, LinkedIn and Reddit**:

- **One click:** posts, reels, carousels, stories, highlights, tweets, GIFs, LinkedIn videos and images
- **Best quality:** the largest image (X photos at `name=orig`) and the highest-bitrate MP4
- **Bulk download:** a whole profile, all stories of a user, or every highlight, with filters for type, dates and count
- **Bulk delete, for your own account only:** X posts, replies, reposts and likes; Instagram posts and stories. It is guarded by a dry run, a typed confirmation and rate limits
- **Fast:** no extra network calls in the normal path, and parsing runs while the browser is idle
- **Private:** nothing leaves your browser, and there are no servers and no analytics

## Why it doesn't break like other downloaders

Most downloaders call one private API, and when the site changes that API they break. In December 2026, Instagram's old web endpoints (`web_profile_info`, `reels_media`, `feed/user`) answer 404/500, and X removed `data-testid` and `<time>` from its timeline. Pluck does not depend on either. It uses **four sources of truth, tried in order**:

| # | Source | How | Breaks when |
|---|--------|-----|-------------|
| 1 | **The page's own data** | `hook.js` runs in the page at `document_start` and reads the JSON the site already downloaded for you (fetch/XHR), without changing it | the site stops sending media JSON to its own app (it can't) |
| 2 | **Exact file match** | every media file name is indexed; the `<img>`/`<video>` under the pointer is matched to its post and carousel position | never needs post ids |
| 3 | **Targeted fallbacks** | Instagram `media/{id}/info` then the public embed; X public syndication; a page-state probe for players that play `blob:` videos (LinkedIn 2026) | one of them changes, and the others still work |
| 4 | **What's on screen** | the visible image itself (upgraded to original size on X) | — |

Downloads go through Chrome's own download manager, through a small queue (3 at a time), so bulk jobs don't flood the browser or the site.

## Install (developer mode)

1. Download or clone this repo (or unzip `pluck-<version>.zip`)
2. Open `chrome://extensions` and turn on **Developer mode**
3. **Load unpacked**, then choose the folder that contains `manifest.json`
4. Hover over media in an existing tab. If the controls are missing, check site access and choose **Reconnect** in the popup.

## Use

- **Hover** any photo or video. A button appears at its top-right. **Click** to save that item; use **▾** to pick carousel items, save all of them, or copy the file link.
- **Keyboard:** <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> saves the hovered item (or the open post or story), <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> saves the whole post, <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> opens the bulk tools.
- **Right-click** media, then **Download with Pluck**.
- **Toolbar button:** lists every post Pluck found on the page and opens the **Bulk tools**.
- **Settings:** file-name pattern (`Pluck/{site}/{author}_{id}_{index}`), per-site switches, download history, delete log.

### Bulk delete, safely

1. Open the page it asks for (e.g. `x.com/<you>/with_replies` for posts and replies, `x.com/i/history/likes` for likes).
2. Keep **Dry run** on first. It only counts and outlines what it *would* delete.
3. Set limits: *only before/after a date*, *at most N*, a *never delete* list, *keep pinned*, *save the media first*.
4. Turn off dry run and type `DELETE`. You can pause or stop it at any time.

It only clicks the site's own menus (More → Delete → Delete), checks that every item is yours, waits like a person (X: 2–3 s, Instagram: 5–9 s per item, with longer rests), and stops after 3 failures in a row. The site's UI must be in English.

## Project layout

```
manifest.json
src/
  page/hook.js            page world: reads the site's own responses; React-state probe
  shared/util.js          JSON helpers, file names, Instagram shortcode <-> id
  shared/parsers/         meta.js (Instagram + Threads), x.js, linkedin.js
  content/store.js        posts indexed by id, alias and media file name
  content/ui.js           hover button, menu, toasts (Shadow DOM)
  content/sites/          one adapter per site: find the post, fallbacks, page media
  content/bulk/           automation helpers, bulk collect, bulk delete
  content/panel.js        bulk tools panel
  content/main.js         wiring: ingest (idle-time), hover, resolve, messages
  background/sw.js        downloads, queue, history, shortcuts, context menu
  popup/ options/         toolbar popup and settings page
tests/
  unit/                   node:test, using fixtures from real (anonymised) responses
  e2e/run_e2e.py          loads the real extension in Chrome against stand-in sites
```

## Development

```bash
npm install          # only esbuild, for the live test bundle
npm test             # 22 unit tests
npm run test:e2e     # 23 end-to-end checks in Chrome (needs Chrome / Chrome for Testing + Python Playwright)
npm run lint         # manifest paths exist + every script parses
npm run build        # dist/pluck-<version>.zip
```

## Publishing to the Chrome Web Store

- Developer account (one-time US$5), 128×128 icon (included), at least one 1280×800 screenshot, and a privacy policy (the *Privacy* section in Settings can be its basis: no data collected).
- Permission reasons: `downloads` (save files), `storage` (settings and history), `contextMenus` (right-click item), `scripting` (restore bundled controls in open tabs), and host access (find media on supported sites, retrieve X media details and run account cleanup when requested).
- Policy: the store does not allow extensions that facilitate *unauthorized* downloading of copyrighted content, and it does not feature video downloaders. Present Pluck as a tool for saving your own posts and content you have permission to keep. Don't use the sites' names or logos in the extension's name or icon.

## License

MIT
