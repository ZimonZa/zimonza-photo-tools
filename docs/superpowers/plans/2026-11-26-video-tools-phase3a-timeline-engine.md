# Video Tools — Phase 3A: Timeline Tools in the Engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Teach both engines the Phase 3 timeline tools. That covers merge, loop, speed (pitch kept), reverse, volume boost, fade in/out, text and image watermark, and split into parts with a target per part. The phone checkpoint runs on the lab page before Phase 3B builds the editor screens.

**Architecture:**
- **Pure planning.** The recipe gains timeline fields. A pure planner turns the recipe into ordered output **segments**, with source ranges, speed and direction per clip, and output time windows per part.
- **Plain recipes stay on today's path.** A recipe that uses none of the new fields keeps the proven Mediabunny `Conversion` path, unchanged.
- **Timeline recipes use a new composer.** Any recipe that uses a new field goes to `engines/composer.ts`, a fast engine built on Mediabunny's low-level API:
  - `CanvasSink` per clip does rotate/flip/crop/resize.
  - One output canvas is fed to a `CanvasSource`.
  - Audio runs through pure DSP code into an `AudioSampleSource`.
- **Backup engine.** ffmpeg gets a pure multi-input filter-graph builder for the same timeline.
- **Shared overlay.** Text and watermark are drawn once into one transparent frame-sized canvas. The composer draws it on every frame, ffmpeg overlays it as a PNG, and the Phase 3B preview will draw the same canvas, so preview and export match.

**Tech Stack:** As Phase 2. Next.js 14.2 static export, TypeScript strict, `mediabunny@1.66.1`, `@ffmpeg/ffmpeg@0.12.15` + `@ffmpeg/core@0.12.10`, `jszip@3` (already a dependency), Vitest 4.1.12 unit + browser (installed Chrome), Playwright 1.65.1.

**Spec:** `docs/superpowers/specs/2026-11-19-video-tools-design.md`, especially:
- §2 goals 7–11, 16, 17
- §6.2 edit order and the feature table
- §6.3 WhatsApp Status
- §6.4 split + target
- §7 reverse memory and time-stretch notes

Phase 2B open items: `docs/superpowers/reviews/2026-11-25-phase2b-decisions.md`, "Open items" 1–3 and 8.

## Global Constraints

- **Phase 1/2 constraints still hold:**
  - static export and base path
  - free/OSS dependencies only, heavy libraries via dynamic `import()`
  - MP4 = H.264 + AAC, faststart, even-sized and upright; WebM = VP9 + Opus
  - "MB" = 1,000,000 bytes, and a result is never over its target
  - English copy
  - branch `feature/video-tools`, never push or merge
  - git through `safe.directory` + env identity
- **Edit order (spec §6.2):** merge (in timeline order) → per-clip trim → speed / reverse / loop → rotate / flip → crop or blur-fit → resize → text / watermark → fade → audio (mute / volume) → encode → split into parts.
- **Merge** (spec §6.2): trim and crop are per clip; every other edit applies to the whole merged result. Clips of other shapes are fitted into the output frame with the recipe's fit (exact frames), or the blurred background otherwise (my call: nothing is cut off). Clips without audio get silence. Audio is normalised to 48 kHz stereo.
- **Ranges** (spec §6.2, all as named constants in one place, `EDIT_LIMITS`):
  - speed 0.25–4×, pitch kept
  - loop 2–10 plays (1 = off)
  - volume 0–300 % with clipping protection
  - fades 0.5–3 s each (0 = off): the picture goes from/to black and the sound fades with it
- **Frame timing:** merges at normal speed keep each clip's own frame timing; variable-frame-rate MP4 is valid and plays on WhatsApp and Instagram. Speed ≠ 1 and reverse output a constant 30 fps (`OUTPUT_FPS`). Audio is always normalised to 48 kHz stereo. Together these meet spec §6.2's "different frame rates / audio sample rates are normalised" (my call).
- **Reverse plays the audio backwards too.** The existing Mute removes it.
- **Text and watermark apply to the whole output** (spec §3, v1).
- **Split:** applies to the final output. **The target size applies to each part** (spec §6.4). File names are `<name>-zimonza-part1.mp4`, `-part2`… (spec §6.5). "Download all" is a ZIP made with JSZip.
- **WhatsApp Status length** is `PLATFORM_LIMITS.whatsappStatusSeconds` (90) in `lib/video/presets.ts`.
- **Reverse limit:** it must work for at least 60 s phone clips on a mid-range phone (spec §7). Above the safe limit (`EDIT_LIMITS.reverseMaxSec` = 180 s of reversed source, my call), show a clear message.
- **Plain recipes don't change.** The proven `Conversion` path and its tests stay as they are, apart from Task 9's progress fix.
- **No `CanvasRenderingContext2D.filter`** (iOS Safari). Blur stays the downscale/upscale fitter (`createBlurFitter`).

## Review Focus

