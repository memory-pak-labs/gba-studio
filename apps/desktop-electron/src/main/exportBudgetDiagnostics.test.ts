import { expect, it } from "vitest";
import { buildProjectFromTemplate } from "../shared/projectTemplates.js";
import { createRoomInProject } from "../shared/roomsWorkspace.js";
import { prepareEngineProjectExport } from "./exportEngineProject.js";
import { spriteVramWarningLabels } from "../shared/spriteVramAnalysis.js";
import { ExportBudgetError, exportFailureDetails } from "./assetcInputError.js";
import { ensureWebExportRomSource } from "./exportWebProject.js";
import { makeFailureReport } from "./failureSharing.js";

const identity = { editor: "0.1.0-rc.14", platform: process.platform, arch: process.arch };
function project() {
  return createRoomInProject(buildProjectFromTemplate("empty", { name: "Privado" }), {
    id: "room", name: "Estação", sceneType: "custom", width: 30, height: 20
  });
}
const cases = [
  {
    cause: "SCENE_EXCEEDS_GBA_BACKGROUND_MAP", detail: /Estação.*65×20.*64×64.*Divida/,
    input: (over: boolean) => ({ scenas: [{ name: "Estação", sceneType: "custom", width: over ? 65 : 64, height: 20 }] })
  },
  {
    cause: "INVALID_TILE_INDEX", detail: /1023.*Estação.*1024.*[Rr]emapeie/,
    input: (over: boolean) => ({ scenas: [{ name: "Estação", sceneType: "custom", width: 30, height: 20,
      tilemap: Array(600).fill(over ? 1024 : 1023) }] })
  },
  {
    cause: "PALETTE_BANK_LIMIT_EXCEEDED", detail: /Painel.png.*17 bancos.*16 bancos.*Reduza/,
    input: (over: boolean) => ({ assets: [{ id: "bg", name: "Painel.png", kind: "Background", relativePath: "Painel.png",
      metadata: { colorMode: "4bpp", paletteBankCount: over ? 17 : 16 } }] })
  },
  {
    cause: "SPRITE_VRAM_OVERFLOW", detail: /Salto.*Heroi.png.*32 KB.*[Rr]eduza/,
    input: (over: boolean) => ({ animations: [{ name: "Salto", spriteSheet: "Heroi.png", frameWidth: 64, frameHeight: 64,
      frameCount: over ? 17 : 16, colorMode: "4bpp" }] })
  },
  {
    cause: "SPRITE_ASSET_NOT_TILE_ALIGNED", detail: /Rã.png.*17×32.*Ajuste/,
    input: (over: boolean) => ({ assets: [{ id: "hero", name: "Rã.png", kind: "Sprite", relativePath: "Rã.png",
      metadata: { width: over ? 17 : 16, height: 32 } }] })
  },
  {
    cause: "SPRITE_FRAME_NOT_TILE_ALIGNED", detail: /Pulo.*17×32.*Altere/,
    input: (over: boolean) => ({ animations: [{ name: "Pulo", spriteSheet: "Heroi.png", frameWidth: over ? 17 : 16, frameHeight: 32 }] })
  },
  {
    cause: "SPRITE_ASSET_COLOR_MODE_UNSUPPORTED", detail: /Rã.png.*24bpp.*Escolha/,
    input: (over: boolean) => ({ assets: [{ id: "hero", name: "Rã.png", relativePath: "Rã.png", kind: "Sprite", metadata: { colorMode: over ? "24bpp" : "4bpp" } }] })
  },
  {
    cause: "SPRITE_FRAME_COLOR_MODE_UNSUPPORTED", detail: /Pulo.*24bpp.*Escolha/,
    input: (over: boolean) => ({ animations: [{ name: "Pulo", spriteSheet: "Heroi.png", frameWidth: 16, frameHeight: 32, colorMode: over ? "24bpp" : "4bpp" }] })
  },
  {
    cause: "OBJ_SHARED_PALETTE_LIMIT_EXCEEDED", detail: /Rã.png.*208.*207.*Revise/,
    input: (over: boolean) => ({ assets: [{ id: "hero", name: "Rã.png", relativePath: "Rã.png", kind: "Sprite", metadata: { colorMode: "8bpp", maxVisibleColors: over ? 208 : 207 } }] })
  },
  {
    cause: "FOUR_BPP_PALETTE_BANK_REQUIRED", detail: /Sol.png.*17 cores.*Use até 16/,
    input: (over: boolean) => ({ assets: [{ id: "sky", name: "Sol.png", relativePath: "Sol.png", kind: "Background",
      metadata: { colorMode: "4bpp", paletteBankCount: 1, colorCount: over ? 17 : 16 } }] })
  },
  {
    cause: "SPRITE_METASPRITE_PART_NOT_TILE_ALIGNED", detail: /Pulo.*slice 3,0.*Use larguras/,
    input: (over: boolean) => ({ animations: [{ name: "Pulo", spriteSheet: "Heroi.png", frameWidth: 16, frameHeight: 32,
      frames: [{ frameIndex: 0, tiles: [{ x: 0, y: 0, sliceX: over ? 3 : 8, sliceY: 0, tileWidth: 8, tileHeight: 8 }] }] }] })
  },
  {
    cause: "SPRITE_METASPRITE_PART_LIMIT_EXCEEDED", detail: /Pulo.*33 partes.*Reduza/,
    input: (over: boolean) => ({ animations: [{ name: "Pulo", spriteSheet: "Heroi.png", frameWidth: 16, frameHeight: 32,
      frames: [{ frameIndex: 0, tiles: Array.from({ length: over ? 33 : 32 }, () => ({ x: 0, y: 0, sliceX: 0, sliceY: 0, tileWidth: 8, tileHeight: 8 })) }] }] })
  },
  {
    cause: "TERRAIN_INVALID", detail: /Estação.*BG1.*grama.*[Rr]estaure/,
    input: (over: boolean) => ({ scenas: [{ id: "room", name: "Estação", sceneType: "platformer", width: 30, height: 20,
      terrainCells: { BG1: over ? { 0: "grama" } : {} } }] })
  }
] as const;

