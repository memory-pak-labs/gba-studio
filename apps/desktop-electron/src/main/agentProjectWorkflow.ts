import { createHash } from "node:crypto";
import { mkdir, realpath, rmdir, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { desktopAppDirectory } from "./desktopRuntime.js";
import {
  adventureScenePlan, adventureSceneRequest, lockedDoorPlan, lockedDoorRequest, projectOutputName, sceneListInput,
  platformerScenePlan, platformerSceneRequest, gameplayScenePlan, gameplaySceneRequest,
  type GameplayScenePlan, type GameplaySceneRequest,
  type AdventureScenePlan, type AdventureSceneRequest, type PlatformerScenePlan, type PlatformerSceneRequest,
  type AssetSearchInput, type LockedDoorPlan, type LockedDoorRequest, type SceneListInput
} from "../shared/agentProjectContract.js";
import { GBA_MIN_SCENE_WIDTH_TILES, GBA_MIN_SCENE_HEIGHT_TILES } from "../../../../packages/project-contract/src/index.js";
import {
  GAMEPLAY_SCALE_TYPES, gameplayScaleBrief, gameplayScaleOptions, gameplayScaleType, scaleSceneType, type GameplayScaleType
} from "../shared/gameplayScaleProfiles.js";
import { importLockedDoorPrefab, parseLockedDoorPrefab } from "../shared/lockedDoorPrefab.js";
import { projectAssetSummaries } from "../shared/projectAssetSummaries.js";
import type { GBAProjectData, ParsedGBAProject } from "../shared/projectFile.js";
import { createRoomInProject, roomScaleProfile } from "../shared/roomsWorkspace.js";
import { PLATFORMER_SCALE_PROFILES, platformerScaleBrief, type RoomScaleProfileID } from "../shared/roomScaleProfiles.js";
import { normalizeSceneTypeId } from "../shared/sceneTypes.js";
import { openProjectFile, saveProjectFileAtomically } from "./projectPersistence.js";

export class AgentProjectError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "AgentProjectError";
  }
}

export function agentProjectFailure(error: unknown) {
  return {
    ok: false as const,
    code: error instanceof AgentProjectError ? error.code : "OPERATION_FAILED",
    message: error instanceof Error ? error.message : String(error)
  };
}

export function sha256(value: string | Buffer) {
  return createHash("sha256").update(value).digest("hex");
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry))
    : [];
}

