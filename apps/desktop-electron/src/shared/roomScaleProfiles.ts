export const ROOM_SCALE_PROFILES = [
  { id: "wide", label: "Exploração ampla", height: 20 },
  { id: "adventure", label: "Aventura", height: 32 },
  { id: "close", label: "Cena próxima", height: 48 }
] as const;

export type RoomScaleProfileID = typeof ROOM_SCALE_PROFILES[number]["id"];

export function normalizeRoomScaleProfile(value: unknown): RoomScaleProfileID | null {
  return ROOM_SCALE_PROFILES.find(profile => profile.id === value)?.id ?? null;
}

export function findSpriteAlphaBounds(rgba: Uint8ClampedArray, width: number, height: number) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function roomScalePreviewDimensions(width: number, height: number, targetHeight = height) {
  return { width: Math.max(1, Math.round(width * targetHeight / height)), height: targetHeight };
}
