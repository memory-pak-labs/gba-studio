import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { copyFilesIntoProjectAssets, copyReferenceImageIntoProjectAssets, reimportFileIntoProjectAsset } from "./importAssets.js";

import { decodeWav, encodeWav } from "../shared/wavEditing.js";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { createBlankProjectData } from "../shared/newProject.js";
import { buildAssetcAudioPackGeneration } from "../shared/engineProjectExport.js";
import { resolveAudioPlayback } from "./exportEngineProject.js";
import { encodeRgbaPng } from "./gifAnimationImport.js";
import { openProjectFile, saveProjectFileAtomically } from "./projectPersistence.js";
import { summarizeGBAProject } from "../shared/projectFile.js";
import { commitProjectAssetReplacement, markProjectSessionSaved, restoreProjectSessionHistory } from "../renderer/projectSession.js";

const testPng = (red: number) => encodeRgbaPng(1, 1, Uint8Array.of(red, 0, 0, 255));

const temporaryRoots: string[] = [];

async function makeTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const testWav = (amplitude = 0.25, count = 32) => Buffer.from(encodeWav({
  sampleRate: 31536, channels: [new Float32Array(count).fill(amplitude)], loop: null
}));

describe("short sound effect import", () => {
  it("converts a float WAV to PCM16 and preserves the source", async () => {
    const root = await makeTemporaryRoot("gbastudio-float-import-");
    const source = path.join(root, "Toque 32 bits.wav");
    const bytes = Buffer.alloc(52);
    testWav().copy(bytes, 0, 0, 44);
    bytes.writeUInt32LE(44, 4);
    bytes.writeUInt16LE(3, 20);
    bytes.writeUInt32LE(31536 * 4, 28);
    bytes.writeUInt16LE(4, 32);
    bytes.writeUInt16LE(32, 34);
    bytes.writeUInt32LE(8, 40);
    bytes.writeFloatLE(.25, 44);
    bytes.writeFloatLE(-.5, 48);
    await writeFile(source, bytes);
    const [asset] = await copyFilesIntoProjectAssets(path.join(root, "Demo.gba-project"), [source], () => "float", { scope: "audio" });
    expect(asset).toMatchObject({ name: "Toque 32 bits.wav", kind: "SFX" });
    const converted = await readFile(path.join(root, asset.relativePath));
    expect(converted.readUInt16LE(20)).toBe(1);
    expect(converted.readUInt16LE(34)).toBe(16);
    expect([...decodeWav(converted).channels[0]]).toEqual([.25, -.5]);
    await expect(readFile(source)).resolves.toEqual(bytes);
  });

  it("stores decoded effects with a WAV extension and keeps equally named originals distinct", async () => {
    const root = await makeTemporaryRoot("gbastudio-compressed-import-");
    const sources = [path.join(root, "click.mp3"), path.join(root, "click.ogg")];
    await Promise.all(sources.map((source, index) => writeFile(source, Uint8Array.of(index + 1))));
    const assets = await copyFilesIntoProjectAssets(path.join(root, "Demo.gba-project"), sources, () => "effect", {
      scope: "audio", sfxSampleRate: 22050,
      decodeSoundEffect: async (input, rate, maxFrames) => {
        expect(rate).toBe(22050);
        expect(maxFrames).toBe(65535);
        return Float32Array.of(input[0] / 4);
      }
    });
    expect(assets.map(asset => asset.name)).toEqual(["click.wav", "click 2.wav"]);
    for (const [index, asset] of assets.entries()) {
      const converted = decodeWav(await readFile(path.join(root, asset.relativePath)));
      expect(converted.sampleRate).toBe(22050);
      expect([...converted.channels[0]]).toEqual([(index + 1) / 4]);
    }
  });

  it("names invalid or oversized effects and removes earlier copies from the same selection", async () => {
    const root = await makeTemporaryRoot("gbastudio-reject-import-");
    const project = path.join(root, "project", "Demo.gba-project");
    const valid = path.join(root, "valid.wav");
    const corrupt = path.join(root, "Corrompido ação.wav");
    const long = path.join(root, "Longo.wav");
    await writeFile(valid, testWav());
    await writeFile(corrupt, "not a WAV");
    await writeFile(long, testWav(.25, 65536));
    await expect(copyFilesIntoProjectAssets(project, [valid, corrupt], () => "audio", { scope: "audio" }))
      .rejects.toThrow(/Corrompido ação\.wav.*truncado/i);
    await expect(readdir(path.join(root, "project", "Assets", "sfx"))).resolves.toEqual([]);
    await expect(copyFilesIntoProjectAssets(project, [long], () => "long"))
      .rejects.toThrow(/Longo\.wav.*65[. ]?535/i);
  });

  it("exports distinct samples for colliding filenames including audio already imported by older versions", async () => {
    const root = await makeTemporaryRoot("gbastudio-colliding-import-");
    const names = ["click a.wav", "click-a.wav", "click_a_2.wav"];
    const sources = names.map(name => path.join(root, name));
    await Promise.all(sources.map((source, index) => writeFile(source, testWav((index + 1) / 4))));
    let id = 0;
    const assets = await copyFilesIntoProjectAssets(path.join(root, "Game.gba-project"), sources, () => String(++id), { scope: "audio" });
    const imported = appendImportedAssetsToProject(createBlankProjectData({ name: "SFX" }), assets);
    const items = imported.audioItems as Record<string, unknown>[];
    expect(new Set(items.map(audio => audio.exportID)).size).toBe(3);
    const legacy = { ...imported, audioItems: items.map((audio, index) => ({ ...audio, exportID: index < 2 ? "click_a" : "click_a_2" })) };
    for (const data of [imported, legacy]) {
      const audioPack = buildAssetcAudioPackGeneration(data);
      expect(new Set(audioPack?.document.pcm.map(entry => entry.name)).size).toBe(3);
      expect(new Set(audioPack?.sourceCopies.map(entry => entry.output)).size).toBe(3);
      expect(names.map(name => resolveAudioPlayback(data.audioItems as Record<string, unknown>[], audioPack, name)?.index)).toEqual([0, 1, 2]);
    }
  });

  it("keeps imported effects distinct from generated paths for authored sample effects", () => {
    const data = createBlankProjectData({ name: "SFX" });
    const imported = appendImportedAssetsToProject(data, [
      { id: "external", name: "sfx_sample_kick.wav", relativePath: "Assets/sfx/sfx_sample_kick.wav", kind: "SFX", systemImage: "music.note" },
      { id: "kick", name: "kick.wav", relativePath: "Assets/sfx/kick.wav", kind: "SFX", systemImage: "music.note" }
    ]);
    const pack = buildAssetcAudioPackGeneration({
      ...imported,
      audioItems: [...imported.audioItems as Record<string, unknown>[], {
        id: "authored", name: "Processed Kick", kind: "SFX", synthesis: "PCM",
        pcmSfx: { source: "sample", sampleAssetID: "kick" }
      }]
    });
    expect(pack?.document.pcm.map(entry => entry.wav)).toEqual(["sfx_sample_kick.wav", "kick.wav", "sfx_sample_kick_2.wav"]);
    expect(pack?.sourceCopies.find(copy => copy.output.endsWith("sfx_sample_kick_2.wav"))?.id).toBe("kick");
  });

});