1. **Merge of a rotated portrait clip, a landscape clip and a silent clip** → one output size, every clip upright and fitted, silence where a clip has none, sound and picture ending within 0.1 s of each other. Tests: Task 5 "merge keeps every clip upright", Task 6 "merge with a silent clip keeps audio and video the same length".
2. **Speed 4× on a 60 fps clip, 0.25× on a 30 fps clip** → output is 30 fps (no 120 fps or 7.5 fps files that Instagram rejects). Test: Task 5 "speed changes output frame rate to 30 fps".
3. **Reverse on a clip with keyframes 5 s apart** → finishes, frames are in reverse order, and memory stays bounded (window frames ≤ the budget). Test: Task 5 "reverse a long-GOP clip".
4. **Split leaving a tiny last part** (e.g. 181 s into 90 s parts) → the remainder under `MIN_PART_SEC` joins the previous part, so no 1 s file is made. Every part is at or under the target. Tests: Task 1 `partWindows`, Task 8 "split with target gives parts each under target".
5. **Long text, or a very loud clip at 300 %** → text shrinks to fit the frame width instead of running off it, and the peak audio sample stays ≤ 1.0. Tests: Task 4 "long text shrinks to fit", Task 3 "volume 3 never clips".

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/video/recipe.ts` | Timeline fields, `ClipEdit`, overlay types, `EDIT_LIMITS`, `clipsOf`/`withClips`/`isTimelineRecipe`, part file names |
| `lib/video/errors.ts` | `InvalidEditError`, `ReverseTooLongError` |
| `lib/video/plan-output.ts` | Multi-clip planning: per-clip trims and fits, output duration, part windows, per-part bitrate plan |
| `lib/video/compose-plan.ts` (new) | Pure: segments, window cutting, output→source time mapping, CFR frame times, part windows, fade gain, atempo chain |
| `lib/video/audio-dsp.ts` (new) | Pure: linear resampler, WSOLA time-stretcher, volume + soft limiter, reverse, fade application |
| `lib/video/overlay.ts` (new) | Pure layout (anchor/free position, font size, fit-to-width) + browser renderer of the text/watermark frame |
| `lib/video/engines/types.ts` | `TimelineJob`, `ComposeClip`; `EncodeJob.timeline`; `precheck(..., timeline)` |
| `lib/video/engines/composer.ts` (new) | Fast timeline engine: video loop (forward / CFR / reverse windows) + audio loop, honest progress |
| `lib/video/engines/webcodecs.ts` | Routes `job.timeline` to the composer; shares encoder checks |
| `lib/video/engines/ffmpeg-args.ts` | `buildTimelineArgs` multi-input graph |
| `lib/video/engines/ffmpeg.ts` | Multi-file mount, overlay PNG, timeline precheck limits, probe abort |
| `lib/video/export.ts` | Multi-clip probe, timeline jobs, backup precheck + step-down, split parts, W1 failure path, timeline samples |
| `lib/video/zip-parts.ts` (new) | `zipParts(parts)` with JSZip |
| `lib/video/presets.ts` | WhatsApp Status preset, whole-byte targets |
| `lib/video/test-utils/make-clip.ts` | `fps`, `keyFrameIntervalSec`, `pattern: "halves"`, `toneHz` options |
| `lib/video/test-utils/audio.ts` (new) | Decode an output's audio: duration, peak, RMS, dominant frequency |
| `components/video/timeline-lab.tsx` (new) + `app/video/lab/page.tsx` | Lab controls for every timeline option, part downloads |

---

### Task 1: Timeline segments and time mapping (pure)

**Files:**
- Create: `lib/video/compose-plan.ts`, `lib/video/compose-plan.test.ts`

**Interfaces:**
- **Produces:**
  - `interface Segment { clip: number; srcStart: number; srcEnd: number; outStart: number; outEnd: number; speed: number; reverse: boolean }`. Source times are clip-relative; output times are absolute.
  - `buildSegments(ranges: TrimRange[], speed: number, reverse: boolean, loop: number): Segment[]`. `ranges` is one per clip, in merge order. A reversed result plays the last clip first, each clip backwards. A loop repeats the whole merged sequence.
  - `windowSegments(segments: Segment[], window: TrimRange): Segment[]`. Each piece is cut to the window, with its source range cut to match.
  - `sourceTimeAt(seg: Segment, outSec: number): number`
  - `OUTPUT_FPS = 30`
  - `needsResample(seg: Segment): boolean`: `seg.speed !== 1 || seg.reverse`
  - `outputFrameTimes(seg: Segment, fps = OUTPUT_FPS): number[]`
  - `MIN_PART_SEC = 1`
  - `partWindows(totalSec: number, splitSec: number | null): TrimRange[]`
  - `fadeGain(outSec: number, totalSec: number, fadeInSec: number, fadeOutSec: number): number` (0..1, linear)
  - `atempoChain(speed: number): number[]`: factors each in [0.5, 2] whose product is `speed`

- [ ] **Step 1: Write the failing tests**
```ts
test("segments follow merge order and loop", ...)
  // ranges [{0,4},{1,3}], speed 1, no reverse, loop 2 → 4 segments, outStart 0,4,6,10, last outEnd 12
test("speed divides output length", ...)          // [{0,8}], speed 2 → outEnd 4
test("reverse plays the last clip first, each backwards", ...)
  // [{0,4},{0,2}] reverse → first segment clip 1, reverse true; sourceTimeAt(seg, seg.outStart) === 2 (its end)
test("windowSegments cuts pieces and their source ranges", ...)
  // speed 2 segment src 0..8 out 0..4, window 1..3 → src 2..6, out 1..3; reversed segment src 0..8 out 0..8 window 2..4 → src 4..6
test("outputFrameTimes are 30 fps over the segment", ...) // out 0..1 → 30 times, first 0, step 1/30
test("partWindows joins a remainder under MIN_PART_SEC to the last part", ...)
  // (200, 90) → [0,90],[90,180],[180,200]; (180.5, 90) → [0,90],[90,180.5]; (60, null) → [[0,60]]; (60, 90) → [[0,60]]
test("fadeGain ramps in and out", ...) // (0,10,1,1)=0, (0.5,10,1,1)=0.5, (5,10,1,1)=1, (9.5,10,1,1)=0.5; fades 0 → always 1
test("atempoChain stays in ffmpeg's range", ...) // 4 → [2,2]; 0.25 → [0.5,0.5]; 3 → product 3, each in [0.5,2]; 1 → []
```

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/compose-plan.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement the functions in `lib/video/compose-plan.ts`.** All are pure. `windowSegments` drops pieces shorter than 1 ms.

- [ ] **Step 4: Run them and see them pass.** Run the same command. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(video): timeline segments, windows and time mapping`

---

### Task 2: Recipe v3, validation and multi-clip planning

**Files:**
- Modify: `lib/video/recipe.ts`, `lib/video/recipe.test.ts`, `lib/video/errors.ts`, `lib/video/plan-output.ts`, `lib/video/plan-output.test.ts`, `lib/video/presets.ts`, `lib/video/presets.test.ts`

