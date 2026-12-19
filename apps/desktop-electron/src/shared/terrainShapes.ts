// Bits 0–3 are N, E, S, W. Diagonals use NW, NE, SW, SE, in reading order.
export interface Terrain {
  topology: "blob47";
  id: string;
  name: string;
  source: string;
  columns: number;
  rows: number;
  layout: "quarters" | "full";
  pieces: number[];
}

const corners = [
  [8, 1],
  [2, 1],
  [8, 4],
  [2, 4]
] as const;

export function blobMask(mask: number): number {
  let valid = mask & 15;
  corners.forEach(([horizontal, vertical], corner) => {
    if (mask & horizontal && mask & vertical) valid |= mask & (16 << corner);
  });
  return valid;
}

export const blobMasks = Array.from({ length: 256 }, (_, i) => i).filter((i) => blobMask(i) === i);

export function neighborMask(x: number, y: number, same: (x: number, y: number) => boolean): number {
  let mask =
    Number(same(x, y - 1)) |
    (Number(same(x + 1, y)) << 1) |
    (Number(same(x, y + 1)) << 2) |
    (Number(same(x - 1, y)) << 3);
  for (let i = 0; i < 4; i++) {
    if (same(x + (i % 2 ? 1 : -1), y + (i < 2 ? -1 : 1))) mask |= 16 << i;
  }
  return blobMask(mask);
}

export function createTerrain(
  id: string,
  name: string,
  source: string,
  columns: number,
  rows: number,
  layout: Terrain["layout"]
): Terrain {
  const step = layout === "quarters" ? 1 : 2;
  const count = layout === "quarters" ? 20 : 47;
  const across = layout === "quarters" ? 4 : Math.floor(columns / 2);
  const pieces = Array.from({ length: count }, (_, index) => {
    if (!across) return 0;
    const x = (index % across) * step,
      y = Math.floor(index / across) * step;
    return x + step <= columns && y + step <= rows ? y * columns + x + 1 : 0;
  });
  return { topology: "blob47", id, name, source, columns, rows, layout, pieces };
}

export function missingPieces(t: Terrain): number[] {
  const invalid: number[] = [];
  for (let i = 0; i < (t.layout === "quarters" ? 20 : 47); i++) {
    const tile = t.pieces[i];
    if (
      !Number.isSafeInteger(tile) ||
      tile < 1 ||
      tile > t.columns * t.rows ||
      (t.layout === "full" && (tile % t.columns === 0 || tile + t.columns + 1 > t.columns * t.rows))
    )
      invalid.push(i);
  }
  return invalid;
}

export function terrainPieces(t: Terrain, mask: number): number[] {
  if (t.layout === "full") {
    const tile = t.pieces[blobMasks.indexOf(blobMask(mask))];
    return tile ? [tile, tile + 1, tile + t.columns, tile + t.columns + 1] : [0, 0, 0, 0];
  }
  return corners.map(([h, v], i) => {
    const state = (mask & h ? 1 : 0) + (mask & v ? 2 : 0);
    const row = state === 3 && mask & (16 << i) ? 4 : state;
    return t.pieces[row * 4 + i] ?? 0;
  });
}

export function terrainCost(t: Terrain): number {
  return new Set(blobMasks.flatMap((mask) => terrainPieces(t, mask)).filter((tile) => tile > 0)).size;
}

export type TerrainBrush = {
  id: string;
  tool: "brush" | "rectangle" | "eraser" | "copy" | "move";
  replace: boolean;
};
