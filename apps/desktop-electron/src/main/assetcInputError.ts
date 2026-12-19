import path from "node:path";
import type { EngineProjectExportAsset } from "../shared/engineProjectExport.js";
import { assetcInputCauses, type AssetcInputCause, type ExportBudgetCause } from "../shared/failureSharing.js";

export class AssetcInputError extends Error {
  constructor(message: string, readonly assetcCause: AssetcInputCause) {
    super(message);
  }
}

export function readAssetcInputError(
  stderr: unknown,
  destination: string,
  assets: readonly EngineProjectExportAsset[]
): AssetcInputError | undefined {
  if (typeof stderr !== "string") return undefined;
  const match = /^ERRO_ASSETC ([^\r\n]+)$/m.exec(stderr);
  if (!match) return undefined;
  let diagnostic: unknown;
  try {
    diagnostic = JSON.parse(match[1]);
  } catch {
    return undefined;
  }
  if (typeof diagnostic !== "object" || diagnostic === null) return undefined;
  const { code, source, message } = diagnostic as Record<string, unknown>;
  const cause = assetcInputCauses.find(value => value === code);
  if (!cause || typeof source !== "string" || !source || typeof message !== "string" || !message) return undefined;

  const output = path.resolve(destination, source);
  const asset = [...assets].reverse().find(asset => path.resolve(destination, asset.output) === output);
  const filename = path.basename((asset?.source ?? source).replaceAll("\\", "/"));
  return new AssetcInputError(`Arquivo "${filename}". ${message}`, cause);
}

export class ExportBudgetError extends Error {
  constructor(message: string, readonly exportCause: ExportBudgetCause) {
    super(message);
  }
}

export function exportFailureDetails(error: unknown): { error: string; assetcCause?: AssetcInputCause; exportCause?: ExportBudgetCause } {
  return {
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof ExportBudgetError ? { exportCause: error.exportCause } : {}),
    ...(error instanceof AssetcInputError ? { assetcCause: error.assetcCause } : {})
  };
}
