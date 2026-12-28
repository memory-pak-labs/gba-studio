import { missingPieces, neighborMask, terrainPieces, type Terrain, type TerrainBrush } from "./terrainShapes.js";
import type { GBAProjectData } from "./projectFile.js";
import {
  activeTileLayerMappingFromProject,
  composeSceneTilemap,
  ensureRoomSceneTileLayers,
  gbaVideoModeFromProjectData,
  sceneTileLayerAvailableForVideoMode,
  sceneTileLayerSupportsLayers,
  type SceneTileLayer,
  type SceneTileLayerMapping
} from "./sceneTileLayers.js";

type Room = Record<string, unknown>;
type Cells = Record<number, string>;
type Mapping = SceneTileLayerMapping;
const record = (v: unknown): v is Room => !!v && typeof v === "object" && !Array.isArray(v);
const child = (v: unknown): Room => (record(v) ? v : {});

export function terrainRooms(data: GBAProjectData): Room[] {
  const list = Array.isArray(data.scenas) ? data.scenas : data.rooms;
  return Array.isArray(list) ? list.filter(record) : [];
}

export function activeTerrainRoom(data: GBAProjectData): Room | undefined {
  const current = child(data.scena);
  const rooms = terrainRooms(data);
  return (
    rooms.find((room) => current.id && room.id === current.id) ??
    rooms.find((room) => current.name && room.name === current.name) ??
    rooms[0]
  );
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
  if (type === "topdown" && layer !== "BG2" && layer !== "BG1")
    return "Selecione BG2 ou BG1 para exportar a pintura.";
  return "";
}

export function terrainMask(x: number, y: number, same: (x: number, y: number) => boolean): number {
  return (
    Number(same(x, y - 1)) |
    (Number(same(x + 1, y)) << 1) |
    (Number(same(x, y + 1)) << 2) |
    (Number(same(x - 1, y)) << 3)
  );
}

// Coordinates in a small sample are independent from the scene's row stride.
export function terrainSampleCells(sample: readonly number[], width: number, height: number): number[] {
  return sample
    .filter((i) => i >= 0 && i < 16 && i % 4 < width && Math.floor(i / 4) < height)
    .map((i) => Math.floor(i / 4) * width + (i % 4));
}

function cellsFor(room: Room, mapping: Mapping): Cells {
  const raw = child(child(room.terrainCells)[mapping]);
  const cells: Cells = {};
  const length = Number(room.width) * Number(room.height);
  for (const [key, id] of Object.entries(raw)) {
    const index = Number(key);
    if (typeof id === "string" && id && Number.isSafeInteger(index) && index >= 0 && index < length)
      cells[index] = id;
  }
  return cells;
}

function writeCells(room: Room, mapping: Mapping, cells: Cells): void {
  room.terrainCells = { ...child(room.terrainCells), [mapping]: cells };
}

export function terrainLibrary(data: GBAProjectData): Terrain[] {
  const raw = child(data.advancedTools).autotileSets;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (t): t is Terrain =>
      record(t) &&
      t.topology === "blob47" &&
      typeof t.id === "string" &&
      typeof t.source === "string" &&
      typeof t.name === "string" &&
      (t.layout === "quarters" || t.layout === "full") &&
      Number.isSafeInteger(t.columns) &&
      Number.isSafeInteger(t.rows) &&
      Number(t.rows) > 0 &&
      Number(t.columns) > 0 &&
      Array.isArray(t.pieces)
  );
}

const terrainMappings = ["BG2", "BG1"] as const;
export function supportsTerrainScene(sceneType: unknown) {
  return sceneType === "topdown" || sceneType === "platformer";
}

export function terrainUsage(data: GBAProjectData, id: string): Room[] {
  return terrainRooms(data).filter((room) =>
    terrainMappings.some((mapping) => Object.values(cellsFor(room, mapping)).includes(id))
  );
}

function layerOf(room: Room, mapping: Mapping) {
  return Array.isArray(room.tileLayers)
    ? (room.tileLayers.find((l) => l?.mapping === mapping) as SceneTileLayer | undefined)
    : undefined;
}