**Interfaces:**
- **Consumes:** `normalizeTrim`, `resolveFrame`, `planQuality`/`planTarget`, `TrimRange`, `CropRect`, `FitMode`; `partWindows` (Task 1).
- **Produces, `recipe.ts`:**
  - `interface ClipEdit { file: File; trim: TrimRange | null; crop: CropRect | null }`
  - `type OverlayAnchor = "top-left" | "top" | "top-right" | "left" | "center" | "right" | "bottom-left" | "bottom" | "bottom-right"`
  - `type OverlayPosition = { anchor: OverlayAnchor } | { x: number; y: number }`. The free form is the overlay's centre as 0..1 fractions of the frame.
  - `interface TextOverlay { text: string; sizePct: number; color: string; box: boolean; position: OverlayPosition }`. `sizePct` is font px as % of the frame's short side; `color` is `#rrggbb`.
  - `interface ImageOverlay { image: Blob; widthPct: number; opacity: number; position: OverlayPosition }`
  - **`EditRecipe` adds:**
    - `moreClips: ClipEdit[]`: clips 2…n of a merge, in order. Clip 1 stays `file`/`trim`/`crop`.
    - `speed: number`
    - `reverse: boolean`
    - `loop: number`: plays, 1 = once
    - `volume: number`: 1 = unchanged
    - `fadeInSec: number`, `fadeOutSec: number`
    - `text: TextOverlay | null`
    - `watermark: ImageOverlay | null`
    - `splitSec: number | null`
  - `BASE_RECIPE` adds `moreClips: [], speed: 1, reverse: false, loop: 1, volume: 1, fadeInSec: 0, fadeOutSec: 0, text: null, watermark: null, splitSec: null`.
  - `EDIT_LIMITS = { minSpeed: 0.25, maxSpeed: 4, maxLoop: 10, maxVolume: 3, minFadeSec: 0.5, maxFadeSec: 3, maxClips: 10, minSplitSec: 5, reverseMaxSec: 180, maxTextLength: 200 }`. `minSplitSec` 5 and `maxClips` 10 are my calls.
  - `clipsOf(r: EditRecipe): ClipEdit[]`
  - `withClips(r: EditRecipe, clips: ClipEdit[]): EditRecipe`. Throws when `clips` is empty.
  - `isTimelineRecipe(r: EditRecipe): boolean`. True when any field `BASE_RECIPE` adds in this task differs from its default.
  - `outputFileName(inputName: string, ext: Container, part?: number): string`
- **Produces, `errors.ts`:**
  - `class InvalidEditError extends Error { constructor(message: string) }`. The message is user-facing English.
  - `class ReverseTooLongError extends Error { maxSec: number }`
- **Produces, `plan-output.ts`:**
  - `planOutput(info: VideoInfo, recipe: EditRecipe, moreInfos: readonly VideoInfo[] = []): OutputPlan`
  - `OutputPlan` adds:
    - `clipTrims: (TrimRange | null)[]`
    - `clipFrames: { crop: CropRect | null; fit: FitMode | null }[]`, one per clip; clip 1 equals `crop`/`fit`
    - `parts: TrimRange[]`: output-time windows; one window covering everything without a split
    - `partSec: number`: the longest part
    - `estimatedPartBytes: number`
  - `durationSec` becomes the whole output length (all clips ÷ speed × loop), and `estimatedBytes` the total over parts.

- [ ] **Step 1: Write the failing tests**

