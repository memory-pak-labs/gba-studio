import type { AudioNoteAudition } from "../shared/audioWorkspace.js";
import { readModInstrumentSample } from "../shared/trackerModule.js";
import type { WavEdit } from "../shared/wavEditing.js";
import { wavSampleLoop } from "../shared/wavSampleLoop.js";
import {
  editedWavPreviewBytes,
  playPreviewNoise,
  playPreviewSample,
  playPreviewTone,
  resolveAudioPreviewSourceURL
} from "./audioPreviewPlayback.js";

export function createAudioNotePlayer(context: AudioContext) {
  let request: AbortController | undefined;
  let playing: AudioScheduledSourceNode | undefined;
  let wavCache: { key: string; buffer: AudioBuffer; loop: ReturnType<typeof wavSampleLoop> } | undefined;
  let modCache: { key: string; bytes: Uint8Array } | undefined;

  function stop() {
    request?.abort();
    request = undefined;
    if (playing) { playing.stop(); playing = undefined; }
  }

  function pcmBuffer(samples: ArrayLike<number>, rate: number) {
    const buffer = context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(Float32Array.from(samples, value => value / 128), 0);
    return buffer;
  }

  async function load(source: string, projectPath: string | undefined, signal: AbortSignal) {
    const url = resolveAudioPreviewSourceURL(projectPath, source);
    if (!url) throw new Error("Salve o projeto para ouvir o sample.");
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Não foi possível abrir o sample.");
    return response.arrayBuffer();
  }

  async function play(audition: AudioNoteAudition, projectPath?: string, edit?: WavEdit) {
    stop();
    request = new AbortController();
    const { signal } = request;
    const { voice, builtin, mod } = audition;
    try {
      if (context.state !== "running") await context.resume();
      if (signal.aborted) return;
      let buffer: AudioBuffer | undefined;
      let loop: { start: number; end: number } | undefined;
      let voiceToPlay = voice;
      if (builtin) {
        buffer = pcmBuffer(builtin.samples, builtin.rate);
      } else if (mod) {
        const key = JSON.stringify([projectPath, mod.source, mod.sourceSha256]);
        let bytes = modCache?.key === key ? modCache.bytes : undefined;
        if (!bytes) {
          const original = await load(mod.source, projectPath, signal);
          const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", original)),
            value => value.toString(16).padStart(2, "0")).join("");
          if (hash !== mod.sourceSha256) throw new Error("A fonte do módulo foi alterada fora do editor.");
          if (signal.aborted) return;
          bytes = new Uint8Array(original);
          modCache = { key, bytes };
        }
        const sample = readModInstrumentSample(bytes, mod.instrument);
        if (!sample.samples.length) return;
        // Web Audio buffers have a minimum sample rate. Use a valid buffer
        // rate and let playbackRate carry the MOD period's pitch.
        buffer = pcmBuffer(sample.samples, 8363);
        if (sample.loop) loop = { start: sample.loop.start / 8363, end: sample.loop.end / 8363 };
        voiceToPlay = { ...voice, sample: { source: mod.source, pitchRatio: mod.rate / 8363, loop: Boolean(loop) } };
      } else if (voice.sample) {
        const key = JSON.stringify([projectPath, voice.sample.source, edit]);
        if (wavCache?.key !== key) {
          const original = await load(voice.sample.source, projectPath, signal);
          const bytes = await editedWavPreviewBytes(original, edit);
          const loop = wavSampleLoop(bytes);
          const buffer = await context.decodeAudioData(bytes);
          if (signal.aborted) return;
          wavCache = { key, buffer, loop };
        }
        buffer = wavCache.buffer;
        loop = wavCache.loop ?? undefined;
      }
      if (signal.aborted) return;
      const when = context.currentTime + 0.008;
      const duration = voice.gateFrames ? Math.min(0.18, voice.gateFrames / 60) : 0.18;
      const source = buffer ? playPreviewSample(context, buffer, voiceToPlay, when, duration, loop)
        : voice.isNoise ? playPreviewNoise(context, when, duration, voice)
          : playPreviewTone(context, voice.frequency ?? 440, when, duration, voice);
      playing = source;
      source.onended = () => {
        if (playing === source) playing = undefined;
        source.disconnect();
      };
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  return { play, stop, close() { stop(); return context.close(); } };
}