function terrainLayerIssue(data: GBAProjectData, room: Room, mapping: Mapping, action: "paint" | "export") {
  if (!supportsTerrainScene(room.sceneType) || gbaVideoModeFromProjectData(data) !== 0)
    return "Use uma cena de Aventura ou Plataforma no modo 0.";
  if (mapping !== "BG2" && mapping !== "BG1") return "Selecione BG2 ou BG1 para pintar terrenos.";
  if (action === "paint" && (Number(room.width) % 2 || Number(room.height) % 2))
    return "Use largura e altura pares para blocos de 16 × 16.";
  const blocked = terrainBlockReason(data, action === "export" ? { ...room, layerEditing: {} } : room, mapping);
  if (blocked) return blocked;
  const layer = layerOf(room, mapping);
  if (layer?.tileSourceAssetNames?.some((name) => name && name !== room.backgroundAssetName))
    return "Use uma só imagem na camada " + mapping + ".";
  // tilemapIndexBase belongs to the room. Switching it for BG1 would reinterpret a legacy BG2.
  if (
    room.tilemapIndexBase !== 1 &&
    ((Array.isArray(room.tilemap) && room.tilemap.some((v) => v > 0)) ||
      (Array.isArray(room.tileLayers) &&
        room.tileLayers.some((l) => Array.isArray(l?.tilemap) && l.tilemap.some((v: number) => v > 0))))
  )
    return "Este mapa usa índices antigos. Crie uma cena com tiles editáveis.";
  return "";
}

export function terrainIssue(
  data: GBAProjectData,
  room: Room,
  t: Terrain,
  mapping: Mapping = activeTileLayerMappingFromProject(data),
  action: "paint" | "export" = "paint"
): string {
  const blocked = terrainLayerIssue(data, room, mapping, action);
  if (blocked) return blocked;
  if (room.backgroundAssetName !== t.source) return "Selecione o tileset " + t.source + " para este terreno.";
  const asset = Array.isArray(data.assets) ? data.assets.find((a) => a?.name === t.source) : null;
  const metadata = child(asset?.metadata);
  if ([asset?.kind, metadata.kind].some((k) => k === "paged_bg" || k === "affine_bg"))
    return "Use um tileset regular, sem paginação ou transformação afim.";
  if (
    (metadata.tileWidth ?? 8) !== 8 ||
    (metadata.tileHeight ?? 8) !== 8 ||
    metadata.tileOffsetX ||
    metadata.tileOffsetY ||
    (metadata.width && metadata.width !== t.columns * 8) ||
    (metadata.height && metadata.height !== t.rows * 8)
  ) {
    return "Confira as dimensões e a grade de 8 × 8 do tileset " + t.source + ".";
  }
  const missing = missingPieces(t);
  return missing.length ? `${t.name} · ${t.source} · falta a peça ${missing[0] + 1}.` : "";
}

function anchor(i: number, width: number) {
  return i - ((i % width) % 2) - (Math.floor(i / width) % 2) * width;
}

function block(i: number, w: number) {
  return [i, i + 1, i + w, i + w + 1];
}

function release(cells: Cells, index: number, width: number) {
  if (!cells[index]) return;
  if (cells[index].startsWith("four:")) delete cells[index];
  else for (const pos of block(anchor(index, width), width)) delete cells[pos];
}

function resolveTiles(
  data: GBAProjectData,
  room: Room,
  cells: Cells,
  touched: Iterable<number>
): Map<number, number> {
  const width = Number(room.width),
    height = Number(room.height);
  const dirty = new Set<number>();
  const definitions = new Map(terrainLibrary(data).map((t) => [t.id, t]));
  for (const index of touched) {
    const x = index % width,
      y = Math.floor(index / width);
    for (let j = Math.max(0, y - 2); j <= Math.min(height - 1, y + 2); j++) {
      for (let i = Math.max(0, x - 2); i <= Math.min(width - 1, x + 2); i++) {
        const pos = j * width + i;
        if (cells[pos]) dirty.add(cells[pos].startsWith("four:") ? pos : anchor(pos, width));
      }
    }
  }
  const tiles = new Map<number, number>();
  for (const index of dirty) {
    const id = cells[index];
    const same = (x: number, y: number) =>
      x >= 0 && x < width && y >= 0 && y < height && cells[y * width + x] === id;
    const x = index % width,
      y = Math.floor(index / width);
    if (id?.startsWith("four:")) {
      tiles.set(index, Number(id.slice(5)) + terrainMask(x, y, same));
      continue;
    }
    const t = definitions.get(id);
    if (!t || x + 1 >= width || y + 1 >= height) continue;
    const pieces = terrainPieces(
      t,
      neighborMask(x / 2, y / 2, (i, j) => same(i * 2, j * 2))
    );
    block(index, width).forEach((pos, n) => tiles.set(pos, pieces[n]));
  }
  return tiles;
}

