"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useImageStore } from "@/store/useImageStore";

/** Puts a photo in the photo tools' queue and goes to the resizer (`/resize/`), where it shows. */
export function useEditInPhotoTools(): (photo: File) => void {
  const router = useRouter();
  return useCallback(
    (photo: File) => {
      useImageStore.getState().addFiles([photo]);
      router.push("/resize/");
    },
    [router]
  );
}
