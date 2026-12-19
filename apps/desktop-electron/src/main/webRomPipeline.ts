import { join } from "node:path";
import type { GBAProjectData } from "../shared/projectFile.js";
import { readProjectEnginePackPath, resolveRomExportRoot } from "../shared/engineRomPipeline.js";
import { prepareEngineProjectExport } from "./exportEngineProject.js";
import { writeEngineSchemaExport } from "./engineProjectExport.js";
import { inspectEnginePack, readEnginePackVersion, runGbsbuild, runGbsdoctor } from "./enginePack.js";
import { writeProjectMemoryReport } from "./projectMemoryReport.js";
import { writeRomOccupancyArtifact } from "./romOccupancyArtifact.js";
import { loadProjectPlugins } from "./gbaStudioPluginLoader.js";
import { projectPersistentBuildCacheEnabled } from "./engineBuildCache.js";

export interface BuildProjectRomArtifactOptions {
  data: GBAProjectData;
  projectPath: string;
  enginePackPath?: string;
  destinationRoot?: string;
  requireExplicitEnginePack?: boolean;
}

export interface BuildProjectRomArtifactResult {
  exportCause?: import("../shared/failureSharing.js").ExportBudgetCause;
  romPath: string | null;
  memoryReportPath?: string | null;
  romOccupancyPath?: string | null;
  error?: string;
}

export async function buildProjectRomArtifact(
  options: BuildProjectRomArtifactOptions
): Promise<BuildProjectRomArtifactResult> {
  const preferredEnginePackPath = options.enginePackPath || readProjectEnginePackPath(options.data);
  const enginePackStatus = inspectEnginePack({ preferredPath: preferredEnginePackPath, onlyPreferred: options.requireExplicitEnginePack });
  const selectedEnginePack = enginePackStatus.selected;
  if (!selectedEnginePack?.assetcPath || !selectedEnginePack.hasAssetc) {
    return { romPath: null, error: "GBAStudio Engine Pack com assetc nao localizado." };
  }
  if (!selectedEnginePack.gbsdoctorPath || !selectedEnginePack.hasGbsdoctor) {
    return { romPath: null, error: "GBAStudio Engine Pack com gbsdoctor nao localizado." };
  }
  if (!selectedEnginePack.gbsbuildPath || !selectedEnginePack.hasGbsbuild) {
    return { romPath: null, error: "GBAStudio Engine Pack com gbsbuild nao localizado." };
  }

  const prepared = prepareEngineProjectExport(options.data, {
    enginePackPath: selectedEnginePack.path,
    enginePackVersion: await readEnginePackVersion(selectedEnginePack.path) ?? undefined,
    pluginRegistry: options.destinationRoot ? await loadProjectPlugins(options.projectPath) : undefined
  });
  if (!prepared.generated) {
    return { romPath: null, error: prepared.error ?? "Falha ao preparar exportacao Engine Pack.", exportCause: prepared.exportCause };
  }

  const destination = join(options.destinationRoot ?? resolveRomExportRoot(options.projectPath, options.data), prepared.generated.target);
  await writeEngineSchemaExport({
    destination,
    prepared: prepared.generated,
    assetcPath: selectedEnginePack.assetcPath,
    projectPath: options.projectPath,
    cacheEnabled: !options.destinationRoot && projectPersistentBuildCacheEnabled(options.data)
  });

  const doctor = await runGbsdoctor({
    projectDir: destination,
    enginePackPath: selectedEnginePack.path,
    gbsdoctorPath: selectedEnginePack.gbsdoctorPath
  });
  if (doctor.error || (doctor.exitCode !== null && doctor.exitCode !== 0)) {
    return {
      romPath: null,
      error: doctor.error ?? `gbsdoctor falhou com codigo ${doctor.exitCode ?? "desconhecido"}.`
    };
  }

  const build = await runGbsbuild({
    projectDir: destination,
    enginePackPath: selectedEnginePack.path,
    gbsbuildPath: selectedEnginePack.gbsbuildPath
  });
  if (build.error || !build.summary?.romPath) {
    return { romPath: null, error: build.error ?? "gbsbuild nao retornou caminho da ROM." };
  }

  const occupancy = await writeRomOccupancyArtifact(build.summary.romPath);
  const memory = await writeProjectMemoryReport({
    assetReportPath: join(destination, "asset_pack_report.json"),
    romPath: build.summary.romPath
  }).catch((error) => {
    console.warn("[webRomPipeline] writeProjectMemoryReport failed:", error);
    return null;
  });
  return {
    romPath: build.summary.romPath,
    memoryReportPath: memory?.path ?? null,
    romOccupancyPath: occupancy?.path ?? null
  };
}
