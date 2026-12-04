import {
  stepPlatformerPreview,
  type PlatformerPreviewBody,
  type PlatformerPreviewInput,
  type PlatformerPreviewMap
} from "./platformerPreview.js";
import type { PlatformerSceneConfig } from "./sceneTypeProfiles.js";

export type PlatformerScalePhase = "takeoff" | "double" | "landing";
type PlatformerScaleFrames = Partial<Record<PlatformerScalePhase, PlatformerPreviewBody>>;

const neutralInput: PlatformerPreviewInput = {
  left: false,
  right: false,
  up: false,
  down: false,
  jumpPressed: false,
  jumpHeld: false,
  dashPressed: false,
  glideHeld: false
};

export function previewPlatformerJump(
  start: PlatformerPreviewBody,
  config: PlatformerSceneConfig,
  map: PlatformerPreviewMap
): PlatformerScaleFrames {
  let body = stepPlatformerPreview(start, neutralInput, config, map);
  // A reference placed in the air falls to the first surface before jumping.
  for (let frame = 0; !body.onGround && frame < 120; frame += 1) {
    body = stepPlatformerPreview(body, neutralInput, config, map);
  }
  if (!body.onGround) return {};

  const frames: PlatformerScaleFrames = {};
  let pressFrame = 0;
  let triedDouble = false;
  for (let frame = 0; frame < 180; frame += 1) {
    const secondPress = config.doubleJump && !triedDouble && !!frames.takeoff
      && body.velocityY >= 0 && frame > config.jumpFrames;
    if (secondPress) {
      triedDouble = true;
      pressFrame = frame;
    }

    body = stepPlatformerPreview(body, {
      ...neutralInput,
      right: true,
      jumpPressed: frame === pressFrame,
      jumpHeld: frame - pressFrame < Math.max(1, config.jumpFrames)
    }, config, map);

    if (!frames.takeoff && !body.onGround && body.velocityY < 0) frames.takeoff = body;
    if (frames.takeoff && body.onGround) {
      frames.landing = body;
      break;
    }
    if (body.airJumpsUsed > 0 && (!frames.double || body.y < frames.double.y)) frames.double = body;
  }
  return frames;
}
