# brain.md — how ZimonZa Photo & Video Tools works

> Read this first before changing anything. It is the map of the whole app: what it does,
> how it is built, how it runs, tests and deploys, and what is still open.
> Keep it current: when you add a feature or change a rule, update the matching section.

Last full update: 2026-12-21 (video tools finished and integrated on `feature/video-tools`).

---

## 1. What the app is

**ZimonZa Photo & Video Tools**: a free, no-sign-up, **100 % client-side** toolkit for
everyday phone users. Photos and videos are processed **in the browser**; nothing is uploaded.

- **Live address (the only one):** https://zimonza.github.io/zimonza-photo-tools
- **Repository:** https://github.com/ZimonZa/zimonza-photo-tools (branch `main` = live)
- **Hosting:** GitHub Pages, static export. **Vercel is not used** (owner decision, spec §5).
  A local `.vercel/` folder and an old `vercel/install-vercel-speed-insights-…` branch are leftovers;
  ignore them.

### Photo tools (live since mid-2026)
| Route | Tool |
|---|---|
| `/resize` | Resize by pixels (aspect lock), percent, presets, or a target size in KB/MB |
| `/crop` | Free or fixed ratio crop, rotate, flip |
| `/convert` | HEIC/HEIF, AVIF, JPG, PNG, WebP, GIF, BMP, TIFF, DNG, SVG, ICO in; JPG/PNG/WebP out |
| `/compress` | Quality slider or compress to a target size |
| `/[conversion]` | SEO format-pair pages (`/heic-to-jpg`, `/png-to-webp`, …) from `FORMAT_PAIRS` |
Batch: drop many images, process all, download a ZIP.

### Video tools (built Nov–Dec 2026 on `feature/video-tools`; all features done)
One editor at `/video` plus 22 SEO pages `/video/<slug>/` (compress, trim, merge, resize, crop,
convert, mute, volume, speed, reverse, loop, rotate, split, to-gif, to-mp3, text, frame, and
format pages mov-to-mp4, webm-to-mp4, mkv-to-mp4, avi-to-mp4, mp4-to-webm; list in
`lib/video-tools.ts` `VIDEO_TOOL_PAGES`) that open the same editor with a tool or intent
pre-selected.
Features (spec §2): trim, crop (ratios + free, crop-to-fill or blurred background), resize,
compress (quality levels or **target MB, never over**), convert (MP4/WebM), mute, volume
0–300 %, fade in/out, speed 0.25–4× (pitch kept), reverse (sound too), loop (plays 1–10),
merge up to 10 clips, split into parts (WhatsApp Status 90 s or custom ≥ 5 s, target per part,
Download all as ZIP), rotate/flip, text and logo watermark (3×3 position grid), Video → GIF,
extract MP3, save a frame as JPG/PNG (+ "Edit in photo tools"), Share (Web Share API),
destination presets (Instagram Reel/Post/Square, WhatsApp, WhatsApp Status, Form upload).

### Status (2026-12-21)
| | |
|---|---|
| Photo tools | live on `main` |
| Video tools | complete on `feature/video-tools`; **live only after it is merged into `main`** |
| Tests at the final integration | full serial run at `cdf1ecb`: unit 563/563 · browser 190/190 · e2e 149 passed, 0 failed (27 skipped by design: phone-only/desktop-only) · tsc + lint clean. After the polish wave (`bafe527`): unit 563/563 · browser 191/191 · e2e shell/site/merge/outputs/phone/a11y/loading 85 passed, 0 failed · production build with the live base path OK |
| Reviews | every stream reviewed + fixed; final whole-branch review: no Critical/Important issues; its 6 polish items fixed and re-reviewed |

### Known limits (by design or small, deliberately left)
- GIF, MP3 and Save frame need WebCodecs decoding (recent Chrome, Edge, Safari; Firefox may
  not). They say so up front instead of failing late.
- Reverse is limited to 180 s of selection (memory on phones). The live preview plays
  forwards; the reversed result shows in the quality preview and the saved file.
- Phones reorder clips with Move left / Move right (a finger scrolls the strip); mouse and pen
  can drag.
- The backup engine (ffmpeg.wasm) can't do the blurred-background fit for outputs smaller than
  160 px on the short side (rare; the fast engine handles almost everything).
- `mediabunny` is pinned to an exact version: fast-engine progress hooks a private field
  (`output._muxer`), with a fallback and a test that catches an upgrade breaking it.
- On phones the site header is not sticky (sticky from `md` up).
- Running test suites in parallel from several git worktrees that share one `node_modules`
  can make the browser suite flaky (shared Vite cache, GPU contention). Run them serially.

---

## 2. Tech stack