function writeTiles(room: Room, layer: SceneTileLayer, tiles: Map<number, number>) {
  if (layer.tileSourceAssetNames.length !== layer.tilemap.length) {
    layer.tileSourceAssetNames = layer.tilemap.map((_, i) => layer.tileSourceAssetNames[i] ?? "");
  }
  for (const [index, tile] of tiles) {
    layer.tilemap[index] = tile;
    layer.tileSourceAssetNames[index] = tile < 0 ? "" : String(room.backgroundAssetName ?? "");
  }
}

function updateTerrainTiles(
  data: GBAProjectData,
  room: Room,
  layer: SceneTileLayer,
  cells: Cells,
  touched: Iterable<number>
) {
  writeTiles(room, layer, resolveTiles(data, room, cells, touched));
}

function rebuildTerrainLayers(data: GBAProjectData, room: Room, mappings: Mapping[]) {
  const layers = ensureRoomSceneTileLayers(room, String(room.sceneType));
  for (const layer of layers) {
    if (!mappings.includes(layer.mapping)) continue;
    const cells = cellsFor(room, layer.mapping);
    updateTerrainTiles(data, room, layer, cells, Object.keys(cells).map(Number));
  }
  room.tilemap = composeSceneTilemap(layers, Number(room.width), Number(room.height));
}

export class TerrainExportError extends Error {}

export function resolveTerrainExport(data: GBAProjectData, room: Room): Room {
  if (!room.terrainCells) return room;
  const mappings: Mapping[] = [];
  for (const mapping of terrainMappings) {
    const used = new Set(Object.values(cellsFor(room, mapping)).filter((id) => !id.startsWith("four:")));
    if (!used.size) continue;
    for (const id of used) {
      const t = terrainLibrary(data).find((t) => t.id === id);
      if (!t) throw new TerrainExportError(
        `${room.name} · ${mapping} · terreno ausente (${id}). Restaure o terreno ou repinte a área com um terreno disponível.`
      );
      const issue = terrainIssue(data, room, t, mapping, "export");
      if (issue) throw new TerrainExportError(room.name + " · " + mapping + " · " + issue);
    }
    mappings.push(mapping);
  }
  if (!mappings.length) return room;
  const exported = { ...room };
  rebuildTerrainLayers(data, exported, mappings);
  return exported;
}

export function saveTerrain(
  data: GBAProjectData,
  t: Terrain,
  replaceInRoom?: { roomID: string; previousID: string }
): GBAProjectData {
  if (!t.name.trim() || !t.source || !t.id || t.id.startsWith("four:")) return data;
  const next = structuredClone(data);
  const tools = child(next.advancedTools);
  const entries = Array.isArray(tools.autotileSets) ? tools.autotileSets : [];
  tools.autotileSets = [...entries.filter((item) => item?.id !== t.id), structuredClone(t)];
  next.advancedTools = tools;
  const rooms = terrainRooms(next);
  for (const [i, room] of rooms.entries()) {
    const local = replaceInRoom && (room.id ?? `room-${i + 1}`) === replaceInRoom.roomID;
    const changed: Mapping[] = [];
    for (const mapping of terrainMappings) {
      const cells = cellsFor(room, mapping);
      const previous = local ? replaceInRoom.previousID : t.id;
      if (!Object.values(cells).includes(previous)) continue;
      if (terrainIssue(next, room, t, mapping)) return data;
      if (local) {
        for (const key of Object.keys(cells).map(Number)) if (cells[key] === previous) cells[key] = t.id;
        writeCells(room, mapping, cells);
      }
      changed.push(mapping);
    }
    if (changed.length) rebuildTerrainLayers(next, room, changed);
  }
  publishRooms(next, rooms);
  return next;
}

