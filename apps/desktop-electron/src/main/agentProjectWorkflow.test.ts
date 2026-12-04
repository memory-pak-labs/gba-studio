import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lockedDoorPrefabExample } from "../shared/lockedDoorPrefab.js";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject, roomScaleProfile, updateRoomScaleProfileInProject } from "../shared/roomsWorkspace.js";
import { openProjectFile } from "./projectPersistence.js";
import { applyGameplaySceneCopy, listGameplayProfiles, planGameplayScene, applyPlatformerSceneCopy, planPlatformerScene, applyAdventureSceneCopy, applyLockedDoorCopy, findAgentAssets, inspectAgentScene, listAgentScenes, planAdventureScene, planLockedDoor, readAgentProject } from "./agentProjectWorkflow.js";

const request = {
  prefab: lockedDoorPrefabExample,
  placement: {
    roomID: "entrance", x: 4, y: 4, destinationRoomID: "workshop",
    arrivalX: 3, arrivalY: 4, pickupX: 2, pickupY: 6
  }
};

let folder: string;
let projectPath: string;
let outputRoot: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "gba-agent-"));
  await mkdir(join(folder, "source", "Assets"), { recursive: true });
  outputRoot = join(folder, "copies");
  await mkdir(outputRoot);
  projectPath = join(folder, "source", "original.gba-project");
  const empty = buildProjectFromTemplate("empty", { name: "Oficina" });
  const entrance = createRoomInProject(empty, { id: "entrance", name: "Entrada", sceneType: "topdown", width: 30, height: 20 });
  const data = createRoomInProject(entrance, { id: "workshop", name: "Oficina nova", sceneType: "topdown", width: 30, height: 20 });
  data.assets = [{ id: "door", name: "Door Sprite", kind: "sprite" }, { id: "room", name: "Room Art", kind: "background" }];
  await writeFile(projectPath, JSON.stringify(data));
  await writeFile(join(folder, "source", "Assets", "local.txt"), "local asset");
});
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

describe("agent project workflow", () => {
  it("lists a compact page and inspects a specific scene by ID", async () => {
    const snapshot = await readAgentProject(projectPath);
    expect(listAgentScenes(snapshot, { limit: 1 })).toMatchObject({ total: 2, nextOffset: 1, scenes: [{ id: "entrance" }] });
    expect(inspectAgentScene(snapshot, "workshop")).toMatchObject({ scene: { name: "Oficina nova" }, actors: [], triggers: [] });
    expect(() => inspectAgentScene(snapshot, "Oficina nova")).toThrow(/ID/);
  });

  it("finds a sprite by name and validates the optional sprite in the plan", async () => {
    const snapshot = await readAgentProject(projectPath);
    expect(findAgentAssets(snapshot, { query: "DOOR", kind: "sprite" })).toMatchObject({
      total: 1, nextOffset: null, assets: [{ id: "door", name: "Door Sprite", kind: "sprite" }]
    });
    expect(planLockedDoor(snapshot, {
      ...request, placement: { ...request.placement, spriteSheet: "Door Sprite" }
    }).preview.door.spriteSheet).toBe("Door Sprite");
    expect(() => planLockedDoor(snapshot, {
      ...request, placement: { ...request.placement, spriteSheet: "Room Art" }
    })).toThrow(/sprite/);
  });

  it("previews deterministically, then creates a separate openable project with the prefab and its assets", async () => {
    const snapshot = await readAgentProject(projectPath);
    const original = await readFile(projectPath);
    const plan = planLockedDoor(snapshot, request);
    expect(planLockedDoor(await readAgentProject(projectPath), request)).toEqual(plan);
    expect(plan.preview.destination).toMatchObject({ name: "Oficina nova", x: 3, y: 4 });
    expect(await readdir(outputRoot)).toEqual([]);

    const copy = await applyLockedDoorCopy(snapshot, plan, outputRoot, "test-copy");
    const opened = await openProjectFile(copy.projectPath);
    expect(opened.project?.data.actors).toEqual([expect.objectContaining({ name: request.prefab.name })]);
    expect(opened.project?.data.triggers).toEqual([expect.objectContaining({ x: 2, y: 6 })]);
    expect(opened.project?.data.events).toHaveLength(2);
    expect(await readFile(join(outputRoot, "test-copy", "Assets", "local.txt"), "utf8")).toBe("local asset");
    expect(await readFile(projectPath)).toEqual(original);
    await expect(applyLockedDoorCopy(snapshot, plan, outputRoot, "test-copy")).rejects.toMatchObject({ code: "OUTPUT_EXISTS" });
  });

  it("rejects modified requests, stale revisions and output paths within the original project", async () => {
    const snapshot = await readAgentProject(projectPath);
    const plan = planLockedDoor(snapshot, request);
    await expect(applyLockedDoorCopy(snapshot, { ...plan, request: { ...request, placement: { ...request.placement, x: 5 } } }, outputRoot, "copy"))
      .rejects.toMatchObject({ code: "PLAN_MISMATCH" });
    await expect(applyLockedDoorCopy(snapshot, plan, join(folder, "source", "Assets"), "copy"))
      .rejects.toMatchObject({ code: "INVALID_OUTPUT" });
    const editedData = { ...snapshot.project.data, rooms: [{ id: "changed", name: "Mudou" }] };
    await writeFile(projectPath, JSON.stringify(editedData));
    await expect(applyLockedDoorCopy(await readAgentProject(projectPath), plan, outputRoot, "copy"))
      .rejects.toMatchObject({ code: "STALE_REVISION" });
    expect(await readdir(outputRoot)).toEqual([]);
  });
});

