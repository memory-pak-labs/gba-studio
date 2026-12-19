import { expect, it } from "vitest";
import { applyAutotileTerrainInProject } from "./advancedTools.js";
import { applyRoomTileBrushInProject } from "./roomsWorkspace/core.js";
import { buildEngineExportProjectContract } from "../main/exportEngineProject.js";

import { createBlankProjectWithScene } from "../testFixtures/blankProject.js";

function project() {
  const room = (id: string) => ({
    id,
    name: id,
    sceneType: "topdown",
    width: 34,
    height: 20,
    tilemap: Array(680).fill(0),
    collisionTypes: ["solid"],
    eventBindings: { onInit: "intro" },
    tileLayers: ["BG2", "BG1"].map((mapping) => ({ mapping, tilemap: Array(680).fill(-1) }))
  });
  const scenas = [room("cena_1"), room("second")];
  return {
    ...createBlankProjectWithScene({ name: "Mapa" }),
    scenas,
    rooms: structuredClone(scenas),
    scena: structuredClone(scenas[1]),
    editorState: { activeTileLayerMapping: "BG2" }
  };
}

it("aplica traços separados na cena escolhida e no BG2 que a ROM recebe", () => {
  const data = project();
  const first = applyAutotileTerrainInProject(data, "second", [34], 32);
  const next = applyAutotileTerrainInProject(first, "second", [35], 32);
  const output = buildEngineExportProjectContract(next).topdown_project!;
  expect(output.rooms[1].visual_tiles.slice(34, 36)).toEqual([34, 40]);
  expect(output.rooms[0].visual_tiles.slice(34, 36)).toEqual([0, 0]);
  expect(next.scena).toMatchObject({ tilemap: (next.scenas as typeof data.scenas)[1].tilemap });
  expect(next.rooms).toEqual(next.scenas);
  expect(data.scenas[1].tileLayers[0].tilemap[34]).toBe(-1);
});

it("respeita a camada ativa, a borda e o retoque manual", () => {
  const data = project();
  data.editorState.activeTileLayerMapping = "BG1";
  const first = applyAutotileTerrainInProject(data, "second", [33, 34, 35], 32);
  const painted = buildEngineExportProjectContract(first).topdown_project!.rooms[1];
  expect(painted.foreground_tiles?.slice(33, 36)).toEqual([32, 34, 40]);
  const manual = applyRoomTileBrushInProject(first, "second", { cellIndex: 34, tool: "brush", tileID: 6 });
  const next = applyAutotileTerrainInProject(manual, "second", [36], 32);
  const output = buildEngineExportProjectContract(next).topdown_project!.rooms[1];
  expect(output.foreground_tiles?.slice(33, 37)).toEqual([32, 6, 34, 40]);
  expect(output.visual_tiles.slice(33, 37)).toEqual([0, 0, 0, 0]);
});
