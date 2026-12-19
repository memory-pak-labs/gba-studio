import { expect, it } from "vitest";
import { blobMask, blobMasks, createTerrain, terrainPieces, missingPieces } from "./terrainShapes.js";
import {
  terrainUsage,
  applyTerrainStroke,
  saveTerrain,
  terrainRooms,
  terrainIssue,
  copyTerrainRegion
} from "./terrainPaint.js";
import {
  setActiveTileLayerMappingInProject,
  createEditableTerrainCopy,
  applyRoomTileBrushInProject,
  updateRoomFieldsInProject
} from "./roomsWorkspace/core.js";
import { buildEngineExportProjectContract } from "../main/exportEngineProject.js";
import { createBlankProjectWithScene } from "../testFixtures/blankProject.js";

const grass = createTerrain("grass", "Grama", "map.png", 4, 5, "quarters");
const lake = { ...grass, id: "lake", name: "Lago", pieces: [...grass.pieces].reverse() };
function map(sceneType = "topdown") {
  const scene = (id: string) => ({
    id,
    name: id,
    sceneType,
    width: 68,
    height: 20,
    tilemapIndexBase: 1,
    backgroundAssetName: "map.png",
    tilemap: Array(1360).fill(0),
    eventBindings: { onInit: "go" },
    collisionTypes: ["solid", "slope_up_right"]
  });
  const scenas = [scene("cena_1"), scene("b")];
  const base = createBlankProjectWithScene({ name: "World" });
  return saveTerrain(
    saveTerrain(
      {
        ...base,
        scenas,
        scena: structuredClone(scenas[0]),
        assets: [
          ...(Array.isArray(base.assets) ? base.assets : []),
          {
            id: "map",
            name: "map.png",
            kind: "Tileset",
            metadata: { source: "Assets/tiles/map.png", width: 32, height: 40 }
          }
        ]
      },
      grass
    ),
    lake
  );
}
const tiles = (d: ReturnType<typeof map>, room = 0) => terrainRooms(d)[room].tilemap as number[];
const paint = (d: ReturnType<typeof map>, indexes: number[], id = "grass", erase = false) =>
  applyTerrainStroke(d, "cena_1", { id, tool: erase ? "eraser" : "brush", replace: false }, indexes);

it("reduz os 256 arredores a 47 formas, respeitando diagonais e cantos", () => {
  const masks = Array.from({ length: 256 }, (_, i) => blobMask(i));
  expect(new Set(masks).size).toBe(47);
  expect(blobMask(240)).toBe(0);
  expect(blobMasks).toEqual([...new Set(masks)].sort((a, b) => a - b));
  expect(terrainPieces(grass, 0)).toEqual([1, 2, 3, 4]);
  expect(terrainPieces(grass, 15)).toEqual([13, 14, 15, 16]);
  expect(terrainPieces(grass, 255)).toEqual([17, 18, 19, 20]);
  const full = createTerrain("b", "Água", "b.png", 16, 12, "full");
  expect(terrainPieces(full, 0)).toEqual([1, 2, 17, 18]);
  expect(new Set(blobMasks.flatMap((mask) => terrainPieces(full, mask))).size).toBe(188);
  expect(missingPieces({ ...grass, pieces: [...grass.pieces.slice(0, 19), 21] })).toEqual([19]);
  expect(missingPieces({ ...full, pieces: [16, ...full.pieces.slice(1)] })).toEqual([0]);
});

it("recompõe cruzando as colunas 31/32 e 63/64 em qualquer ordem e preserva eventos e colisões", () => {
  const start = map();
  const both = paint(start, [30, 32, 62, 64]);
  const separate = paint(paint(start, [33, 65]), [31, 63]);
  expect(tiles(both)).toEqual(tiles(separate));
  expect(tiles(both).slice(30, 34)).toEqual([1, 6, 5, 2]);
  expect(tiles(both).slice(62, 66)).toEqual([1, 6, 5, 2]);
  const output = buildEngineExportProjectContract(JSON.parse(JSON.stringify(both))).topdown_project!;
  expect(output.rooms[0].visual_tiles).toEqual(tiles(both));
  expect(terrainRooms(both)[0]).toMatchObject({
    eventBindings: { onInit: "go" },
    collisionTypes: ["solid", "slope_up_right"]
  });
  expect(tiles(both, 1).every((v) => !v)).toBe(true);
  expect(tiles(start).every((v) => !v)).toBe(true);
});

