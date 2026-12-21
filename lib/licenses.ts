/**
 * A package that ships to the browser: its npm name, the licence its own package.json declares, a
 * link to its project, and an optional note (URLs in it are shown as links on the About page).
 */
export interface LicenseEntry {
  name: string;
  license: string;
  url: string;
  note?: string;
}

/** Every runtime dependency in package.json, shown under "Open-source licences" on the About page. */
export const LICENSES: LicenseEntry[] = [
  { name: "next", license: "MIT", url: "https://github.com/vercel/next.js" },
  { name: "react", license: "MIT", url: "https://github.com/facebook/react" },
  { name: "react-dom", license: "MIT", url: "https://github.com/facebook/react" },
  { name: "zustand", license: "MIT", url: "https://github.com/pmndrs/zustand" },
  { name: "react-dropzone", license: "MIT", url: "https://github.com/react-dropzone/react-dropzone" },
  { name: "react-easy-crop", license: "MIT", url: "https://github.com/ValentinH/react-easy-crop" },
  { name: "pica", license: "MIT", url: "https://github.com/nodeca/pica" },
  {
    name: "jszip",
    license: "(MIT OR GPL-3.0-or-later)",
    url: "https://github.com/Stuk/jszip",
    note: "Used under the MIT licence.",
  },
  { name: "file-saver", license: "MIT", url: "https://github.com/eligrey/FileSaver.js" },
  {
    name: "libheif-js",
    license: "LGPL-3.0",
    url: "https://github.com/catdad-experiments/libheif-js",
    note: "A WebAssembly build of libheif, loaded only to open HEIC photos. Source: https://github.com/catdad-experiments/libheif-js and https://github.com/strukturag/libheif. Licence text: https://www.gnu.org/licenses/lgpl-3.0.html",
  },
  { name: "utif", license: "MIT", url: "https://github.com/photopea/UTIF.js" },
  { name: "lucide-react", license: "ISC", url: "https://github.com/lucide-icons/lucide" },
  { name: "next-themes", license: "MIT", url: "https://github.com/pacocoursey/next-themes" },
  {
    name: "mediabunny",
    license: "MPL-2.0",
    url: "https://mediabunny.dev",
    note: "The fast video engine, used unmodified. Source code: https://github.com/Vanilagy/mediabunny",
  },
  {
    name: "@mediabunny/aac-encoder",
    license: "MPL-2.0",
    url: "https://mediabunny.dev/guide/extensions/aac-encoder",
    note: "Includes a WebAssembly build of FFmpeg's AAC encoder (LGPL-2.1-or-later, no GPL parts). Source: https://github.com/Vanilagy/mediabunny and https://github.com/FFmpeg/FFmpeg. LGPL text: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html",
  },
  {
    name: "@mediabunny/mp3-encoder",
    license: "MPL-2.0",
    url: "https://mediabunny.dev/guide/extensions/mp3-encoder",
    note: "Makes MP3 files (To MP3). It includes a WebAssembly build of the LAME MP3 Encoder (https://lame.sourceforge.io), which is licensed under the LGPL (GNU Library General Public License, version 2). Source: https://github.com/Vanilagy/mediabunny and https://lame.sourceforge.io. LGPL text: https://www.gnu.org/licenses/old-licenses/lgpl-2.0.html",
  },
  { name: "gifenc", license: "MIT", url: "https://github.com/mattdesl/gifenc" },
  { name: "@ffmpeg/ffmpeg", license: "MIT", url: "https://github.com/ffmpegwasm/ffmpeg.wasm" },
  {
    name: "@ffmpeg/core",
    license: "GPL-2.0-or-later",
    url: "https://github.com/ffmpegwasm/ffmpeg.wasm",
    note: "The backup video engine: a WebAssembly build of FFmpeg that bundles GPL components (x264 and others), so it is distributed under the GPL. It is downloaded only when a video needs it. Version 0.12.10. Source: https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v0.12.10 and https://github.com/FFmpeg/FFmpeg. Licence text: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html",
  },
];
