import { describe, expect, it } from "vitest";
import { createBlankProjectData } from "./newProject.js";
import { audioContractIssues } from "./audioContract.js";
import { suggestAudioItemName, createAudioPatternInProject, createAudioItemInProject, createAudioChannelInProject, updateAudioChannelFieldsInProject, updateAudioChannelNoteInProject, deriveAudioWorkspacePresentation, deriveAudioNoteAudition } from "./audioWorkspace.js";
import { buildAssetcAudioPackGeneration, compileComposedMusicaToTracker } from "./engineProjectExport.js";
import { defaultPcmSfx, pcmInstrumentSource, renderPcmSfx, updatePcmSfxInProject } from "./audioPcm.js";
import { planAssetDeletion, resolveAssetDeletion } from "./assetDeletion.js";

const blank = () => createBlankProjectData({ name: "PCM composer", includeStarterContent: false });
function song() {
  return createAudioItemInProject(blank(), { id: "song", name: "Tema PCM", kind: "Musica", synthesis: "PCM" });
}

describe("PCM authored audio", () => {
  it("derives the inserted pitch from the chosen PCM voice without mutating the project", () => {
    const data = song();
    const before = structuredClone(data);
    const [item] = deriveAudioWorkspacePresentation(data).items;
    const first = item.previewRows[0].id;
    expect(deriveAudioNoteAudition(item, first, 1, "C5")).toMatchObject({
      voice: { note: "C5", sample: { pitchRatio: 523 / 262, loop: true } },
      builtin: { rate: 262 * 64, samples: expect.any(Array) }
    });
    expect(deriveAudioNoteAudition(item, first, 1, "---")).toBeNull();
    expect(data).toEqual(before);
  });
  it("starts a PCM song with one blank pattern and playable instruments", () => {
    let data = createAudioItemInProject(blank(), { id: "first", name: "nova_musica", kind: "Musica", synthesis: "PCM" });
    expect(suggestAudioItemName(data, "Musica", "PCM")).toBe("nova_musica_2");
    const [item] = deriveAudioWorkspacePresentation(data).items;
    expect(item).toMatchObject({ synthesis: "PCM", stepCount: 64, channelCount: 4 });
    expect(item.patterns).toHaveLength(1);
    expect(item.patternSequence).toHaveLength(1);
    expect(item.previewRows.every(lane => lane.activeNoteCount === 0)).toBe(true);
    const silent = compileComposedMusicaToTracker((data.audioItems as any[])[0], "blank")!;
    expect(silent.patterns![0].steps.every(step => step.volume === 0)).toBe(true);
    data = updateAudioChannelNoteInProject(data, item.id, { channelID: item.previewRows[0].id, stepIndex: 0, note: "C4" });
    const written = compileComposedMusicaToTracker((data.audioItems as any[])[0], "authored")!;
    expect(written.patterns![0].steps.filter(step => step.volume > 0)).toEqual([
      expect.objectContaining({ channel: 1, frequency_hz: 262, sample_only: true })
    ]);
    data = createAudioPatternInProject(data, "first", { id: "second", name: "Variação" });
    expect(((data.audioItems as any[])[0]).patterns[1].channels.every((lane: any) => lane.notes.length === 0)).toBe(true);
    expect(suggestAudioItemName(data, "Musica")).toBe("nova_musica.mod");
  });
  it("creates sixteen independent PCM lanes and refuses a seventeenth without altering the project", () => {
    let data = song();
    const audio = () => (data.audioItems as any[])[0];
    expect(audio().synthesis).toBe("PCM");
    expect(audio().patterns[0].channels).toHaveLength(4);
    for (let index = 5; index <= 16; index++) data = createAudioChannelInProject(data, "song", {
      id: `pcm-${index}`, name: `Faixa ${index}`, type: "pcm", patternID: audio().patterns[0].id
    });
    expect(audio().patterns[0].channels).toHaveLength(16);
    const before = data;
    expect(createAudioChannelInProject(data, "song", { id: "overflow", name: "Extra", type: "pcm", patternID: audio().patterns[0].id })).toBe(before);
    expect(audioContractIssues(audio(), data).filter(issue => issue.level === "error")).toEqual([]);
    expect(audioContractIssues({ ...audio(), patterns: [{ ...audio().patterns[0], channels: [...audio().patterns[0].channels, { id: "overflow", type: "pcm" }] }] }, data).some(issue => issue.level === "error")).toBe(true);
  });

  it("exports all PCM voices, their pitch, gain, pan and rests without remapping to PSG", () => {
    const data = song(); const audio = (data.audioItems as any[])[0];
    audio.patterns[0].steps = 2;
    audio.patterns[0].channels = Array.from({ length: 16 }, (_, index) => ({ id: `v${index}`, name: `Faixa ${index + 1}`, type: "pcm", instrument: "PCM Triangle", envelope: "Short Decay", volume: 70, pan: index ? 127 : -127, notes: [index ? "C5" : "C4", "---"] }));
    const tracker = compileComposedMusicaToTracker(audio, "theme", data)!;
    expect(tracker.samples).toHaveLength(1);
    const steps = tracker.patterns![0].steps;
    expect(steps).toHaveLength(32);
    expect(steps.slice(0, 16).map(step => step.channel)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(steps.every(step => step.sample_only)).toBe(true);
    expect(steps[0]).toMatchObject({ sample_pitch_ratio: 1, pan: -127 });
    expect(steps[1].sample_pitch_ratio).toBeCloseTo(523 / 262);
    expect(steps.slice(16).every(step => step.volume === 0)).toBe(true);
    expect(steps.filter(step => step.duration_frames > 0)).toHaveLength(2);
    expect(deriveAudioWorkspacePresentation(data).items[0].previewRows).toHaveLength(16);
  });

  it("renders nine distinct built-in percussion samples as bounded, deterministic one-shots", () => {
    const instruments = [
      "PCM Kick", "PCM Snare", "PCM Closed Hat", "PCM Open Hat", "PCM Clap", "PCM Tom",
      "PCM Shaker", "PCM Rimshot", "PCM Cowbell"
    ];
    const kit = instruments.map(pcmInstrumentSource);
    expect(new Set(kit.map(sample => JSON.stringify(sample.samples))).size).toBe(instruments.length);
    kit.forEach((sample, index) => {
      expect(sample).toEqual(pcmInstrumentSource(instruments[index]));
      expect(sample).toMatchObject({ loop: false, sample_rate_hz: 16384 });
      expect(sample.samples[0]).toBe(0);
      expect(sample.samples.at(-1)).toBe(0);
      expect(Math.max(...sample.samples)).toBeGreaterThan(30);
      expect(Math.min(...sample.samples)).toBeGreaterThanOrEqual(-127);
    });
    expect(pcmInstrumentSource("PCM Open Hat").samples.length).toBeGreaterThan(pcmInstrumentSource("PCM Closed Hat").samples.length);
  });

  it("puts kick and hi-hat in the same PCM row and auditions the same hi-hat sample", () => {
    let data = song();
    const item = deriveAudioWorkspacePresentation(data).items[0];
    const [kick, hat] = item.previewRows;
    data = updateAudioChannelFieldsInProject(data, item.id, { channelID: kick.id, instrument: "PCM Kick" });
    data = updateAudioChannelFieldsInProject(data, item.id, { channelID: hat.id, instrument: "PCM Closed Hat" });
    for (const channel of [kick, hat]) {
      data = updateAudioChannelNoteInProject(data, item.id, { channelID: channel.id, stepIndex: 0, note: "C4" });
    }
    const audio = (data.audioItems as Record<string, unknown>[])[0];
    const tracker = compileComposedMusicaToTracker(audio, "drums", data)!;
    const row = tracker.patterns![0].steps.slice(0, 4);
    const hits = row.filter(step => step.volume > 0);
    expect(hits.map(hit => tracker.samples![hit.sample_index!].asset_id)).toEqual([
      "builtin:PCM Kick", "builtin:PCM Closed Hat"
    ]);
    expect(hits).toEqual([1, 2].map(channel => expect.objectContaining({
      channel, duration_frames: 0, sample_only: true, attack_frames: 0, release_frames: 0
    })));
    expect(row[3].duration_frames).toBe(tracker.row_duration_frames);
    const current = deriveAudioWorkspacePresentation(data).items[0];
    const audition = deriveAudioNoteAudition(current, hat.id, 1, "C4");
    const source = pcmInstrumentSource("PCM Closed Hat");
    expect(audition).toMatchObject({
      voice: { sample: { pitchRatio: 1, loop: false } },
      builtin: { samples: source.samples, rate: source.sample_rate_hz }
    });
  });

  it("keeps independent sample bindings and instrument references on repeated PCM lane types", () => {
    let data = song(); const audio = (data.audioItems as any[])[0];
    data.assets = [...data.assets as any[], { id: "sample", name: "bell.wav", kind: "Audio", metadata: { source: "Assets/audio/bell.wav" } }];
    const [first, second] = audio.patterns[0].channels;
    data = updateAudioChannelFieldsInProject(data, "song", { channelID: first.id, sampleAssetID: "sample", sampleRootNote: "C5", sampleLoop: true });
    const updated = (data.audioItems as any[])[0];
    expect(updated.patterns[0].channels[0]).toMatchObject({ sampleAssetID: "sample", sampleRootNote: "C5", sampleLoop: true });
    expect(updated.patterns[0].channels.find((channel: any) => channel.id === second.id).sampleAssetID).toBeUndefined();
    const pack = buildAssetcAudioPackGeneration(data)!;
    expect(pack.sourceCopies.some(copy => copy.id === "sample")).toBe(true);
  });

  it("renders a reproducible PCM effect and exports the same samples through a native SFX alias", () => {
    let data = createAudioItemInProject(blank(), { id: "hit", name: "Impacto PCM", kind: "SFX", synthesis: "PCM" });
    data = updatePcmSfxInProject(data, "hit", { durationMs: 400, frequencyStart: 880, frequencyEnd: 110, attackMs: 4, releaseMs: 90, waveform: "triangle", noiseMix: 25 });
    const audio = (data.audioItems as any[])[0]; const settings = { ...defaultPcmSfx(), ...audio.pcmSfx };
    const rendered = renderPcmSfx(settings);
    expect(rendered).toEqual(renderPcmSfx(settings));
    expect(rendered).toHaveLength(Math.round(31536 * 0.4));
    expect(rendered[0]).toBe(0); expect(rendered.at(-1)).toBe(0);
    expect(Math.max(...rendered)).toBeGreaterThan(20); expect(Math.min(...rendered)).toBeGreaterThanOrEqual(-127);
    const pack = buildAssetcAudioPackGeneration(data)!;
    expect(pack.document.pcm[0]).toMatchObject({ name: "impacto_pcm", sample_rate_hz: 31536, samples: rendered });
    expect(pack.document.sfx[0]).toMatchObject({ name: "impacto_pcm", pcm: "impacto_pcm", tones: [] });
    expect(pack.document.tracker).toHaveLength(0);
    expect(audioContractIssues(audio, data).filter(issue => issue.level === "error")).toEqual([]);
  });

  it("preserves existing PSG compositions when a PCM item is added and edited", () => {
    let data = createAudioItemInProject(blank(), { id: "legacy", name: "Tema PSG", kind: "Musica" });
    const original = JSON.stringify(data.audioItems);
    data = createAudioItemInProject(data, { id: "new", name: "Novo PCM", kind: "SFX", synthesis: "PCM" });
    data = updatePcmSfxInProject(data, "new", { durationMs: 320, noiseMix: 55 });
    expect(JSON.stringify([(data.audioItems as any[])[0]])).toBe(original);
    expect((data.audioItems as any[])[0].patterns[0].channels.map((c: any) => c.type)).toEqual(["pulse1", "pulse2", "wave", "noise"]);
  });

  it("tracks a sample effect for replacement and unlinking without leaving an invalid source", () => {
    let data = createAudioItemInProject(blank(), { id: "hit", name: "Hit", kind: "SFX", synthesis: "PCM" });
    data.assets = [...data.assets as any[], { id: "sample", name: "hit.wav", kind: "Audio", metadata: { source: "Assets/audio/hit.wav" } }];
    data = updatePcmSfxInProject(data, "hit", { source: "sample", sampleAssetID: "sample" });
    const pack = buildAssetcAudioPackGeneration(data)!;
    expect(pack.document.pcm[0].transform).toMatchObject({ duration_ms: 300, trim_start_ms: 0, pitch_semitones: 0 });
    expect(pack.sourceCopies.some(copy => copy.id === "sample")).toBe(true);
    expect(planAssetDeletion(data, ["sample"]).canUnlink).toBe(true);
    const next = resolveAssetDeletion(data, ["sample"], null);
    expect((next.audioItems as any[])[0].pcmSfx).toMatchObject({ source: "synth", sampleAssetID: null });
    expect((data.audioItems as any[])[0].pcmSfx.source).toBe("sample");
    expect(audioContractIssues((next.audioItems as any[])[0], next).filter(issue => issue.level === "error")).toEqual([]);
  });
});
