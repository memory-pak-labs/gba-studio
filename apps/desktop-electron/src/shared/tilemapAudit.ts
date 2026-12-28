import { sceneTileLayerEmptyTile } from "./sceneTileLayers.js";
import type { GBAProjectData } from "./projectFile.js";

/** Practical upper bound for BG tile indices in a single 4bpp char block on GBA hardware. */
export const tilemapGbaMaxTileIndex = 1023;

export const tilemapAuditWarningLabels = {
  tileIndexAboveHardwareLimit: "O índice de tile ultrapassa o limite de 1023.",
  negativeTileIndex: "O mapa contém um índice de tile negativo inválido."
} as const;

function projectArray(data: GBAProjectData, key: string): Record<string, unknown>[] {
  const value = (data as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object") : [];
}

function roomName(room: Record<string, unknown>, index: number): string {
  const name = room.name;
  return typeof name === "string" && name.trim().length > 0 ? name.trim() : `room_${index + 1}`;
}

function numericTileValues(tilemap: unknown): number[] {
  if (!Array.isArray(tilemap)) return [];
  return tilemap
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .map(Math.floor);
}

// An authored ID names a cell before assetc packs duplicate and flipped tiles.
// The hardware index limit applies to the packed result, not to the source position.
function sourceCells(asset: Record<string, unknown> | undefined): number | undefined {
  const metadata = asset?.metadata as Record<string, unknown> | undefined;
  const width = Number(metadata?.width);
  const height = Number(metadata?.height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 8 || height < 8) return undefined;
  return Math.floor(width / 8) * Math.floor(height / 8);
}

function auditTileValues(roomLabel: string, tilemap: unknown, warnings: Set<string>, sourceCellCount?: number): void {
  const values = numericTileValues(tilemap);
  if (values.length === 0) return;

  const negative = values.filter((value) => value < 0 && value !== sceneTileLayerEmptyTile);
  if (negative.length > 0) {
    warnings.add(`${tilemapAuditWarningLabels.negativeTileIndex} (${roomLabel})`);
  }

  const positive = values.filter((value) => value >= 0);
  if (positive.length === 0) return;

  const maxTileId = positive.reduce((max, value) => Math.max(max, value), 0);
  if (sourceCellCount !== undefined) {
    if (maxTileId > sourceCellCount) warnings.add(`${roomLabel} usa o tile ${maxTileId}, mas a imagem possui ${sourceCellCount} células.`);
  } else if (maxTileId > tilemapGbaMaxTileIndex) {
    warnings.add(`${tilemapAuditWarningLabels.tileIndexAboveHardwareLimit} (${roomLabel}: max=${maxTileId})`);
  }
}

export function auditProjectTilemapWarnings(data: GBAProjectData): string[] {
  const warnings = new Set<string>();
  const assets = projectArray(data, "assets");

  const scenes = projectArray(data, "scenas");
  const rooms = scenes.length ? scenes : projectArray(data, "rooms");
  rooms.forEach((room, index) => {
    const label = roomName(room, index);
    const runtime = room.runtime as Record<string, unknown> | undefined;
    const config = runtime?.config as Record<string, unknown> | undefined;
    const visuals = config?.pseudo3dVisuals as Record<string, unknown> | undefined;
    const affine = runtime?.type === "racing" && config?.presentation === "pseudo3d" && config?.topdownTrack;
    const editable = (room.sceneType === "topdown" || room.sceneType === "platformer") &&
      room.tilemapIndexBase === 1 && room.gbStudioUseBackgroundLayout !== true;
    if (affine) {
      const floor = assets.find(a => a.name === visuals?.floorTilemapId || a.id === visuals?.floorTilemapId);
      auditTileValues(label, room.tilemap, warnings, sourceCells(floor));
    } else if (editable) {
      const auditSheet = (name: unknown, mapping: string, tiles: unknown) => {
        const sheet = typeof name === "string" && name ? assets.find(a => a.name === name) : undefined;
        const cells = sourceCells(sheet);
        const layer = `${label}/${mapping}`;
        auditTileValues(cells === undefined ? layer : `${layer} · ${name}`, tiles, warnings, cells);
      };
      // The composite preview may hide a cell or combine different sheets.
      const tileLayers = projectArray(room, "tileLayers");
      if (!tileLayers.some(layer => layer.mapping === "BG2" && Array.isArray(layer.tilemap))) {
        auditSheet(room.backgroundAssetName, "BG2", room.tilemap);
      }
      for (const layer of tileLayers) {
        const mapping = String(layer.mapping);
        if (mapping !== "BG2" && mapping !== "BG1" && !(mapping === "BG3" && room.sceneType === "platformer")) continue;
        const source = Array.isArray(layer.tileSourceAssetNames)
          ? layer.tileSourceAssetNames.find(value => typeof value === "string" && value.trim()) : undefined;
        const sheet = room.sceneType === "topdown" ? room.backgroundAssetName
          : source ?? (mapping === "BG2" ? room.backgroundAssetName : undefined);
        auditSheet(sheet, mapping, layer.tilemap);
      }
    } else {
      auditTileValues(label, room.tilemap, warnings);
    }

    const layers = room.layers;
    if (!Array.isArray(layers)) return;
    for (const layer of layers) {
      if (!layer || typeof layer !== "object") continue;
      auditTileValues(`${label}/${String((layer as Record<string, unknown>).mapping ?? "layer")}`, (layer as Record<string, unknown>).tilemap, warnings);
    }
  });

  return [...warnings];
}

/** Critical tilemap issues that should block ROM export until the room tilemap is fixed. */
export function auditProjectTilemapBlockingErrors(data: GBAProjectData): string[] {
  return auditProjectTilemapWarnings(data).map((warning) => `Tilemap: ${warning}`);
}
