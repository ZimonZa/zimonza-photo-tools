# Video Tools — Completion Plan (rest of 3A, Phase 3B, Phase 4, launch)

> **For agentic workers:** you are given ONE stream of this plan as a brief. Do the tasks of your stream in order, test-first, one commit per task. Do not read the other streams unless your brief points you to an interface there.

**Goal:** Finish the video tools and put them live on `https://zimonza.github.io/zimonza-photo-tools`.
- Rest of Phase 3A: timeline exports, split parts, ZIP, honest progress.
- Phase 3B: editor screens for Speed, Effects, Text/Watermark, multiple clips, and split.
- Phase 4: GIF, MP3, Save frame, Share, the site rename, Photo/Video menus, video SEO pages, licences, and a full-screen editor on phones.

**Spec (binding):** `docs/superpowers/specs/2026-11-19-video-tools-design.md`. Earlier plans in `docs/superpowers/plans/` and decisions in `docs/superpowers/reviews/` still hold unless this plan overrides them.

**Status at the start (2026-12-18, branch `feature/video-tools` at 4448851):**
- Phases 1, 2A and 2B are done; Checkpoints 1 and 2 passed on the owner's phones.
- Phase 3A Tasks 1–7 are done: compose-plan, recipe v3, audio DSP, overlay, composer picture + sound, and the backup engine timeline.
- Baseline: `tsc` clean, lint clean, 331 unit tests pass, build passes. In the browser suite, 122 of 123 pass. The one failure is `overlay.browser.test.ts` "text that is empty after trimming draws nothing", which expects 72 and gets 73 (a font-metric difference on this PC).

## Owner rulings for this plan (2026-12-18)

- **The owner has no time for phone checkpoints.** Phase 3A Task 10 (the timeline lab) and Checkpoints 3A and 3 are replaced by automated end-to-end tests of the real editor. The owner gets one phone smoke check after launch.
- **Go live when done.** The finished branch is merged to `main`; the GitHub Pages workflow publishes it. The controller does this, never a worker.
- **Subagents in parallel.** The owner asked for several Opus agents working at once. Each stream works in its own git worktree on its own branch; the controller merges the branches.

## Global Constraints

- **Earlier constraints still hold:**
  - static export (`output: "export"`) and `NEXT_PUBLIC_BASE_PATH`; every asset URL respects the base path
  - free/OSS dependencies only, heavy libraries via dynamic `import()` only
  - MP4 = H.264 + AAC, faststart, even-sized and upright; WebM = VP9 + Opus
  - "MB" = 1,000,000 bytes, and a result is never over its target
  - English copy
  - no `CanvasRenderingContext2D.filter` (iOS Safari)
  - plain recipes keep the proven Mediabunny `Conversion` path
- **Edit order (spec §6.2):** merge (in timeline order) → per-clip trim → speed / reverse / loop → rotate / flip → crop or blur-fit → resize → text / watermark → fade → audio (mute / volume) → encode → split into parts.
- **Limits** come from `EDIT_LIMITS` in `lib/video/recipe.ts`. Never repeat its numbers in UI code.
- **Preview = what you get:** the editor preview draws with the same rules as the engines (`preview-render.ts`, `renderOverlayFrame`, `fadeGain`, `createBlurFitter`).
- **Photo tools must not change behaviour.** Their URLs stay as they are (they have search rankings).
- **Git:**
  - commit only on your stream's branch, inside your worktree
  - never push, never merge, never rebase other branches, never touch `main`
  - never commit `out/`, `public/ffmpeg/`, `__screenshots__/`, `test-results/`, `playwright-report/`, `.vitest-attachments/`
  - the commit message ends with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- **Code style:** follow existing patterns:
  - short JSDoc comments, named exports
  - `components/ui.tsx` primitives, Tailwind tokens and `cn()`
  - pure modules unit-tested in Node (`*.test.ts`); browser-only code in `*.browser.test.ts(x)`
  - Playwright e2e in `e2e/` against the built `out/`
- **Accessibility:** every control has a visible label or an `aria-label`; touch targets ≥ 44 px on phones; dialogs trap focus and close on Escape (see `use-dialog-keys.ts`).

## Worker environment (every stream)

