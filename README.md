# ZimonZa Photo & Video Tools

A fast, minimalist, **100% client-side** photo and video toolkit — resize, crop, convert
and compress photos, and compress, trim, merge and edit videos, right in the browser.
Files never leave the device.

Live at **https://zimonza.github.io/zimonza-photo-tools**.

## Features

### Photo tools

- **Resize** — by exact pixels (with aspect lock), percentage, common presets, or a
  target file size in KB.
- **Crop** — free or locked aspect ratios (1:1, 4:3, 16:9, …), plus rotate & flip.
- **Convert** — accepts HEIC/HEIF, AVIF, JPG, PNG, WebP, GIF, BMP, TIFF, SVG and
  exports to **JPG / PNG / WebP**.
- **Compress** — quality slider or compress-to-target-size.
- **Batch** — drop many images, process them all, download as a ZIP.

### Video tools

One editor at `/video` with every tool, plus a search landing page per tool and per
format pair (`/video/compress`, `/video/mov-to-mp4`, …) that opens it with that tool
picked.

- **Compress** — to a quality level or under a target size in MB (e.g. for a form
  upload or WhatsApp).
- **Trim, merge and split** — cut a clip, join several clips, or split the result into
  parts.
- **Resize, crop and rotate** — presets for Instagram, Stories and more, crop to fill or
  a blurred background, rotate and flip.
- **Speed, reverse and loop**, **mute and volume**, **text and watermark**.
- **Convert** — MP4 (H.264 + AAC) or WebM (VP9 + Opus); accepts MP4, MOV (including
  iPhone HEVC), WebM, MKV, AVI and more. Also **to GIF**, **to MP3** and **save a frame**.
- Light/dark mode, responsive (the editor goes full-screen on phones), SEO landing pages
  per tool and per format pair.

## Tech

- Next.js 14 (App Router, static export) + TypeScript + Tailwind CSS
- Zustand (state), react-dropzone (upload), react-easy-crop (crop), lucide-react (icons),
  next-themes (light/dark)
- Photos: pica (high-quality resize), libheif-js + utif (HEIC/TIFF/DNG decode),
  JSZip + file-saver (batch download). Encoding uses the browser's native
  `canvas.toBlob` (JPG/PNG/WebP); target size is a quality binary search.
- Videos: [Mediabunny](https://mediabunny.dev) (WebCodecs, the fast engine) with
  `@mediabunny/aac-encoder`, and [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm)
  as the backup engine for files the browser can't decode. Its core is copied from
  `node_modules` into `public/ffmpeg/` before `dev` and `build` and served from the
  site itself.
- Heavy decoders and encoders are lazy-loaded with dynamic `import()` only when needed.
- Tests: Vitest (Node unit tests and browser tests in Chrome) and Playwright (end-to-end
  against the built site).

## Getting started

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # static export into out/
```

## Tests

```bash
npm run test:unit     # Vitest, pure modules in Node (*.test.ts)
npm run test:browser  # Vitest browser mode in the installed Google Chrome (*.browser.test.ts[x])
npm run test:e2e      # builds, then Playwright on out/ (desktop + phone projects)
npx tsc --noEmit      # type check
npm run lint
```

The browser and e2e suites use the installed Google Chrome (it has H.264/AAC WebCodecs).
`VITEST_BROWSER_PORT` and `E2E_PORT` pick other ports when several runs share a machine.

## Project structure

```
app/            routes: home, /resize, /crop, /convert, /compress,
                /[conversion] (photo format-pair SEO pages), /video (the editor),
                /video/[tool] (video tool and format SEO pages), about, privacy,
                sitemap, robots
components/     ImageStudio, dropzone, preview, crop editor, panels, UI primitives;
                video/studio/ (the video editor)
lib/            decode.ts, process.ts (crop/resize/encode/target-size), formats.ts
                (photo tools), video-tools.ts (video tools and SEO pages),
                licenses.ts (About page licences), site.ts;
                video/ (recipe, engines, export, preview)
store/          useImageStore.ts (photo queue + settings), useVideoStore.ts (editor)
e2e/            Playwright specs
```

## Deploy

The site is deployed to **GitHub Pages** by `.github/workflows/deploy.yml`: every push
to `main` runs `npm ci` and `npm run build` with

- `NEXT_PUBLIC_SITE_URL=https://zimonza.github.io/zimonza-photo-tools` (canonical links,
  sitemap, robots) and
- `NEXT_PUBLIC_BASE_PATH=/zimonza-photo-tools` (the project-site path prefix),

then publishes `out/`. Work happens on a feature branch and is merged to `main` to go
live. The workflow can also be run by hand (`workflow_dispatch`).

## Notes / future enhancements

- Move heavy photo processing into Web Workers (OffscreenCanvas) for large batches.
- Optional `@jsquash` (MozJPEG/OxiPNG) WASM encoders for even smaller files.
- More format-pair landing pages and "resize to N KB" long-tail SEO pages.