- **Next.js 14.2 App Router**, `output: "export"` (fully static), `trailingSlash: true`,
  `basePath` from `NEXT_PUBLIC_BASE_PATH` (`/zimonza-photo-tools` in CI, empty locally).
- TypeScript strict, Tailwind CSS (tokens: `glass`, `accent`, `accent2`, `muted`, `border`),
  lucide-react icons, next-themes (light/dark), Zustand stores.
- **Photo:** pica (resize), libheif-js (HEIC), utif (TIFF/DNG), canvas `toBlob` encode,
  JSZip + file-saver (batch ZIP), react-easy-crop, react-dropzone.
- **Video:** Mediabunny 1.66 (WebCodecs; MPL-2.0) = fast engine; `@mediabunny/aac-encoder`;
  ffmpeg.wasm 0.12 single-thread core (`@ffmpeg/ffmpeg` + `@ffmpeg/core`) = backup engine,
  self-hosted from `public/ffmpeg/` (copied from `node_modules` by
  `scripts/copy-ffmpeg-assets.mjs` on `predev`/`prebuild`/`test:browser`, never committed).
- **Tests:** Vitest 4 (unit in Node + browser mode in installed Google Chrome), Playwright e2e
  against the built `out/` (desktop 1280×800 + Android phone 390×844 projects).
- **Rule:** heavy libraries load only via dynamic `import()`; everything must be free/OSS.

---

## 3. Folder map

```
app/                    routes (App Router, all static)
  page.tsx              home (photo + video sections)
  resize|crop|convert|compress/   photo tool pages (ToolPage + ImageStudio)
  [conversion]/         photo format-pair SEO pages
  video/page.tsx        the video editor (VideoStudio)
  video/[tool]/         video tool + format SEO pages (generateStaticParams)
  about/ privacy/ not-found.tsx sitemap.ts robots.ts layout.tsx globals.css
components/
  site-header.tsx site-footer.tsx tool-page.tsx ui.tsx theme-*.tsx
  image-studio.tsx dropzone.tsx file-queue.tsx preview-canvas.tsx crop-editor.tsx
  download-bar.tsx output-section.tsx panels/{resize,crop}-panel.tsx     ← photo UI
  video/studio/         ← video editor UI (see §5)
lib/
  decode.ts process.ts types.ts formats.ts site.ts utils.ts               ← photo + site
  video-tools.ts licenses.ts                                              ← site lists
  video/                ← video library (see §5)
store/
  useImageStore.ts      photo queue + settings
  useVideoStore.ts      video editor state machine (factory `createVideoStore(deps)`)
e2e/                    Playwright specs + fixtures.ts (records test clips in the browser)
docs/superpowers/       spec, phase plans, checkpoints, review decisions (design history)
scripts/copy-ffmpeg-assets.mjs
.github/workflows/deploy.yml   GitHub Pages deploy
```

---

## 4. Photo side — how it works

1. `ImageStudio` (one component reused by every photo page with a different default panel)
   takes files from `Dropzone` into `useImageStore` (`addFiles`).
2. `lib/decode.ts` `decodeFile()` sniffs the real format from bytes (`sniffFormat`) and
   decodes: native `<img>`/`createImageBitmap`, libheif-js for HEIC/HEIF, utif for TIFF and
   DNG (raw IFD or the embedded JPEG preview, `findEmbeddedJpegs`).
3. `lib/process.ts` `processImage()` applies crop → resize (pica, lazy) → encode with
   `canvas.toBlob`. Target size = binary search over quality (`targetBytes`). Photo "MB" is
   1,048,576 bytes (video uses 1,000,000).
4. Results download one by one or as a ZIP (JSZip + file-saver).

---

## 5. Video side — how it works

### 5.1 The recipe
`lib/video/recipe.ts` `EditRecipe` is the single description of an export: clip 1 (`file`,
`trim`, `crop`), `moreClips` (merge), `muted`, `volume`, `size` (quality level or target bytes),
`rotate`/`flipH`/`flipV`, `frame` (source size with max long side, or exact W×H with fit
`cover`/`blur`), `container` (mp4/webm), `speed`, `reverse`, `loop`, `fadeInSec`/`fadeOutSec`,
`text`, `watermark`, `splitSec`. `BASE_RECIPE` = no edits. `EDIT_LIMITS` holds every range
(speed 0.25–4, loop ≤ 10, volume ≤ 3, fades 0.5–3 s, ≤ 10 clips, split ≥ 5 s, reverse ≤ 180 s,
text ≤ 200 chars). `isTimelineRecipe()` = uses merge/speed/reverse/loop/volume/fade/overlay
(split alone is not timeline).

