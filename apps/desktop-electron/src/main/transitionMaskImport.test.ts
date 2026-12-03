import { describe, expect, it } from "vitest";
import { compileTransitionMask } from "./transitionMaskImport.js";

const size = 240 * 160 * 4;
const open = () => new Uint8Array(size);
const closed = () => {
  const rgba = new Uint8Array(size);
  for (let offset = 3; offset < rgba.length; offset += 4) rgba[offset] = 255;
  return rgba;
};
const frame = (rgba: Uint8Array) => ({ rgba, durationFrames: 2 });

describe("animated transition masks", () => {
  it("packs both transparent intervals, the open and black endpoints and a sentinel", () => {
    const middle = closed();
    for (const x of [18, 19, 20, 22, 23]) middle[(9 * 240 + x) * 4 + 3] = 0;
    const frames = compileTransitionMask({
      width: 240, height: 160, frames: [open(), middle, closed()].map(frame)
    });
    expect(frames[0]).toEqual([...new Array(160).fill(240), 0]);
    expect(frames[1]?.[9]).toBe((22 << 24) | (24 << 16) | (18 << 8) | 21);
    expect(frames[2]).toEqual(new Array(161).fill(0));
  });

  it("rejects a mask that cannot be rendered by two hardware windows", () => {
    const middle = closed();
    for (const x of [18, 22, 28]) middle[x * 4 + 3] = 0;
    expect(() => compileTransitionMask({
      width: 240, height: 160, frames: [open(), middle, closed()].map(frame)
    })).toThrow(/duas aberturas/);
  });

  it("requires a transparent opening and a fully black closing frame", () => {
    expect(() => compileTransitionMask({
      width: 240, height: 160, frames: [closed(), open()].map(frame)
    })).toThrow(/primeiro quadro/);
  });
});
