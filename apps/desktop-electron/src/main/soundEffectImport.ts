import { open } from "node:fs/promises";
import path from "node:path";
import { PCM_SAMPLE_RATE } from "../shared/audioPcm.js";
import { decodeWav, encodeWav, WAV_EDITOR_MAX_BYTES, type WavData } from "../shared/wavEditing.js";

export const SFX_EXTENSIONS = ["flac", "mp3", "ogg", "wav"];

const MAX_PCM_SAMPLES = 65535;
export type DecodeSoundEffect = (input: Uint8Array, sampleRate: number, maxFrames: number) => Promise<Float32Array | null>;

function effectTooLong(sampleRate: number): Error {
  const seconds = (MAX_PCM_SAMPLES / sampleRate).toFixed(2).replace(".", ",");
  return new Error(`O efeito ultrapassa 65.535 amostras na ROM (cerca de ${seconds} segundos). Corte o áudio e importe novamente.`);
}

function normalizeWavEffect(bytes: Uint8Array, targetRate: number | null): Uint8Array {
  const { wav, compatiblePcm } = decodeWav(bytes, { forImport: true });
  if (wav.sampleRate < 4000 && targetRate === null) {
    throw new Error("O WAV tem taxa inferior a 4.000 Hz. Exporte-o com pelo menos 4.000 Hz.");
  }
  const outputRate = targetRate ?? Math.min(PCM_SAMPLE_RATE, wav.sampleRate);
  if (Math.round(wav.channels[0].length * outputRate / wav.sampleRate) > MAX_PCM_SAMPLES) {
    throw effectTooLong(outputRate);
  }

  return compatiblePcm ? bytes : encodeWav(wav);
}

export async function normalizeSoundEffect(source: string, targetRate: number | null, decode?: DecodeSoundEffect): Promise<Uint8Array> {
  const extension = path.extname(source).toLowerCase();
  try {
    const file = await open(source, "r");
    let bytes: Uint8Array;
    try {
      const { size } = await file.stat();
      if (size > WAV_EDITOR_MAX_BYTES) throw new Error("O arquivo ultrapassa 16 MiB. Selecione um efeito menor.");
      bytes = await file.readFile();
      if (bytes.length > WAV_EDITOR_MAX_BYTES) throw new Error("O arquivo ultrapassa 16 MiB. Selecione um efeito menor.");
    } finally {
      await file.close();
    }

    if (extension === ".wav") return normalizeWavEffect(bytes, targetRate);
    if (!decode) throw new Error("O decodificador de áudio está indisponível.");
    const outputRate = targetRate ?? PCM_SAMPLE_RATE;
    // Web Audio starts at 8 kHz. assetc can still honor the project's lower rate.
    const sampleRate = Math.max(8000, outputRate);
    const maxFrames = Math.ceil((MAX_PCM_SAMPLES + 0.5) * sampleRate / outputRate) - 1;
    const samples = await decode(bytes, sampleRate, maxFrames);
    if (!samples || samples.length > maxFrames) throw effectTooLong(outputRate);
    const wav: WavData = { sampleRate, channels: [samples], loop: null };
    return encodeWav(wav);
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code
      ? "Não foi possível ler o arquivo. Confira se ele existe e se você tem acesso."
      : error instanceof Error ? error.message : String(error);
    throw new Error(`Não foi possível importar o áudio "${path.basename(source)}". ${reason}`, { cause: error });
  }
}