### 5.2 Planning (pure, unit-tested)
- `plan-output.ts` `planOutput(info, recipe, moreInfos)` → output size, crop, fit, duration,
  per-part windows, bitrate plan; `estimateBytes` for the live estimate.
- `bitrate.ts` quality bpp table, target-size bitrate math, retry rules
  (`MAX_TARGET_ATTEMPTS` 4, fill 90–95 %), resolution step-down list `STEP_DOWN_SHORT_SIDES`.
- `compose-plan.ts` timeline → ordered **segments** (source range, speed, direction per clip),
  part windows (`partWindows`, remainder < 1 s shared with the last part), output↔source time
  mapping, constant 30 fps grid (`OUTPUT_FPS`), `fadeGain`, `atempoChain`.
- `frame.ts` / `geometry.ts` rotation/flip/crop/fit math, even sizes, `MIN_SIDE` 16,
  custom side ≤ 4096.
- `audio-dsp.ts` resampler (→ 48 kHz stereo), WSOLA time-stretch (pitch kept), volume + soft
  limiter, reverse, fades.
- `overlay.ts` text/watermark layout (`placeBox`, fit-to-width) + `renderOverlayFrame` (one
  transparent frame-sized canvas used by preview, composer and ffmpeg identically).

### 5.3 Engines (`lib/video/engines/`)
| Engine | When | How |
|---|---|---|
| `webcodecs.ts` (fast) | default for plain recipes | Mediabunny `Conversion` (trim/crop/resize/rotate/bitrate/mute) |
| `composer.ts` (fast) | timeline recipes | Mediabunny low level: `CanvasSink` per clip → one canvas → `CanvasSource`; audio via `audio-dsp` → `AudioSampleSource`; reverse in bounded windows |
| `ffmpeg.ts` + `ffmpeg-args.ts` (backup) | the fast path can't decode/encode this file or setting, or failed mid-way | ffmpeg.wasm single-thread in a worker, files mounted with WORKERFS (no copy), one job at a time (`job-queue.ts`), filter graph per segment (`buildTimelineArgs`, ≤ 12 pieces) |
Shared: `encode-formats.ts`, `blur-fit.ts` (blur by downscale/upscale — no canvas `filter`,
iOS Safari lacks it), `sink-transform.ts` (file rotation ⊕ user turn, flip XOR).
Output contract: MP4 = H.264 + AAC, faststart, even, upright; WebM = VP9 + Opus.

