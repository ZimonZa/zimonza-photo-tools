import { describe, expect, test } from "vitest";
import { sinkTransform } from "@/lib/video/engines/sink-transform";
import type { Rotation } from "@/lib/video/geometry";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];

type Edit = { rotate: Rotation; flipH: boolean; flipV: boolean };
const NONE: Edit = { rotate: 0, flipH: false, flipV: false };
const TURN: Edit = { rotate: 90, flipH: false, flipV: false };
const MIRROR: Edit = { rotate: 0, flipH: true, flipV: false };
/** flipV folds into a half turn plus a mirror: 270 + 180 = 90, mirrored. */
const TURN_FLIP_V: Edit = { rotate: 270, flipH: false, flipV: true };
const EDITS = [NONE, TURN, MIRROR, TURN_FLIP_V];

const apply = (fileRotation: Rotation, fileFlip: boolean, e: Edit) =>
  sinkTransform(fileRotation, fileFlip, e.rotate, e.flipH, e.flipV);

describe("sinkTransform", () => {
  // Written by hand from Mediabunny's composeRotationAndFlip, as Conversion uses it:
  // rotation = file + (fileFlip ? -turn : turn), flip = fileFlip !== userFlip.
  // Each row: the file's own rotation and flip, then [rotation, flip] for NONE, TURN, MIRROR, TURN_FLIP_V.
  const TABLE: [Rotation, boolean, [Rotation, boolean][]][] = [
    [0, false, [[0, false], [90, false], [0, true], [90, true]]],
    [90, false, [[90, false], [180, false], [90, true], [180, true]]],
    [180, false, [[180, false], [270, false], [180, true], [270, true]]],
    [270, false, [[270, false], [0, false], [270, true], [0, true]]],
    [0, true, [[0, true], [270, true], [0, false], [270, false]]],
    [90, true, [[90, true], [0, true], [90, false], [0, false]]],
    [180, true, [[180, true], [90, true], [180, false], [90, false]]],
    [270, true, [[270, true], [180, true], [270, false], [180, false]]],
  ];

  test.each(TABLE)("a file turned %i, mirrored %s, matches Conversion's composition", (rotation, flip, expected) => {
    expect(EDITS.map((e) => apply(rotation, flip, e))).toEqual(
      expected.map(([r, f]) => ({ rotation: r, flip: f }))
    );
  });

  // The same rule checked on pixels: showing the coded picture with the result must equal showing the
  // file as its metadata says, then applying the user's turn, horizontal flip and vertical flip.
  type Grid = string[][];
  const turnCw = (g: Grid): Grid => g[0].map((_, c) => g.map((row) => row[c]).reverse());
  const mirror = (g: Grid): Grid => g.map((row) => [...row].reverse());
  const upsideDown = (g: Grid): Grid => [...g].reverse();
  const turn = (g: Grid, degrees: number): Grid => {
    let out = g;
    for (let i = 0; i < degrees / 90; i++) out = turnCw(out);
    return out;
  };
  /** Mediabunny's order for one rotation + flip pair: turn clockwise, then mirror. */
  const orient = (g: Grid, rotation: number, flip: boolean) => (flip ? mirror(turn(g, rotation)) : turn(g, rotation));
  const CODED: Grid = [
    ["a", "b", "c"],
    ["d", "e", "f"],
  ];

  test("every file state and user edit lands the picture where the edits say", () => {
    for (const fileRotation of ROTATIONS) {
      for (const fileFlip of [false, true]) {
        const shown = orient(CODED, fileRotation, fileFlip);
        for (const rotate of ROTATIONS) {
          for (const flipH of [false, true]) {
            for (const flipV of [false, true]) {
              let wanted = turn(shown, rotate);
              if (flipH) wanted = mirror(wanted);
              if (flipV) wanted = upsideDown(wanted);
              const t = sinkTransform(fileRotation, fileFlip, rotate, flipH, flipV);
              expect(orient(CODED, t.rotation, t.flip), JSON.stringify({ fileRotation, fileFlip, rotate, flipH, flipV })).toEqual(
                wanted
              );
            }
          }
        }
      }
    }
  });
});