`recipe.test.ts`:
```ts
test("clipsOf lists clip 1 then moreClips; withClips is its inverse", ...) // round-trip with 3 clips; withClips(r, []) throws
test("isTimelineRecipe is false for BASE_RECIPE and true for each new field", ...) // speed 2, reverse, loop 2, volume 1.5, fadeInSec 1, text, watermark, splitSec 90, moreClips [c]
expect(outputFileName("Trip.MOV", "mp4", 2)).toBe("Trip-zimonza-part2.mp4");
expect(outputFileName("Trip.MOV", "mp4")).toBe("Trip-zimonza.mp4");
```
`plan-output.test.ts`:
```ts
test("merge adds clip lengths after each trim", ...)          // 10 s + 6 s (trim 1..7) → durationSec 16
test("speed and loop scale the output length", ...)           // 12 s, speed 2, loop 3 → 18
test("other-shaped clips get the blurred background unless the frame is exact", ...)
  // clip 1 1920×1080, clip 2 1080×1920, source frame → clipFrames[1].fit === "blur"; exact cover frame → "cover"; same shape → null
test("split windows the output and plans each part against the target", ...)
  // 200 s, splitSec 90, target 16 MB → parts [0,90],[90,180],[180,200]; partSec 90; plan built for 90 s; estimatedPartBytes ≤ 16_000_000
test("rejects out-of-range edits with InvalidEditError", ...)
  // speed 5, speed 0.1, loop 11, loop 1.5, volume 4, fadeInSec 0.2, fadeInSec 4, fadeIn+fadeOut > durationSec, splitSec 2, 11 clips, text over 200 chars → each throws InvalidEditError
test("reverse longer than the limit throws ReverseTooLongError", ...) // 200 s clip, reverse → maxSec 180
test("merge source bitrate is total bytes over total seconds; speed-up raises the ceiling", ...)
```
`presets.test.ts`:
```ts
test("WhatsApp Status splits into Status-length parts", ...) // applyPreset(r, status).splitSec === PLATFORM_LIMITS.whatsappStatusSeconds, container mp4
test("Form upload stores whole bytes", ...) // targetMb 2.5000001 → Number.isInteger(size.bytes)
```

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/recipe.test.ts lib/video/plan-output.test.ts lib/video/presets.test.ts`. Expected: FAIL (missing exports and fields).

- [ ] **Step 3: Implement.**
  - **Validation** in `planOutput` (one helper `checkEdits(recipe, durationSec)`), with plain messages:
    - "Speed must be between 0.25× and 4×."
    - "Loop must be a whole number from 1 to 10."
    - "Volume must be between 0 % and 300 %."
    - "Fades must be 0.5 to 3 seconds."
    - "The fades are longer than the video."
    - "Parts must be at least 5 seconds long."
    - "You can join up to 10 clips."
    - "Text can be up to 200 characters."
  - **Reverse length:** `ReverseTooLongError` when reverse is on and the sum of trimmed clip lengths is over `reverseMaxSec`.
  - **Fit per clip:** clip 1 keeps today's `resolveFrame`. Every other clip is resolved against clip 1's `base`: its oriented, cropped picture is the same shape as `base` → `fit: null`; otherwise → `frame.kind === "exact" ? frame.fit : "blur"`.
  - **Bitrate per part:** `planFor` plans on `partSec`. `sourceBps` = Σ file bytes × 8 ÷ Σ clip durations × `max(1, speed)`. A sped-up output shows more source per second, so it may use more bits.
  - **Presets:** add preset `{ id: "whatsapp-status", label: "WhatsApp Status", splitSec: 90 (from PLATFORM_LIMITS), container: "mp4", frame: { kind: "source", maxLongSide: 1280 }, size: balanced }`. `VideoPreset` gains `splitSec?: number`; `applyPreset` sets it. Form-upload bytes use `Math.round`.
  - **Callers:** `export.ts`, `preview-render.ts` and `use-export-plan.ts` keep compiling unchanged; `moreInfos` defaults to `[]`.

- [ ] **Step 4: Run the tests and see them pass.** Rerun Step 2, then `npm run test:unit` and `npx tsc --noEmit`. Expected: all green.

- [ ] **Step 5: Commit.** `feat(video): timeline fields, edit limits and multi-clip planning`

---

### Task 3: Audio processing (pure)

**Files:**
- Create: `lib/video/audio-dsp.ts`, `lib/video/audio-dsp.test.ts`

**Interfaces:**
- **Produces.** Audio is planar `Float32Array[]`, two channels at 48 kHz unless stated.
  - `const OUTPUT_RATE = 48_000`
  - `class Resampler { constructor(fromRate: number, toRate: number, channels: number); push(planes: Float32Array[]): Float32Array[]; flush(): Float32Array[] }`. Linear interpolation, stateful across pushes.
  - `class TimeStretcher { constructor(speed: number, channels: number, rate = OUTPUT_RATE); push(planes): Float32Array[]; flush(): Float32Array[] }`. Pitch is kept; speed 1 passes data through unchanged.
  - `applyVolume(planes: Float32Array[], volume: number): void`. In place; soft limiter.
  - `applyFade(planes: Float32Array[], startOutSec: number, rate: number, gainAt: (outSec: number) => number): void`
  - `reversePlanes(planes: Float32Array[]): Float32Array[]`
  - `toStereo(planes: Float32Array[]): [Float32Array, Float32Array]`. Mono is copied to both channels; more than two channels keep the first two.

- [ ] **Step 1: Write the failing tests.** Use test helpers in the test file: `sine(hz, sec, rate)` and `dominantHz(plane, rate)` by zero-crossing count.
```ts
test("resampling 44.1 kHz to 48 kHz keeps pitch and length", ...) // 440 Hz 1 s → length 48000 ±2, dominantHz 440 ±1 %
test("resampler is seamless across pushes", ...) // pushing 10 chunks equals pushing one buffer (max abs diff < 1e-3)
test.each([0.5, 2, 0.25, 4])("stretch %s× keeps 440 Hz and scales length", ...) // length ≈ input/speed ±1 %, dominantHz 440 ±2 %
test("stretch 1× is a pass-through", ...)
test("volume 3 never clips", ...) // sine 0.8 × 3 → max |x| ≤ 1.0; quiet parts (|x|≤0.3 input) scaled ~3× (±2 %)
test("volume 0 is silence; volume 1 is unchanged", ...)
test("fade applies the gain by output time", ...) // gainAt = t => t; sample at 0.5 s of constant 1 → 0.5
test("reverse flips each channel", ...)
test("toStereo copies mono and keeps the first two channels", ...)
```

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/audio-dsp.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **WSOLA:** frame 2048 samples (≈ 43 ms at 48 kHz), 50 % overlap with a Hann window, output hop 1024, input hop `1024 × speed`. Search ±512 samples for the best normalised cross-correlation with the previous frame's natural continuation, computed on channel 0 and applied to all channels.
  - **Soft limiter:** `|x| ≤ 0.9` passes through; above that, `sign(x)·(0.9 + 0.1·tanh((|x|−0.9)/0.1))`.

- [ ] **Step 4: Run them and see them pass.** Run the same command. Expected: PASS. The test file must run in well under 5 s.

- [ ] **Step 5: Commit.** `feat(video): audio resampling, time-stretch, volume and fades`

---

### Task 4: Text and watermark overlay

**Files:**
- Create: `lib/video/overlay.ts`, `lib/video/overlay.test.ts` (pure layout), `lib/video/overlay.browser.test.ts`

**Interfaces:**
- **Consumes:** `TextOverlay`, `ImageOverlay`, `OverlayPosition` (Task 2); `Size`.
- **Produces:**
  - `OVERLAY_MARGIN_PCT = 4`: % of the frame's short side, used for anchors.
  - `placeBox(position: OverlayPosition, frame: Size, box: Size): { x: number; y: number }`. Top-left corner, kept inside the frame.
  - `textFontPx(text: TextOverlay, frame: Size, measure: (fontPx: number) => number): number`. Shrinks the font until the widest line fits 92 % of the frame width.
  - `TEXT_FONT = (px: number) => \`600 ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif\``
  - `renderOverlayFrame(text: TextOverlay | null, watermark: ImageOverlay | null, frame: Size): Promise<OffscreenCanvas | null>`. Browser only; null when both are null. The watermark is drawn first and the text on top.
    - **Text:** lines split on `\n`, centred; box `rgba(0,0,0,0.55)` with padding 0.35 em when `box` is on.
    - **Watermark:** `createImageBitmap(image)`, width `widthPct` % of the frame, aspect kept, `globalAlpha = opacity`.

