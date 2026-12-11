import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { readTrackerModuleForEditing } from "./trackerModuleImport.js";
import { createBlankModAsset } from "./importAssets.js";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { deriveAudioWorkspacePresentation } from "../shared/audioWorkspace.js";
import { editTrackerModuleInProject, prepareTrackerModuleForEditingInProject } from "../shared/trackerModuleEditing.js";
import { parseTrackerModule, readModInstrumentSample, writeTrackerModule } from "../shared/trackerModule.js";
import { makeEditableModFixture } from "../shared/trackerModuleFixtures.js";
import { makeXmFixture, makeItFixture } from "../shared/extendedTrackerFixtures.js";
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "tracker-read-")); roots.push(root);
  const original = makeEditableModFixture(16); await writeFile(path.join(root, "source.mod"), original);
  return { root, original, request: { projectPath: path.join(root, "project.gba-project"), audioID: "a", data: {
    audioItems: [{ id: "a", kind: "Musica", sourceAssetID: "s" }], assets: [{ id: "s", name: "source.mod", kind: "Audio", metadata: { source: "source.mod" } }] } } };
}

describe("new blank MOD", () => {
  it("creates one blank pattern and supplies the first instrument when the first note is authored", async () => {
    const { root, request } = await setup();
    await writeFile(request.projectPath, "{}");
    const { asset, song } = await createBlankModAsset({ projectPath: request.projectPath, reservedNames: [] }, () => "new-mod");
    expect(song.patterns).toHaveLength(1);
    expect(song.patternOrder).toEqual([song.patterns[0].id]);
    expect(song.patterns[0].steps).toBe(64);
    expect(song.patterns[0].channels).toHaveLength(4);
    expect(song.patterns[0].channels.every(channel => channel.notes.every(note => note === "---"))).toBe(true);
    expect(song.trackerModule.instruments.filter(instrument => instrument.length > 0)).toHaveLength(1);
    const original = await readFile(path.join(root, asset.relativePath));
    const starter = readModInstrumentSample(original, 1);
    expect(starter.samples.some(value => value > 0)).toBe(true);
    expect(starter.loop).toEqual({ start: 0, end: starter.samples.length });
    expect(song.trackerModule.sourceSha256).toBe(createHash("sha256").update(original).digest("hex"));

    const added = appendImportedAssetsToProject(request.data, [asset]);
    const editable = prepareTrackerModuleForEditingInProject(added, "audio-new-mod", song);
    expect(deriveAudioWorkspacePresentation(editable).items.find(item => item.id === "audio-new-mod")).toMatchObject({
      origin: "Composto", noteCount: 0, format: "MOD"
    });
    const pattern = song.patterns[0];
    const changed = editTrackerModuleInProject(editable, "audio-new-mod", {
      type: "cell", patternID: pattern.id, channelID: pattern.channels[0].id, row: 0, fields: { note: "C4" }
    });
    const editedSong = (changed.audioItems as Array<typeof song & { id: string }>).find(item => item.id === "audio-new-mod")!;
    const exported = writeTrackerModule(original, editedSong);
    const parsed = parseTrackerModule(exported, "MOD", song.trackerModule.sourceSha256);
    expect(parsed.patterns[0].channels[0].notes[0]).toBe("C4");
    expect(parsed.patterns[0].channels[0].trackerCells[0].instrument).toBe(1);
    expect(readModInstrumentSample(exported, 1)).toEqual(starter);
    expect(await readFile(path.join(root, asset.relativePath))).toEqual(original);
  });

  it("avoids existing and reserved names when two MODs are created together", async () => {
    const { root, request } = await setup();
    await writeFile(request.projectPath, "{}");
    const music = path.join(root, "Assets", "music");
    await mkdir(music, { recursive: true });
    const existing = path.join(music, "NOVA_MUSICA.MOD");
    await writeFile(existing, "existing");
    const args = { projectPath: request.projectPath, reservedNames: ["nova_musica 2.mod"] };
    const results = await Promise.all([createBlankModAsset(args, () => "first"), createBlankModAsset(args, () => "second")]);
    expect(results.map(result => result.asset.name).sort()).toEqual(["nova_musica 3.mod", "nova_musica 4.mod"]);
    expect(await readFile(existing, "utf8")).toBe("existing");
  });

  it("rejects a music folder linked outside the project", async () => {
    const { root, request } = await setup();
    await writeFile(request.projectPath, "{}");
    const outside = await mkdtemp(path.join(os.tmpdir(), "tracker-outside-")); roots.push(outside);
    await mkdir(path.join(root, "Assets"));
    await symlink(outside, path.join(root, "Assets", "music"), "junction");
    await expect(createBlankModAsset({ projectPath: request.projectPath, reservedNames: [] }, () => "outside")).rejects.toThrow(/pasta do projeto/);
    expect(await readdir(outside)).toEqual([]);
  });
});

describe("read-only tracker import", () => {
  it.each(["XM", "IT"] as const)("opens a read-only native %s source", async format => {
    const { root, request } = await setup(); const bytes = format === "XM" ? makeXmFixture() : makeItFixture();
    const source = `source.${format.toLowerCase()}`; await writeFile(path.join(root, source), bytes);
    request.data.assets[0].name = source; request.data.assets[0].metadata.source = source;
    const result = await readTrackerModuleForEditing(request); expect(result.error).toBeUndefined(); expect(result.song?.format).toBe(format);
    expect(await readFile(path.join(root, source))).toEqual(Buffer.from(bytes));
  });
  it("reads the source, instruments and 16 tracks and does not write to it", async () => {
    const { root, original, request } = await setup(); const result = await readTrackerModuleForEditing(request);
    expect(result.error).toBeUndefined(); expect(result.song?.patterns[0].channels).toHaveLength(16);
    expect(result.song?.trackerModule.sourceSha256).toBe(createHash("sha256").update(original).digest("hex"));
    expect(await readFile(path.join(root, "source.mod"))).toEqual(Buffer.from(original));
  });
  it("rejects a relative path and a symlink escaping the project", async () => {
    const { root, request } = await setup();
    request.data.assets[0].metadata.source = "../outside.mod";
    expect((await readTrackerModuleForEditing(request)).error).toMatch(/dentro da pasta/);
    const other = await mkdtemp(path.join(os.tmpdir(), "tracker-outside-")); roots.push(other);
    await writeFile(path.join(other, "outside.mod"), makeEditableModFixture()); await symlink(path.join(other, "outside.mod"), path.join(root, "linked.mod"));
    request.data.assets[0].metadata.source = "linked.mod";
    expect((await readTrackerModuleForEditing(request)).error).toMatch(/fora da pasta/);
  });
});
