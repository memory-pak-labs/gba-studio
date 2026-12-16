import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject, updateRoomFieldsInProject } from "../shared/roomsWorkspace.js";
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

function tiledBackground(count: number): Buffer {
  const width = 256;
  const height = count > 1024 ? 264 : 256;
  const pixels = new Uint8Array(width * height * 4).fill(255);
  for (let tile = 0; tile < width * height / 64; tile++) {
    const origin = Math.floor(tile / 32) * 8 * width + (tile % 32) * 8;
    // A single marked corner prevents flip deduplication. Interior pixels encode the tile number.
    pixels[origin * 4] = 0;
    for (let bit = 0; bit < 11; bit++) {
      if ((tile % count) & (1 << bit)) {
        pixels[(origin + (1 + Math.floor(bit / 6)) * width + 1 + bit % 6) * 4] = 0;
      }
    }
  }
  return encodeRgbaPng(width, height, pixels);
}

it("allows 895 background tiles, identifies 896 locally and never reuses a stale overflow", async () => {
  const root = await mkdtemp(join(tmpdir(), "gbs-budget-"));
  try {
    const filename = "Fundo da estação.png";
    const source = join(root, filename);
    const destination = join(root, "Exportação");
    const engine = resolve("../../packages/GBAStudioEngine");
    const blank = createRoomInProject(buildProjectFromTemplate("empty", { name: "Teste" }), {
      id: "room", name: "Sala", sceneType: "custom", width: 30, height: 20
    });
    const data = updateRoomFieldsInProject(appendImportedAssetsToProject(blank, [
      { id: "asset", name: filename, relativePath: filename, kind: "Background", systemImage: "photo" }
    ]), "room", { backgroundAssetName: filename });
    const prepared = prepareEngineProjectExport(data, { enginePackPath: engine, enginePackVersion: "2.27.0" });
    expect(prepared.error).toBeUndefined();
    const run = () => writeEngineSchemaExport({
      destination, prepared: prepared.generated!, projectPath: join(root, "Projeto.gba-project"),
      assetcPath: join(engine, "tools/assetc/assetc.py"), cacheEnabled: true
    });
    const pack = async () => JSON.parse(await readFile(join(destination, "asset_pack_report.json"), "utf8"));
    await writeFile(source, tiledBackground(895));
    await run();
    expect(await pack()).toMatchObject({ ok: true, allocations: [{ resources: { bg_tiles: 895 } }] });

    await writeFile(source, tiledBackground(896));
    const error = await run().catch((failure: unknown) => failure);
    expect(await pack()).toMatchObject({ ok: false, overflow_report: [
      { severity: "error", resource: "bg_tiles", requested: 896, largest_free_block: 895 }
    ] });
    expect(error).toBeInstanceOf(AssetcInputError);
    const details = exportFailureDetails(error);
    expect(details.error).toContain(filename);
    expect(details.error).toMatch(/896 tiles.*895.*[Rr]eutilize.*8 × 8/);
    expect(details.error).not.toContain(root);
    const identity = { editor: "0.1.0-rc.13", platform: "win32", arch: "x64" };
    expect(makeFailureReport("export", details, identity)).toEqual({
      ...identity, id: expect.any(String), schema: 1, stage: "assetc", cause: "ASSET_BUDGET"
    });

    await writeFile(source, "invalid PNG");
    const nextError = await run().catch((failure: unknown) => failure);
    expect(makeFailureReport("export", exportFailureDetails(nextError), identity)?.cause).toBe("INVALID_IMAGE");
    await writeFile(source, tiledBackground(895));
    await run();
    expect((await pack()).ok).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const cases = [
  {
    filename: "Fundo panorâmico.png",
    kind: "Background",
    bytes: () => tiledBackground(1056),
    cause: "ASSET_BUDGET",
    reason: /1024 tiles.*[Rr]eutilize/
  },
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
