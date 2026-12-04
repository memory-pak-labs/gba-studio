import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lockedDoorPrefabExample } from "../shared/lockedDoorPrefab.js";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject } from "../shared/roomsWorkspace.js";
import { openProjectFile } from "./projectPersistence.js";
import { applyLockedDoorCopy, findAgentAssets, inspectAgentScene, listAgentScenes, planLockedDoor, readAgentProject } from "./agentProjectWorkflow.js";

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