- [ ] **Step 1: Write the failing tests**

`overlay.test.ts`:
```ts
test("anchors sit inside the margin", ...) // frame 1000×2000, box 100×50: top-left → {40,40}; center → {450,975}; bottom-right → {860,1910}
test("a free position centres the box and stays inside the frame", ...) // {x:0,y:0} → {0,0}; {x:0.5,y:0.5} → centred
test("long text shrinks to fit", ...) // measure = px => px*30; frame 1080 wide, sizePct 10 → result*30 ≤ 0.92*1080
```
`overlay.browser.test.ts`:
```ts
test("text with a box paints the box behind the text", ...) // white text, bottom anchor: pixel at box corner ≈ dark translucent; far corner transparent (alpha 0)
test("watermark is drawn at its opacity and size", ...)       // red PNG, widthPct 20, opacity 0.5, top-left: alpha at its centre ≈ 128 ±10; outside it 0
test("nothing to draw returns null", ...)
```

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/overlay.test.ts` and `npx vitest run --project browser lib/video/overlay.browser.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** in `lib/video/overlay.ts`. Pure functions on top; `renderOverlayFrame` at the bottom, using `TEXT_FONT`.

- [ ] **Step 4: Run them and see them pass.** Run both commands. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(video): text and watermark overlay layout and renderer`

---

### Task 5: Composer engine — picture

**Files:**
- Create: `lib/video/engines/composer.ts`, `lib/video/engines/composer.browser.test.ts`
- Modify: `lib/video/engines/types.ts`, `lib/video/engines/webcodecs.ts`, `lib/video/test-utils/make-clip.ts`

**Interfaces:**
- **Consumes:** `Segment`, `windowSegments`, `sourceTimeAt`, `outputFrameTimes`, `needsResample`, `fadeGain`, `OUTPUT_FPS` (Task 1); `TextOverlay`, `ImageOverlay` and the recipe's timeline fields (Task 2); `renderOverlayFrame` (Task 4); `createBlurFitter`; `mediabunnyTransform`; `checkFastEngine`'s encoder checks.
- **Produces, `types.ts`:**
  - `interface ComposeClip { file: File; info: VideoInfo; crop: CropRect | null; fit: FitMode | null }`
  - `interface TimelineJob { clips: ComposeClip[]; segments: Segment[]; totalSec: number; window: TrimRange; volume: number; fadeInSec: number; fadeOutSec: number; text: TextOverlay | null; watermark: ImageOverlay | null }`
  - `EncodeJob` gains `timeline: TimelineJob | null`; existing callers pass `null`.
  - `VideoEngine.precheck(info, plan, container, timeline?: TimelineJob | null)`
- **Produces, `composer.ts`:** `encodeTimeline(job: EncodeJob & { timeline: TimelineJob }): Promise<Blob>`. In this task it writes video only, or video plus silence when the plan has audio; Task 6 adds real audio.
- **Produces, `webcodecs.ts`:** `encode` routes jobs with `timeline` to `encodeTimeline`. The precheck also requires every clip to be `readableByMediabunny`; otherwise it fails with the reason "The fast engine can't read clip N.".
- **Produces, `make-clip.ts`:** `TestClipOptions` adds:
  - `fps?: number` (default 30)
  - `keyFrameIntervalSec?: number`
  - `pattern: "halves"`: red for the first half of the clip, blue for the second
  - `toneHz?: number` (default 440)

- [ ] **Step 1: Write the failing tests** in `composer.browser.test.ts`. Use small clips (320×240, 2–4 s) and `inspectMp4`/`pixelAt`.
```ts
test("merge plays clip 1 then clip 2 at one size", ...)         // red 2 s + blue 2 s → duration 4 ±0.1, pixel at 0.5 s red, at 3 s blue, size = plan
test("merge keeps every clip upright", ...)                     // clip 2 quadrants rotation 90 → after fitting, red quadrant where the preview shows it (same check as Phase 2A rotate test)
test("blur-fit merge shows the whole other-shaped clip", ...)   // landscape + portrait into 1080×1920-shaped small frame: centre pixel of portrait clip's colour, edges blurred non-black
test("speed 2 halves the length; speed changes output frame rate to 30 fps", ...)
  // 4 s @30 fps speed 2 → 2 s, ~60 frames; 2 s @60 fps speed 4 → 0.5 s at 30 fps (frames ≈ 15); 2 s speed 0.25 → 8 s, ~240 frames
test("reverse a long-GOP clip", ...) // halves pattern, keyFrameIntervalSec 5, 6 s → pixel at 0.5 s blue, at 5.5 s red
test("loop 3 repeats the whole sequence", ...) // halves 2 s, loop 3 → 6 s; pixel at 2.5 s red
test("fade starts black and the overlay is on every frame", ...) // fadeIn 1: pixel at 0.02 s dark (all < 40); white text box bottom: pixel inside box at 2 s ≈ box colour
test("a window renders only that part of the output", ...)       // halves 4 s, window 2..4 → 2 s long, pixel at 0.2 s blue
test("aborting rejects with ExportCanceledError", ...)
```

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project browser lib/video/engines/composer.browser.test.ts`. Expected: FAIL (no composer).

