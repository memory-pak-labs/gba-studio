import { readFile, rmdir } from "node:fs/promises";
import { resolve } from "node:path";
import { readProjectEnginePackPath } from "../shared/engineRomPipeline.js";
import {
  AgentProjectError, agentProjectFailure, readAgentProject, reserveAgentOutput, sha256,
  type AgentProjectSnapshot
} from "./agentProjectWorkflow.js";
import { inspectEnginePack, readEnginePackVersion, runGbsdoctor } from "./enginePack.js";
import { buildProjectRomArtifact } from "./webRomPipeline.js";

function requireEnginePack(preferredPath?: string) {
  const status = inspectEnginePack({ preferredPath, onlyPreferred: !!preferredPath });
  const pack = status.selected;
  if (!pack?.hasAssetc || !pack.hasGbsbuild || !pack.hasGbsdoctor || !pack.gbsdoctorPath) {
    throw new AgentProjectError("ENGINE_PACK_REQUIRED", "Informe um Engine Pack instalado com assetc, gbsdoctor e gbsbuild.");
  }
  return { ...pack, path: resolve(pack.path), gbsdoctorPath: resolve(pack.gbsdoctorPath) };
}

export async function doctorAgentEngine(enginePackPath?: string) {
  const pack = requireEnginePack(enginePackPath);
  const doctor = await runGbsdoctor({ enginePackPath: pack.path, gbsdoctorPath: pack.gbsdoctorPath });
  if (doctor.error || doctor.exitCode !== 0) {
    throw new AgentProjectError("DOCTOR_FAILED", doctor.error ?? JSON.stringify(doctor.summary));
  }
  return { path: pack.path, version: await readEnginePackVersion(pack.path), report: doctor.summary ?? null };
}

export async function buildAgentRom(
  snapshot: AgentProjectSnapshot, outputRoot: string, name: string, enginePackPath?: string
) {
  const pack = requireEnginePack(enginePackPath ?? readProjectEnginePackPath(snapshot.project.data));
  const before = await readAgentProject(snapshot.path);
  if (before.path !== snapshot.path || before.revision !== snapshot.revision) {
    throw new AgentProjectError("STALE_REVISION", "O projeto mudou antes de iniciar o build. Abra a revisão atual.");
  }
  const destination = await reserveAgentOutput(snapshot.path, outputRoot, name);
  try {
    const result = await buildProjectRomArtifact({
      data: snapshot.project.data,
      projectPath: snapshot.path,
      enginePackPath: pack.path,
      requireExplicitEnginePack: true,
      destinationRoot: destination
    });
    if (!result.romPath) throw new Error(result.error ?? "O build não produziu uma ROM.");
    const rom = await readFile(result.romPath);
    const after = await readAgentProject(snapshot.path);
    if (after.path !== snapshot.path || after.revision !== snapshot.revision) {
      throw new Error("O projeto salvo mudou durante o build. Revise o destino antes de usar a ROM.");
    }
    return {
      romPath: result.romPath, revision: snapshot.revision, sha256: sha256(rom), bytes: rom.length,
      memoryReportPath: result.memoryReportPath ?? null, romOccupancyPath: result.romOccupancyPath ?? null
    };
  } catch (error) {
    await rmdir(destination).catch(() => undefined);
    throw new AgentProjectError("BUILD_FAILED", `${agentProjectFailure(error).message} Destino: ${destination}`);
  }
}