describe("asset import filesystem integration", () => {
  it.each([[16, 16], [32, 64], [48, 16]])("initializes a %i × %i sprite with its full image in the first frame", async (width, height) => {
    const root = await makeTemporaryRoot("gbastudio-import-sprite-size-");
    const sourcePath = path.join(root, "character.png");
    const projectPath = path.join(root, "project", "Demo.gba-project");
    const source = encodeRgbaPng(width, height, new Uint8Array(width * height * 4).fill(255));
    await writeFile(sourcePath, source);

    const assets = await copyFilesIntoProjectAssets(projectPath, [sourcePath], () => "character", { scope: "sprite" });
    const imported = appendImportedAssetsToProject({ assets: [], animations: [] }, assets);

    expect(imported.animations).toEqual([expect.objectContaining({
      spriteSheet: "character.png",
      frameWidth: width,
      frameHeight: height,
      frameCount: 1
    })]);
    await expect(readFile(sourcePath)).resolves.toEqual(source);
  });

  it("converts an RGB PNG to a non-interlaced RGBA PNG before saving the asset", async () => {
    const root = await makeTemporaryRoot("gbastudio-import-rgb-");
    const sourcePath = path.join(root, "fundo RGB.png");
    const projectPath = path.join(root, "project", "Demo.gba-project");
    const rgb = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGPYIKAGRAwQCgAbXgOZXwnpwQAAAABJRU5ErkJggg==", "base64");
    await writeFile(sourcePath, rgb);

    const [asset] = await copyFilesIntoProjectAssets(projectPath, [sourcePath], () => "background");
    expect(asset).toMatchObject({ name: "fundo RGB.png", kind: "Background" });
    const imported = await readFile(path.join(path.dirname(projectPath), asset.relativePath));
    expect([...imported.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
    expect(imported.readUInt32BE(16)).toBe(2);
    expect(imported.readUInt32BE(20)).toBe(2);
    await expect(readFile(sourcePath)).resolves.toEqual(rgb);
  });

  it("stores a selected BMP as a PNG in the tileset folder", async () => {
    const root = await makeTemporaryRoot("gbastudio-import-bmp-");
    const source = path.join(root, "Fundo de ação.bmp");
    const project = path.join(root, "project", "Demo.gba-project");
    const bmp = Buffer.from("Qk06AAAAAAAAADYAAAAoAAAAAQAAAAEAAAABABgAAAAAAAQAAAATCwAAEwsAAAAAAAAAAAAAAhjFAA==", "base64");
    await writeFile(source, bmp);

    const [asset] = await copyFilesIntoProjectAssets(project, [source], () => "tileset", { scope: "tileset" });
    expect(asset).toMatchObject({ name: "Fundo de ação.png", kind: "Tileset" });
    const output = await readFile(path.join(path.dirname(project), asset.relativePath));
    expect([...output.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
    await expect(readFile(source)).resolves.toEqual(bmp);
  });

  it("identifies the broken image and rolls back the whole import selection", async () => {
    const root = await makeTemporaryRoot("gbastudio-import-corrupt-image-");
    const projectPath = path.join(root, "project", "Demo.gba-project");
    const good = path.join(root, "hero.png");
    const bad = path.join(root, "quebrado açao.png");
    await writeFile(good, testPng(80));
    await writeFile(bad, testPng(80).subarray(0, 36));

    await expect(copyFilesIntoProjectAssets(projectPath, [good, bad], () => "test"))
      .rejects.toThrow("quebrado açao.png");
    await expect(readdir(path.join(root, "project", "Assets", "sprites"))).resolves.toEqual([]);
    expect(await readFile(bad)).toEqual(testPng(80).subarray(0, 36));
  });

  it("copies selected files into their project asset category folder", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-electron-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(sourceRoot, "hero.png");
    await writeFile(projectPath, "{}", "utf8");
    await writeFile(sourcePath, testPng(100));

    const result = await copyFilesIntoProjectAssets(projectPath, [sourcePath], () => "asset-1");

    expect(result).toEqual([
      {
        id: "asset-1",
        imageSize: { width: 1, height: 1 },
        name: "hero.png",
        relativePath: "Assets/sprites/hero.png",
        kind: "Sprite",
        systemImage: "photo"
      }
    ]);
    await expect(readFile(path.join(projectRoot, "Assets", "sprites", "hero.png"))).resolves.toEqual(testPng(100));
  });

  it("routes imported assets by kind into physical project folders", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-electron-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePaths = [
      path.join(sourceRoot, "sprites", "hero.png"),
      path.join(sourceRoot, "tilesets", "village.png"),
      path.join(sourceRoot, "ui", "dialogue_box.png"),
      path.join(sourceRoot, "emotes", "Smile.png"),
      path.join(sourceRoot, "music", "theme.mod"),
      path.join(sourceRoot, "sfx", "confirm.wav")
    ];
    await writeFile(projectPath, "{}", "utf8");
    for (const sourcePath of sourcePaths) {
      await mkdir(path.dirname(sourcePath), { recursive: true });
      const extension = path.extname(sourcePath);
      const bytes = extension === ".png" ? testPng(100) : extension === ".wav" ? testWav() : path.basename(sourcePath);
      await writeFile(sourcePath, bytes);
    }

    let nextID = 1;
    const result = await copyFilesIntoProjectAssets(projectPath, sourcePaths, () => `asset-${nextID++}`);

    expect(result).toEqual([
      { id: "asset-1", imageSize: { width: 1, height: 1 }, name: "hero.png", relativePath: "Assets/sprites/hero.png", kind: "Sprite", systemImage: "photo" },
      { id: "asset-2", name: "village.png", relativePath: "Assets/tilesets/village.png", kind: "Tileset", systemImage: "photo" },
      { id: "asset-3", name: "dialogue_box.png", relativePath: "Assets/ui/dialogue_box.png", kind: "UI", systemImage: "photo" },
      { id: "asset-4", name: "Smile.png", relativePath: "Assets/emotes/Smile.png", kind: "Emote", systemImage: "photo" },
      { id: "asset-5", name: "theme.mod", relativePath: "Assets/music/theme.mod", kind: "Musica", systemImage: "music.note" },
      { id: "asset-6", name: "confirm.wav", relativePath: "Assets/sfx/confirm.wav", kind: "SFX", systemImage: "music.note" }
    ]);
    for (const asset of result) {
      const expected = path.extname(asset.name) === ".png" ? testPng(100) : asset.kind === "SFX" ? testWav() : Buffer.from(asset.name);
      await expect(readFile(path.join(projectRoot, asset.relativePath))).resolves.toEqual(expected);
    }
  });

  it("forces tileset kind when requested", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-electron-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(sourceRoot, "hero.png");
    await writeFile(projectPath, "{}", "utf8");
    await writeFile(sourcePath, testPng(100));

    const result = await copyFilesIntoProjectAssets(projectPath, [sourcePath], () => "asset-1", { forcedKind: "Tileset" });

    expect(result).toEqual([
      {
        id: "asset-1",
        name: "hero.png",
        relativePath: "Assets/tilesets/hero.png",
        kind: "Tileset",
        systemImage: "photo"
      }
    ]);
    await expect(readFile(path.join(projectRoot, "Assets", "tilesets", "hero.png"))).resolves.toEqual(testPng(100));
  });

  it("uses a numbered filename when the destination already exists", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-electron-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(sourceRoot, "hero.png");
    await mkdir(path.join(projectRoot, "Assets", "sprites"), { recursive: true });
    await writeFile(projectPath, "{}", "utf8");
    await writeFile(path.join(projectRoot, "Assets", "sprites", "hero.png"), "existing", "utf8");
    await writeFile(sourcePath, testPng(110));

    const result = await copyFilesIntoProjectAssets(projectPath, [sourcePath], () => "asset-2");

    expect(result[0]).toMatchObject({
      id: "asset-2",
      name: "hero 2.png",
      relativePath: "Assets/sprites/hero 2.png"
    });
    await expect(readFile(path.join(projectRoot, "Assets", "sprites", "hero.png"), "utf8")).resolves.toBe("existing");
    await expect(readFile(path.join(projectRoot, "Assets", "sprites", "hero 2.png"))).resolves.toEqual(testPng(110));
  });

  it("preserves distinct file contents when simultaneous imports share a name", async () => {
    const root = await makeTemporaryRoot("gbastudio-concurrent-import-");
    const projectPath = path.join(root, "project", "Demo.gba-project");
    const sources = await Promise.all(["red", "blue", "green"].map(async (color, index) => {
      const directory = path.join(root, color);
      await mkdir(directory);
      const source = path.join(directory, "hero.png");
      const bytes = testPng(index * 80);
      await writeFile(source, bytes);
      return { color, source, bytes };
    }));

    const copies = await Promise.all(sources.map(async ({ color, source, bytes }) => {
      const [asset] = await copyFilesIntoProjectAssets(projectPath, [source], () => color);
      await expect(readFile(path.resolve(path.dirname(projectPath), asset!.relativePath))).resolves.toEqual(bytes);
      return asset!.name;
    }));
    expect(copies.sort()).toEqual(["hero 2.png", "hero 3.png", "hero.png"]);
  });

  it("rolls back copied assets and converted instruments when a later file fails", async () => {
    const { soundFontFixture } = await import("../testFixtures/soundFont.js");
    const root = await makeTemporaryRoot("gbastudio-failed-import-");
    const projectDirectory = path.join(root, "project");
    const sprites = path.join(projectDirectory, "Assets", "sprites");
    await mkdir(sprites, { recursive: true });
    await writeFile(path.join(sprites, "hero.png"), testPng(40));
    const sprite = path.join(root, "hero.png");
    const soundFont = path.join(root, "instrument.sf2");
    const invalid = path.join(root, "invalid.sf2");
    await writeFile(sprite, testPng(80));
    await writeFile(soundFont, soundFontFixture());
    await writeFile(invalid, "not a SoundFont");

    await expect(copyFilesIntoProjectAssets(path.join(projectDirectory, "Demo.gba-project"), [sprite, soundFont, invalid], () => "new"))
      .rejects.toThrow(/SoundFont/);
    expect(await readdir(sprites)).toEqual(["hero.png"]);
    expect(await readFile(path.join(sprites, "hero.png"))).toEqual(testPng(40));
    expect(await readdir(path.join(projectDirectory, "Assets", "audio"))).toEqual([]);
  });

  it("uses the file extension to distinguish images and documents from audio", async () => {
    const root = await makeTemporaryRoot("gbastudio-import-kind-");
    const music = path.join(root, "Músicas");
    await mkdir(music);
    const sources = ["cover.png", "notes.txt", "song.wav"].map(name => path.join(music, name));
    await writeFile(sources[0]!, testPng(80));
    await writeFile(sources[1]!, "notes");
    await writeFile(sources[2]!, testWav());

    const assets = await copyFilesIntoProjectAssets(path.join(root, "project", "Demo.gba-project"), sources, () => "asset");
    expect(assets.map(asset => asset.kind)).toEqual(["Sprite", "Arquivo", "SFX"]);
  });

  it.each([
    { scope: "audio" as const, file: "hero.png", message: '"hero.png" tem uma extensão de áudio incompatível' },
    { scope: "sprite" as const, file: "intro.wav", message: "intro.wav" },
    { scope: "tileset" as const, file: "bank.sf2", message: "bank.sf2" }
  ])("rejects $file from the $scope picker before copying it", async ({ scope, file, message }) => {
    const root = await makeTemporaryRoot("gbastudio-import-scope-");
    const source = path.join(root, file);
    const projectDirectory = path.join(root, "project");
    await writeFile(source, testPng(100));
    await expect(copyFilesIntoProjectAssets(path.join(projectDirectory, "Demo.gba-project"), [source], () => "asset", { scope }))
      .rejects.toThrow(message);
    await expect(readdir(projectDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps both physical versions and follows undo, redo, save, reopen and Save As", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-electron-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(sourceRoot, "hero-updated.png");
    const relativePath = "Assets/sprites/hero.png";
    await mkdir(path.dirname(path.join(projectRoot, relativePath)), { recursive: true });
    const oldPixels = testPng(0);
    const newPixels = testPng(255);
    await writeFile(path.join(projectRoot, relativePath), oldPixels);
    await writeFile(sourcePath, newPixels);
    const data = {
      name: "Demo", assets: [{ id: "hero", name: "hero.png", kind: "Sprite", metadata: { source: relativePath } }],
      animations: [{ name: "idle", spriteSheet: "hero.png" }]
    };
    const project = { data, summary: summarizeGBAProject(data) };
    await saveProjectFileAtomically(projectPath, project);

    const replacement = await reimportFileIntoProjectAsset(projectPath, sourcePath, relativePath, () => "replacement");
    expect(replacement.relativePath).not.toBe(relativePath);
    await expect(readFile(path.join(projectRoot, relativePath))).resolves.toEqual(oldPixels);
    await expect(readFile(path.join(projectRoot, replacement.relativePath))).resolves.toEqual(newPixels);
    const stillSaved = await openProjectFile(projectPath);
    expect(stillSaved.project?.data).toMatchObject({ assets: [{ metadata: { source: relativePath } }] });

    const initial = markProjectSessionSaved({ identity: {}, project, path: projectPath, dirty: false, undoStack: [], redoStack: [] }, projectPath, data);
    const applied = commitProjectAssetReplacement(initial, initial, projectPath, "hero", relativePath, replacement)!;
    expect(applied.project.data).toMatchObject({ assets: [{ id: "hero", name: "hero.png", metadata: { source: replacement.relativePath } }] });
    expect(applied.project.data.animations).toEqual(data.animations);
    const undone = restoreProjectSessionHistory(applied, "undo");
    expect(undone.dirty).toBe(false);
    expect(undone.project.data).toMatchObject({ assets: [{ metadata: { source: relativePath } }] });
    const redone = restoreProjectSessionHistory(undone, "redo");
    expect(redone.dirty).toBe(true);
    await saveProjectFileAtomically(projectPath, redone.project);
    const reopened = await openProjectFile(projectPath);
    expect(reopened.project?.data).toMatchObject({ assets: [{ metadata: { source: replacement.relativePath } }] });

    const secondCopy = path.join(await makeTemporaryRoot("gbastudio-save-as-"), "Copy.gba-project");
    await saveProjectFileAtomically(secondCopy, redone.project, { sourceProjectPath: projectPath });
    await expect(readFile(path.join(path.dirname(secondCopy), replacement.relativePath))).resolves.toEqual(newPixels);
  });

  it("rejects an incompatible or invalid replacement before writing into the project", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-replacement-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-source-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(sourceRoot, "different.mp3");
    const invalidPngPath = path.join(sourceRoot, "invalid.png");
    const relativePath = "Assets/backgrounds/menu.png";
    const oldPixels = testPng(0);
    await mkdir(path.dirname(path.join(projectRoot, relativePath)), { recursive: true });
    await writeFile(path.join(projectRoot, relativePath), oldPixels);
    await writeFile(sourcePath, "ID3");
    await writeFile(invalidPngPath, testPng(255).subarray(0, 30));

    await expect(reimportFileIntoProjectAsset(projectPath, sourcePath, relativePath, () => "replacement")).rejects.toThrow(/formato/);
    await expect(reimportFileIntoProjectAsset(projectPath, invalidPngPath, relativePath, () => "replacement")).rejects.toThrow("invalid.png");
    await expect(readFile(path.join(projectRoot, relativePath))).resolves.toEqual(oldPixels);
    await expect(readdir(path.join(projectRoot, "Assets"))).resolves.toEqual(["backgrounds"]);
  });

  it("normalizes a revision for a legacy JPEG while leaving the original asset source intact", async () => {
    const root = await makeTemporaryRoot("gbastudio-legacy-image-");
    const projectPath = path.join(root, "Demo.gba-project");
    const previous = "Assets/backgrounds/fundo.jpg";
    const source = path.join(root, "selecionado.png");
    await mkdir(path.dirname(path.join(root, previous)), { recursive: true });
    await writeFile(path.join(root, previous), "previous resource");
    await writeFile(source, testPng(90));

    const revision = await reimportFileIntoProjectAsset(projectPath, source, previous, () => "revision");
    expect(revision.name).toBe("fundo.jpg");
    expect(revision.relativePath).toMatch(/^Assets\/revisions\/asset-[^/]+\/fundo\.png$/);
    await expect(readFile(path.join(root, revision.relativePath))).resolves.toEqual(testPng(90));
    await expect(readFile(path.join(root, previous), "utf8")).resolves.toBe("previous resource");
  });

  it("keeps the previous audio and rejects a different file masquerading as WAV", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-wav-project-");
    const sourceRoot = await makeTemporaryRoot("gbastudio-wav-source-");
    const relativePath = "Assets/audio/menu-navegar-v1.wav";
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const sourcePath = path.join(process.cwd(), "default-assets/templates/exemplo-gba/Assets/audio/menu-confirmar-v1.wav");
    const original = await readFile(path.join(process.cwd(), "default-assets/templates/exemplo-gba", relativePath));
    const target = path.join(projectRoot, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, original);
    const fakeWav = path.join(sourceRoot, "broken.wav");
    await writeFile(fakeWav, "Not a WAV");

    await expect(reimportFileIntoProjectAsset(projectPath, fakeWav, relativePath, () => "invalid")).rejects.toThrow(/conteúdo/);
    const replacement = await reimportFileIntoProjectAsset(projectPath, sourcePath, relativePath, () => "wav");
    expect(replacement).toMatchObject({ name: "menu-navegar-v1.wav", kind: "SFX" });
    await expect(readFile(target)).resolves.toEqual(original);
    await expect(readFile(path.join(projectRoot, replacement.relativePath))).resolves.toEqual(await readFile(sourcePath));
  });

  it("rejects writing replacements outside the project through a linked Assets folder", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-replacement-");
    const otherRoot = await makeTemporaryRoot("gbastudio-outside-");
    const sourcePath = path.join(otherRoot, "updated.png");
    await writeFile(sourcePath, testPng(255));
    await symlink(otherRoot, path.join(projectRoot, "Assets"), "junction");

    await expect(reimportFileIntoProjectAsset(path.join(projectRoot, "Demo.gba-project"), sourcePath, "Assets/menu.png", () => "replacement")).rejects.toThrow(/pasta do projeto/);
    await expect(readdir(otherRoot)).resolves.toEqual(["updated.png"]);
  });

  it("copies a project reference image into Assets using the requested sprite file name", async () => {
    const projectRoot = await makeTemporaryRoot("gbastudio-electron-project-");
    const projectPath = path.join(projectRoot, "Demo.gba-project");
    const referencePath = path.join(projectRoot, "References", "hero_reference.png");
    await mkdir(path.dirname(referencePath), { recursive: true });
    await writeFile(projectPath, "{}", "utf8");
    await writeFile(referencePath, testPng(120));

    const result = await copyReferenceImageIntoProjectAssets({
      projectPath,
      referenceAssetName: "References/hero_reference.png",
      spriteSheetName: "hero.png"
    });

    expect(result).toEqual({
      name: "hero.png",
      relativePath: "Assets/sprites/hero.png"
    });
    await expect(readFile(path.join(projectRoot, "Assets", "sprites", "hero.png"))).resolves.toEqual(testPng(120));
  });
});