// The preview and the committed stroke use the same sparse patch. Coordinates
// are global, so neither screen blocks nor viewport edges split a connection.
export function terrainPatch(data: GBAProjectData, room: Room, brush: TerrainBrush, indexes: Iterable<number>) {
  const width = Number(room.width),
    height = Number(room.height);
  const mapping = activeTileLayerMappingFromProject(data);
  const cells = cellsFor(room, mapping);
  const base =
    layerOf(room, mapping)?.tilemap ?? (mapping === "BG2" ? (room.tilemap as number[] | undefined) : undefined);
  const tiles = new Map<number, number>();
  const touched = new Set<number>();
  for (const i of indexes) {
    if (!Number.isInteger(i) || i < 0 || i >= width * height) continue;
    const origin = anchor(i, width);
    if (touched.has(origin)) continue;
    const positions = block(origin, width);
    if (brush.tool === "eraser") {
      if (!cells[origin] || cells[origin].startsWith("four:")) continue;
      for (const pos of positions) {
        delete cells[pos];
        tiles.set(pos, -1);
      }
    } else {
      if (!brush.replace && positions.some((pos) => !cells[pos] && (base?.[pos] ?? 0) > 0)) continue;
      for (const pos of positions) cells[pos] = brush.id;
    }
    touched.add(origin);
  }
  for (const [i, tile] of resolveTiles(data, room, cells, touched)) tiles.set(i, tile);
  return { cells, tiles };
}

function applyPatch(data: GBAProjectData, source: Room, cells: Cells, tiles: Map<number, number>): GBAProjectData {
  if (!tiles.size) return data;
  const next = structuredClone(data);
  const rooms = terrainRooms(next);
  const room = rooms[terrainRooms(data).indexOf(source)];
  const mapping = activeTileLayerMappingFromProject(data);
  const layers = ensureRoomSceneTileLayers(room, String(room.sceneType));
  writeCells(room, mapping, cells);
  writeTiles(
    room,
    layers.find((l) => l.mapping === mapping)!,
    tiles
  );
  room.tilemap = composeSceneTilemap(layers, Number(room.width), Number(room.height));
  room.tilemapIndexBase = 1;
  publishRooms(next, rooms);
  return next;
}

export function applyTerrainStroke(
  data: GBAProjectData,
  roomID: string,
  brush: TerrainBrush,
  indexes: Iterable<number>
): GBAProjectData {
  const room = terrainRooms(data).find((r, i) => (r.id ?? `room-${i + 1}`) === roomID);
  const t = terrainLibrary(data).find((t) => t.id === brush.id);
  if (!room || !t || terrainIssue(data, room, t)) return data;
  const { cells, tiles } = terrainPatch(data, room, brush, indexes);
  return applyPatch(data, room, cells, tiles);
}

// Terrain uses 2 × 2 visual cells even when the scene edits collisions one 8 × 8 tile at a time.
export function terrainRectangle(width: number, start: number, end: number) {
  const a = anchor(start, width);
  const b = anchor(end, width);
  const x = Math.min(a % width, b % width);
  const y = Math.floor(Math.min(a, b) / width);
  const columns = Math.abs((a % width) - (b % width)) + 2;
  const rows = Math.abs(Math.floor(a / width) - Math.floor(b / width)) + 2;
  const indexes = Array.from(
    { length: rows * columns },
    (_, i) => (y + Math.floor(i / columns)) * width + x + (i % columns)
  );
  return { columns, rows, indexes };
}

