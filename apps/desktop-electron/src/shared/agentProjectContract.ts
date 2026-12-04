import { z } from "zod";
import {
  GBA_MIN_SCENE_HEIGHT_TILES, GBA_MIN_SCENE_WIDTH_TILES
} from "../../../../packages/project-contract/src/index.js";

import { GAMEPLAY_SCALE_TYPES } from "./gameplayScaleProfiles.js";
import { PLATFORMER_SCALE_PROFILES } from "./roomScaleProfiles.js";

const id = z.string().min(1).max(256);
const coord = z.number().int().nonnegative();
const hash = z.string().regex(/^[a-f0-9]{64}$/);

export const projectOutputName = z.string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
  .refine(value => !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(value), "Nome reservado.");

export const sceneListInput = z.strictObject({
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(100).optional()
});

export const assetSearchInput = sceneListInput.extend({ query: z.string().trim().max(256).optional(), kind: id.optional() });

export const sceneInspectInput = z.strictObject({ sceneId: id, ...sceneListInput.shape });

export const lockedDoorRequest = z.strictObject({
  prefab: z.strictObject({
    kind: z.literal("gbastudio.prefab"),
    version: z.literal(1),
    type: z.literal("locked-door"),
    name: z.string().min(1).max(64),
    keyName: z.string().min(1).max(64),
    lockedText: z.string().min(1).max(220)
  }),
  placement: z.strictObject({
    roomID: id, x: coord, y: coord, destinationRoomID: id,
    arrivalX: coord, arrivalY: coord, pickupX: coord, pickupY: coord, spriteSheet: id.optional()
  })
});

const tile = { x: coord, y: coord };
const planMetadata = { version: z.literal(1), revision: hash, planId: hash };

export const lockedDoorPlan = z.strictObject({
  ...planMetadata,
  request: lockedDoorRequest,
  preview: z.strictObject({
    source: z.strictObject({ id, name: z.string() }),
    door: z.strictObject({ name: z.string(), ...tile, spriteSheet: id.optional() }),
    pickup: z.strictObject({ name: z.string(), ...tile }),
    destination: z.strictObject({ id, name: z.string(), ...tile }),
    lockedText: z.string(),
    eventCommands: z.array(z.array(z.string()))
  })
});

const scene = z.object({
  id, name: z.string(), type: z.string(), width: coord, height: coord,
  actorCount: coord, triggerCount: coord
});
const entity = z.object({
  id, name: z.string(), x: z.number(), y: z.number(), event: z.string().nullable()
});
// This authoring operation creates a regular tilemap, up to four 32×32 screenblocks.
const maxRegularMapTiles = 64;
export const adventureSceneRequest = z.strictObject({
  sceneId: z.string().max(64).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().trim().min(1).max(64).regex(/^[^\p{Cc}]+$/u),
  width: z.number().int().min(GBA_MIN_SCENE_WIDTH_TILES).max(maxRegularMapTiles).default(GBA_MIN_SCENE_WIDTH_TILES),
  height: z.number().int().min(GBA_MIN_SCENE_HEIGHT_TILES).max(maxRegularMapTiles).default(GBA_MIN_SCENE_HEIGHT_TILES)
});

const platformerScaleProfileId = z.enum(PLATFORMER_SCALE_PROFILES.map(profile => profile.id));
const platformerScaleBriefSchema = z.strictObject({
  id: platformerScaleProfileId,
  label: z.string(),
  height: z.number().int().positive().describe("Altura visível do player em repouso (px), sem margens transparentes."),
  composition: z.string(),
  perspective: z.literal("side-view"),
  viewport: z.strictObject({ width: coord, height: coord, scale: z.literal(1) }),
  tileSizePx: z.number().int().positive(),
  guidance: z.string()
});
export const platformerProfilesResult = z.strictObject({ profiles: z.array(platformerScaleBriefSchema) });

export const platformerSceneRequest = adventureSceneRequest.extend({
  scaleProfileId: platformerScaleProfileId.describe("Perfil escolhido pelo autor. Consulte o catálogo de perfis antes de gerar os assets.")
});