function string(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function dimension(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function coordinate(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export interface AgentProjectSnapshot {
  path: string;
  project: ParsedGBAProject;
  revision: string;
}

export async function readAgentProject(projectPath: string): Promise<AgentProjectSnapshot> {
  if (extname(projectPath).toLowerCase() !== ".gba-project") {
    throw new AgentProjectError("PROJECT_OPEN_FAILED", "Informe um arquivo .gba-project salvo.");
  }
  const path = await realpath(projectPath).catch(() => null);
  if (!path || extname(path).toLowerCase() !== ".gba-project") {
    throw new AgentProjectError("PROJECT_OPEN_FAILED", "O arquivo .gba-project informado não está disponível.");
  }
  const opened = await openProjectFile(path);
  if (!opened.project) {
    throw new AgentProjectError("PROJECT_OPEN_FAILED", opened.error ?? "Não foi possível abrir o projeto.");
  }
  return { path, project: opened.project, revision: sha256(JSON.stringify(opened.project.data)) };
}

function projectScenes({ project }: AgentProjectSnapshot) {
  return records(project.data.scenas ?? project.data.rooms).map((room, index) => ({
    id: string(room.id, `room-${index + 1}`),
    name: string(room.name, `Cena ${index + 1}`),
    type: normalizeSceneTypeId(string(room.sceneType ?? room.type, "topdown")),
    width: dimension(room.width), height: dimension(room.height),
    scaleType: scaleSceneType(string(room.sceneType ?? room.type, "topdown"), room.runtime)
  }));
}

function sceneEntities({ project }: AgentProjectSnapshot, name: string, kind: "actors" | "triggers") {
  return records(project.data[kind]).flatMap((entity, index) => {
    if (entity.roomName !== name) return [];
    const binding = entity.eventBindings as Record<string, unknown> | undefined;
    return [{
      id: string(entity.id, `${kind}-${index + 1}`), name: string(entity.name),
      x: coordinate(entity.x), y: coordinate(entity.y),
      event: string(kind === "actors" ? binding?.onInteract : entity.eventName) || null
    }];
  });
}

function sceneSummary<T extends { id: string; name: string; type: string; width: number; height: number }>(snapshot: AgentProjectSnapshot, scene: T) {
  return {
    ...scene,
    actorCount: sceneEntities(snapshot, scene.name, "actors").length,
    triggerCount: sceneEntities(snapshot, scene.name, "triggers").length
  };
}

function page<T>(entries: T[], input: SceneListInput) {
  const { offset = 0, limit = 20 } = sceneListInput.parse(input);
  const end = offset + limit;
  return { entries: entries.slice(offset, end), nextOffset: end < entries.length ? end : null };
}

export function listAgentScenes(snapshot: AgentProjectSnapshot, input: SceneListInput = {}) {
  const all = projectScenes(snapshot);
  const scenes = page(all, input);
  return {
    revision: snapshot.revision, total: all.length, nextOffset: scenes.nextOffset,
    scenes: scenes.entries.map(({ scaleType, ...scene }) => sceneSummary(snapshot, scene))
  };
}

export function findAgentAssets(snapshot: AgentProjectSnapshot, { query = "", kind, ...pagination }: AssetSearchInput = {}) {
  const search = query.toLowerCase();
  const entries = projectAssetSummaries(snapshot.project.data)
    .filter(asset => (!kind || asset.kind.toLowerCase() === kind.toLowerCase()) &&
      (asset.id.toLowerCase().includes(search) || asset.name.toLowerCase().includes(search)));
  const assets = page(entries, pagination);
  return {
    revision: snapshot.revision, nextOffset: assets.nextOffset, total: entries.length,
    assets: assets.entries.map(({ id, name, kind }) => ({ id, name, kind }))
  };
}

export function listPlatformerProfiles() {
  return { profiles: PLATFORMER_SCALE_PROFILES.map(profile => platformerScaleBrief(profile.id)) };
}

export function listGameplayProfiles(sceneType?: GameplayScaleType) {
  return { types: (sceneType ? [sceneType] : GAMEPLAY_SCALE_TYPES).map(gameplayScaleOptions) };
}

export function inspectAgentScene(snapshot: AgentProjectSnapshot, sceneId: string, input: SceneListInput = {}) {
  const room = projectScenes(snapshot).find(scene => scene.id === sceneId);
  if (!room) throw new AgentProjectError("SCENE_NOT_FOUND", "Nenhuma cena corresponde ao ID informado. Liste as cenas do projeto.");
  const actors = page(sceneEntities(snapshot, room.name, "actors"), input);
  const triggers = page(sceneEntities(snapshot, room.name, "triggers"), input);
  const { scaleType, ...scene } = room;
  const gameplay = gameplayScaleType(scaleType);
  const profile = scaleType === "platformer" || gameplay ? roomScaleProfile(snapshot.project.data, room.id) : null;
  const scaleProfile = profile ? gameplay ? gameplayScaleBrief(gameplay, profile) : platformerScaleBrief(profile) : null;
  return {
    revision: snapshot.revision, scene: sceneSummary(snapshot, scene),
    ...(scaleProfile ? { scaleProfile } : {}),
    nextOffset: actors.nextOffset ?? triggers.nextOffset, actors: actors.entries, triggers: triggers.entries
  };
}

function prepareScene<T extends string>(
  snapshot: AgentProjectSnapshot, request: AdventureScenePlan["request"], sceneChoice: string,
  sceneType: T, scaleProfileId?: RoomScaleProfileID
) {
  const scenes = projectScenes(snapshot);
  if (scenes.some(scene => scene.id === request.sceneId)) {
    throw new AgentProjectError("SCENE_CONFLICT", "Escolha um ID que ainda não esteja em uso.");
  }
  if (scenes.some(scene => scene.name.trim().normalize("NFC").toLowerCase() === request.name.normalize("NFC").toLowerCase())) {
    throw new AgentProjectError("SCENE_CONFLICT", "Escolha um nome que ainda não esteja em uso.");
  }

  const updated = createRoomInProject(snapshot.project.data, {
    id: request.sceneId, name: request.name, width: request.width, height: request.height, sceneType: sceneChoice, scaleProfileId
  });
  const room = records(updated.scenas).find(scene => scene.id === request.sceneId);
  if (!room) throw new AgentProjectError("SCENE_CREATION_FAILED", "O editor não conseguiu preparar a nova cena.");

  const updatedSnapshot = { ...snapshot, project: { ...snapshot.project, data: updated } };
  const player = sceneEntities(updatedSnapshot, request.name, "actors").find(actor => actor.name === room.playerActorName);
  if (player && records(snapshot.project.data.actors).some(actor => actor.id === player.id)) {
    throw new AgentProjectError("SCENE_CONFLICT", "O ID da cena gera um ID de jogador que já está em uso.");
  }
  const preview = {
    scene: sceneSummary(updatedSnapshot, {
      id: request.sceneId, name: request.name, type: sceneType, width: dimension(room.width), height: dimension(room.height)
    }),
    isStartScene: scenes.length === 0,
    background: string(room.backgroundAssetName) || null,
    player: player ? { id: player.id, name: player.name, x: player.x, y: player.y } : null
  };
  return { preview, updated };
}

function scenePlanMetadata<T extends "create-adventure-scene" | "create-platformer-scene" | "create-gameplay-scene", R>(
  snapshot: AgentProjectSnapshot, operation: T, request: R
) {
  const input = { version: 1 as const, operation, revision: snapshot.revision, request };
  return { ...input, planId: sha256(JSON.stringify([snapshot.path, input])) };
}

function prepareAdventureScene(snapshot: AgentProjectSnapshot, input: AdventureSceneRequest) {
  const request = adventureSceneRequest.parse(input);
  const { preview, updated } = prepareScene(snapshot, request, "topdown", "topdown");
  return { plan: { ...scenePlanMetadata(snapshot, "create-adventure-scene", request), preview }, updated };
}

function preparePlatformerScene(snapshot: AgentProjectSnapshot, input: PlatformerSceneRequest) {
  const request = platformerSceneRequest.parse(input);
  const { preview, updated } = prepareScene(snapshot, request, "platformer", "platformer", request.scaleProfileId);
  const plan = {
    ...scenePlanMetadata(snapshot, "create-platformer-scene", request),
    preview: { ...preview, scaleProfile: platformerScaleBrief(request.scaleProfileId) }
  };
  return { plan, updated };
}

function prepareGameplayScene(snapshot: AgentProjectSnapshot, input: GameplaySceneRequest) {
  const request = gameplaySceneRequest.parse(input);
  const { sceneType: sceneChoice, scaleProfileId, width, height } = request;
  const runtimeType = normalizeSceneTypeId(sceneChoice);
  if (runtimeType !== "isometric" && runtimeType !== "dungeonCrawler"
    && (width < GBA_MIN_SCENE_WIDTH_TILES || height < GBA_MIN_SCENE_HEIGHT_TILES)) {
    throw new AgentProjectError("INVALID_ARGUMENT", "O mapa regular precisa de pelo menos 30 × 20 tiles.");
  }
  const { preview, updated } = prepareScene(snapshot, request, sceneChoice, runtimeType, scaleProfileId);
  return {
    plan: {
      ...scenePlanMetadata(snapshot, "create-gameplay-scene", request),
      preview: { ...preview, scaleProfile: gameplayScaleBrief(sceneChoice, scaleProfileId) }
    },
    updated
  };
}

export function planGameplayScene(snapshot: AgentProjectSnapshot, input: GameplaySceneRequest): GameplayScenePlan {
  return prepareGameplayScene(snapshot, input).plan;
}

export function planPlatformerScene(snapshot: AgentProjectSnapshot, input: PlatformerSceneRequest): PlatformerScenePlan {
  return preparePlatformerScene(snapshot, input).plan;
}

export function planAdventureScene(snapshot: AgentProjectSnapshot, input: AdventureSceneRequest): AdventureScenePlan {
  return prepareAdventureScene(snapshot, input).plan;
}

function prepareDoor(snapshot: AgentProjectSnapshot, input: LockedDoorRequest) {
  const request = lockedDoorRequest.parse(input);
  const { placement } = request;
  const data = snapshot.project.data;
  const scenes = projectScenes(snapshot);
  const source = scenes.find(scene => scene.id === placement.roomID);
  const destination = scenes.find(scene => scene.id === placement.destinationRoomID);
  if (!source || !destination ||
      scenes.filter(scene => scene.name === source.name).length !== 1 ||
      scenes.filter(scene => scene.name === destination.name).length !== 1) {
    throw new AgentProjectError("INVALID_PLACEMENT", "Informe duas cenas com IDs válidos e nomes distintos no projeto.");
  }
  if (placement.spriteSheet && !projectAssetSummaries(data).some(asset =>
    asset.kind.toLowerCase() === "sprite" && asset.name === placement.spriteSheet
  )) {
    throw new AgentProjectError("ASSET_NOT_FOUND", "Informe o nome de um sprite salvo no projeto. Use a busca de assets.");
  }
  let updated;
  try {
    request.prefab = parseLockedDoorPrefab(JSON.stringify(request.prefab));
    updated = importLockedDoorPrefab(data, request.prefab, placement);
  } catch (error) {
    throw new AgentProjectError("INVALID_PREFAB", agentProjectFailure(error).message);
  }

  const { prefab } = request;
  const planInput = { version: 1 as const, revision: snapshot.revision, request };
  const newEvents = records(updated.events).slice(-2);
  const eventCommands = newEvents.map(event => records(event.steps).map(step => {
    // The editor assigns new internal IDs on each import. Show the commands with stable placeholders.
    return string(step.command).replace(/^(has_item|add_item|if_flag|set_flag|show_dialogue) locked_door_[0-9a-f]+_(key|picked|locked)\b/,
      (_, command: string, ref: string) => `${command} <${ref}>`);
  }));
  const plan: LockedDoorPlan = {
    ...planInput,
    planId: sha256(JSON.stringify([snapshot.path, planInput])),
    preview: {
      source: { id: source.id, name: source.name },
      door: {
        name: string(records(updated.actors).at(-1)?.name, prefab.name),
        x: placement.x, y: placement.y,
        ...(placement.spriteSheet ? { spriteSheet: placement.spriteSheet } : {})
      },
      pickup: { name: prefab.keyName, x: placement.pickupX, y: placement.pickupY },
      destination: { id: destination.id, name: destination.name, x: placement.arrivalX, y: placement.arrivalY },
      lockedText: prefab.lockedText,
      eventCommands
    }
  };
  return { plan, updated };
}

export function planLockedDoor(snapshot: AgentProjectSnapshot, input: LockedDoorRequest): LockedDoorPlan {
  return prepareDoor(snapshot, input).plan;
}

function within(root: string, candidate: string): boolean {
  const suffix = relative(root, candidate);
  return suffix === "" || (suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix));
}

export async function resolveAgentOutputRoot(outputRoot: string) {
  const canonical = await realpath(outputRoot).catch(() => null);
  if (!canonical || !(await stat(canonical).catch(() => null))?.isDirectory()) {
    throw new AgentProjectError("INVALID_OUTPUT", "Informe uma pasta de saída existente.");
  }
  return canonical;
}

export async function reserveAgentOutput(projectPath: string, outputRoot: string, name: string) {
  if (!projectOutputName.safeParse(name).success) {
    throw new AgentProjectError("INVALID_OUTPUT", "Use um nome de saída com até 64 letras ASCII, números, hífens ou underscores.");
  }
  const root = await resolveAgentOutputRoot(outputRoot);
  if (within(dirname(projectPath), root)) {
    throw new AgentProjectError("INVALID_OUTPUT", "A pasta de saída deve ficar fora da pasta do projeto original.");
  }
  const directory = join(root, name);
  try {
    await mkdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new AgentProjectError("OUTPUT_EXISTS", "Já existe um arquivo ou uma pasta com esse nome na saída.");
    }
    throw error;
  }
  return directory;
}

type ProjectPlan = { version: 1; revision: string; planId: string; preview: unknown };

async function applyProjectCopy(
  snapshot: AgentProjectSnapshot,
  plan: ProjectPlan,
  prepare: (current: AgentProjectSnapshot) => { plan: ProjectPlan; updated: GBAProjectData },
  outputRoot: string,
  name: string,
  appPath: string
) {
  const current = await readAgentProject(snapshot.path);
  if (current.path !== snapshot.path || plan.revision !== current.revision) {
    throw new AgentProjectError("STALE_REVISION", "O projeto mudou desde a prévia. Gere um novo plano.");
  }
  const { plan: expected, updated } = prepare(current);
  if (expected.planId !== plan.planId || !isDeepStrictEqual(expected.preview, plan.preview)) {
    throw new AgentProjectError("PLAN_MISMATCH", "A prévia não corresponde ao projeto e à operação. Gere um novo plano.");
  }
  // The editor's Save As copies Assets. Project-local plugins live outside that directory.
  const plugins = await stat(join(dirname(current.path), "plugins")).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (plugins) throw new AgentProjectError("PROJECT_PLUGINS_UNSUPPORTED", "A cópia por agente ainda não contempla a pasta de plugins do projeto.");
  const directory = await reserveAgentOutput(current.path, outputRoot, name);
  const projectPath = join(directory, `${name}.gba-project`);
  try {
    await saveProjectFileAtomically(projectPath, { ...current.project, data: updated }, {
      sourceProjectPath: current.path, requireEmptyDestination: true, appPath
    });
  } catch (error) {
    // A partial Save As can contain diagnostics or recovery data. Remove only an empty reservation.
    await rmdir(directory).catch(() => undefined);
    throw new AgentProjectError("SAVE_FAILED", `${agentProjectFailure(error).message} Destino: ${directory}`);
  }
  const copy = await readAgentProject(projectPath);
  return { copyId: name, projectPath: copy.path, revision: copy.revision };
}

export async function applyAdventureSceneCopy(
  snapshot: AgentProjectSnapshot, input: AdventureScenePlan, outputRoot: string, name: string,
  appPath = desktopAppDirectory
) {
  const plan = adventureScenePlan.parse(input);
  return applyProjectCopy(snapshot, plan, current => prepareAdventureScene(current, plan.request), outputRoot, name, appPath);
}

export async function applyPlatformerSceneCopy(
  snapshot: AgentProjectSnapshot, input: PlatformerScenePlan, outputRoot: string, name: string,
  appPath = desktopAppDirectory
) {
  const plan = platformerScenePlan.parse(input);
  return applyProjectCopy(snapshot, plan, current => preparePlatformerScene(current, plan.request), outputRoot, name, appPath);
}

export async function applyGameplaySceneCopy(
  snapshot: AgentProjectSnapshot, input: GameplayScenePlan, outputRoot: string, name: string,
  appPath = desktopAppDirectory
) {
  const plan = gameplayScenePlan.parse(input);
  return applyProjectCopy(snapshot, plan, current => prepareGameplayScene(current, plan.request), outputRoot, name, appPath);
}

export async function applyLockedDoorCopy(
  snapshot: AgentProjectSnapshot, input: LockedDoorPlan, outputRoot: string, name: string,
  appPath = desktopAppDirectory
) {
  const plan = lockedDoorPlan.parse(input);
  return applyProjectCopy(snapshot, plan, current => prepareDoor(current, plan.request), outputRoot, name, appPath);
}
