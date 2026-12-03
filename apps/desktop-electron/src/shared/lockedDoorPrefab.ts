import { createAuthoredDialogue } from "./dialogueAuthoring.js";
import type { GBAProjectData } from "./projectFile.js";
import { createProjectPrefabFromEntity, updateProjectPrefab, type ProjectPrefabPlacement } from "./projectPrefabs.js";
import { createActorInProject, createTriggerInProject, updateRoomEntityInProject } from "./roomsWorkspace.js";
import { sceneChangeCommand } from "./sceneChangeCommand.js";
import { normalizeSceneTypeId } from "./sceneTypes.js";

export interface LockedDoorPrefab {
  kind: "gbastudio.prefab";
  version: 1;
  type: "locked-door";
  name: string;
  keyName: string;
  lockedText: string;
}

export const lockedDoorPrefabExample: LockedDoorPrefab = {
  kind: "gbastudio.prefab",
  version: 1,
  type: "locked-door",
  name: "Porta com chave",
  keyName: "Chave",
  lockedText: "Preciso de uma chave para abrir a porta."
};

export const lockedDoorPrefabFileLimit = 8192;

export function parseLockedDoorPrefab(contents: string): LockedDoorPrefab {
  if (contents.length > lockedDoorPrefabFileLimit) throw new Error("O arquivo do prefab é grande demais.");
  let fields: Record<string, unknown>;
  try {
    const value = JSON.parse(contents);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    fields = value;
  } catch {
    throw new Error("Arquivo JSON de prefab inválido.");
  }
  if (fields.kind !== "gbastudio.prefab" || fields.version !== 1 || fields.type !== "locked-door" ||
      Object.keys(fields).some(key => !Object.hasOwn(lockedDoorPrefabExample, key))) {
    throw new Error("Selecione um prefab de porta com chave na versão 1.");
  }
  const readText = (key: "name" | "keyName" | "lockedText", max: number) => {
    const value = typeof fields[key] === "string" ? fields[key].trim() : "";
    if (!value || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ||
        (key !== "lockedText" && /[\r\n\t]/.test(value))) {
      throw new Error("O prefab precisa de nome, nome da chave e texto da porta trancada válidos.");
    }
    return value;
  };
  return {
    kind: "gbastudio.prefab", version: 1, type: "locked-door",
    name: readText("name", 64), keyName: readText("keyName", 64), lockedText: readText("lockedText", 220)
  };
}

export interface LockedDoorPlacement extends ProjectPrefabPlacement {
  destinationRoomID: string;
  arrivalX: number;
  arrivalY: number;
  pickupX: number;
  pickupY: number;
  spriteSheet?: string;
}

const records = (value: unknown): Record<string, unknown>[] => Array.isArray(value)
  ? value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object")
  : [];

function insideRoom(room: Record<string, unknown>, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < Number(room.width) && y < Number(room.height);
}

/** Bind portable behavior to local scenes and create only normal actors, triggers and native events. */
export function importLockedDoorPrefab(data: GBAProjectData, prefab: LockedDoorPrefab, placement: LockedDoorPlacement): GBAProjectData {
  const rooms = records(data.rooms ?? data.scenas);
  const source = rooms.find(room => room.id === placement.roomID);
  const destination = rooms.find(room => room.id === placement.destinationRoomID);
  if (!source || !destination || source === destination ||
      [source, destination].some(room => normalizeSceneTypeId(String(room.sceneType ?? room.type ?? "topdown")) !== "topdown") ||
      typeof destination.name !== "string" || !destination.name.trim()) {
    throw new Error("Escolha duas cenas de Aventura diferentes para a porta.");
  }
  if (!insideRoom(source, placement.x, placement.y) || !insideRoom(source, placement.pickupX, placement.pickupY) ||
      !insideRoom(destination, placement.arrivalX, placement.arrivalY)) {
    throw new Error("A porta, a chave e a chegada precisam estar dentro de suas cenas.");
  }
  if (placement.x === placement.pickupX && placement.y === placement.pickupY) {
    throw new Error("Coloque a chave em um tile diferente da porta.");
  }

  const stem = `locked_door_${crypto.randomUUID().replaceAll("-", "")}`;
  const interact = `${stem}_interact`;
  const pickup = `${stem}_pickup`;
  const key = `${stem}_key`;
  const acquired = `${stem}_picked`;
  const locked = `${stem}_locked`;
  const actorNames = new Set(records(data.actors).map(actor => String(actor.name ?? "").toLowerCase()));
  let name = prefab.name;
  for (let suffix = 2; actorNames.has(name.toLowerCase()); suffix++) name = `${prefab.name} ${suffix}`;
  let next = createActorInProject(data, { roomID: placement.roomID, x: placement.x, y: placement.y, id: stem, name, spriteSheet: placement.spriteSheet ?? "" });
  next = updateRoomEntityInProject(next, "actor", stem, { eventBindings: { onInteract: interact } });
  next = createTriggerInProject(next, {
    roomID: placement.roomID, x: placement.pickupX, y: placement.pickupY,
    width: 1, height: 1, id: pickup, name: prefab.keyName, eventName: pickup
  });
  next = createAuthoredDialogue(next, { key: locked, text: prefab.lockedText });
  const event = (id: string, commands: string[]) => ({
    id, name: id, category: "Pré-fabricados",
    steps: commands.map((command, index) => ({ id: `${id}-${index}`, command, isEnabled: true }))
  });
  next = { ...next, events: [
    ...records(next.events),
    event(interact, [
      `has_item ${key} 1`,
      sceneChangeCommand(["change_scene", destination.name, String(placement.arrivalX), String(placement.arrivalY), "down"]),
      "else",
      `show_dialogue ${locked}`,
      "condition_end"
    ]),
    event(pickup, [
      `if_flag ${acquired} false`,
      `add_item ${key} 1`,
      `set_flag ${acquired} true`,
      "condition_end"
    ])
  ] };
  const created = createProjectPrefabFromEntity(next, "actor", stem, name);
  if (!created.prefabID) throw new Error("Não foi possível criar o prefab da porta.");
  return updateProjectPrefab(created.data, "actor", created.prefabID, { portableLockedDoor: { ...prefab } });
}
