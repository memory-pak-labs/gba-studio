import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject } from "../shared/roomsWorkspace.js";
import { prepareEngineProjectExport } from "./exportEngineProject.js";
import { writeEngineSchemaExport } from "./engineProjectExport.js";
import { ensureWebExportRomSource } from "./exportWebProject.js";
import { makeFailureReport } from "./failureSharing.js";
import { encodeRgbaPng } from "./gifAnimationImport.js";
import { AssetcInputError, exportFailureDetails } from "./assetcInputError.js";

function legacyWav(): Buffer {
  const bytes = Buffer.alloc(50);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24);
  bytes.writeUInt32LE(22050 * 3, 28);
  bytes.writeUInt16LE(3, 32);
  bytes.writeUInt16LE(24, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(6, 40);
  return bytes;
}

const cases = [
  {
    filename: "Fundo da estação.png",
    kind: "Background",
    bytes: () => encodeRgbaPng(239, 160, new Uint8Array(239 * 160 * 4).fill(255)),
    cause: "INVALID_PNG_DIMENSIONS",
    reason: /239 × 160.*múltiplos de 8/
  },
  {
    filename: "Toque da estação.wav",
    kind: "SFX",
    bytes: legacyWav,
    cause: "UNSUPPORTED_WAV_BIT_DEPTH",
    reason: /24 bits.*8 ou 16 bits/
  }
] as const;

it.each(cases)("identifies $filename locally and shares only $cause", async ({ filename, kind, bytes, cause, reason }) => {
  const root = await mkdtemp(join(tmpdir(), "gbs-assetc-failure-"));
  try {
    const projectPath = join(root, "Projeto.gba-project");
    const relativePath = `Assets/${filename}`;
    const source = join(root, relativePath);
    await mkdir(dirname(source), { recursive: true });
    await writeFile(source, bytes());
    const blank = createRoomInProject(buildProjectFromTemplate("empty", { name: "Diagnóstico" }), {
      id: "room", name: "Sala", sceneType: "custom", width: 30, height: 20
    });
    const data = appendImportedAssetsToProject(blank, [{ id: "asset", name: filename, relativePath, kind, systemImage: "photo" }]);
    const rooms = [data.rooms, data.scenas].flatMap(value => (
      Array.isArray(value) ? value as Record<string, unknown>[] : []
    ));
    for (const room of rooms) {
      if (room.id === "room" && kind === "Background") {
        room.backgroundAssetName = filename;
        room.gbStudioUseBackgroundLayout = true;
      }
    }
    const engine = resolve("../../packages/GBAStudioEngine");
    const prepared = prepareEngineProjectExport(data, { enginePackPath: engine, enginePackVersion: "2.27.0" });
    expect(prepared.error).toBeUndefined();
    const error: unknown = await writeEngineSchemaExport({
      destination: join(root, "Exportação"),
      prepared: prepared.generated!,
      assetcPath: join(engine, "tools/assetc/assetc.py"),
      projectPath
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(AssetcInputError);
    const failure = error as AssetcInputError;
    const report = makeFailureReport("export", exportFailureDetails(failure), {
      editor: "0.1.0-rc.12", platform: "win32", arch: "x64"
    });
    expect(report).toMatchObject({ stage: "assetc", cause });
    expect(JSON.stringify(report)).not.toContain(filename);
    expect(failure.message).toContain(filename);
    expect(failure.message).toMatch(reason);
    expect(failure.message).not.toContain(root);
    await expect(ensureWebExportRomSource({
      data, romFileName: "teste.gba", projectPath, requireRom: true,
      buildRom: () => Promise.reject(failure)
    })).rejects.toBe(failure);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