- [ ] **Step 3: Implement `encodeTimeline`.**
  - **Canvas source.** One `OffscreenCanvas` at `plan` size feeds a `CanvasSource`: codec per container, `Quality({ bitrate: plan.videoBps, bitrateMode })`, constant mode when `canEncodeVideo` accepts it, else variable.
  - **Honest progress.** Use the `onEncodedPacket` callback to report `(packet.timestamp + packet.duration) / windowLength`, capped at 0.99 until `finalize` resolves.
  - **One sink per clip:** `CanvasSink(track, { rotation: (info.rotation + mt.rotate) % 360, flip: mt.flip, crop, ...size })`, where `mt = mediabunnyTransform(...)`.
    - For fit `null` or `"cover"`, pass `width`/`height` = plan, and `fit: "cover"` or `"fill"`.
    - For `"blur"`, pass no size and draw with `createBlurFitter(plan)`.
    - The ⚠️ point: `CanvasSink`'s `rotation` *replaces* the file's rotation, so it must include `info.rotation`.
  - **Frame source per windowed segment** (source times are file-absolute: add `info.startSec`):
    - **Forward at speed 1:** use `canvases(srcStart, srcEnd)`. Output time = `outStart + (ts − srcStart)`.
    - **`needsResample` and forward:** use `canvasesAtTimestamps(outputFrameTimes(seg).map(t => sourceTimeAt(seg, t)))`.
    - **Reverse:** walk the output frame times in groups of `windowFrames = clamp(floor(160e6 / (w*h*4)), 4, 90)`. For each group, decode the group's source range with `canvases(lo, hi + 1/30)`, keeping (with `poolSize` 0) only the latest frame at or before each wanted source time. Emit the group, then free it.
  - **Per frame:**
    1. Draw the picture.
    2. Draw the overlay canvas (rendered once with `renderOverlayFrame`).
    3. If `fadeGain(outT) < 1`, fill black at alpha `1 − gain`.
    4. `await canvasSource.add(outT − window.start, frameDuration)`.
  - **Abort:** check `signal` between frames; on abort, `output.cancel()` and throw `ExportCanceledError`.
  - **Audio:** when the plan has audio, write silence for the window via an `AudioSampleSource` in 1 s chunks. Task 6 replaces this.

- [ ] **Step 4: Run them and see them pass.** Run the same command, then `npm run test:browser`. Expected: PASS; existing webcodecs tests unchanged.

- [ ] **Step 5: Commit.** `feat(video): composer engine for merge, speed, reverse, loop, fade and overlay`

---

### Task 6: Composer engine — sound

**Files:**
- Modify: `lib/video/engines/composer.ts`, `lib/video/engines/composer.browser.test.ts`
- Create: `lib/video/test-utils/audio.ts`

**Interfaces:**
- **Consumes:** `Resampler`, `TimeStretcher`, `applyVolume`, `applyFade`, `reversePlanes`, `toStereo`, `OUTPUT_RATE` (Task 3); `fadeGain`, `windowSegments` (Task 1).
- **Produces:** `test-utils/audio.ts`: `analyzeAudio(blob: Blob): Promise<{ durationSec: number; peak: number; rms: number; dominantHz: number }>`. It decodes the output's audio track with Mediabunny's `AudioSampleSink`.

- [ ] **Step 1: Write the failing tests** (added to `composer.browser.test.ts`):
```ts
test("speed 2 keeps the tone's pitch", ...)                       // 440 Hz 4 s, speed 2 → audio 2 s ±0.1, dominantHz 440 ±3 %
test("merge with a silent clip keeps audio and video the same length", ...) // tone 2 s + silent 2 s → audio duration within 0.1 s of video; rms of second half < 0.01
test("volume 3 never clips; volume 0 is silent", ...)             // peak ≤ 1.0; volume 0 → rms < 0.001
test("fades ramp the sound", ...)                                  // fadeIn 1 s: rms of first 0.1 s < 25 % of rms at 2 s
test("reverse plays the sound backwards", ...)                     // tone 440 Hz first half, 880 Hz second half → reversed: first half dominant ≈ 880
test("a window's sound starts at the window", ...)                 // same two-tone clip, window 2..4 → dominant ≈ 880
```
`make-clip` gains `tones?: { hz: number; untilSec: number }[]` (overrides `toneHz`) for the two-tone cases.

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project browser lib/video/engines/composer.browser.test.ts -t "sound|tone|silent|volume|fades|backwards|window's"`. Expected: FAIL.

- [ ] **Step 3: Implement the audio loop, run concurrently with the video loop (`Promise.all`)** so the muxer gets both tracks in time.
  - **Per windowed segment:** decode the source range with `AudioSampleSink.samples()`. Then for each chunk:
    1. `toStereo`
    2. `Resampler` to 48 kHz
    3. reverse (whole segment, decoded first) or `TimeStretcher` when speed ≠ 1
    4. `applyVolume`
    5. `applyFade` with `fadeGain` on absolute output time
    6. emit `AudioSample({ format: "f32-planar", numberOfChannels: 2, sampleRate: 48000, timestamp: outT − window.start, data })`
  - **No audio track:** a clip without one emits zeros for its output length.
  - **Exact length:** trim or pad each segment's processed audio to exactly its output length, so joins never drift.

- [ ] **Step 4: Run them and see them pass.** Run the full composer test file. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(video): composer sound — speed with pitch kept, reverse, volume, fades, silence`

---

### Task 7: Backup engine timeline

**Files:**
- Modify: `lib/video/engines/ffmpeg-args.ts`, `lib/video/engines/ffmpeg-args.test.ts`, `lib/video/engines/ffmpeg.ts`, `lib/video/engines/ffmpeg.browser.test.ts`, `lib/video/export.ts` (probe options), `store/useVideoStore.ts` + its test (pass the abort signal)

**Interfaces:**
- **Consumes:** `TimelineJob`, `Segment`, `atempoChain`, `buildVideoFilter` (existing, for orient/crop/fit).
- **Produces, `ffmpeg-args.ts`:**
  - `buildTimelineArgs(a: { inPaths: string[]; overlayPath: string | null; outPath: string; timeline: TimelineJob; plan: EncodePlan; container: Container }): string[]`
  - `BACKUP_MAX_PIECES = 12`
  - `BACKUP_REVERSE_BYTES = 600_000_000`
- **Produces, `ffmpeg.ts`:**
  - timeline encode
  - `precheck(info, plan, container, timeline)`:
    - more than 12 windowed segments → `{ ok: false, reason: "The backup engine can join up to 12 pieces. Use fewer clips or loops." }`
    - reversed frames × `w·h·1.5` bytes over `BACKUP_REVERSE_BYTES` → `{ ok: false, reason: "This reverse is too long for the backup engine at this size.", smallerMayWork: true }`
  - `probeWithFfmpeg(file, onEngineDownload?, signal?: AbortSignal)`: abort while queued rejects at once; abort while running terminates the instance; both reject with `ExportCanceledError`.