export function copyTerrainRegion(
  data: GBAProjectData,
  roomID: string,
  start: number,
  end: number,
  dest: number,
  move: boolean
): GBAProjectData {
  const room = terrainRooms(data).find((r, i) => (r.id ?? `room-${i + 1}`) === roomID);
  const mapping = activeTileLayerMappingFromProject(data);
  if (!room || terrainLayerIssue(data, room, mapping, "paint")) return data;
  const w = Number(room.width),
    h = Number(room.height);
  if (w % 2 || h % 2 || ![start, end, dest].every((i) => Number.isInteger(i) && i >= 0 && i < w * h)) return data;
  const target = anchor(dest, w);
  const { columns, rows, indexes } = terrainRectangle(w, start, end);
  if ((target % w) + columns > w || Math.floor(target / w) + rows > h) return data;
  const original = cellsFor(room, mapping),
    cells = { ...original };
  const base = layerOf(room, mapping)?.tilemap;
  if (!base) return data;
  const tiles = new Map<number, number>();
  if (move)
    for (const from of indexes) {
      delete cells[from];
      tiles.set(from, -1);
    }
  for (const from of indexes) {
    const to = target + from - indexes[0];
    if (original[from]) cells[to] = original[from];
    else delete cells[to];
    tiles.set(to, base[from]);
  }
  for (const [i, tile] of resolveTiles(data, room, cells, tiles.keys())) tiles.set(i, tile);
  return applyPatch(data, room, cells, tiles);
}

function publishRooms(data: GBAProjectData, rooms: Room[]): void {
  const current = activeTerrainRoom(data);
  data.scenas = rooms;
  if (Array.isArray(data.rooms)) data.rooms = rooms;
  if (current && record(data.scena)) data.scena = structuredClone(current);
}

export function paintFourNeighbors(
  data: GBAProjectData,
  roomID: string,
  indexes: readonly number[],
  base: number
): GBAProjectData {
  const mapping = activeTileLayerMappingFromProject(data);
  const rooms = terrainRooms(data);
  const position = rooms.findIndex((room, i) => (room.id ?? `room-${i + 1}`) === roomID);
  const index = position >= 0 ? position : rooms.findIndex((room) => room.name === roomID);
  const source = rooms[index];
  if (!source || !Number.isSafeInteger(base) || base < 0 || terrainBlockReason(data, source, mapping)) return data;
  const selected = indexes.filter(
    (i) => Number.isInteger(i) && i >= 0 && i < Number(source.width) * Number(source.height)
  );
  if (!selected.length) return data;
  const next = structuredClone(data);
  const list = terrainRooms(next);
  const room = list[index];
  const layers = ensureRoomSceneTileLayers(room, String(room.sceneType ?? "topdown"));
  const layer = layers.find((l) => l.mapping === mapping);
  if (!layer) return data;
  const cells = cellsFor(room, mapping);
  for (const cell of selected) {
    release(cells, cell, Number(room.width));
    cells[cell] = `four:${base}`;
  }
  writeCells(room, mapping, cells);
  updateTerrainTiles(next, room, layer, cells, selected);
  room.tilemap = composeSceneTilemap(layers, Number(room.width), Number(room.height));
  publishRooms(next, list);
  return next;
}

export function detachManualTiles(
  data: GBAProjectData,
  room: Room,
  before: SceneTileLayer[],
  after: SceneTileLayer[],
  mapping: Mapping,
  index: number
): void {
  if (!room.terrainCells) return;
  const cells = cellsFor(room, mapping);
  const layer = after.find((l) => l.mapping === mapping);
  const old = before.find((l) => l.mapping === mapping);
  if (!layer || !old) return;
  const touched = Object.keys(cells)
    .map(Number)
    .filter((i) => i === index || old.tilemap[i] !== layer.tilemap[i]);
  for (const i of touched) release(cells, i, Number(room.width));
  writeCells(room, mapping, cells);
  updateTerrainTiles(data, room, layer, cells, touched);
}

export function resizeTerrains(data: GBAProjectData, room: Room, oldWidth: number): void {
  if (!record(room.terrainCells)) return;
  const width = Number(room.width),
    height = Number(room.height);
  const layers = ensureRoomSceneTileLayers(room, String(room.sceneType ?? "topdown"));
  for (const layer of layers) {
    const moved: Cells = {};
    for (const [key, id] of Object.entries(cellsFor({ ...room, width: oldWidth }, layer.mapping))) {
      const x = Number(key) % oldWidth,
        y = Math.floor(Number(key) / oldWidth);
      if (x < width && y < height && (id.startsWith("four:") || ((x | 1) < width && (y | 1) < height)))
        moved[y * width + x] = id;
    }
    writeCells(room, layer.mapping, moved);
    updateTerrainTiles(data, room, layer, moved, Object.keys(moved).map(Number));
  }
  room.tilemap = composeSceneTilemap(layers, width, height);
}
