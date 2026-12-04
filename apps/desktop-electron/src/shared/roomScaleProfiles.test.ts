import { describe, expect, it } from "vitest";
import { createBlankProjectData } from "./newProject.js";
import { parseGBAProjectFile, serializeGBAProjectFile, type GBAProjectData } from "./projectFile.js";
import {
  findSpriteAlphaBounds,
  normalizeRoomScaleProfile,
  roomScalePreviewDimensions,
  ROOM_SCALE_PROFILES,
  scaleProfilesForSceneType
} from "./roomScaleProfiles.js";
import {
  createRoomInProject,
  roomScaleProfile,
  setActiveRoomInProject,
  updateRoomFieldsInProject,
  removeRoomFromProject,
  updateRoomScaleProfileInProject
} from "./roomsWorkspace.js";

const project = (): GBAProjectData => ({
  ...createBlankProjectData({ name: "Escala" }),
  scenas: [
    { id: "porto", name: "porto", sceneType: "topdown", cameraZoom: 100, width: 30, height: 20 },
    { id: "ilha", name: "ilha", sceneType: "top-down", width: 30, height: 20 },
    { id: "plataforma", name: "plataforma", sceneType: "Plataforma", width: 30, height: 20 },
    { id: "menu", name: "menu", sceneType: "menu", width: 30, height: 20 }
  ]
});

describe("perfis de escala por tipo de cena", () => {
  it("mantém as metas em pixels nativos e valida IDs salvos", () => {
    expect(ROOM_SCALE_PROFILES.map(({ height }) => height)).toEqual([20, 32, 48]);
    expect(scaleProfilesForSceneType("platformer").map(({ height }) => height)).toEqual([24, 32, 40]);
    expect(scaleProfilesForSceneType("menu")).toEqual([]);
    expect(normalizeRoomScaleProfile("wide")).toBe("wide");
    expect(normalizeRoomScaleProfile("toString")).toBeNull();
  });

  it("salva os perfis por cena e mantém a geometria e a câmera intactas", () => {
    const data = project();
    const next = updateRoomScaleProfileInProject(data, "porto", "close");
    expect(next.editorState).toMatchObject({ sceneScaleProfiles: { porto: "close" } });
    expect({ ...next, editorState: data.editorState }).toEqual({ ...data, editorState: data.editorState });
    const parsedProject = parseGBAProjectFile(JSON.stringify(next));
    const parsed = parseGBAProjectFile(serializeGBAProjectFile(parsedProject)).data;
    expect(roomScaleProfile(parsed, "porto")).toBe("close");
    expect(roomScaleProfile(parsed, "ilha")).toBeNull();
    expect(roomScaleProfile(updateRoomScaleProfileInProject(parsed, "ilha", "wide"), "ilha")).toBe("wide");
    expect(updateRoomScaleProfileInProject(next, "porto", "close")).toBe(next);
    const platformer = updateRoomScaleProfileInProject(next, "plataforma", "wide");
    expect(roomScaleProfile(parseGBAProjectFile(JSON.stringify(platformer)).data, "plataforma")).toBe("wide");
    expect(roomScaleProfile(platformer, "porto")).toBe("close");
    expect(platformer.scenas).toEqual((next.scenas as Record<string, unknown>[]).map(room =>
      room.id === "plataforma" ? { ...room, scaleProfileId: "wide" } : room
    ));
    expect(updateRoomScaleProfileInProject(platformer, "menu", "wide")).toBe(platformer);
    expect(roomScaleProfile(removeRoomFromProject(next, "porto"), "porto")).toBeNull();
  });

  it("mantém a referência na cena e exige outra ao trocar o tipo de jogo", () => {
    const data = createRoomInProject(project(), {
      id: "arena", name: "Arena", sceneType: "luta", width: 30, height: 20, scaleProfileId: "close"
    });
    const active = setActiveRoomInProject(data, "arena");
    const selection = updateRoomScaleProfileInProject(active, "arena", "adventure");
    expect(selection.scena).toMatchObject({ scaleProfileId: "adventure", cameraZoom: 100 });
    const changed = updateRoomFieldsInProject(selection, "arena", { sceneType: "battleRpg" });
    expect(roomScaleProfile(changed, "arena")).toBeNull();
    expect(changed.scena).not.toHaveProperty("scaleProfileId");
  });

  it("mede os pixels visíveis e conserva a proporção do sprite na referência", () => {
    const pixels = new Uint8ClampedArray(8 * 8 * 4);
    for (let y = 1; y < 7; y++) {
      for (let x = 2; x < 6; x++) pixels[(y * 8 + x) * 4 + 3] = 255;
    }
    expect(findSpriteAlphaBounds(pixels, 8, 8)).toEqual({ x: 2, y: 1, width: 4, height: 6 });
    expect(findSpriteAlphaBounds(new Uint8ClampedArray(8 * 8 * 4), 8, 8)).toBeNull();
    expect(roomScalePreviewDimensions(32, 48)).toEqual({ width: 32, height: 48 });
    expect(roomScalePreviewDimensions(32, 48, 20)).toEqual({ width: 13, height: 20 });
  });
});
