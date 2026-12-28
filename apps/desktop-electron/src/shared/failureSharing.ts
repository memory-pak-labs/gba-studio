export type BuildFailureStage = "build" | "export" | "web-export" | "assetc" | "preflight";
export type FailureStage = BuildFailureStage | "runtime" | "manual";
export type AutomaticFailureKind = "build" | "runtime";

export const exportBudgetCauses = [
  "SCENE_EXCEEDS_GBA_BACKGROUND_MAP", "INVALID_TILE_INDEX", "PALETTE_BANK_LIMIT_EXCEEDED", "SPRITE_VRAM_OVERFLOW",
  "FOUR_BPP_PALETTE_BANK_REQUIRED", "OBJ_SHARED_PALETTE_LIMIT_EXCEEDED",
  "SPRITE_ASSET_COLOR_MODE_UNSUPPORTED", "SPRITE_ASSET_NOT_TILE_ALIGNED",
  "SPRITE_FRAME_COLOR_MODE_UNSUPPORTED", "SPRITE_FRAME_NOT_TILE_ALIGNED",
  "SPRITE_METASPRITE_PART_LIMIT_EXCEEDED", "SPRITE_METASPRITE_PART_NOT_TILE_ALIGNED",
  "TERRAIN_INVALID"
] as const;
export type ExportBudgetCause = typeof exportBudgetCauses[number];

export const assetcInputCauses = [
  "INVALID_PNG_DIMENSIONS", "SPRITE_PALETTE_OVERFLOW", "UNSUPPORTED_WAV_BIT_DEPTH", "UNSUPPORTED_WAV_CHANNELS",
  "ASSET_BUDGET", "INVALID_IMAGE", "INVALID_WAV", "SPRITE_FRAME_MISMATCH", "TILE_SOURCE_OUT_OF_RANGE",
  "MISSING_INPUT", "PERMISSION_DENIED"
] as const;
export type AssetcInputCause = typeof assetcInputCauses[number];

export const runtimeFailureCodes = [
  "SESSION_INTERRUPTED", "WINDOW_UNRESPONSIVE", "RENDERER_CRASHED",
  "RENDERER_OOM", "RENDERER_KILLED", "RENDERER_EXIT"
] as const;
export type RuntimeFailureCode = typeof runtimeFailureCodes[number];
export const manualDescriptionLimit = 400;

// The same limit applies in the editor and receiver. Text comes from the report form only.
export function manualDescription(value: unknown): string {
  if (typeof value !== "string" || value.length > manualDescriptionLimit ||
      /[\p{Cs}\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value)) return "";
  return value.trim();
}

export interface FailureReport {
  schema: 1;
  id: string;
  stage: FailureStage;
  cause: string;
  editor: string;
  platform: string;
  arch: string;
}
export interface FailureSharingPreferences {
  destination: string | null;
  automatic: boolean;
  runtimeAutomatic: boolean;
}
export interface FailureOffer {
  report: FailureReport;
  deliveryFailed: boolean;
  localMessage?: string;
}
export interface FailureSharingAPI {
  preferences(): Promise<FailureSharingPreferences>;
  setAutomatic(enabled: boolean, kind?: AutomaticFailureKind): Promise<FailureSharingPreferences>;
  send(id: string, description?: string): Promise<boolean>;
  dismiss(id: string): Promise<void>;
  reportProblem(): Promise<boolean>;
  ready(): Promise<void>;
  onOffer(listener: (offer: FailureOffer) => void): () => void;
}