### 5.4 Orchestrator (`lib/video/export.ts`)
`exportVideo(recipe, options)`: probe every clip (fast reader, then ffmpeg's) → plan → engine
precheck (fast first; backup asks the user first with an estimate: "Use the slower engine?")
→ single pass (quality) or **target loop** (encode, measure, lower bitrate, ≤ 4 tries, step
down resolution if needed) → per part when split (target per part) → `ExportResult` with
`parts[]` (+ `zip-parts.ts` for "Download all"). WebM that needs the backup offers MP4 first.
`previewSample()` encodes a 3 s sample for the "Compressed" preview (output time for timeline
recipes). Errors are typed in `errors.ts` and turned into plain words by `messages.ts`.

### 5.5 Other outputs (`lib/video/outputs/`)
GIF (`gif.ts`), MP3 (`mp3.ts`), save frame (`frame.ts` + `time-map.ts`), Share (`share.ts`).
Each first runs `exportVideo` for the edits, then converts — so every edit and the backup
engine work for them too.

### 5.6 Editor UI (`components/video/studio/`, store `store/useVideoStore.ts`)
- Desktop (≥ `lg`, "layout B"): top bar (preset, estimate, Export) · left tool rail · centre
  preview · right settings panel · bottom clip timeline.
- Phone: top bar · preview · clip strip · estimate · swipeable tool bar; a tool opens a
  **bottom sheet**; the editor goes full-screen once a file is loaded.
- Tools: Trim, Crop, Size, Rotate, Speed, Effects (reverse, loop, fades), Text (text +
  watermark), Sound (on/off, volume). Clips: "+ Add clip", drag/move to reorder, per-clip trim
  and crop. Export view: format (MP4/WebM/GIF/MP3), quality or target MB, split, progress with
  time left, cancel, result with Download / Share / ZIP. Save frame dialog.
- Preview = what you get: `preview-render.ts` draws each frame with the engines' rules;
  "Preview quality" switch encodes a real sample (off by default on phones).
- Guards: screen wake lock during export, leave-page warning, one export at a time,
  HEVC/unplayable files get a low-res proxy (`playback.ts`), filmstrip thumbnails
  (`filmstrip.ts`).
- The store is built by `createVideoStore(deps)` so tests inject fake engines.

---

## 6. Running it locally (this PC)

Node.js LTS is installed at `C:\Program Files\nodejs` (installed 2026-12-18 with winget).
In Git Bash, add it to PATH if a shell was opened before the install:
`export PATH="/c/Program Files/nodejs:$PATH"`.

```bash
npm install          # only if node_modules is missing
npm run dev          # http://localhost:3000  (copies ffmpeg assets first)
npm run build        # static export into out/
npx serve@14 out     # serve the export (base path empty locally)
```
Phones need HTTPS for WebCodecs: serve `out/` and open it through a free Cloudflare quick
tunnel (`cloudflared tunnel --url http://localhost:<port>`) to test on a phone.

## 7. Tests

| Command | What |
|---|---|
| `npm run test:unit` | Vitest in Node: pure modules (`lib/**/*.test.ts`, `store/**/*.test.ts`) |
| `npm run test:browser` | Vitest browser mode in installed Chrome: engines, overlay, preview, components (`*.browser.test.ts(x)`) |
| `npm run test:e2e` | builds, then Playwright on `out/` (desktop + phone), ~15–20 min |
| `npx tsc --noEmit`, `npm run lint`, `npm run build` | types, ESLint, static build |
Ports can be moved for parallel runs: `E2E_PORT` (default 3200), `VITEST_BROWSER_PORT`
(default 63315). The browser suite needs **Google Chrome** installed (H.264/AAC WebCodecs).

## 8. Deploy (going live)

- `.github/workflows/deploy.yml`: on every push to `main` (or manual "Run workflow"), GitHub
  Actions runs `npm ci` + `npm run build` with `NEXT_PUBLIC_BASE_PATH=/zimonza-photo-tools` and
  `NEXT_PUBLIC_SITE_URL=https://zimonza.github.io/zimonza-photo-tools`, uploads `out/` and
  deploys to GitHub Pages.
- **To go live:** merge the work into `main` and push. Check the run in the repo's Actions tab;
  the site updates ~2 minutes after it goes green.
- **If the site is down:** repo Settings → Pages → Source must be "GitHub Actions"; re-run the
  last "Deploy to GitHub Pages" workflow (Actions → workflow → Run workflow on `main`).
- Work happens on feature branches; `main` publishes straight to the live site.

---

## 9. Rules that must not break

- Nothing is ever uploaded; no paid service/library; no sign-up walls or watermarks added.
- A target-size result is **never over** the target ("MB" = 1,000,000 bytes for video).
- MP4 output must play on WhatsApp and Instagram (H.264/AAC, faststart, even, upright).
- Photo tool URLs never move (search rankings).
- The ~30 MB ffmpeg engine downloads only when actually needed.
- All copy in plain English for everyday phone users.

## 10. History and docs — how it was built

- Spec: `docs/superpowers/specs/2026-11-19-video-tools-design.md` (the authority).
- Plans: `docs/superpowers/plans/` — Phase 1 engine spike, 2A edits engine, 2B studio UI,
  3A timeline engine, and `2026-12-18-video-tools-completion.md` (3A rest, 3B, 4, launch).
- Checkpoints on the owner's phones: `docs/superpowers/checkpoints/` (1 and 2 passed; later
  checkpoints were replaced by automated end-to-end tests at the owner's request).
- Decisions: `docs/superpowers/reviews/`.
- **Process used for the completion plan (Dec 2026):** six parallel workstreams, each in its
  own git worktree and branch, each built test-first, reviewed (spec + quality), fixed and
  re-reviewed, then merged by a controller:
  - A `video/engine` — timeline exports, split parts + ZIP, honest progress
  - S `video/site` — rename, Photo/Video menus, video SEO pages, licences, phone full-screen editor
  - O `video/outputs` — GIF, MP3, save frame, share (library)
  - U1 `video/panels` — Speed, Effects, Text, volume tools
  - U2 `video/clips` — multiple clips (strip, reorder, per-clip trim/crop)
  - U3 `video/export` — export view (split UI, GIF/MP3, save frame, share, page intents)
  then a final whole-branch review and one polish fix wave.

## 11. Open items / ideas for later

- Owner phone smoke test after launch (iPhone + Android): merge, speed, reverse, split for
  WhatsApp Status, GIF, MP3, save frame.
- Batch video processing (non-goal for v1), music track, timed text (non-goals for v1).
- Photo tools: Web Worker processing for big batches; MozJPEG/OxiPNG WASM encoders.
- Small review notes left for later (none user-blocking): a clip shorter than one output frame
  at ≥ 3× saves its neighbour's frame; Save frame's 2 px crop of the intermediate (≤ 2 px edge
  stretch); photo sitemap URLs without a trailing slash.