describe("SoundFont project import", () => {
  it("converts SF2 into portable samples and a persistent instrument bank", async () => {
    const { soundFontFixture } = await import("../testFixtures/soundFont.js");
    const { appendImportedAssetsToProject } = await import("../shared/filesWorkspace.js");
    const { createBlankProjectData } = await import("../shared/newProject.js");
    const { splitProjectResources, joinSplitProjectResources } = await import("../shared/projectResourceFormat.js");
    const root = await makeTemporaryRoot("sf2-import-");
    const source = path.join(root, "bank.sf2"); await writeFile(source, soundFontFixture({ loop: true }));
    const imported = await copyFilesIntoProjectAssets(path.join(root, "Game.gba-project"), [source], () => "sample-a");
    expect(imported).toHaveLength(1);
    expect(imported[0]).toMatchObject({ kind: "Audio", metadata: { soundFontInstrument: { sampleRootNote: "C4", sampleLoop: true } } });
    const wav = await readFile(path.join(root, imported[0].relativePath)); expect(wav.includes(Buffer.from("smpl"))).toBe(true);
    const data = appendImportedAssetsToProject(createBlankProjectData({ name: "SF2" }), imported);
    expect(data.audioInstruments).toEqual([expect.objectContaining({ id: "sf2-sample-a", sampleAssetID: "sample-a", sampleRootNote: "C4", sampleLoop: true })]);
    expect(data.audioItems).toEqual([]);
    const split = splitProjectResources(data);
    expect(joinSplitProjectResources(split.manifest, split.resources).audioInstruments).toEqual(data.audioInstruments);
  });
});
