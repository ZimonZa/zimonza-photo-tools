/** Share an output file through the device's share sheet (Web Share API), where the browser can share files. */

/** The blob as a named file; a File already carrying that name is used as it is. */
function asFile(blob: Blob, fileName: string): File {
  return blob instanceof File && blob.name === fileName ? blob : new File([blob], fileName, { type: blob.type });
}

/** True only when the browser says it can share this file (`navigator.canShare({ files })`). */
export function canShareFile(blob: Blob, fileName: string): boolean {
  if (typeof navigator === "undefined" || !navigator || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [asFile(blob, fileName)] });
  } catch {
    return false;
  }
}

/**
 * Opens the share sheet with the file (and `title`, when given). Resolves "cancelled" when the person
 * closes the sheet (an `AbortError`); other errors are rethrown. Check `canShareFile` first.
 */
export async function shareFile(blob: Blob, fileName: string, title?: string): Promise<"shared" | "cancelled"> {
  if (typeof navigator === "undefined" || !navigator || typeof navigator.share !== "function") {
    throw new Error("Sharing isn't available in this browser.");
  }
  try {
    await navigator.share({ files: [asFile(blob, fileName)], ...(title ? { title } : {}) });
    return "shared";
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return "cancelled";
    throw e;
  }
}