- **Produces, `export.ts`:** `ProbeOptions` gains `signal?: AbortSignal`, passed through `createProbe`.

- [ ] **Step 1: Write the failing tests**

`ffmpeg-args.test.ts` (exact strings for small cases):
```ts
test("each windowed segment is its own input, trimmed with -ss/-t", ...) // 2 clips → "-ss","0","-t","4","-i","/in/input0.mp4", ... "-i","/in/input1.mp4"
test("speed uses setpts, fps 30 and an atempo chain", ...) // speed 4 → "setpts=PTS/4", "fps=30", "atempo=2,atempo=2"
test("reverse comes after scaling so it buffers output-size frames", ...) // graph has "scale=…" before "reverse" and "areverse"
test("a silent clip gets anullsrc of its length", ...) // "anullsrc=r=48000:cl=stereo,atrim=duration=2"
test("segments are joined with concat, then overlay, fades and volume", ...)
  // "concat=n=2:v=1:a=1", "overlay=0:0", "fade=t=in:st=0:d=1", "fade=t=out:st=9:d=1", "volume=2", "alimiter=limit=0.97", "afade=t=in:st=0:d=1"
test("no limiter at volume 1 and no overlay without one", ...)
```
`ffmpeg.browser.test.ts` (real core, tiny clips, 160×120):
```ts
test("backup merge plays both clips", ...)    // red 1 s + blue 1 s → 2 s, pixel at 1.5 s blue
test("backup speed 2 halves the length", ...)
test("backup reverse flips the order", ...)    // halves 2 s → pixel at 0.3 s blue
test("backup overlay and fade", ...)           // fadeIn 0.5 → first pixel dark; overlay box pixel at 1 s
test("probe aborted while running frees the queue", ...) // abort mid-probe → ExportCanceledError; next encode runs
```
`useVideoStore` test: `releaseClip` aborts the probe signal it passed.

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/engines/ffmpeg-args.test.ts`, then `npx vitest run --project browser lib/video/engines/ffmpeg.browser.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **Graph per windowed segment `k`:** `[k:v]` → orient/crop/fit via `buildVideoFilter` (the blur case returns a complex fragment; prefix its labels with `k`) → `reverse` → `setpts=PTS/speed` → `fps=30` when `needsResample` → `[vk]`. Audio: `[k:a]` → `areverse` → `atempo` chain → `aresample=48000,aformat=channel_layouts=stereo:sample_fmts=fltp` → `[ak]`.
  - **After the segments:** `concat=n=K:v=1:a=1[cv][ca]`. Then `[cv][ov]overlay=0:0` when there is an overlay. Then `fade` in/out on whole-output times shifted by `window.start`.
  - **Files:** mount every clip file in one WORKERFS mount (`input{i}{ext}`). The overlay PNG (from `renderOverlayFrame(...).convertToBlob()`) goes to `/overlay.png` with `writeFile` and is deleted afterwards. The overlay is a single-frame input; `overlay` repeats its last frame by default.

- [ ] **Step 4: Run them and see them pass.** Run the same commands, then `npm run test:unit` and `npm run test:browser`. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(video): backup engine timeline, limits and cancellable probe`

---

### Task 8: Orchestrator — timelines, split parts, ZIP

**Files:**
- Modify: `lib/video/export.ts`, `lib/video/export.test.ts`
- Create: `lib/video/zip-parts.ts`, `lib/video/zip-parts.test.ts`

**Interfaces:**
- **Consumes:** `planOutput` with `moreInfos` (Task 2); `buildSegments`, `windowSegments` (Task 1); `TimelineJob` (Task 5); engine prechecks with `timeline` (Tasks 5, 7).
- **Produces:**
  - `ExportStatus` adds `{ phase: "part"; index: number; count: number }` (1-based).
  - `ExportResult` adds `parts: { blob: Blob; fileName: string; startSec: number; endSec: number }[]`, always ≥ 1; `blob`/`fileName` equal `parts[0]` when there is one part.
  - `previewSample` treats `atSec` as **output** time for timeline recipes, and as clip time otherwise (unchanged).
  - `zipParts(parts: { blob: Blob; fileName: string }[]): Promise<Blob>`, with JSZip via dynamic import, STORE compression (video doesn't compress).

- [ ] **Step 1: Write the failing tests** (fake engines, as in today's `export.test.ts`):
```ts
test("probes every clip and hands engines one timeline", ...) // 2 clips → probe called twice; job.timeline.clips.length 2, segments from buildSegments
test("a clip the fast engine can't read sends the whole job to the backup", ...)
test("split with target gives parts each under target", ...)  // 200 s, splitSec 90, target 10 MB → 3 encodes, windows [0,90],[90,180],[180,200], each blob ≤ 10 MB, statuses part 1/3..3/3, names -part1..-part3
test("the backup precheck's smaller size is tried before giving up", ...) // backup precheck {ok:false, smallerMayWork} then ok at 720 → runs at 720, steppedDown
test("a backup precheck that can't pass explains why", ...)  // rejects EngineUnsupportedError with the reason
test("MP4 instead of WebM: a fast failure still offers the backup", ...) // answer "mp4", fast encode throws → second question (no mp4Instead) → "continue" → ffmpeg runs
test("plain recipes send timeline null", ...)                 // existing behaviour kept
test("timeline sample covers 3 s of output around atSec", ...) // 2 clips 4 s each, atSec 5 → window 3.5..6.5 on job.timeline.window
```
`zip-parts.test.ts`: zipping two named blobs gives a ZIP listing both names with their sizes.

- [ ] **Step 2: Run them and see them fail.** Run `npx vitest run --project unit lib/video/export.test.ts lib/video/zip-parts.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **Probing:** `prepare` probes `moreClips` after clip 1 with the same options.
  - **Timeline job:** for a timeline recipe, `runOn` builds the `TimelineJob` for each part window; plain recipes pass `timeline: null`.
  - **Split:** split runs `singlePass`/`targetLoop` once per part with a `part` status before each.
  - **Backup step-down:** before any backup run, check the backup's own precheck. On `smallerMayWork`, step down through `STEP_DOWN_SHORT_SIDES` like `fastEnginePlan`. Otherwise throw `EngineUnsupportedError(reason)`.
  - **W1 failure path:** after an "mp4" answer, a fast-engine failure goes to `runBackup(reason, plan)` without `mp4Instead`, and runs on the original container. This is open item 2.

