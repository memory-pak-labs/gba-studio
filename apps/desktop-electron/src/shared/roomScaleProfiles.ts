import { GBA_VIEWPORT_PIXELS } from "./focusSceneViewport.js";
import { gbaTileSizePx } from "./gbaRendering.js";

export const ROOM_SCALE_PROFILES = [
  { id: "wide", label: "Exploração ampla", height: 20 },
  { id: "adventure", label: "Aventura", height: 32 },
  { id: "close", label: "Cena próxima", height: 48 }
] as const;

export type RoomScaleProfileID = typeof ROOM_SCALE_PROFILES[number]["id"];

export const PLATFORMER_SCALE_PROFILES = [
  { id: "wide", label: "Percurso amplo", height: 24, composition: "Mostre mais terreno e use silhuetas simples." },
  { id: "adventure", label: "Aventura lateral", height: 32, composition: "Equilibre a leitura do terreno com o detalhe dos personagens." },
  { id: "close", label: "Ação próxima", height: 40, composition: "Dê mais espaço aos personagens e confira o salto e a área de pouso no quadro." }
] as const;

export const PLATFORMER_ASSET_GUIDANCE = "Use a altura visível do player em repouso, excluindo margens transparentes. Desenhe os NPCs, portas e plataformas em relação a ele e planeje o fundo na grade de tiles. Produza a arte em tamanho nativo para o recorte da câmera a 1×.";

export function platformerScaleBrief(id: RoomScaleProfileID) {
  const profile = PLATFORMER_SCALE_PROFILES.find(profile => profile.id === id)!;
  return {
    ...profile,
    perspective: "side-view" as const,
    viewport: { ...GBA_VIEWPORT_PIXELS, scale: 1 as const },
    tileSizePx: gbaTileSizePx,
    guidance: PLATFORMER_ASSET_GUIDANCE
  };
}

export function scaleProfilesForSceneType(sceneType: string): readonly { id: RoomScaleProfileID; label: string; height: number }[] {
  if (sceneType === "platformer") return PLATFORMER_SCALE_PROFILES;
  return sceneType === "topdown" ? ROOM_SCALE_PROFILES : [];
}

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
