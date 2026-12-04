import type { GBAProjectData } from "./projectFile.js";

export interface ProjectAssetSummary {
  id: string;
  name: string;
  kind: string;
  source?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export function projectAssetSummaries(data: GBAProjectData): ProjectAssetSummary[] {
  const assets = Array.isArray(data.assets) ? data.assets : [];
  return assets.flatMap((entry): ProjectAssetSummary[] => {
    const asset = record(entry);
    const id = text(asset?.id);
    const name = text(asset?.name);
    const kind = text(asset?.kind);
    if (!id || !name || !kind) return [];
    const source = text(record(asset?.metadata)?.source);
    return [{ id, name, kind, ...(source ? { source } : {}) }];
  });
}
