import type { GBAProjectData } from "./projectFile.js";

export const PCM_COMPOSER_CHANNELS = 16;
export const PCM_SAMPLE_RATE = 31536;
export const PCM_INSTRUMENTS = ["PCM Sine", "PCM Triangle", "PCM Square", "PCM Saw", "PCM Noise"] as const;
interface PcmPercussionInstrument {
  label: string;
  durationMs: number;
  tone?: {
    startHz: number;
    endHz: number;
    gain: number;
    decayMs: number;
    overtone?: { ratio: number; gain: number; decayMs: number };
  };
  noise?: { gain: number; decayMs: number; highPass: number; burstsMs?: number[] };
}

const PCM_PERCUSSION_SAMPLE_RATE = 16384;
export const PCM_PERCUSSION_INSTRUMENTS: ReadonlyMap<string, PcmPercussionInstrument> = new Map([
  ["PCM Kick", { label: "Bumbo", durationMs: 165,
    tone: { startHz: 154, endHz: 49, gain: 1, decayMs: 50 },
    noise: { gain: 0.17, decayMs: 4, highPass: 0.5 } }],
  ["PCM Snare", { label: "Caixa", durationMs: 145,
    tone: { startHz: 205, endHz: 150, gain: 0.34, decayMs: 26 },
    noise: { gain: 0.83, decayMs: 40, highPass: 0.3 } }],
  ["PCM Closed Hat", { label: "Chimbal fechado", durationMs: 63,
    noise: { gain: 1.08, decayMs: 18, highPass: 0.9 } }],
  ["PCM Open Hat", { label: "Chimbal aberto", durationMs: 240,
    noise: { gain: 0.93, decayMs: 70, highPass: 0.87 } }],
  ["PCM Clap", { label: "Clap", durationMs: 165,
    noise: { gain: 1, decayMs: 32, highPass: 0.55, burstsMs: [0, 12, 25] } }],
  ["PCM Tom", { label: "Tom", durationMs: 200,
    tone: { startHz: 235, endHz: 112, gain: 0.89, decayMs: 67 },
    noise: { gain: 0.15, decayMs: 12, highPass: 0.25 } }],
  ["PCM Shaker", { label: "Chocalho", durationMs: 125,
    noise: { gain: 1.05, decayMs: 24, highPass: 0.72, burstsMs: [0, 16, 31, 47] } }],
  ["PCM Rimshot", { label: "Aro de caixa", durationMs: 56,
    tone: { startHz: 1240, endHz: 880, gain: 0.8, decayMs: 11 },
    noise: { gain: 0.4, decayMs: 6, highPass: 0.3 } }],
  ["PCM Cowbell", { label: "Cowbell", durationMs: 230,
    tone: { startHz: 540, endHz: 540, gain: 0.54, decayMs: 65,
      overtone: { ratio: 845 / 540, gain: 0.44, decayMs: 48 } },
    noise: { gain: 0.12, decayMs: 5, highPass: 0.4 } }]
]);

export const PCM_WAVEFORMS = ["sine", "triangle", "square", "saw", "noise"] as const;
export type PcmWaveform = typeof PCM_WAVEFORMS[number];
export interface PcmSfxConfig {
  source: "synth" | "sample";
  sampleAssetID: string | null;
  waveform: PcmWaveform;
  durationMs: number;
  frequencyStart: number;
  frequencyEnd: number;
  attackMs: number;
  releaseMs: number;
  noiseMix: number;
  trimStartMs: number;
  pitchSemitones: number;
}
export function isPcmAudio(audio: { synthesis?: unknown }): boolean { return audio.synthesis === "PCM"; }
export function defaultPcmSfx(): PcmSfxConfig {
  return { source: "synth", sampleAssetID: null, waveform: "sine", durationMs: 300,
    frequencyStart: 660, frequencyEnd: 330, attackMs: 5, releaseMs: 80, noiseMix: 0,
    trimStartMs: 0, pitchSemitones: 0 };
}
const ranges = { durationMs: [10, 2000], frequencyStart: [40, 4000], frequencyEnd: [40, 4000],
  attackMs: [0, 1000], releaseMs: [0, 1000], noiseMix: [0, 100], trimStartMs: [0, 60000], pitchSemitones: [-24, 24] } as const;
