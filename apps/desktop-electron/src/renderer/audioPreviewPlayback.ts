import type { AudioPreviewPlaybackNote, AudioPreviewPlaybackPlan } from "../shared/audioWorkspace.js";
import { desktopAssetURL } from "../shared/spriteAssetURL.js";
import { decodeWav, encodeWav, renderWavEdit, type WavEdit } from "../shared/wavEditing.js";

export async function editedWavPreviewBytes(bytes: ArrayBuffer, edit?: WavEdit): Promise<ArrayBuffer> {
  if (!edit) return bytes;
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
  if (hash !== edit.sourceSha256) throw new Error("A fonte WAV foi alterada fora do editor.");
  return Uint8Array.from(encodeWav(renderWavEdit(decodeWav(new Uint8Array(bytes)), edit))).buffer;
}

export function resolveAudioPreviewSourceURL(projectPath: string | undefined, source: string | null): string | null {
  if (!projectPath || !source) return null;
  const normalized = source.replace(/\\/g, "/");
  const directory = projectPath.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
  return desktopAssetURL(normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized) ? normalized : `${directory}/${normalized}`);
}

// Schedule only the next 100 ms. Loops do not allocate an unbounded set of nodes or timers.
export function startComposedAudioPreview(
  context: Pick<AudioContext, "currentTime">,
  plan: AudioPreviewPlaybackPlan,
  callbacks: { playNote(note: AudioPreviewPlaybackNote, when: number, duration: number): void; onStep(index: number): void; onEnded(): void }
): () => void {
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const start = context.currentTime + 0.05;
  let cursor = 0;
  let pass = 0;
  let stopped = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    stopped = true;
    if (interval !== undefined) clearInterval(interval);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };
  const tick = () => {
    if (stopped) return;
    if (!plan.steps.length || plan.totalDurationMs <= 0) { stop(); callbacks.onEnded(); return; }
    while (plan.loops || pass === 0) {
      const step = plan.steps[cursor];
      const when = start + (pass * plan.totalDurationMs + step.startOffsetMs) / 1000;
      if (when > context.currentTime + 0.1) break;
      if (when >= context.currentTime - step.durationMs / 1000) {
        for (const note of step.notes) {
          const duration = note.gateFrames ? note.gateFrames / 60 : Math.max(0.03, step.durationMs / 1000);
          callbacks.playNote(note, Math.max(context.currentTime, when), duration);
        }
        const timer = setTimeout(() => { timers.delete(timer); if (!stopped) callbacks.onStep(step.stepIndex); }, Math.max(0, (when - context.currentTime) * 1000));
        timers.add(timer);
      }
      cursor += 1;
      if (cursor === plan.steps.length) { cursor = 0; pass += 1; }
    }
    if (!plan.loops && context.currentTime >= start + plan.totalDurationMs / 1000) { stop(); callbacks.onEnded(); }
  };
  interval = setInterval(tick, 25);
  tick();
  return stop;
}

function pulsePeriodicWave(context: AudioContext, duty: number): PeriodicWave {
  const dutyCycles = [0.125, 0.25, 0.5, 0.75];
  const cycle = dutyCycles[Math.max(0, Math.min(3, duty))] ?? 0.5;
  const harmonics = 32;
  const real = new Float32Array(harmonics + 1);
  const imaginary = new Float32Array(harmonics + 1);
  for (let harmonic = 1; harmonic <= harmonics; harmonic += 1) {
    real[harmonic] = 2 * Math.sin(Math.PI * harmonic * cycle) / (Math.PI * harmonic);
    imaginary[harmonic] = 2 * (1 - Math.cos(2 * Math.PI * harmonic * cycle)) / (2 * Math.PI * harmonic);
  }
  return context.createPeriodicWave(real, imaginary, { disableNormalization: false });
}

function connectPreviewGain(context: AudioContext, gain: GainNode, note?: AudioPreviewPlaybackNote): void {
  if (note?.pan !== undefined && typeof context.createStereoPanner === "function") {
    const pan = context.createStereoPanner(); pan.pan.value = Math.max(-1, Math.min(1, note.pan / 127));
    gain.connect(pan); pan.connect(context.destination);
  } else gain.connect(context.destination);
}