it("recalcula ao apagar, trocar, editar a definição, duplicar, redimensionar e retocar à mão", () => {
  const pair = paint(map(), [0, 2]);
  const single = paint(pair, [2], "grass", true);
  expect(tiles(single).slice(0, 4)).toEqual([1, 2, 0, 0]);
  expect(tiles(paint(pair, [2], "lake")).slice(0, 4)).toEqual([1, 2, 20, 19]);
  const b = applyTerrainStroke(pair, "b", { id: "grass", tool: "brush", replace: false }, [0]);
  const changed = saveTerrain(b, { ...grass, pieces: [20, ...grass.pieces.slice(1)] });
  expect([tiles(changed)[0], tiles(changed, 1)[0]]).toEqual([20, 20]);
  const local = saveTerrain(
    b,
    { ...grass, id: "copy", pieces: [19, ...grass.pieces.slice(1)] },
    { roomID: "b", previousID: "grass" }
  );
  expect([tiles(local)[0], tiles(local, 1)[0]]).toEqual([1, 19]);
  expect(tiles(pair)[0]).toBe(1);
  const manual = applyRoomTileBrushInProject(pair, "cena_1", { cellIndex: 1, tileID: 9, tool: "brush" });
  expect(tiles(paint(manual, [0, 4])).slice(0, 4)).toEqual([1, 9, 1, 6]);
  const resized = updateRoomFieldsInProject(paint(map(), [136, 138]), "cena_1", { width: 70 });
  expect(tiles(paint(resized, [144])).slice(140, 146)).toEqual([1, 6, 5, 6, 5, 2]);
});

it("exporta os blocos completos mesmo se o redimensionamento cortar a última coluna", () => {
  const resized = updateRoomFieldsInProject(paint(map(), [0, 64, 66]), "cena_1", { width: 67 });
  expect(terrainIssue(resized, terrainRooms(resized)[0], grass)).toMatch(/pares/);
  expect(tiles(resized).slice(64, 66)).toEqual([1, 2]);
  expect(buildEngineExportProjectContract(resized).topdown_project!.rooms[0].visual_tiles).toEqual(tiles(resized));
});

it.each(["topdown", "platformer"])("separa o terreno das colisões e das duas camadas em %s", (kind) => {
  const data = map(kind);
  const source = terrainRooms(data)[0];
  source.collisionTypes = [
    "solid",
    "down",
    "up",
    "left",
    "right",
    "water",
    "damage",
    "ladder",
    "slope_up_right",
    "slope_up_left",
    "free"
  ];
  const base = paint(data, [0, 2]);
  const overlay = setActiveTileLayerMappingInProject(base, "BG1");
  const painted = paint(overlay, [0], "lake");
  expect(tiles(painted).slice(0, 4)).toEqual([20, 19, 5, 2]);
  expect(terrainUsage(painted, "lake")).toHaveLength(1);
  const moved = copyTerrainRegion(painted, "cena_1", 0, 0, 6, true);
  expect(tiles(moved).slice(0, 8)).toEqual([1, 6, 5, 2, 0, 0, 20, 19]);
  const erased = paint(moved, [6], "lake", true);
  expect(tiles(erased)).toEqual(tiles(base));
  expect(tiles(overlay)).toEqual(tiles(base));
  expect(terrainRooms(erased)[0].collisionTypes).toEqual(source.collisionTypes);
  expect(terrainRooms(erased)[0].eventBindings).toEqual(source.eventBindings);

  // Re-open with stale visual caches and a different active layer. Both layers must be resolved from ownership.
  const saved = setActiveTileLayerMappingInProject(JSON.parse(JSON.stringify(moved)), "BG2");
  const room = terrainRooms(saved)[0];
  const layers = room.tileLayers as Array<{ mapping: string; tilemap: number[] }>;
  for (const l of layers) l.tilemap.fill(-1);
  const output = buildEngineExportProjectContract(saved);
  const exported = kind === "topdown" ? output.topdown_project!.rooms[0] : output.platformer_project!.rooms[0];
  expect(exported.visual_tiles.slice(0, 4)).toEqual([1, 6, 5, 2]);
  if (kind === "topdown") {
    expect(output.topdown_project!.rooms[0].foreground_tiles?.slice(0, 8)).toEqual([
      -1, -1, -1, -1, -1, -1, 20, 19
    ]);
  } else {
    const maps = output.platformer_project!.rooms[0].background_layers!;
    const fg = maps.find((l) => l.layer === "bg1")!;
    expect(fg.tiles.slice(0, 8)).toEqual([0, 0, 0, 0, 0, 0, 20, 19]);
    expect(fg.tilemap_layout).toBe("editor_tiles");
    expect(maps.find((l) => l.layer === "bg2")?.tiles).toEqual(exported.visual_tiles);
    expect(output.platformer_project!.rooms[0].hazards?.[0].area).toMatchObject({ x: 48, y: 0 });
  }
  expect(exported.collision_types!.slice(0, 11)).toEqual(source.collisionTypes);
  expect(exported.collision_flags.slice(0, 11)).toEqual([1, 2, 4, 16, 8, 32, 64, 128, 0, 0, 0]);
  expect(exported.collision_slopes!.slice(8, 10)).toEqual([2, 4]);
  expect(layers.every((l) => l.tilemap.every((i) => i === -1))).toBe(true);
});

