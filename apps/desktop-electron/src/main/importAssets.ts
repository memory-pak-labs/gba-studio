import { constants } from "node:fs";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { ImportAssetsRequest, ImportedAssetFile } from "../shared/ipc.js";
import { assetKindForFileName, systemImageForAssetKind } from "../shared/filesWorkspace.js";
import { normalizeSoundEffect, SFX_EXTENSIONS, type DecodeSoundEffect } from "./soundEffectImport.js";
import { convertSoundFont } from "./soundFont.js";
import { validateAssetReplacement } from "./assetReplacementFormat.js";
import { IMAGE_IMPORT_EXTENSIONS, pngAssetFilename, withImportedPng } from "./assetImageImport.js";
import { inspectAssetFile } from "./inspectAssetFile.js";
import { resolvePluginPathWithinRoot } from "../shared/pluginPathContainment.js";
import { createBlankModSource, parseTrackerModule } from "../shared/trackerModule.js";
import type { BlankModAsset, CreateBlankModRequest } from "../shared/trackerModuleEditing.js";

const ASSETS_FOLDER_NAME = "Assets";
const MUSIC_EXTENSIONS = ["it", "mod", "s3m", "xm"];
export const AUDIO_IMPORT_EXTENSIONS = ["sf2", ...MUSIC_EXTENSIONS, ...SFX_EXTENSIONS];

export type AssetIDFactory = () => string;

export interface CopyReferenceImageIntoProjectAssetsOptions {
  projectPath: string;
  referenceAssetName: string;
  spriteSheetName: string;
}

export interface CopiedReferenceImageAsset {
  name: string;
  relativePath: string;
}

async function copyToAvailablePath(
  sourcePath: string,
  assetsDirectory: string,
  fileName: string,
  reservedNames?: ReadonlySet<string>
): Promise<string> {
  const parsed = path.parse(fileName);
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? fileName : `${parsed.name} ${index}${parsed.ext}`;
    if (reservedNames?.has(name.toLowerCase())) continue;
    const destination = path.join(assetsDirectory, name);
    try {
      await copyFile(sourcePath, destination, constants.COPYFILE_EXCL);
      return destination;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

function fileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf(".");
  return dotIndex >= 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
}

function sourcePathTokens(sourcePath: string): string[] {
  return sourcePath
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[\\/._\-\s]+/)
    .filter(Boolean);
}

function tokenMatches(sourcePath: string, candidates: string[]): boolean {
  const tokens = sourcePathTokens(sourcePath);
  return candidates.some((candidate) => tokens.includes(candidate));
}

function importedAssetKindForSourcePath(sourcePath: string): string {
  const extension = fileExtension(sourcePath);

  if (MUSIC_EXTENSIONS.includes(extension)) return "Musica";
  if (SFX_EXTENSIONS.includes(extension)) {
    return "SFX";
  }

  if (IMAGE_IMPORT_EXTENSIONS.includes(extension)) {
    if (tokenMatches(sourcePath, ["background", "backgrounds", "fundo", "fundos"])) {
      return "Background";
    }
    if (tokenMatches(sourcePath, ["tile", "tiles", "tileset", "tilesets", "tilemap"])) {
      return "Tileset";
    }
    if (tokenMatches(sourcePath, ["ui", "dialogue", "dialogo", "dialogos", "dialog", "box", "frame", "cursor", "selector", "seletor"])) {
      return "UI";
    }
    if (tokenMatches(sourcePath, ["emote", "emotes", "emoji", "emojis", "emotion", "square"])) {
      return "Emote";
    }
    return "Sprite";
  }

  return assetKindForFileName(sourcePath);
}

function assetFolderForKind(kind: string): string {
  switch (kind) {
    case "Sprite":
      return "sprites";
    case "Tileset":
      return "tilesets";
    case "UI":
      return "ui";
    case "Emote":
      return "emotes";
    case "Background":
    case "Fundo":
      return "backgrounds";
    case "Animation Source":
      return "animations";
    case "Musica":
      return "music";
    case "SFX":
      return "sfx";
    case "Audio":
      return "audio";
    default:
      return "files";
  }
}

function assetsRelativePath(folderName: string, fileName: string): string {
  return `${ASSETS_FOLDER_NAME}/${folderName}/${fileName}`;
}

