import type { GBAProjectData } from "./projectFile.js";
import {
  activeTileLayerMappingFromProject, composeSceneTilemap, ensureRoomSceneTileLayers,
  gbaVideoModeFromProjectData, sceneTileLayerAvailableForVideoMode, sceneTileLayerSupportsLayers,
  type SceneTileLayer, type SceneTileLayerMapping
} from "./sceneTileLayers.js";

type Room = Record<string, unknown>;
type Cells = Record<number, string>;
type Mapping = SceneTileLayerMapping;
const record = (v: unknown): v is Room => !!v && typeof v === "object" && !Array.isArray(v);
const child = (v: unknown): Room => record(v) ? v : {};

export function terrainRooms(data: GBAProjectData): Room[] {
  const list = Array.isArray(data.scenas) ? data.scenas : data.rooms;
  return Array.isArray(list) ? list.filter(record) : [];
}

export function activeTerrainRoom(data: GBAProjectData): Room | undefined {
  const current = child(data.scena);
  const rooms = terrainRooms(data);
  return rooms.find(room => current.id && room.id === current.id)
    ?? rooms.find(room => current.name && room.name === current.name) ?? rooms[0];
}

export function terrainBlockReason(data: GBAProjectData, room: Room, layer: Mapping): string {
  const type = String(room.sceneType ?? "topdown");
  const mode = gbaVideoModeFromProjectData(data);
  if (child(child(child(room.runtime).config).metatiles).enabled) return "Edite os metatiles autorais desta cena.";
  if (room.gbStudioUseBackgroundLayout === true) return "Crie uma cópia editável do fundo para pintar.";
  const editing = child(child(room.layerEditing)[layer]);
  if (editing.locked || editing.hidden) return "Desbloqueie e mostre a camada antes de pintar.";
  if (!sceneTileLayerSupportsLayers(type, mode) || !sceneTileLayerAvailableForVideoMode(layer, mode)) {
    return "Este modo de vídeo ou tipo de cena não permite pintar esta camada.";
  }
  if (type === "topdown" && layer !== "BG2" && layer !== "BG1") return "Selecione BG2 ou BG1 para exportar a pintura.";
  return "";
}

export function terrainMask(x: number, y: number, same: (x: number, y: number) => boolean): number {
  return Number(same(x,y-1)) | Number(same(x+1,y)) << 1 | Number(same(x,y+1)) << 2 | Number(same(x-1,y)) << 3;
}

// Coordinates in a small sample are independent from the scene's row stride.
export function terrainSampleCells(sample: readonly number[], width: number, height: number): number[] {
  return sample.filter(i => i >= 0 && i < 16 && i % 4 < width && Math.floor(i/4) < height)
    .map(i => Math.floor(i/4) * width + i % 4);
}

function cellsFor(room: Room, mapping: Mapping): Cells {
  return child(child(room.terrainCells)[mapping]) as Cells;
}

function writeCells(room: Room, mapping: Mapping, cells: Cells): void {
  room.terrainCells = { ...child(room.terrainCells), [mapping]: cells };
}

function updateTerrainTiles(room: Room, layer: SceneTileLayer, cells: Cells, touched: Iterable<number>): void {
  const width = Number(room.width), height = Number(room.height);
  const dirty = new Set<number>();
  for (const index of touched) {
    const x = index % width, y = Math.floor(index / width);
    for (let j = Math.max(0,y-1); j <= Math.min(height-1,y+1); j++) {
      for (let i = Math.max(0,x-1); i <= Math.min(width-1,x+1); i++) dirty.add(j * width + i);
    }
  }
  for (const index of dirty) {
    const id = cells[index];
    if (!id?.startsWith("four:")) continue;
    const matches = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && cells[y*width+x] === id;
    const mask = terrainMask(index % width, Math.floor(index / width), matches);
    layer.tilemap[index] = Number(id.slice(5)) + mask;
    layer.tileSourceAssetNames[index] = String(room.backgroundAssetName ?? "");
  }
}

function publishRooms(data: GBAProjectData, rooms: Room[]): void {
  const current = activeTerrainRoom(data);
  data.scenas = rooms;
  if (Array.isArray(data.rooms)) data.rooms = rooms;
  if (current && record(data.scena)) data.scena = structuredClone(current);
}

export function paintFourNeighbors(
  data: GBAProjectData, roomID: string, indexes: readonly number[], base: number
): GBAProjectData {
  const mapping = activeTileLayerMappingFromProject(data);
  const rooms = terrainRooms(data);
  const position = rooms.findIndex((room,i) => (room.id ?? `room-${i+1}`) === roomID);
  const index = position >= 0 ? position : rooms.findIndex(room => room.name === roomID);
  const source = rooms[index];
  if (!source || !Number.isSafeInteger(base) || base < 0 || terrainBlockReason(data,source,mapping)) return data;
  const selected = indexes.filter(i => Number.isInteger(i) && i >= 0 && i < Number(source.width)*Number(source.height));
  if (!selected.length) return data;
  const next = structuredClone(data);
  const list = terrainRooms(next);
  const room = list[index];
  const layers = ensureRoomSceneTileLayers(room,String(room.sceneType ?? "topdown"));
  const layer = layers.find(l => l.mapping === mapping);
  if (!layer) return data;
  const cells = cellsFor(room,mapping);
  for (const cell of selected) cells[cell] = `four:${base}`;
  writeCells(room,mapping,cells);
  updateTerrainTiles(room,layer,cells,selected);
  room.tilemap = composeSceneTilemap(layers,Number(room.width),Number(room.height));
  publishRooms(next,list);
  return next;
}

export function detachManualTiles(room: Room, before: SceneTileLayer[], after: SceneTileLayer[], mapping: Mapping, index: number): void {
  if (!room.terrainCells) return;
  const cells = cellsFor(room,mapping);
  const layer = after.find(l => l.mapping === mapping);
  const old = before.find(l => l.mapping === mapping);
  if (!layer || !old) return;
  const touched = Object.keys(cells).map(Number).filter(i => i === index || old.tilemap[i] !== layer.tilemap[i]);
  for (const i of touched) delete cells[i];
  updateTerrainTiles(room,layer,cells,touched);
}

export function resizeTerrains(room: Room, oldWidth: number): void {
  if (!record(room.terrainCells)) return;
  const width = Number(room.width), height = Number(room.height);
  const layers = ensureRoomSceneTileLayers(room,String(room.sceneType ?? "topdown"));
  for (const layer of layers) {
    const moved: Cells = {};
    for (const [key,id] of Object.entries(cellsFor(room,layer.mapping))) {
      const x = Number(key) % oldWidth, y = Math.floor(Number(key) / oldWidth);
      if (x < width && y < height) moved[y*width+x] = id;
    }
    writeCells(room,layer.mapping,moved);
    updateTerrainTiles(room,layer,moved,Object.keys(moved).map(Number));
  }
  room.tilemap = composeSceneTilemap(layers,width,height);
}
