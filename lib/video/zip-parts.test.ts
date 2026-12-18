import JSZip from "jszip";
import { expect, test } from "vitest";
import { zipParts } from "@/lib/video/zip-parts";

test("zipping two named blobs gives a ZIP listing both names with their sizes", async () => {
  const zip = await zipParts([
    { blob: new Blob([new Uint8Array(1234).fill(7)]), fileName: "Trip-zimonza-part1.mp4" },
    { blob: new Blob([new Uint8Array(567).fill(9)]), fileName: "Trip-zimonza-part2.mp4" },
  ]);
  expect(zip.type).toBe("application/zip");

  const read = await JSZip.loadAsync(await zip.arrayBuffer());
  const names = Object.keys(read.files);
  expect(names).toEqual(["Trip-zimonza-part1.mp4", "Trip-zimonza-part2.mp4"]);
  const sizes = await Promise.all(names.map(async (n) => (await read.file(n)!.async("uint8array")).length));
  expect(sizes).toEqual([1234, 567]);
  // Stored, not deflated: video doesn't compress, so the archive is the parts plus small headers.
  expect(zip.size).toBeGreaterThanOrEqual(1234 + 567);
  expect(zip.size).toBeLessThan(1234 + 567 + 400);
});