export async function createBlankModAsset(
  { projectPath, reservedNames }: CreateBlankModRequest,
  makeAssetID: AssetIDFactory
): Promise<BlankModAsset> {
  if (!path.isAbsolute(projectPath) || !(await stat(projectPath).catch(() => null))?.isFile()) {
    throw new Error("Salve o projeto antes de criar um MOD.");
  }
  const kind = "Musica";
  const folder = assetFolderForKind(kind);
  const directory = await resolvePluginPathWithinRoot(path.dirname(projectPath), `${ASSETS_FOLDER_NAME}/${folder}`);
  if (!directory) throw new Error("A pasta de músicas precisa estar dentro da pasta do projeto.");
  await mkdir(directory, { recursive: true });
  const occupiedNames = new Set([...reservedNames, ...await readdir(directory)].map(name => name.toLowerCase()));
  const bytes = createBlankModSource();
  const song = parseTrackerModule(bytes, "MOD", createHash("sha256").update(bytes).digest("hex"));
  const id = makeAssetID();
  const temporary = await mkdtemp(path.join(os.tmpdir(), "gbastudio-new-mod-"));
  try {
    const filename = "nova_musica.mod";
    const source = path.join(temporary, filename);
    await writeFile(source, bytes);
    const destination = await copyToAvailablePath(source, directory, filename, occupiedNames);
    const name = path.basename(destination);
    return {
      asset: { id, name, relativePath: assetsRelativePath(folder, name), kind, systemImage: systemImageForAssetKind(kind),
        metadata: { generatedBy: "gba-studio" } },
      song
    };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

function projectRelativeSourcePath(projectPath: string, source: string): string {
  if (path.isAbsolute(source)) {
    return source;
  }

  return path.resolve(path.dirname(projectPath), source);
}

export interface CopyFilesIntoProjectAssetsOptions {
  forcedKind?: string;
  scope?: ImportAssetsRequest["scope"];
  sfxSampleRate?: number | null;
  decodeSoundEffect?: DecodeSoundEffect;
}

async function copySoundFont(
  sourcePath: string,
  projectDirectory: string,
  makeAssetID: AssetIDFactory,
  createdPaths: string[]
): Promise<ImportedAssetFile[]> {
  if ((await stat(sourcePath)).size > 128 * 1024 * 1024) throw new Error("SoundFont: banco maior que 128 MiB.");
  const converted = convertSoundFont(await readFile(sourcePath), path.basename(sourcePath));
  const audioDirectory = path.join(projectDirectory, ASSETS_FOLDER_NAME, "audio");
  await mkdir(audioDirectory, { recursive: true });
  const directory = await mkdtemp(path.join(audioDirectory, "sf2-"));
  createdPaths.push(directory);
  const folder = path.basename(directory);
  const generated: ImportedAssetFile[] = [];
  for (const [index, instrument] of converted.instruments.entries()) {
    const fileName = `zone-${index + 1}.wav`;
    await writeFile(path.join(directory, fileName), instrument.wav, { flag: "wx" });
    generated.push({
      id: makeAssetID(),
      name: `${folder}-${fileName}`,
      relativePath: `${ASSETS_FOLDER_NAME}/audio/${folder}/${fileName}`,
      kind: "Audio",
      systemImage: "music.note",
      metadata: {
        soundFontInstrument: { name: instrument.name, sampleRootNote: instrument.rootNote, sampleLoop: instrument.loop, envelope: "Soft ADSR" },
        soundFont: { sourceName: path.basename(sourcePath), sourceSha256: converted.sourceSha256, copyright: converted.copyright,
          preset: instrument.preset, bank: instrument.bank, keyRange: instrument.keyRange, velocityRange: instrument.velocityRange,
          warnings: converted.warnings }
      }
    });
  }
  return generated;
}

async function copySoundEffect(
  sourcePath: string, assetsDirectory: string, options: CopyFilesIntoProjectAssetsOptions
): Promise<string> {
  const bytes = await normalizeSoundEffect(sourcePath, options.sfxSampleRate ?? null, options.decodeSoundEffect);
  const temporary = await mkdtemp(path.join(os.tmpdir(), "gbastudio-import-sfx-"));
  try {
    const staged = path.join(temporary, "effect.wav");
    await writeFile(staged, bytes);
    const filename = `${path.parse(sourcePath).name}.wav`;
    return await copyToAvailablePath(staged, assetsDirectory, filename);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

export async function copyFilesIntoProjectAssets(
  projectPath: string,
  sourcePaths: string[],
  makeAssetID: AssetIDFactory,
  options: CopyFilesIntoProjectAssetsOptions = {}
): Promise<ImportedAssetFile[]> {
  const { scope } = options;
  if (scope === "audio") {
    const unsupported = sourcePaths.find(source => !AUDIO_IMPORT_EXTENSIONS.includes(fileExtension(source)));
    if (unsupported) throw new Error(`O arquivo "${path.basename(unsupported)}" tem uma extensão de áudio incompatível.`);
  }
  if (scope === "sprite" || scope === "tileset") {
    const unsupported = sourcePaths.find(source => !IMAGE_IMPORT_EXTENSIONS.includes(fileExtension(source)));
    if (unsupported) throw new Error(`O arquivo "${path.basename(unsupported)}" não é uma imagem de um formato compatível.`);
  }

  const projectDirectory = path.dirname(projectPath);
  const forcedKind = options.forcedKind ?? (scope === "tileset" ? "Tileset" : scope === "sprite" ? "Sprite" : undefined);
  const importedAssets: ImportedAssetFile[] = [];
  const createdPaths: string[] = [];
  try {
    for (const sourcePath of sourcePaths) {
      if (fileExtension(sourcePath) === "sf2") {
        importedAssets.push(...await copySoundFont(sourcePath, projectDirectory, makeAssetID, createdPaths));
        continue;
      }
      const kind = forcedKind ?? importedAssetKindForSourcePath(sourcePath);
      const assetFolder = assetFolderForKind(kind);
      const assetsDirectory = path.join(projectDirectory, ASSETS_FOLDER_NAME, assetFolder);
      await mkdir(assetsDirectory, { recursive: true });
      const filename = path.basename(sourcePath);
      const extension = fileExtension(filename);
      const destination = kind === "SFX" && SFX_EXTENSIONS.includes(extension)
        ? await copySoundEffect(sourcePath, assetsDirectory, options)
        : IMAGE_IMPORT_EXTENSIONS.includes(extension) || kind === "Tileset" || kind === "Sprite"
          ? await withImportedPng(sourcePath, png => copyToAvailablePath(png, assetsDirectory, pngAssetFilename(filename)))
          : await copyToAvailablePath(sourcePath, assetsDirectory, filename);
      createdPaths.push(destination);

      const name = path.basename(destination);
      const image = kind === "Sprite" ? await inspectAssetFile({ projectPath, source: destination }) : null;
      importedAssets.push({
        id: makeAssetID(),
        ...(image?.width && image.height ? { imageSize: { width: image.width, height: image.height } } : {}),
        name,
        relativePath: assetsRelativePath(assetFolder, name),
        kind,
        systemImage: systemImageForAssetKind(kind)
      });
    }
  } catch (error) {
    await Promise.allSettled(createdPaths.map(created => rm(created, { recursive: true, force: true })));
    throw error;
  }

  return importedAssets;
}

export async function reimportFileIntoProjectAsset(
  projectPath: string,
  sourcePath: string,
  relativePath: string,
  makeAssetID: AssetIDFactory
): Promise<ImportedAssetFile> {
  const projectDirectory = path.resolve(path.dirname(projectPath));
  const currentSource = relativePath.replaceAll("\\", "/");
  const name = path.posix.basename(currentSource);
  if (!name || name === "." || name === "..") throw new Error("O destino de reimportacao precisa permanecer dentro da pasta do projeto.");
  // Dedicated animated assets keep their source format and existing replacement rules.
  const normalizeImage = ["png", "jpg", "jpeg", "bmp", "webp"].includes(fileExtension(name));
  const storedName = normalizeImage ? pngAssetFilename(name) : name;
  const revisionsPath = `${ASSETS_FOLDER_NAME}/revisions`;
  const revisionsDirectory = await resolvePluginPathWithinRoot(projectDirectory, revisionsPath);
  if (!revisionsDirectory) throw new Error("O destino de reimportacao precisa permanecer dentro da pasta do projeto.");

  if (normalizeImage && !IMAGE_IMPORT_EXTENSIONS.includes(fileExtension(sourcePath))) {
    throw new Error(`O arquivo "${path.basename(sourcePath)}" não é uma imagem de um formato compatível.`);
  }
  const bytes = normalizeImage ? await withImportedPng(sourcePath, png => readFile(png)) : await readFile(sourcePath);
  if (!normalizeImage) validateAssetReplacement(bytes, sourcePath, name);

  const id = makeAssetID();
  await mkdir(revisionsDirectory, { recursive: true });
  const revisionDirectory = await mkdtemp(path.join(revisionsDirectory, "asset-"));
  try {
    // The previous file can still be used by the saved project or an undo entry.
    await writeFile(path.join(revisionDirectory, storedName), bytes, { flag: "wx" });
  } catch (error) {
    await rm(revisionDirectory, { recursive: true, force: true });
    throw error;
  }

  const kind = importedAssetKindForSourcePath(currentSource);
  return {
    id,
    name,
    relativePath: `${revisionsPath}/${path.basename(revisionDirectory)}/${storedName}`,
    kind,
    systemImage: systemImageForAssetKind(kind)
  };
}

export async function copyReferenceImageIntoProjectAssets(
  options: CopyReferenceImageIntoProjectAssetsOptions
): Promise<CopiedReferenceImageAsset> {
  const projectDirectory = path.dirname(options.projectPath);
  const assetsDirectory = path.join(projectDirectory, ASSETS_FOLDER_NAME, "sprites");
  await mkdir(assetsDirectory, { recursive: true });

  const sourcePath = projectRelativeSourcePath(options.projectPath, options.referenceAssetName);
  const filename = pngAssetFilename(path.basename(options.spriteSheetName));
  const destination = await withImportedPng(sourcePath, png => copyToAvailablePath(png, assetsDirectory, filename));

  const name = path.basename(destination);
  return {
    name,
    relativePath: assetsRelativePath("sprites", name)
  };
}