it.each(cases)("reports $cause only for invalid input without disclosing project data", ({ cause, detail, input }) => {
  const good = prepareEngineProjectExport({ ...project(), ...input(false) });
  expect(good.error).toBeUndefined();
  expect(makeFailureReport("export", good, identity)).toBeNull();
  const blocked = prepareEngineProjectExport({ ...project(), ...input(true) });
  expect(blocked.generated).toBeUndefined();
  expect(blocked.exportCause).toBe(cause);
  expect(blocked.error).toMatch(detail);
  for (const stage of ["export", "web-export"] as const) {
    expect(makeFailureReport(stage, blocked, identity)).toEqual({
      schema: 1, id: expect.any(String), stage, cause, ...identity
    });
  }
});

it("respects streamed scenes, empty tiles and streamed sprite frames", () => {
  const data = project();
  const streamed = prepareEngineProjectExport({ ...data,
    scenas: [{ name: "Estação", sceneType: "platformer", width: 90, height: 20, tilemap: Array(1800).fill(-1) }],
    animations: [{ name: "Salto", spriteSheet: "Heroi.png", frameWidth: 64, frameHeight: 64, frameCount: 17 }],
    assets: [{ id: "hero", name: "Heroi.png", relativePath: "Heroi.png", kind: "Sprite", metadata: { streamFrames: true } }]
  });
  expect(streamed.exportCause).toBeUndefined();
  expect(streamed.error).toBeUndefined();
});

it("keeps the first blocking check and names the layer locally", () => {
  const blocked = prepareEngineProjectExport({ ...project(),
    scenas: [{ name: "Estação", width: 65, height: 20, layers: [{ mapping: "BG2", tilemap: [-2] }] }]
  });
  expect(blocked.exportCause).toBe("INVALID_TILE_INDEX");
  expect(blocked.error).toContain("Estação/BG2");
});

it("does not trust strings or report an export code in another stage", () => {
  const error = "SPRITE_VRAM_OVERFLOW";
  expect(makeFailureReport("export", { error }, identity)?.cause).toBe("UNKNOWN");
  expect(makeFailureReport("build", { error, exportCause: "SPRITE_VRAM_OVERFLOW" }, identity)?.cause).toBe("UNKNOWN");
  expect(makeFailureReport("export", { error, exportCause: "private" as never }, identity)?.cause).toBe("UNKNOWN");
  expect(makeFailureReport("export", { error, exportCause: "INVALID_TILE_INDEX", canceled: true }, identity)).toBeNull();
});

it("does not turn a wide frame notice into an overflow because of the animation name", () => {
  const data = { ...project(), animations: [{ name: spriteVramWarningLabels.highVRAMUsage,
    spriteSheet: "Heroi.png", frameWidth: 80, frameHeight: 16, frameCount: 1 }] };
  expect(prepareEngineProjectExport(data).exportCause).toBeUndefined();
});

it("retains the export cause through a required Web build but permits an optional ROM", async () => {
  const data = { ...project(), ...cases[0].input(true) };
  const blocked = prepareEngineProjectExport(data);
  const error = new ExportBudgetError(blocked.error!, blocked.exportCause!);
  const input = { data, romFileName: "jogo.gba", buildRom: () => Promise.reject(error) };
  const failure = await ensureWebExportRomSource({ ...input, requireRom: true }).catch(reason => reason);
  expect(failure).toBe(error);
  expect(makeFailureReport("web-export", exportFailureDetails(failure), identity)).toMatchObject({
    stage: "web-export", cause: cases[0].cause
  });
  await expect(ensureWebExportRomSource({ ...input, requireRom: false })).resolves.toMatchObject({
    source: "none", buildError: blocked.error
  });
});