- **Node:** `export PATH="/c/Program Files/nodejs:$PATH"` at the start of every Bash command (Node 26 was just installed; PATH isn't refreshed in this shell).
- **Worktree setup** (the controller has done it; check it): your worktree has `node_modules` as a junction to the main checkout's. If you add a dependency, run `npm install <pkg>` in your worktree. It installs into the shared `node_modules`, which is fine. Commit `package.json` and `package-lock.json`.
- **Ports.** Each stream has its own ports so parallel runs never meet:
  - set `E2E_PORT` and `VITEST_BROWSER_PORT` in every e2e or browser-test command
  - never use port 3200 or 63315, and never reuse another stream's server
- **Test commands:**
  - `npm run test:unit`, then `npm run test:browser` (installed Chrome), then `npx tsc --noEmit`, `npm run lint`, `npm run build`
  - `npm run test:e2e`: builds, then Playwright on `out/`. It takes 15–20 min, so run it in the background, redirect output to a file and read the tail.
  - Focused runs: `npx vitest run --project unit <file>`, `npx vitest run --project browser <file> -t "<name>"`, and, after a build, `npx playwright test <file> --project desktop`.
- **Output:** redirect long output to a file and read its tail.
- **No subagents:** you never dispatch subagents.
- **Process control:** stop only processes you started.

---

## Stream A — Engine (worktree `wt-engine`, branch `video/engine`, ports E2E 3210 / browser 63410)

Finishes Phase 3A in the library. Owns `lib/video/export.ts` (+ test), `lib/video/zip-parts.ts` (new), `lib/video/engines/*`, `lib/video/overlay*.ts`, `lib/video/compose-plan.ts`, `lib/video/plan-output.ts`, `lib/video/errors.ts`, `lib/video/messages.ts`. It must not touch `components/`, `app/` or `store/` (except a store test that breaks because of an interface change; say so in the report).

### Task A1: Timeline exports, split parts with a target per part, ZIP (Phase 3A Task 8)

This is Task 8 of `docs/superpowers/plans/2026-11-26-video-tools-phase3a-timeline-engine.md`; your brief includes its full text. Also:
- **Carry from Task 7:** `prepare()` must pass the export's abort signal to the probe (`ProbeOptions.signal` exists).
- **Pre-flight Ruling B** (binding): `isTimelineRecipe` does not count `splitSec`. A split of an otherwise plain recipe runs each part on the plain path, as a trim that is the part window shifted by clip 1's trim start. Any timeline field sends the parts through the composer with `TimelineJob.window`. Task 8's split test asserts per-part `trim` (plain), plus a timeline-recipe split case asserting `timeline.window`.
- **Parts and naming:** `ExportResult.parts` is always ≥ 1, and `blob`/`fileName` equal `parts[0]`. Part file names come from `outputFileName(name, ext, n)`. With one part, there is no `-partN`.
- Commit: `feat(video): timeline exports, split parts with target per part, ZIP`

### Task A2: Honest progress on the plain path (Phase 3A Task 9)

Task 9 of the same Phase 3A plan; your brief includes its full text. Use superpowers:systematic-debugging thinking: measure first.
- Commit: `fix(video): fast-engine progress follows the encoded output`

### Task A3: Overlay test that doesn't depend on font metrics

`lib/video/overlay.browser.test.ts` "text that is empty after trimming draws nothing" fails on this PC: it expects 72 and gets 73. Find what the 72 measures. Make the assertion test the behaviour (nothing drawn: every pixel transparent, or equal to a no-overlay render) instead of a font-dependent number. Run the whole overlay browser file. Keep every other assertion's meaning.
- Commit: `test(video): overlay empty-text test checks pixels, not font metrics`

### Task A4: Task 7 review findings

The controller reviews Task 7 (backup engine timeline, commits dcdbe2f..4448851) separately. If findings arrive by message, fix them here as one commit: `fix(video): backup timeline review fixes`. If none arrive by the time A3 is done, report without this task.

---

## Stream S — Site, rename and SEO (worktree `wt-site`, branch `video/site`, ports E2E 3220 / browser 63420)

Phase 4's site half (spec §6.6, §6.7, §5). Owns:
- `app/` (except `app/video/page.tsx` contents beyond metadata and props, see S3)
- `components/site-header.tsx`, `components/site-footer.tsx`, `components/tool-page.tsx`
- `lib/formats.ts`, `lib/site.ts`, new `lib/video-tools.ts` and `lib/licenses.ts`
- `README.md`, `app/globals.css` (additions only)
- the e2e specs for the site (`e2e/site.spec.ts` new; update `e2e/shell.spec.ts`/`tools.spec.ts` only where the rename changes text)

It must not touch `lib/video/` or `store/`. One exception: the `intent` field in S3. The only `components/video/` file it touches is `video-studio.tsx` (S3 props, S5 full-screen hook).

### Task S1: Rename to "ZimonZa Photo & Video Tools", remove Vercel leftovers

- **Rename everywhere** (spec §6.6): `app/layout.tsx` metadata (title, template, description, keywords, OpenGraph, Twitter), the header logo text (`ZimonZa` + muted `Photo & Video Tools`), the footer, About, Privacy ("images" → "photos and videos", and say that videos are processed on the device too), home page copy, and README.
- **Keep the address** `zimonza.github.io/zimonza-photo-tools` and every photo route.
- **`lib/site.ts`:** drop the `VERCEL_PROJECT_PRODUCTION_URL` fallback. Order: `NEXT_PUBLIC_SITE_URL`, then `http://localhost:3000`. Update its comment.
- **README:** the features list covers the video tools. Replace the Deploy section with the GitHub Pages workflow (`.github/workflows/deploy.yml`, push to `main`). Add the test commands (`test:unit`, `test:browser`, `test:e2e`). Update the tech list: `libheif-js` replaced `heic2any`; add Mediabunny, ffmpeg.wasm and Playwright.
- **Tests:** update any e2e or unit test asserting the old name. Add an e2e check that the home page title contains "Photo & Video Tools".
- Commit: `feat(site): rename to ZimonZa Photo & Video Tools; drop Vercel leftovers`

### Task S2: Photo and Video menus, home page video section

- **Tool lists:**
  - `lib/formats.ts`: rename `TOOLS` → `PHOTO_TOOLS` and update every import.
  - New `lib/video-tools.ts` exports `VIDEO_TOOLS: ToolItem[]` for the menus and home grid, and `VIDEO_TOOL_PAGES` (S3).
  - `VIDEO_TOOLS` order and short labels: Editor (`/video`), Compress, Trim, Merge, Resize, Crop, Convert, Speed, Reverse, Loop, Rotate, Split, Mute, Volume, Text, To GIF, To MP3, Save frame.
- **Header (desktop, md and up):** two disclosure menus, "Photo" and "Video". Each is a button with `aria-expanded` and `aria-controls` that opens a panel of links:
  - Escape closes it and returns focus to the button; a click outside closes it; links close it on navigate.
  - The active section's button is highlighted when the path is under it.
  - The Video panel is a 2–3 column grid.
- **Header (phones):** two labelled pill rows, "Photo" and "Video", each horizontally scrollable like today's row. The Video row lists the editor first.
- **Home page:**
  - The hero covers photos and videos.
  - The photo grid is kept.
  - Add a video section with a grid of the main video tools and a CTA button "Open the video editor" → `/video/`.
  - Add a privacy line for videos.
- **Footer:** links to both groups.
- **Tests (e2e `site.spec.ts`, desktop + phone):**
  - the Video menu opens, lists Merge, and the link navigates
  - Escape closes the menu and returns focus
  - on phone, both rows are visible and the Video row scrolls
  - the home page has the "Open the video editor" link to `/video/`
- Commit: `feat(site): Photo and Video menus, home page video section`

### Task S3: Video SEO pages, indexable editor, sitemap

- **`lib/video-tools.ts` `VIDEO_TOOL_PAGES`:** an array of `{ slug, title, description, h1, intro, tool, intent?, container?, faqs }`.
  - `tool` is a studio tool id string. Valid ids, final: `"trim" | "crop" | "size" | "rotate" | "speed" | "effects" | "text" | "sound"`.
  - `intent` is a `VideoIntent`: `"compress" | "merge" | "split" | "gif" | "mp3" | "frame" | "convert"`.
  - `container` is `"mp4" | "webm"`, for the convert pages.
- **Pages and mapping:**

| slug | tool | intent |
|---|---|---|
| compress | size | compress |
| trim | trim | |
| merge | trim | merge |
| resize | size | |
| crop | crop | |
| convert | size | convert |
| mute | sound | |
| volume | sound | |
| speed | speed | |
| reverse | effects | |
| loop | effects | |
| rotate | rotate | |
| split | trim | split |
| to-gif | size | gif |
| to-mp3 | sound | mp3 |
| text | text | |
| frame | trim | frame |
| mov-to-mp4 | size | convert (mp4) |
| webm-to-mp4 | size | convert (mp4) |
| mkv-to-mp4 | size | convert (mp4) |
| avi-to-mp4 | size | convert (mp4) |
| mp4-to-webm | size | convert (webm) |

- **Copy:** each page gets an original, specific title ("Compress Video to a Target Size — Free, No Upload"), a meta description, an h1, a one-paragraph intro and 3–4 FAQ entries. The FAQ always says the video stays on the device. Plain English for everyday phone users.
- **Route:** `app/video/[tool]/page.tsx` with `generateStaticParams` over `VIDEO_TOOL_PAGES`, `dynamicParams = false`, `generateMetadata` (title, description, canonical `${SITE_URL}/video/<slug>/`, OpenGraph). It renders `ToolPage`-style header + `<VideoStudio initialTool={tool} intent={intent} container={container} />` + FAQ. If `ToolPage`'s wrapper constrains the editor, add a variant prop instead of copying markup.
- **`/video` itself:** real metadata (title "Free Online Video Editor — Compress, Trim, Merge & More", description), indexable (remove `robots: noindex`), canonical.
- **`VideoStudio` props** (only this change in `components/video/studio/video-studio.tsx` for S3):
  - `initialTool?: string`: on mount, if it is one of the rail's tool ids (`TOOLS` in `tool-rail.tsx`; check at runtime, so tools added later work), call `setTool`.
  - `intent?: VideoIntent` and `container?: Container`: store them with a new store field `entry: { intent: VideoIntent | null; container: Container | null }` and setter `setEntry(entry)`. The store's `reset()` keeps `entry`.
  - When a file opens and `entry.container` is set, apply it to the recipe.
  - The other intents are wired by Stream U3. Add a store unit test for `setEntry` and the container being applied on open.
- **Sitemap:** add `/video` and every `/video/<slug>` with priority 0.8 for `/video`, 0.6 for the tool pages. Trailing slashes as today (`trailingSlash: true`).
- **Tests:** a unit test that every `VIDEO_TOOL_PAGES` slug is unique and every `tool` is a valid id. Add these e2e checks:
  - `/video/merge/` renders the h1, the dropzone and the FAQ, with `<link rel="canonical">` ending in `/video/merge/`
  - `/video/speed/` has a working dropzone
  - `sitemap.xml` lists `/video/to-gif/`
- Commit: `feat(site): video tool and format pages, indexable editor, sitemap`

### Task S4: Licences section, lab removed

- **`lib/licenses.ts`:** an array of `{ name, license, url, note? }` for every runtime dependency that ships to the browser: next, react, react-dom, zustand, react-dropzone, react-easy-crop, pica, jszip, file-saver, libheif-js, utif, lucide-react, next-themes, mediabunny (MPL-2.0), @mediabunny/aac-encoder, @ffmpeg/ffmpeg, @ffmpeg/core.
  - Read each package's real licence from `node_modules/<pkg>/package.json`; don't guess.
  - The `@ffmpeg/core` note says it bundles FFmpeg and GPL components (x264 and others) and links to the FFmpeg and ffmpeg.wasm sources.
  - The `mediabunny` note links to its source (MPL-2.0 requires source availability for the MPL files).
- **About page:** an "Open-source licences" section rendering the list, with links, plus a sentence that the whole site's source is at `https://github.com/ZimonZa/zimonza-photo-tools`.
- **Remove the lab:** delete `app/video/lab/` and `components/video/engine-lab.tsx`, after a grep confirms nothing else imports them. Nothing in `e2e/` uses the lab.
- **Tests:** an e2e check that About lists "mediabunny" and "MPL-2.0". The build no longer lists `/video/lab`.
- Commit: `feat(site): open-source licences on About; remove the engine lab`

### Task S5: Full-screen editor on phones

Spec §6.5: "once a file is dropped, the editor opens (full-screen on phones)". This is Phase 2B decision 21 / open item 9.
- **When:** on viewports below `lg`, while the studio has a file loaded (load status ready, or any state past the dropzone), the site header and footer are hidden and the editor fills the screen (`100dvh`).
- **How:** a small hook (`components/video/studio/use-full-screen-editor.ts`) toggles a `data-video-editing` attribute on `<html>`. CSS in `globals.css` hides `header`/`footer` below `lg` while it is set. Remove the attribute on unmount and when the file is closed.
- **Layout:** check how `video-studio.tsx` measures the header (a 4rem fallback is mentioned in Phase 2B minors). Make the editor height correct in both states, with no layout shift.
- **A way out:** make sure the editor's top bar has a visible way back to the site, using its existing "new video"/close control if there is one. Otherwise add a compact "Back" link (`aria-label="Back to all tools"`) in the phone top bar that resets the studio and shows the site chrome again.
- **Desktop is unchanged.**
- **Tests:** a phone e2e check that after dropping a clip, the site header is not visible and the preview + tool bar fit in the viewport; after "Back" (or close), the header shows again. A desktop e2e check that the header stays visible.
- Commit: `feat(video): full-screen editor on phones`

---

## Stream O — Outputs library (worktree `wt-outputs`, branch `video/outputs`, ports E2E 3230 / browser 63430)

Phase 4's GIF, MP3, Save frame and Share, as library code with browser tests. No UI (Stream U3 wires it). Owns new files under `lib/video/outputs/` (+ tests), `package.json`/`package-lock.json` for its dependencies, and `lib/video/errors.ts` only to add error classes if needed. It must not change `lib/video/export.ts`, the engines, `store/` or `components/`.

**Design rule:** every output reuses `exportVideo` from `lib/video/export.ts` for the edits, so every edit and the backup engine work for GIF/MP3/frame without new engine code. `exportVideo(recipe, options) → Promise<ExportResult>` returns `{ blob, fileName, ... }` (Stream A adds `parts`, which you don't use; always force `splitSec: null`). Inject `exportVideo` as a dependency so unit tests can fake it.

### Task O1: Video → GIF

- **`lib/video/outputs/gif.ts`:**
  - `GIF_OPTIONS = { fps: [10, 15], widths: [320, 480, 640], defaultFps: 10, defaultWidth: 480, warnBytes: 15 * MB }`
  - `estimateGifBytes({ width, height, fps, durationSec }): number`, pure and documented as rough. Unit test its monotonicity.
  - `exportGif(recipe, { fps, width, signal?, onProgress?, onStatus?, confirmFallback? }, deps?) → Promise<{ blob, fileName, width, height, frames }>`
- **Steps:**
  1. Run an intermediate `exportVideo` with `{ ...recipe, muted: true, container: "mp4", splitSec: null, size: { kind: "quality", level: "high" }, frame }`. `frame` scales the result to `width` (keep the aspect; even height; never enlarge: if the source is narrower, use the source width).
  2. Decode the intermediate with Mediabunny `CanvasSink` at `fps` (frame times `i/fps` over the duration).
  3. Quantise and encode with a free GIF encoder (`gifenc`, MIT, is the suggestion; check its licence in its package.json): a per-frame palette, loop forever (`repeat: 0`), delay `1000/fps`.
- **Progress:** 0–0.6 is the intermediate export, 0.6–1 the GIF frames. Honour `signal` (`ExportCanceledError`).
- **File name:** `<stem>-zimonza.gif`.
- **Browser test:** a 2 s red→blue test clip (`makeTestClip`) at fps 10, width 160. Check:
  - the result starts with `GIF89a`
  - it has ~20 frames (parse the frame count or count image descriptors)
  - the first frame is reddish, the last bluish
  - aborting rejects with `ExportCanceledError`
- Commit: `feat(video): video to GIF`

### Task O2: Extract audio as MP3

- **`lib/video/outputs/mp3.ts`:** `MP3_BITRATES = [128, 192]`, `exportMp3(recipe, { kbps, signal?, onProgress?, onStatus?, confirmFallback? }, deps?) → Promise<{ blob, fileName }>`.
- **Guards:**
  - `recipe.muted` → reject with `InvalidEditError("Turn the sound on to make an MP3.")`
  - no clip has audio → `InvalidEditError("This video has no sound to save as MP3.")`
- **Steps:**
  1. Run an intermediate `exportVideo` that keeps the sound: tiny picture (`frame: { kind: "source", maxLongSide: 160 }`), `size: { kind: "quality", level: "small" }`, mp4, `splitSec: null`.
  2. Convert its audio to MP3 with a free encoder. Options, in order of preference:
     - Mediabunny's MP3 encoder extension (`@mediabunny/mp3-encoder`), if it exists on npm with a free licence, via `Conversion` to `Mp3OutputFormat` with the video track discarded
     - otherwise `@breezystack/lamejs` or `lamejs` (LGPL)
     - otherwise ffmpeg.wasm's libmp3lame through the existing ffmpeg engine wrapper (no new engine code in `engines/`; if it needs any, stop and report NEEDS_CONTEXT)
  3. Load the encoder by dynamic `import()`. Record the choice and its licence in the report.
- **File name:** `<stem>-zimonza.mp3`.
- **Browser test:** a clip with a 440 Hz tone. Check:
  - the result starts with an ID3 tag or an MPEG frame sync
  - Mediabunny reads it back as audio of about the clip's length (±0.15 s)
  - muted → the plain `InvalidEditError`
  - a silent clip → its plain `InvalidEditError`
- Commit: `feat(video): extract audio as MP3`

### Task O3: Save a frame as a photo

- **`lib/video/outputs/frame.ts`:** `grabFrame(recipe, atOutputSec, format: "jpeg" | "png", deps?) → Promise<{ blob, fileName, width, height }>`.
  - It returns the output frame at output time `atOutputSec`: full output size, every picture edit, overlay and fade, exactly what the exported video shows at that time.
  - Simplest correct way: run `exportVideo` on a short output window around `atOutputSec`. For a plain recipe, that is a trim of [t, t+0.5] mapped to clip time. For a timeline recipe, use the same mapping the store uses; read `lib/video/compose-plan.ts`'s `sourceTimeAt` / segments, and add a pure helper `outputToClipTime(recipe, infos, t)` in `lib/video/outputs/time-map.ts` with unit tests for speed, loop and reverse on one clip and for two merged clips. Then decode the first frame with `CanvasSink` and encode it with `canvas.convertToBlob`/`toBlob` (JPEG quality 0.92).
  - Clamp `atOutputSec` into the output.
- **File name:** `<stem>-zimonza-frame.jpg` / `.png`.
- **Browser test:** on a red→blue clip, the frame at 0.2 s is red and at 1.8 s is blue. With `rotate: 90`, width and height swap. PNG output starts with the PNG signature.
- Commit: `feat(video): save a frame as a photo`

### Task O4: Share helper

- **`lib/video/outputs/share.ts`:** `canShareFile(blob, fileName): boolean` (true only when `navigator.canShare?.({ files: [file] })`) and `shareFile(blob, fileName, title?): Promise<"shared" | "cancelled">`. An `AbortError` from the share sheet means "cancelled"; other errors rethrow.
- **Unit tests** in Node with a stubbed `navigator`.
- Commit: `feat(video): share helper`

---

## Stream U1 — Editor tools: Speed, Effects, Text, volume (worktree `wt-panels`, branch `video/panels`, ports E2E 3240 / browser 63440)

Phase 3B's tool panels for one clip. Owns:
- `components/video/studio/panels/{speed,effects,text}-panel.tsx` (new) and `sound-panel.tsx`
- `tool-rail.tsx`, the panel switch in `video-studio.tsx`
- `preview-player.tsx` and `lib/video/preview-render.ts` (overlay, fade and speed preview)
- `store/useVideoStore.ts` (the `ToolId` union, and any setter the panels need)
- e2e `e2e/effects.spec.ts` (new)

It must not change `lib/video/export.ts`, the engines, the export view or the timeline component.

### Task U1-1: Tool rail and Speed panel

- **`ToolId`** becomes `"trim" | "crop" | "size" | "rotate" | "speed" | "effects" | "text" | "sound"`. Rail and phone bar order: Trim, Crop, Size, Rotate, Speed, Effects, Text, Sound. Labels are the same words. Icons: lucide `Gauge` (speed), `Sparkles` (effects), `Type` (text).
- **Speed panel:**
  - a segmented row 0.25×, 0.5×, 1×, 1.5×, 2×, 4×
  - a slider from `EDIT_LIMITS.minSpeed` to `maxSpeed`, step 0.05, labelled "Speed", with the value shown as "1.5×"
  - helper text "Voices keep their normal pitch."
  - Writes `recipe.speed` via `updateRecipe`.
- **Preview:**
  - the player plays at `playbackRate = speed` with `preservesPitch = true`
  - the estimate line updates, since `planOutput` already accounts for speed; check it
  - the timeline's time labels show output length where they show the result's length; leave source-time trim handles as they are
- **Tests:** a store unit test that speed is clamped to `EDIT_LIMITS`. An e2e check (desktop + phone): choose Speed 2× → the player's `playbackRate` is 2 and the estimate's duration halves.
- Commit: `feat(video): Speed tool`

### Task U1-2: Effects panel (reverse, loop, fades) and volume

- **Effects panel:**
  - **Reverse:** a switch "Play backwards", helper "The sound plays backwards too."
  - **Loop:** a stepper "Plays" from 1 to `EDIT_LIMITS.maxLoop` ("1 = once").
  - **Fade in / Fade out:** each a segmented control Off, 0.5 s, 1 s, 2 s, 3 s, within `EDIT_LIMITS.minFadeSec`..`maxFadeSec`.
  - **Reverse limit:** when reverse is on and the reversed source is over `EDIT_LIMITS.reverseMaxSec`, show the plain message the export would give (use `messages.ts` / the error the planner throws).
- **Sound panel:** below Sound On | Off, while On, a "Volume" slider from 0 % to `EDIT_LIMITS.maxVolume·100` %, step 10, writing `recipe.volume` (1 = 100 %). Helper: "Above 100 % is limited so it doesn't crackle." The "No sound" badge rules stay.
- **Preview:**
  - fades darken the preview picture with `fadeGain` at the output time of the current frame
  - volume sets the video element's volume to `min(1, volume)` (the browser can't boost; the export does)
  - reverse can't play backwards in a `<video>`, so the player shows a small chip "Reverse shows in the exported file and the quality preview"
  - loop keeps the current looping playback
- **Output time.** A pure helper `clipToOutputTime(recipe, durationSec, clipTime)` for one clip covers trim, speed and reverse (loop: the first play). It lives in `lib/video/timeline.ts`, with unit tests. Use it for the fades and for the quality sample: after Stream A, `previewSample` takes output time for timeline recipes and clip time otherwise, so the store must pass `isTimelineRecipe(recipe) ? clipToOutputTime(...) : playhead`.
- **Tests:** unit tests for `clipToOutputTime` (speed 2, reverse, trim offsets) and the store's quality-sample time. An e2e check: set fade in 1 s → the first preview frame is darker than a frame at 2 s; turn reverse on → the chip shows.
- Commit: `feat(video): Effects tool and volume`

### Task U1-3: Text and watermark panel with live preview

- **Text panel, Text section:**
  - an input "Text" (max `EDIT_LIMITS.maxTextLength`)
  - "Size", a slider over the range `overlay.ts`/`recipe.ts` allows (read it; offer something like 3–20 % of the short side, default 8)
  - "Colour": 6 swatches (white, black, yellow, red, blue, green) plus a colour input
  - "Background box", a switch
  - "Position", a 3×3 grid of anchor buttons with `aria-label`s ("Top left" …)
  - Empty text → `recipe.text = null`.
- **Text panel, Watermark section:**
  - "Add logo" (PNG/JPG file input)
  - "Width" 5–50 % (default 20)
  - "Opacity" 10–100 % (default 80)
  - the same position grid
  - a thumbnail and "Remove logo"
  - An unreadable image shows the plain message from `renderOverlayFrame`'s `InvalidEditError`.
- **Preview:** draw the overlay with `renderOverlayFrame` at the output size, scaled into the preview exactly like the picture, so the preview matches the export. Re-render the overlay canvas only when the overlay settings or the output size change, not per frame.
- **Tests:** a browser test that the preview draws the text box at the anchor (pixel check). An e2e check: type "Hello", pick bottom → the preview pixel near the bottom centre changes; add a PNG logo → its thumbnail shows.
- Commit: `feat(video): Text and watermark tool with live preview`

---

## Stream U2 — Multiple clips (wave 2, after U1 is merged; worktree `wt-clips`, branch `video/clips`, ports E2E 3250 / browser 63450)

Phase 3B's multi-clip editing (spec §6.2 Merge, §6.5 timeline). Owns:
- the store's load and clip state (`store/useVideoStore.ts` load section)
- `timeline.tsx`, `panels/trim-panel.tsx`, `panels/crop-panel.tsx`, `crop-editor.tsx`
- which clip `preview-player.tsx` shows
- `lib/video/timeline.ts`
- e2e `e2e/merge.spec.ts` (new)

It must not change the export view or `lib/video/export.ts`.

### Task U2-1: Clips in the store

- **State:** clip 1 stays what it is today (`load` + `recipe.file/trim/crop`). Add `clips` state for clips 2..n with `{ id, file, info, status, proxyUrl, error }`, kept in step with `recipe.moreClips` (`ClipEdit[]`). Use `clipsOf`/`withClips` from `recipe.ts` so the engine recipe stays valid.
- **Actions:** `addClips(files)` (probe each like `openFile`; at most `EDIT_LIMITS.maxClips` in total; a non-video or unreadable file gives a plain per-clip error), `removeClip(index)`, `moveClip(from, to)` (clip 1 can move too: `withClips` reorders `file`), and `selectClip(index)`, which sets the active clip.
- **Per-clip edits:** `setTrim`/crop setters act on the active clip.
- **Estimates and plans:** call `planOutput(info, recipe, moreInfos)`. Releasing or resetting revokes every proxy URL and aborts every probe.
- **Tests:** store unit tests for add (limit 10), remove, move (including moving clip 1), select + trim on clip 2 changing `recipe.moreClips[0].trim`, an estimate that sums the clips, and reset revoking URLs.
- Commit: `feat(video): multiple clips in the editor store`

### Task U2-2: Clip strip with add, reorder and per-clip trim/crop

- **Timeline:** one block per clip, width proportional to its trimmed length, each with its filmstrip, name and length.
- **"+ Add clip":** a button with a hidden file input (`accept` video types, `multiple`).
- **Drag to reorder:** pointer events with a visible drop indicator. For keyboard and phone, each selected clip has "Move left"/"Move right" buttons and "Remove clip" (`aria-label`s), at least 44 px.
- **Selecting a block:** makes that clip active. The preview shows it, and the Trim handles and Crop box act on it.
- **Copy:** while more than one clip exists, show a hint under the strip: "Clips play in this order. Trim and crop are per clip; everything else applies to the whole video."
- **Phone:** the strip scrolls horizontally, and "+" stays reachable.
- **Tests:** an e2e check (desktop + phone, using the fixture `recordClip` twice): add a second clip → two blocks; move it left → the order changes; trim clip 2 → the estimate's duration changes; export → the result duration is about the sum of both trims (±0.3 s). This needs Stream A merged; it is in the base of wave 2.
- Commit: `feat(video): clip strip — add, reorder, per-clip trim and crop`

---

## Stream U3 — Export view: split, formats, save frame, share, intents (wave 2; worktree `wt-export`, branch `video/export`, ports E2E 3260 / browser 63460)

Owns:
- `export-view.tsx` and its browser test
- the store's export machine and result state
- `top-bar.tsx` (presets)
- `lib/video/presets.ts` (remove the `STUDIO_PRESETS` filter)
- a new `components/video/studio/save-frame.tsx`
- the store's `entry` handling (set up by Stream S)
- e2e `e2e/outputs.spec.ts` (new)

It must not change the clip strip or panels except to read state.

### Task U3-1: Split into parts and the WhatsApp Status preset

- **Split control** in the export view (MP4/WebM only): "Split into parts" with Off, "WhatsApp Status (90 s)" and "Custom". Custom takes seconds, at least `EDIT_LIMITS.minSplitSec`. Use `PLATFORM_LIMITS.whatsappStatusSeconds` for 90.
- **With a target size,** the line under it says "Each part is at or under the target."
- **Remove the `STUDIO_PRESETS` filter.** WhatsApp Status shows in the preset dropdown and sets the split.
- **Progress** shows "Part 2 of 3" from the `part` status.
- **Result:** a list of parts, each with name, size, length, Download and Share (when `canShareFile`), plus "Download all (ZIP)" using `zipParts` (Stream A). With one part, the view is as today, plus a Share button.
- **Tests:** a store unit test that the result keeps every part and revokes their URLs on close. An export-view browser test of the parts list and the ZIP button. An e2e check: a 12 s clip split Custom 5 s → 3 parts listed, and a ZIP download starts.
- Commit: `feat(video): split into parts with ZIP, WhatsApp Status preset`

### Task U3-2: GIF and MP3 outputs

- **Format row** in the export view: MP4 | WebM | GIF | MP3.
  - **GIF:** shows "Frame rate" (10/15 fps) and "Width" (320/480/640), with the GIF estimate from `estimateGifBytes`. Above `GIF_OPTIONS.warnBytes`: "This GIF will be large (about N MB). Try a shorter trim or a smaller width."
  - **MP3:** shows "Quality" 128/192 kbps. It is disabled while muted, with the reason "Turn the sound on to make an MP3."
  - **Both:** hide the target size and split controls.
- **Export** calls `exportGif`/`exportMp3` (Stream O) through injectable store deps, with the same progress, cancel and fallback-question handling as video exports. The result shows Download and Share. The GIF result shows an `<img>` preview; the MP3 result shows an `<audio controls>`.
- **Tests:** store unit tests with fake deps (GIF and MP3 runs, cancel, muted MP3 blocked). An e2e check: export GIF → an `.gif` download starts and the preview image loads; export MP3 → an `.mp3` download starts.
- Commit: `feat(video): GIF and MP3 exports in the editor`

### Task U3-3: Save frame, Edit in photo tools, Share, entry intents

- **Save frame:** a button "Save frame" (lucide `ImageDown`) in the top bar (desktop) and in the Trim panel (both layouts).
  - It opens a small dialog: "JPG" | "PNG", then "Download" and "Edit in photo tools".
  - It uses `grabFrame(recipe, outputTimeOfPlayhead, format)` (Stream O; output time via the U1 helper or Stream O's `time-map`).
  - **"Edit in photo tools":** add the frame as a `File` to `useImageStore` (`addFiles`) and navigate to `/resize/` with Next's router.
- **Share:** the single-file result and each part have "Share" (Web Share API via `shareFile`), shown only when `canShareFile` is true. A cancelled share does nothing.
- **Entry intents** (`entry` from Stream S):
  - `gif` / `mp3` preselect that format in the export view
  - `split` preselects WhatsApp Status split
  - `merge` shows a hint under the empty strip, "Add more clips with + to join them", and focuses "+ Add clip" after the first file loads
  - `frame` opens the Save frame dialog once a file loads
  - `compress` opens the export view's size choice on Target
  - `convert` uses `entry.container`, which Stream S already applies
- **Tests:** store tests per intent. An e2e check: Save frame JPG downloads a `.jpg`; "Edit in photo tools" lands on `/resize/` with one image in the queue; `/video/to-gif/` with a clip opens export with GIF selected.
- Commit: `feat(video): save frame, edit in photo tools, share, page intents`

---

## Integration (controller)

1. **Merge wave 1** (A, S, O, U1) into `feature/video-tools` and resolve conflicts. Run the unit, browser and lint/tsc/build suites.
2. **Run wave 2** (U2, U3) from the merged base, then merge them.
3. **Full e2e** (`npm run test:e2e`) on the merged branch.
4. **Final whole-branch review** (most capable model), then a single fix wave.
5. **Write `brain.md`** at the repo root: how the app works, every feature, the architecture, how to run, test and deploy, and what's left.
6. **Launch:** with the owner's go-ahead in chat, merge `feature/video-tools` into `main`, push, watch the Pages workflow, and smoke-test the live URLs.
