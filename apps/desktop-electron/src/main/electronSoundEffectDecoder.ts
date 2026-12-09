import { BrowserWindow } from "electron";
import type { DecodeSoundEffect } from "./soundEffectImport.js";

type DecodedSoundEffect =
  | { status: "ok"; samples: Float32Array }
  | { status: "invalid" | "too-long" };

// This self-contained function runs in a sandboxed Chromium renderer.
async function decodeInRenderer(input: string, sampleRate: number, maxFrames: number): Promise<DecodedSoundEffect> {
  try {
    const bytes = Uint8Array.from(atob(input), character => character.charCodeAt(0));
    const context = new OfflineAudioContext(1, 1, sampleRate);
    const audio = await context.decodeAudioData(bytes.buffer);
    if (audio.length > maxFrames) return { status: "too-long" };
    const mono = new Float32Array(audio.length);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const samples = audio.getChannelData(channel);
      for (let frame = 0; frame < samples.length; frame++) mono[frame] += samples[frame] / audio.numberOfChannels;
    }
    return { status: "ok", samples: mono };
  } catch {
    return { status: "invalid" };
  }
}

export const decodeSoundEffectWithElectron: DecodeSoundEffect = async (input, sampleRate, maxFrames) => {
  const decoder = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("A decodificação excedeu o tempo limite. Tente um arquivo menor.")), 10000);
  });
  const decode = async (): Promise<DecodedSoundEffect> => {
    await decoder.loadURL("about:blank");
    const source = `(${decodeInRenderer.toString()})(${JSON.stringify(Buffer.from(input).toString("base64"))}, ${sampleRate}, ${maxFrames})`;
    return decoder.webContents.executeJavaScriptInIsolatedWorld(1, [{ code: source }]);
  };
  try {
    const result = await Promise.race([decode(), expired]);
    if (result.status === "ok") return result.samples;
    if (result.status === "too-long") return null;
    throw new Error("O conteúdo está corrompido ou o codec não é compatível com o editor.");
  } finally {
    clearTimeout(timer);
    if (!decoder.isDestroyed()) decoder.destroy();
  }
};