export function playPreviewTone(
  context: AudioContext,
  frequency: number,
  startTime: number,
  duration: number,
  note?: AudioPreviewPlaybackNote
): AudioScheduledSourceNode {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  if (note?.oscillator === "triangle") {
    oscillator.type = note.waveform === 3 ? "sawtooth" : note.waveform === 2 ? "sine" : "triangle";
  } else if (note?.oscillator === "square") {
    oscillator.setPeriodicWave(pulsePeriodicWave(context, note.duty));
  } else {
    oscillator.type = "square";
  }
  oscillator.frequency.setValueAtTime(frequency, startTime);
  const peak = Math.max(0.0001, 0.11 * ((note?.volume ?? 12) / 15));
  const attack = Math.min(duration * 0.5, (note?.attackFrames ?? 1) / 60);
  const release = Math.min(duration * 0.75, (note?.releaseFrames ?? 2) / 60);
  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.exponentialRampToValueAtTime(peak, startTime + Math.max(0.005, attack));
  gain.gain.setValueAtTime(peak, Math.max(startTime + Math.max(0.005, attack), startTime + duration - release));
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
  oscillator.connect(gain);
  connectPreviewGain(context, gain, note);
  oscillator.start(startTime);
  oscillator.stop(startTime + duration + 0.02);
  return oscillator;
}

export function playPreviewNoise(context: AudioContext, startTime: number, duration: number, note?: AudioPreviewPlaybackNote): AudioScheduledSourceNode {
  const sampleRate = context.sampleRate;
  const frameCount = Math.max(1, Math.floor(sampleRate * duration));
  const buffer = context.createBuffer(1, frameCount, sampleRate);
  const data = buffer.getChannelData(0);
  let lfsr = note?.duty === 1 ? 0x40 : 0x4000;
  const feedbackMask = note?.duty === 1 ? 0x60 : 0x6000;
  // Resolve the same clock divider as SOUND4 before rendering the noise.
  let noiseValue = Math.max(64, Math.min(4095, note?.frequency ?? 64));
  let divider = 1;
  while (noiseValue > 256) { noiseValue = Math.floor(noiseValue / 2); divider *= 2; }
  const clocksPerSample = 524288 / (2 * divider * Math.min(7, Math.floor(noiseValue / 32)) * sampleRate);
  let clock = 0;
  for (let index = 0; index < frameCount; index += 1) {
    clock += clocksPerSample;
    let sum = 0, count = 0;
    while (clock >= 1) {
      lfsr = (lfsr >> 1) ^ ((lfsr & 1) ? feedbackMask : 0);
      sum += lfsr & 1 ? 1 : -1;
      count += 1;
      clock -= 1;
    }
    data[index] = (count ? sum / count : lfsr & 1 ? 1 : -1) * (1 - index / frameCount);
  }
  const source = context.createBufferSource();
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.12 * ((note?.volume ?? 12) / 15), startTime);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
  source.buffer = buffer;
  source.connect(gain);
  connectPreviewGain(context, gain, note);
  source.start(startTime);
  return source;
}


export function playPreviewSample(
  context: AudioContext,
  buffer: AudioBuffer,
  note: AudioPreviewPlaybackNote,
  when: number,
  duration: number,
  loop?: { start: number; end: number }
): AudioScheduledSourceNode {
  const source = context.createBufferSource();
  const gain = context.createGain();
  source.buffer = buffer;
  source.loop = note.sample?.loop ?? false;
  if (loop) { source.loopStart = loop.start; source.loopEnd = loop.end; }
  source.playbackRate.setValueAtTime(note.sample?.pitchRatio ?? 1, when);
  const peak = 0.3 * note.volume / 15;
  const attack = Math.min(duration, note.attackFrames / 60);
  const release = Math.min(duration - attack, note.releaseFrames / 60);
  gain.gain.setValueAtTime(attack ? 0 : peak, when);
  if (attack) gain.gain.linearRampToValueAtTime(peak, when + attack);
  gain.gain.setValueAtTime(peak, when + duration - release);
  gain.gain.linearRampToValueAtTime(0, when + duration);
  source.connect(gain);
  connectPreviewGain(context, gain, note);
  source.start(when);
  source.stop(when + duration);
  return source;
}