export function pcmSfxConfig(value: unknown): PcmSfxConfig {
  return { ...defaultPcmSfx(), ...(value && typeof value === "object" ? value : {}) } as PcmSfxConfig;
}
export function pcmSfxErrors(config: PcmSfxConfig): string[] {
  const errors: string[] = [];
  for (const [key, [min, max]] of Object.entries(ranges)) {
    const value = config[key as keyof typeof ranges];
    if (!Number.isFinite(value) || key !== "pitchSemitones" && !Number.isInteger(value) || value < min || value > max) errors.push(`PCM: ${key} precisa estar entre ${min} e ${max}.`);
  }
  if (!PCM_WAVEFORMS.includes(config.waveform)) errors.push("PCM: forma de onda inválida.");
  if (!["synth", "sample"].includes(config.source)) errors.push("PCM: fonte de som inválida.");
  if (config.source === "sample" && !config.sampleAssetID) errors.push("PCM: selecione um sample WAV.");
  if (config.attackMs + config.releaseMs > config.durationMs) errors.push("PCM: ataque e finalização precisam caber na duração do efeito.");
  return errors;
}
export function updatePcmSfxInProject(data: GBAProjectData, id: string, fields: Partial<PcmSfxConfig>): GBAProjectData {
  const items = Array.isArray(data.audioItems) ? data.audioItems as Record<string, unknown>[] : [];
  const audio = items.find(item => item.id === id);
  if (!audio || !isPcmAudio(audio) || audio.kind !== "SFX") return data;
  const config = { ...pcmSfxConfig(audio.pcmSfx), ...fields };
  if (pcmSfxErrors(config).length) return data;
  if (config.source === "sample" && !(Array.isArray(data.assets) && data.assets.some((a: any) => a.id === config.sampleAssetID && /\.wav$/i.test(a.name)))) return data;
  return { ...data, audioItems: items.map(item => item.id === id ? { ...item, pcmSfx: config } : item) };
}
function waveAt(wave: PcmWaveform, phase: number, noise: number): number {
  const t = phase - Math.floor(phase);
  if (wave === "triangle") return 1 - 4 * Math.abs(Math.round(t) - t);
  if (wave === "square") return t < .5 ? 1 : -1;
  if (wave === "saw") return 2 * t - 1;
  if (wave === "noise") return noise;
  return Math.sin(t * Math.PI * 2);
}
function noiseGenerator(): () => number {
  let seed = 7069;
  return () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 0xffffffff * 2 - 1; };
}
export function renderPcmSfx(config: PcmSfxConfig): number[] {
  if (pcmSfxErrors(config).length) return [];
  const count = Math.round(config.durationMs * PCM_SAMPLE_RATE / 1000);
  const random = noiseGenerator(); let phase = 0;
  return Array.from({ length: count }, (_, index) => {
    const progress = index / Math.max(1, count - 1); const timeMs = index * 1000 / PCM_SAMPLE_RATE;
    const noise = random(); const waveform = waveAt(config.waveform, phase, noise);
    phase += (config.frequencyStart + (config.frequencyEnd - config.frequencyStart) * progress) / PCM_SAMPLE_RATE;
    const attack = config.attackMs ? Math.min(1, timeMs / config.attackMs) : 1;
    const release = config.releaseMs ? Math.min(1, (config.durationMs - timeMs) / config.releaseMs) : 1;
    const value = (waveform * (1 - config.noiseMix / 100) + noise * config.noiseMix / 100) * attack * release;
    return index === 0 || index === count - 1 ? 0 : Math.round(Math.max(-1, Math.min(1, value)) * 96);
  });
}
function renderPcmPercussion({ durationMs, tone, noise }: PcmPercussionInstrument): number[] {
  const count = Math.round(durationMs * PCM_PERCUSSION_SAMPLE_RATE / 1000);
  const random = noiseGenerator();
  const bursts = noise?.burstsMs ?? [0];
  let phase = 0;
  let lowNoise = 0;
  let burstIndex = 0;
  return Array.from({ length: count }, (_, index) => {
    if (index === 0 || index === count - 1) return 0;
    const timeMs = index * 1000 / PCM_PERCUSSION_SAMPLE_RATE;
    let value = 0;
    if (tone) {
      const frequency = tone.endHz + (tone.startHz - tone.endHz) * Math.exp(-timeMs / 24);
      phase += frequency / PCM_PERCUSSION_SAMPLE_RATE;
      const angle = phase * 2 * Math.PI;
      value += Math.sin(angle) * tone.gain * Math.exp(-timeMs / tone.decayMs);
      const overtone = tone.overtone;
      if (overtone) value += Math.sin(angle * overtone.ratio) * overtone.gain * Math.exp(-timeMs / overtone.decayMs);
    }
    if (noise) {
      const raw = random();
      lowNoise += (raw - lowNoise) * 0.55;
      if (burstIndex + 1 < bursts.length && timeMs >= bursts[burstIndex + 1]) burstIndex += 1;
      const startMs = bursts[burstIndex];
      value += (raw - lowNoise * noise.highPass) * noise.gain * Math.exp((startMs - timeMs) / noise.decayMs);
    }
    const fade = Math.min(1, timeMs * 2, (count - 1 - index) * 1000 / (PCM_PERCUSSION_SAMPLE_RATE * 8));
    return Math.round(Math.max(-1, Math.min(1, value)) * fade * 112);
  });
}

export function pcmInstrumentSource(instrument: string): { samples: number[]; sample_rate_hz: number; loop: boolean } {
  const percussion = PCM_PERCUSSION_INSTRUMENTS.get(instrument);
  if (percussion) {
    return { samples: renderPcmPercussion(percussion), sample_rate_hz: PCM_PERCUSSION_SAMPLE_RATE, loop: false };
  }
  const waveform = PCM_WAVEFORMS.find(wave => instrument.toLowerCase().includes(wave)) ?? "sine";
  const random = noiseGenerator(); const noise = waveform === "noise";
  const count = noise ? 4096 : 64;
  return { samples: Array.from({ length: count }, (_, i) => Math.round(waveAt(waveform, i / 64, random()) * 64 * (noise ? 1 - i / count : 1))),
    sample_rate_hz: noise ? PCM_SAMPLE_RATE : 262 * 64, loop: !noise };
}
export function createPcmPatternChannels(patternID: string): Record<string, unknown>[] {
  return ["PCM Sine", "PCM Triangle", "PCM Square", "PCM Noise"].map((instrument, index) => ({
    id: `${patternID}-pcm-${index + 1}`, name: `Faixa ${index + 1}`, type: "pcm", instrument,
    envelope: "Soft ADSR", volume: 65, pan: 0, notes: []
  }));
}