describe("agent Adventure scene authoring", () => {
  const newScene = { sceneId: "warehouse", name: "Depósito novo", width: 30, height: 20 };

  it("creates the first scene with the same initialization as the editor", async () => {
    const data = buildProjectFromTemplate("blank", { name: "Oficina" });
    await writeFile(projectPath, JSON.stringify(data));
    const snapshot = await readAgentProject(projectPath);
    const plan = planAdventureScene(snapshot, newScene);
    expect(planAdventureScene(snapshot, newScene)).toEqual(plan);
    expect(plan.preview).toMatchObject({
      scene: { id: "warehouse", name: "Depósito novo", type: "topdown", width: 30, height: 20 },
      isStartScene: true,
      player: { name: "Player" }
    });
    expect(await readdir(outputRoot)).toEqual([]);

    const result = await applyAdventureSceneCopy(snapshot, plan, outputRoot, "first");
    const copy = await readAgentProject(result.projectPath);
    expect(copy.project.data.settings).toMatchObject({ general: { startScene: "Depósito novo", startPlayer: "Player" } });
    expect(inspectAgentScene(copy, "warehouse").scene).toEqual(plan.preview.scene);
    expect(await readFile(projectPath, "utf8")).toBe(JSON.stringify(data));
  });

  it("keeps a truly empty project free of starter assets", async () => {
    await writeFile(projectPath, JSON.stringify(buildProjectFromTemplate("empty", { name: "Do zero" })));
    const snapshot = await readAgentProject(projectPath);
    const plan = planAdventureScene(snapshot, { sceneId: "warehouse", name: "Depósito novo" });
    expect(plan.preview).toMatchObject({
      scene: { width: 30, height: 20, actorCount: 0 }, background: null, player: null, isStartScene: true
    });
    const result = await applyAdventureSceneCopy(snapshot, plan, outputRoot, "empty");
    expect((await readAgentProject(result.projectPath)).project.data.assets).toEqual([]);
  });

  it("adds a scene to a copy and lets a second plan use it without changing that copy", async () => {
    const source = await readAgentProject(projectPath);
    const plan = planAdventureScene(source, newScene);
    expect(plan.preview.isStartScene).toBe(false);
    const stage = await applyAdventureSceneCopy(source, plan, outputRoot, "scenes");
    const stageProject = await readAgentProject(stage.projectPath);
    const door = planLockedDoor(stageProject, { ...request, placement: { ...request.placement, destinationRoomID: "warehouse" } });
    await expect(applyLockedDoorCopy(source, door, outputRoot, "wrong")).rejects.toMatchObject({ code: "STALE_REVISION" });
    const result = await applyLockedDoorCopy(stageProject, door, outputRoot, "with-door");
    const final = await readAgentProject(result.projectPath);
    expect(final.project.data.settings).toMatchObject({ general: { startScene: "Entrada" } });
    expect(inspectAgentScene(final, "entrance").triggers).toHaveLength(1);
    expect(inspectAgentScene(await readAgentProject(stage.projectPath), "entrance").triggers).toHaveLength(0);
    expect(listAgentScenes(await readAgentProject(projectPath)).total).toBe(2);
  });

  it("rejects duplicate IDs and names, undersized rooms and changed plans", async () => {
    const snapshot = await readAgentProject(projectPath);
    expect(() => planAdventureScene(snapshot, { ...newScene, sceneId: "entrance" })).toThrow(/ID/);
    expect(() => planAdventureScene(snapshot, { ...newScene, name: " entrada " })).toThrow(/nome/);
    expect(() => planAdventureScene(snapshot, { ...newScene, width: 29 })).toThrow();
    const plan = planAdventureScene(snapshot, newScene);
    await expect(applyAdventureSceneCopy(snapshot, { ...plan, planId: "invalid" }, outputRoot, "invalid")).rejects.toThrow();
    const altered = { ...plan, preview: { ...plan.preview, isStartScene: true } };
    await expect(applyAdventureSceneCopy(snapshot, altered, outputRoot, "altered")).rejects.toMatchObject({ code: "PLAN_MISMATCH" });
    await writeFile(projectPath, JSON.stringify({ ...snapshot.project.data, name: "Nome alterado" }));
    await expect(applyAdventureSceneCopy(snapshot, plan, outputRoot, "stale")).rejects.toMatchObject({ code: "STALE_REVISION" });
    expect(await readdir(outputRoot)).toEqual([]);
  });
});

