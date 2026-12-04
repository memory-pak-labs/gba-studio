import { describe, expect, it } from "vitest";
import { createPlatformerPreviewBody } from "./platformerPreview.js";
import { previewPlatformerJump } from "./platformerScalePreview.js";
import { DEFAULT_PLATFORMER_SCENE_CONFIG } from "./sceneTypeProfiles.js";

const width = 40;
const height = 40;
const map = {
  width,
  height,
  collisionTypes: Array.from({ length: width * height }, (_, index) => index >= width * 30 ? "solid" : "free")
};
const start = createPlatformerPreviewBody(60, 216, 16, 24);
const config = { ...DEFAULT_PLATFORMER_SCENE_CONFIG, jumpSpeed: 5.5, gravity: 0.375, jumpMinHeight: 1.25, jumpFrames: 8, jumpBuffer: 6 };

describe("amostras de enquadramento de plataforma", () => {
  it("usa a física da cena para amostrar decolagem, pico do salto duplo e primeiro pouso", () => {
    const frames = previewPlatformerJump(start, { ...config, doubleJump: true }, map);
    expect(frames.takeoff?.onGround).toBe(false);
    expect(frames.takeoff?.y).toBeLessThan(start.y);
    expect(frames.double?.airJumpsUsed).toBe(1);
    expect(frames.double?.y).toBeLessThan(frames.takeoff!.y);
    expect(frames.landing?.onGround).toBe(true);
    expect(frames.landing!.y + frames.landing!.height).toBe(240);
    expect(frames.landing!.x).toBeGreaterThan(frames.double!.x);
    expect(start.x).toBe(60);
    expect(start.y).toBe(216);
  });

  it("mantém decolagem e pouso quando o salto duplo está desativado", () => {
    const frames = previewPlatformerJump(start, { ...config, doubleJump: false }, map);
    expect(frames.takeoff).toBeDefined();
    expect(frames.double).toBeUndefined();
    expect(frames.landing?.onGround).toBe(true);
  });
});
