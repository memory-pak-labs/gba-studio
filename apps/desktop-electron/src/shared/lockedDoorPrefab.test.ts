import { describe, expect, it } from "vitest";
import { buildProjectFromTemplate } from "./projectTemplates.js";
import { createRoomInProject } from "./roomsWorkspace.js";
import { importLockedDoorPrefab, parseLockedDoorPrefab, type LockedDoorPrefab } from "./lockedDoorPrefab.js";

const prefab: LockedDoorPrefab = {
  kind: "gbastudio.prefab",
  version: 1,
  type: "locked-door",
  name: "Porta da oficina",
  keyName: "Chave da oficina",
  lockedText: "Você precisa da chave."
};

function emptyProjectWithRooms() {
  const data = buildProjectFromTemplate("empty", { name: "Projeto do usuário" });
  const withStart = createRoomInProject(data, { id: "start", name: "Entrada", sceneType: "topdown", width: 30, height: 20 });
  return createRoomInProject(withStart, { id: "arrival", name: "Oficina nova", sceneType: "topdown", width: 30, height: 20 });
}

const placement = {
  roomID: "start", x: 17, y: 10,
  destinationRoomID: "arrival", arrivalX: 3, arrivalY: 4,
  pickupX: 12, pickupY: 10
};

describe("portable locked door", () => {
  it("reads a versioned recipe and rejects project files and executable fields", () => {
    expect(parseLockedDoorPrefab(JSON.stringify(prefab))).toEqual(prefab);
    expect(() => parseLockedDoorPrefab(JSON.stringify({ ...prefab, version: 2 }))).toThrow();
    expect(() => parseLockedDoorPrefab(JSON.stringify({ ...prefab, commands: ["change_scene Missing"] }))).toThrow();
    expect(() => parseLockedDoorPrefab(JSON.stringify(emptyProjectWithRooms()))).toThrow();
  });

  it("places a reusable door and one-time pickup with native commands and local references", () => {
    const source = emptyProjectWithRooms();
    const original = JSON.stringify(source);
    const data = importLockedDoorPrefab(source, prefab, placement);
    expect(JSON.stringify(source)).toBe(original);
    expect(data.actors).toEqual([expect.objectContaining({ name: prefab.name, x: 17, y: 10, roomName: "Entrada" })]);
    expect(data.actorPrefabs).toEqual([expect.objectContaining({ portableLockedDoor: prefab })]);
    expect(data.triggers).toEqual([expect.objectContaining({ name: prefab.keyName, x: 12, y: 10, roomName: "Entrada" })]);
    expect(data.events).toHaveLength(2);
    expect(data.events).toContainEqual(expect.objectContaining({
      steps: expect.arrayContaining([expect.objectContaining({ command: 'change_scene "Oficina nova" 3 4 down' })])
    }));
    expect(data.dialogues).toEqual([expect.objectContaining({ text: prefab.lockedText })]);
  });

  it("isolates independent imports and rejects placement outside the project", () => {
    const imported = importLockedDoorPrefab(emptyProjectWithRooms(), prefab, placement);
    const twice = importLockedDoorPrefab(imported, prefab, { ...placement, x: 19, pickupX: 11 });
    const actors = twice.actors as Array<{ id: string; name: string }>;
    expect(actors[0]?.id).not.toBe(actors[1]?.id);
    expect(actors[0]?.name).not.toBe(actors[1]?.name);
    expect(() => importLockedDoorPrefab(imported, prefab, { ...placement, arrivalX: -1 })).toThrow();
    expect(() => importLockedDoorPrefab(imported, prefab, { ...placement, pickupX: 17 })).toThrow();
  });
});
