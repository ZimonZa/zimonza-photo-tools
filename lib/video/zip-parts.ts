/**
 * One ZIP of an export's parts, for "Download all". Stored, not deflated: video is already
 * compressed, so deflate would only cost time. JSZip loads on first use.
 */
export async function zipParts(parts: readonly { blob: Blob; fileName: string }[]): Promise<Blob> {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  // Bytes rather than the Blob itself: JSZip reads Blobs with FileReader, which only browsers have.
  for (const part of parts) zip.file(part.fileName, await part.blob.arrayBuffer());
  return zip.generateAsync({ type: "blob", compression: "STORE", mimeType: "application/zip" });
}