it("respeita os bloqueios por camada, inclusive ao editar a biblioteca, e não converte índices antigos", () => {
  const base = paint(map("platformer"), [0]);
  const active = setActiveTileLayerMappingInProject(base, "BG1");
  terrainRooms(active)[0].layerEditing = { BG2: { locked: true } };
  const result = paint(active, [2]);
  expect(tiles(result).slice(0, 4)).toEqual([1, 2, 1, 2]);
  expect(saveTerrain(result, { ...grass, pieces: [17, ...grass.pieces.slice(1)] })).toBe(result);
  expect(paint(setActiveTileLayerMappingInProject(result, "BG0"), [6])).toEqual(
    setActiveTileLayerMappingInProject(result, "BG0")
  );
  terrainRooms(result)[0].layerEditing = { BG1: { hidden: true } };
  expect(paint(result, [4])).toBe(result);
  expect(copyTerrainRegion(result, "cena_1", 2, 2, 4, true)).toBe(result);
  const legacy = setActiveTileLayerMappingInProject(base, "BG1");
  delete terrainRooms(legacy)[0].tilemapIndexBase;
  expect(paint(legacy, [4])).toBe(legacy);
});

it("reassocia as duas camadas da cena, mantém os retoques e recompõe após redimensionar", () => {
  const both = paint(setActiveTileLayerMappingInProject(paint(map("platformer"), [0]), "BG1"), [2, 4]);
  const local = saveTerrain(both, { ...lake, id: "custom" }, { roomID: "cena_1", previousID: "grass" });
  expect(terrainUsage(local, "grass")).toHaveLength(0);
  expect(tiles(local).slice(0, 6)).toEqual([20, 19, 20, 15, 16, 19]);
  const manual = applyRoomTileBrushInProject(local, "cena_1", { cellIndex: 3, tileID: 9, tool: "brush" });
  const resized = updateRoomFieldsInProject(manual, "cena_1", { width: 70 });
  expect(tiles(paint(resized, [2, 6])).slice(0, 8)).toEqual([20, 19, 20, 9, 20, 19, 1, 2]);
});

it("move ou copia uma seleção mista sem transformar retoques em terreno", () => {
  const manual = applyRoomTileBrushInProject(paint(map(), [0]), "cena_1", {
    cellIndex: 2,
    tileID: 7,
    tool: "brush"
  });
  const copy = copyTerrainRegion(manual, "cena_1", 0, 2, 6, false);
  expect(tiles(paint(copy, [4])).slice(6, 10)).toEqual([5, 2, 7, 0]);
  const move = copyTerrainRegion(copy, "cena_1", 6, 8, 14, true);
  expect(tiles(move).slice(6, 10)).toEqual([0, 0, 0, 0]);
  expect(tiles(move).slice(14, 18)).toEqual([1, 2, 7, 0]);
});

it("converte o fundo somente em uma cópia explícita e mantém a cena inicial", () => {
  const original = map();
  terrainRooms(original)[0].gbStudioUseBackgroundLayout = true;
  const copy = createEditableTerrainCopy(original, "cena_1", 68, 20);
  expect(terrainRooms(copy)).toHaveLength(3);
  expect(terrainRooms(copy)[0].gbStudioUseBackgroundLayout).toBe(true);
  expect(terrainRooms(copy)[2].gbStudioUseBackgroundLayout).toBe(false);
  expect(copy.scena).toMatchObject({ id: terrainRooms(copy)[2].id });
  expect(tiles(copy, 2).slice(67, 70)).toEqual([68, 69, 70]);
  expect(copy.settings).toEqual(original.settings);
});

it("recusa peças inválidas, camadas bloqueadas e fundos que ignorariam os tiles", () => {
  const start = map();
  for (const fields of [
    { layerEditing: { BG2: { locked: true } } },
    { gbStudioUseBackgroundLayout: true },
    { runtime: { config: { metatiles: { enabled: true } } } },
    { sceneType: "racing" },
    { backgroundAssetName: "other.png" }
  ]) {
    const data = structuredClone(start);
    const room = terrainRooms(data)[0];
    Object.assign(room, fields);
    expect(terrainIssue(data, room, grass)).toBeTruthy();
    expect(paint(data, [0])).toBe(data);
  }
  expect(terrainIssue(start, terrainRooms(start)[0], { ...grass, pieces: [] })).toMatch(/Grama.*map.png/);
});