- [ ] **Step 4: Run them and see them pass.** Run the same command, then `npm run test:unit`. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(video): timeline exports, split parts with target per part, ZIP`

---

### Task 9: Honest progress on the plain path

Phase 2B open item 1. On the plain path, progress reaches ~99 % within about a second, then sits there for the rest of the encode.

**Files:**
- Modify: `lib/video/engines/webcodecs.ts`, `lib/video/engines/webcodecs.browser.test.ts`

**Interfaces:** No signature changes. `EncodeJob.onProgress` must track produced output.

- [ ] **Step 1: Write the failing test.** "progress tracks encoded output": use a 1080×1920 6 s noise clip, record `(wallMs, p)` pairs, and measure the encode's total time `T`. Assert:
  - no report ≥ 0.9 before 0.6·T
  - the last report before resolving is ≥ 0.9
- [ ] **Step 2: Run it and see it fail.** Run `npx vitest run --project browser lib/video/engines/webcodecs.browser.test.ts -t "progress tracks"`. Expected: FAIL (≥ 0.9 reported early).
- [ ] **Step 3: Find where the time goes, then fix it.** Use superpowers:systematic-debugging: timestamp `onProgress`, the end of `execute()`, and buffer finalisation.
  - **Preferred fix:** if encoding lags input, report progress from encoded output, e.g. a pass-through `process` that counts frames against the encoder's queue.
  - **Fallback fix:** if Conversion exposes no honest signal, route plain recipes through the composer (Task 5) behind one boolean. Record that as a ruling, because it puts the plain path back into the phone checkpoint.
- [ ] **Step 4: Run it and see it pass.** Rerun Step 2, then the whole `webcodecs.browser.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.** `fix(video): fast-engine progress follows the encoded output`

---

### Task 10: Timeline lab, then Checkpoint 3A on phones

**Files:**
- Create: `components/video/timeline-lab.tsx`
- Modify: `app/video/lab/page.tsx`, `e2e/` (one lab smoke spec: `e2e/timeline-lab.spec.ts`)

**Interfaces:** Consumes `exportVideo`, `zipParts`, `BASE_RECIPE`, `EDIT_LIMITS`, `VIDEO_PRESETS`.

- [ ] **Step 1: Write the failing e2e** `timeline-lab.spec.ts` (desktop project): open `/video/lab/`, add two recorded clips (fixture `recordClip`), set speed 2 and loop 2, export. The result shows engine "webcodecs" and a duration equal to (a+b)/2×2 ±0.2 s. A second run with "Split into parts" 2 s shows part downloads and a "Download all (ZIP)" link.
- [ ] **Step 2: Run it and see it fail.** Run `npm run build && npx playwright test e2e/timeline-lab.spec.ts --project desktop`. Expected: FAIL.
- [ ] **Step 3: Build the lab section.**
  - A plain form below the existing lab, using `components/ui.tsx` primitives, with one control per field:
    - multi-file clip list with per-clip trim fields
    - speed
    - reverse
    - loop
    - volume
    - fade in / out
    - text (content, size, colour, box, anchor)
    - watermark file + width + opacity + anchor
    - split seconds + a "WhatsApp Status" button
    - engine choice
    - target MB
  - **Results:** engine, passes, time, size per part, a download link per part, and the ZIP link.
  - **Copy:** English, lab-plain.
- [ ] **Step 4: Run it and see it pass.** Run the same command, then the full `npm run test:e2e`. Expected: all green.
- [ ] **Step 5: Commit.** `feat(video): timeline lab`
- [ ] **Step 6: Checkpoint 3A (manual gate).** Build, serve and tunnel as in Phase 2B Task 9. Send the owner `<tunnel>/video/lab/` and ask for these runs on both phones, recording time and size:
  1. Merge an iPhone clip with an Android clip: both upright, sound continuous.
  2. Speed 2× and 0.5× on a talking clip: voice pitch normal.
  3. Reverse a 60 s clip.
  4. Loop ×3 with fade in/out and text: the text is readable on WhatsApp.
  5. WhatsApp Status split of a 3–4 min clip into 90 s parts, with Target 16 MB: each part ≤ 16 MB and posts as Status.
  6. A watermark PNG at 50 % opacity.
  7. Volume 300 % on a quiet clip: louder, no crackle.

  Also recheck the four Phase 2B items: Export while playing, AVI cancel and redrop, WebM offering MP4, and a short-loop sample. Record the results in `docs/superpowers/checkpoints/2026-11-checkpoint-3a.md` and commit.

---

## Phase 3B (next plan, after Checkpoint 3A)

Editor screens for the timeline tools:
- **Tool rail:** Speed, Effects (fade, volume, reverse, loop) and Text/Watermark tools.
- **Clips:** a multi-clip strip with "+" and drag-to-reorder; per-clip trim and crop.
- **Split:** a split control in the export view with part downloads and the ZIP.
- **Presets:** the WhatsApp Status preset in the dropdown.
- **Preview:** a live overlay and fade preview using `renderOverlayFrame`/`fadeGain`, and output-time playback for merged or sped-up timelines.
- **Phase 2B UI open items:** the `loopBack` race, the unoffered-mp4 store guard, `act()` warnings, and plain `describeProbeError`.

Checkpoint 3 then tests the whole editor on both phones.
