/** The turn and mirror a CanvasSink is given. Pure. */
import { mediabunnyTransform } from "@/lib/video/frame";
import type { Rotation } from "@/lib/video/geometry";

/**
 * A `CanvasSink`'s `rotation` and `flip` replace the file's own, so they carry both: the file's turn and
 * mirror first, then the user's edits (turn, horizontal flip, vertical flip). Combined the way Mediabunny's
 * Conversion does it (`composeRotationAndFlip`): after a mirror, a clockwise turn runs the other way.
 */
export function sinkTransform(
  fileRotation: Rotation,
  fileFlip: boolean,
  rotate: Rotation,
  flipH: boolean,
  flipV: boolean
): { rotation: Rotation; flip: boolean } {
  const user = mediabunnyTransform(rotate, flipH, flipV);
  const turn = fileRotation + (fileFlip ? -user.rotate : user.rotate);
  return { rotation: (((turn % 360) + 360) % 360) as Rotation, flip: fileFlip !== user.flip };
}
