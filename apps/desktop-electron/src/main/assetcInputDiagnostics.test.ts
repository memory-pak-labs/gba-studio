import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect, it } from "vitest";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject, updateRoomFieldsInProject } from "../shared/roomsWorkspace.js";
import { prepareEngineProjectExport } from "./exportEngineProject.js";
import { writeEngineSchemaExport } from "./engineProjectExport.js";
import { ensureWebExportRomSource } from "./exportWebProject.js";
import { FailureSharing, makeFailureReport } from "./failureSharing.js";
import type { FailureReport } from "../shared/failureSharing.js";
import { applyTerrainStroke, saveTerrain, terrainRooms } from "../shared/terrainPaint.js";
import { setActiveTileLayerMappingInProject } from "../shared/roomsWorkspace/core.js";
import { createTerrain } from "../shared/terrainShapes.js";
import { encodeRgbaPng } from "./gifAnimationImport.js";
import { AssetcInputError, exportFailureDetails, readAssetcInputError } from "./assetcInputError.js";

function legacyWav(channels = 1, bits = 24): Buffer {
  const frameSize = channels * bits / 8;
  const bytes = Buffer.alloc(44 + 2 * frameSize);
  bytes.write("RIFF", 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(22050, 24);
  bytes.writeUInt32LE(22050 * frameSize, 28);
  bytes.writeUInt16LE(frameSize, 32);
  bytes.writeUInt16LE(bits, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

function opaqueSprite(colors: number): Buffer {
  const pixels = new Uint8Array(16 * 32 * 4).fill(255);
  for (let i = 0; i < pixels.length; i += 4) pixels[i] = ((i / 4) % colors) * 8;
  return encodeRgbaPng(16, 32, pixels);
}

async function checkDelivery(root: string, report: FailureReport, message: string) {
  const python = process.env.GBA_STUDIO_PYTHON || (process.platform === "win32" ? "python" : "python3");
  const child = spawn(python, ["-B", "-u", "receive_once.py", join(root, "reports.sqlite")], {
    cwd: resolve("../../tools/build-diagnostics"), stdio: ["ignore", "pipe", "inherit"], timeout: 20000
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    const port = Number((await lines.next()).value);
    expect(port).toBeGreaterThan(0);
    const service = new FailureSharing(join(root, "prefs.json"), `http://127.0.0.1:${port}/v1/reports`, () => {});
    await service.capture(report, undefined, message);
    expect(await service.send(report.id)).toBe(true);
    expect(JSON.parse((await lines.next()).value)).toEqual([
      report.id, "assetc", report.cause, process.platform, process.arch, null
    ]);
    expect((await closed)[0]).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill();
    await closed;
  }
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
    filename: "Piso pequeno.png",
    kind: "Background",
    bytes: () => encodeRgbaPng(16, 16, new Uint8Array(16 * 16 * 4).fill(255)),
    cause: "TILE_SOURCE_OUT_OF_RANGE",
    reason: /tile 5.*4 entradas.*Remapeie/
  },
  {
    filename: "Caminhada.png",
    kind: "Sprite",
    bytes: () => encodeRgbaPng(24, 32, new Uint8Array(24 * 32 * 4).fill(255)),
    cause: "SPRITE_FRAME_MISMATCH",
    reason: /24 × 32.*quadro.*16 × .*Ajuste/
  },
  {
    filename: "Som quebrado.wav",
    kind: "SFX",
    bytes: () => Buffer.from("RIFF"),
    cause: "INVALID_WAV",
    reason: /WAV.*[Rr]eimporte/
  },
  {
    filename: "Sino cortado.wav",
    kind: "SFX",
    bytes: () => legacyWav(1, 16).subarray(0, 45),
    cause: "INVALID_WAV",
    reason: /WAV.*incompleto.*[Rr]eimporte/
  },
  {
    filename: "Som vazio.wav",
    kind: "SFX",
    bytes: () => {
      const empty = legacyWav(1, 16).subarray(0, 44);
      empty.writeUInt32LE(36, 4);
      empty.writeUInt32LE(0, 40);
      return empty;
    },
    cause: "INVALID_WAV",
    reason: /WAV.*amostras.*[Rr]eimporte/
  },
  {
    filename: "Céu incompleto.png",
    kind: "Background",
    bytes: () => tiledBackground(4).subarray(0, 38),
    cause: "INVALID_IMAGE",
    reason: /PNG.*[Rr]eimporte/
  },
  {
    filename: "Herói da estação.png",
    kind: "Sprite",
    bytes: () => opaqueSprite(16),
    cause: "SPRITE_PALETTE_OVERFLOW",
    reason: /4 bpp.*transparência.*15 cores visíveis/
  },
  {
    filename: "Explosão tripla.wav",
    kind: "SFX",
    bytes: () => legacyWav(3, 16),
    cause: "UNSUPPORTED_WAV_CHANNELS",
    reason: /3 canais.*[Mm]ono.*estéreo/
  },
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
    if (kind === "Sprite") {
      data.actors = [{ id: "actor", name: "Ator", roomName: "Sala", x: 3, y: 5, spriteSheet: filename, animationName: "idle_down" }];
    }
    const rooms = [data.rooms, data.scenas].flatMap(value => (
      Array.isArray(value) ? value as Record<string, unknown>[] : []
    ));
    for (const room of rooms) {
      if (room.id === "room" && kind === "Background") {
        room.backgroundAssetName = filename;
        room.gbStudioUseBackgroundLayout = cause !== "TILE_SOURCE_OUT_OF_RANGE";
        if (cause === "TILE_SOURCE_OUT_OF_RANGE") {
          room.sceneType = "platformer";
          room.tileLayers = [];
          room.tilemapIndexBase = 1;
          room.tilemap = [5, ...Array(599).fill(0)];
        }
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
      editor: "0.1.0-rc.14", platform: process.platform, arch: process.arch
    });
    expect(report).toMatchObject({ stage: "assetc", cause });
    expect(JSON.stringify(report)).not.toContain(filename);
    expect(failure.message).toContain(filename);
    expect(failure.message).toMatch(reason);
    expect(failure.message).not.toContain(root);
    await checkDelivery(root, report!, failure.message);
    if (cause === "SPRITE_PALETTE_OVERFLOW" || cause === "UNSUPPORTED_WAV_CHANNELS" ||
        cause === "SPRITE_FRAME_MISMATCH" || cause === "INVALID_WAV") {
      const validInputs = kind === "Sprite" ? [opaqueSprite(15)] : [legacyWav(1, 16), legacyWav(2, 16)];
      for (const input of validInputs) {
        await writeFile(source, input);
        await writeEngineSchemaExport({
          destination: join(root, "Exportação"), prepared: prepared.generated!,
          assetcPath: join(engine, "tools/assetc/assetc.py"), projectPath
        });
      }
    }
    await expect(ensureWebExportRomSource({
      data, romFileName: "teste.gba", projectPath, requireRom: true,
      buildRom: () => Promise.reject(failure)
    })).rejects.toBe(failure);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  ["topdown", "BG2"], ["topdown", "BG1"], ["platformer", "BG2"], ["platformer", "BG1"]
] as const)("remaps the last source cell of a 32×32 sheet after a %s %s brush stroke", async (sceneType, mapping) => {
  const root = await mkdtemp(join(tmpdir(), "gbs-terrain-"));
  try {
    const filename = "Rocha.png";
    const engine = resolve("../../packages/GBAStudioEngine");
    await writeFile(join(root, filename), tiledBackground(4));
    const terrain = createTerrain("stone", "Pedra", filename, 32, 32, "full");
    terrain.pieces[0] = 991; // Bottom right 2×2 block ends at cell 1024.
    const blank = createRoomInProject(buildProjectFromTemplate("empty", { name: "Teste" }), {
      id: "room", name: "Escarpa", sceneType, width: 30, height: 20
    });
    const data = saveTerrain(updateRoomFieldsInProject({
      ...blank, assets: [{ id: "map", name: filename, kind: "Tileset", relativePath: filename,
        metadata: { source: filename, width: 256, height: 256 } }]
    }, "room", { backgroundAssetName: filename }), terrain);
    const painted = applyTerrainStroke(setActiveTileLayerMappingInProject(data, mapping), "room", { id: terrain.id, tool: "brush", replace: false }, [0]);
    expect((terrainRooms(painted)[0].tilemap as number[])[31]).toBe(1024);
    const prepared = prepareEngineProjectExport(painted, { enginePackPath: engine, enginePackVersion: "2.27.0" });
    expect(prepared.error).toBeUndefined();
    const contract = prepared.generated!.contract;
    const room = (sceneType === "topdown" ? contract.topdown_project : contract.platformer_project)!.rooms[0];
    expect(room.visual_tilemap_layout).toBe("editor_tiles");
    const tiles = mapping === "BG2" ? room.visual_tiles
      : sceneType === "topdown" ? contract.topdown_project!.rooms[0].foreground_tiles
      : contract.platformer_project!.rooms[0].background_layers?.find(layer => layer.layer === "bg1")?.tiles;
    expect(tiles?.[31]).toBe(1024);
    const destination = join(root, "Exportação");
    await writeEngineSchemaExport({
      destination, prepared: prepared.generated!, projectPath: join(root, "Projeto.gba-project"),
      assetcPath: join(engine, "tools/assetc/assetc.py")
    });
    const pack = JSON.parse(await readFile(join(destination, "asset_pack_report.json"), "utf8"));
    expect(pack).toMatchObject({ ok: true, allocations: [{ resources: { bg_tiles: 4 } }] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(["MISSING_INPUT", "PERMISSION_DENIED"])("keeps WAV access details local for %s", code => {
  const source = join(tmpdir(), "privado", "Sino.wav");
  const diagnostic = JSON.stringify({ code, source, message: "Confira o arquivo." });
  const error = readAssetcInputError(`ERRO_ASSETC ${diagnostic}\r\n`, tmpdir(), []);
  expect(error).toBeInstanceOf(AssetcInputError);
  expect(error?.message).toBe('Arquivo "Sino.wav". Confira o arquivo.');
  const identity = { editor: "0.1.0-rc.15", platform: process.platform, arch: process.arch };
  expect(makeFailureReport("export", exportFailureDetails(error), identity)).toEqual({
    ...identity, schema: 1, id: expect.any(String), stage: "assetc", cause: code
  });
});