describe("agent Platformer scene authoring", () => {
  const scene = { sceneId: "cliffs", name: "Penedos", width: 48 };

  it("requires the author's choice, returns its native asset brief and persists it on the copied scene", async () => {
    const original = await readFile(projectPath);
    const source = await readAgentProject(projectPath);
    expect(() => planPlatformerScene(source, scene as Parameters<typeof planPlatformerScene>[1])).toThrow(/scaleProfileId/);
    const request = { ...scene, scaleProfileId: "close" as const };
    const plan = planPlatformerScene(source, request);
    expect(plan.preview).toMatchObject({
      scene: { type: "platformer", width: 48, height: 20 },
      scaleProfile: { id: "close", height: 40, viewport: { width: 240, height: 160, scale: 1 }, tileSizePx: 8 }
    });
    expect(await readdir(outputRoot)).toEqual([]);
    await expect(applyPlatformerSceneCopy(source, { ...plan, request: { ...plan.request, scaleProfileId: "wide" } },
      outputRoot, "changed-profile")).rejects.toMatchObject({ code: "PLAN_MISMATCH" });

    const result = await applyPlatformerSceneCopy(source, plan, outputRoot, "platformer");
    const saved = await readAgentProject(result.projectPath);
    expect(saved.project.data.scenas).toContainEqual(expect.objectContaining({ id: "cliffs", scaleProfileId: "close" }));
    expect(roomScaleProfile(saved.project.data, "cliffs")).toBe("close");
    expect(inspectAgentScene(saved, "cliffs")).toMatchObject({ scaleProfile: plan.preview.scaleProfile });
    expect(await readFile(projectPath)).toEqual(original);
  });

  it("keeps previously selected profiles readable and saves subsequent selections on the scene", async () => {
    const { project } = await readAgentProject(projectPath);
    const data = createRoomInProject(project.data, { id: "cliffs", name: "Penedos", width: 30, height: 20, sceneType: "platformer" });
    data.editorState = { sceneScaleProfiles: { cliffs: "wide" } };
    expect(roomScaleProfile(data, "cliffs")).toBe("wide");
    const updated = updateRoomScaleProfileInProject(data, "cliffs", "wide");
    expect(updated.scenas).toContainEqual(expect.objectContaining({ id: "cliffs", scaleProfileId: "wide" }));
    expect(roomScaleProfile(updated, "cliffs")).toBe("wide");
  });
});

describe("authoring profiles for gameplay scenes", () => {
  it.each([
    ["racing", "racing", "width", 24],
    ["luta", "luta", "height", 56],
    ["battleRpg", "battleRpg", "height", 48],
    ["dungeonCrawler", "dungeonCrawler", "height", 48],
    ["shmup", "shmup", "height", 24],
    ["isometricAdventure", "isometric", "height", 36],
    ["isometricTactical", "isometric", "height", 32]
  ] as const)("plans, saves and recovers the %s profile", async (sceneType, runtimeType, axis, pixels) => {
    const source = await readAgentProject(projectPath);
    const original = await readFile(projectPath);
    const request = { sceneId: "test-level", name: "Cena QA", sceneType, scaleProfileId: "adventure" as const };
    const options = listGameplayProfiles(sceneType).types[0].profiles;
    expect(options).toHaveLength(3);
    const plan = planGameplayScene(source, request);
    expect(plan.preview.scene.type).toBe(runtimeType);
    expect(plan.preview.scaleProfile).toMatchObject({
      sceneType, reference: { axis, pixels }, viewport: { width: 240, height: 160, scale: 1 }
    });
    expect(plan.preview.scaleProfile).toEqual(options[1]);
    const copy = await applyGameplaySceneCopy(source, plan, outputRoot, "profile-copy");
    const reopened = await readAgentProject(copy.projectPath);
    expect(reopened.project.data.scenas).toContainEqual(expect.objectContaining({
      id: request.sceneId, sceneType: runtimeType, scaleProfileId: "adventure",
      width: plan.preview.scene.width, height: plan.preview.scene.height
    }));
    expect(inspectAgentScene(reopened, request.sceneId)).toMatchObject({ scaleProfile: options[1] });
    expect(await readFile(projectPath)).toEqual(original);
  });

  it("requires an explicit profile and rejects altering it after planning", async () => {
    const source = await readAgentProject(projectPath);
    const request = { sceneId: "arena", name: "Arena", sceneType: "luta" as const };
    expect(() => planGameplayScene(source, request as Parameters<typeof planGameplayScene>[1])).toThrow(/scaleProfileId/);
    const plan = planGameplayScene(source, { ...request, scaleProfileId: "wide" });
    await expect(applyGameplaySceneCopy(source, { ...plan, request: { ...plan.request, scaleProfileId: "close" } },
      outputRoot, "altered")).rejects.toMatchObject({ code: "PLAN_MISMATCH" });
    expect(await readdir(outputRoot)).toEqual([]);
  });
});