const gameplaySceneType = z.enum(GAMEPLAY_SCALE_TYPES);
const gameplayScaleBriefSchema = z.strictObject({
  sceneType: gameplaySceneType,
  id: platformerScaleProfileId,
  label: z.string(),
  reference: z.strictObject({
    axis: z.enum(["width", "height"]), subject: z.string(), pixels: z.number().int().positive()
  }),
  viewport: z.strictObject({ width: coord, height: coord, scale: z.literal(1) }),
  tileSizePx: z.number().int().positive(),
  guidance: z.string()
});

export const gameplayProfilesInput = z.strictObject({ sceneType: gameplaySceneType.optional() });
export const gameplayProfilesResult = z.strictObject({
  types: z.array(z.strictObject({ sceneType: gameplaySceneType, label: z.string(), profiles: z.array(gameplayScaleBriefSchema) }))
});

export const gameplaySceneRequest = platformerSceneRequest.extend({
  sceneType: gameplaySceneType,
  width: z.number().int().min(1).max(maxRegularMapTiles).default(GBA_MIN_SCENE_WIDTH_TILES),
  height: z.number().int().min(1).max(maxRegularMapTiles).default(GBA_MIN_SCENE_HEIGHT_TILES)
});

const scenePreview = {
  isStartScene: z.boolean(),
  background: z.string().nullable(),
  player: entity.pick({ id: true, name: true, x: true, y: true }).nullable()
};

export const adventureScenePlan = z.strictObject({
  ...planMetadata,
  operation: z.literal("create-adventure-scene"),
  request: adventureSceneRequest,
  preview: z.strictObject({
    scene: scene.extend({ type: z.literal("topdown") }),
    ...scenePreview
  })
});

export const platformerScenePlan = z.strictObject({
  ...planMetadata,
  operation: z.literal("create-platformer-scene"),
  request: platformerSceneRequest,
  preview: z.strictObject({
    scene: scene.extend({ type: z.literal("platformer") }),
    ...scenePreview,
    scaleProfile: platformerScaleBriefSchema
  })
});

export const gameplayScenePlan = z.strictObject({
  ...planMetadata,
  operation: z.literal("create-gameplay-scene"),
  request: gameplaySceneRequest,
  preview: z.strictObject({ scene, ...scenePreview, scaleProfile: gameplayScaleBriefSchema })
});

const page = { revision: hash, nextOffset: coord.nullable() };
export const assetSearchResult = z.object({ ...page, total: coord, assets: z.array(z.object({ id, name: z.string(), kind: z.string() })) });
export const sceneListResult = z.object({ ...page, total: coord, scenes: z.array(scene) });
export const sceneInspectResult = z.object({
  ...page, scene, scaleProfile: z.union([platformerScaleBriefSchema, gameplayScaleBriefSchema]).optional(), actors: z.array(entity), triggers: z.array(entity)
});

export const agentProjectCopyResult = z.object({
  copyId: projectOutputName, projectPath: z.string(), revision: hash
});

export const agentRomResult = z.object({
  romPath: z.string(), revision: hash, sha256: hash, bytes: coord,
  memoryReportPath: z.string().nullable(), romOccupancyPath: z.string().nullable()
});

export type LockedDoorRequest = z.infer<typeof lockedDoorRequest>;
export type LockedDoorPlan = z.infer<typeof lockedDoorPlan>;
export type SceneListInput = z.infer<typeof sceneListInput>;
export type AssetSearchInput = z.infer<typeof assetSearchInput>;

export type PlatformerScenePlan = z.infer<typeof platformerScenePlan>;
export type PlatformerSceneRequest = z.input<typeof platformerSceneRequest>;

export type AdventureScenePlan = z.infer<typeof adventureScenePlan>;
export type AdventureSceneRequest = z.input<typeof adventureSceneRequest>;

export type GameplayScenePlan = z.infer<typeof gameplayScenePlan>;
export type GameplaySceneRequest = z.input<typeof gameplaySceneRequest>;
