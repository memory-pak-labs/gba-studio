import { z } from "zod";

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
export const lockedDoorPlan = z.strictObject({
  version: z.literal(1),
  revision: hash,
  planId: hash,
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
const page = { revision: hash, nextOffset: coord.nullable() };
export const assetSearchResult = z.object({ ...page, total: coord, assets: z.array(z.object({ id, name: z.string(), kind: z.string() })) });
export const sceneListResult = z.object({ ...page, total: coord, scenes: z.array(scene) });
export const sceneInspectResult = z.object({
  ...page, scene, actors: z.array(entity), triggers: z.array(entity)
});

export const lockedDoorCopyResult = z.object({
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
