import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { ImportedAssetFile } from "../shared/ipc.js";
import { decodeGifAnimation, GIF_ANIMATION_LIMITS, type DecodedGifAnimation } from "./gifAnimationImport.js";

export function compileTransitionMask(animation: DecodedGifAnimation): number[][] {
  if (animation.width !== 240 || animation.height !== 160) {
    throw new Error("A máscara de transição precisa ter 240 × 160 px.");
  }
  if (animation.frames.length < 2 || animation.frames.length > 60) {
    throw new Error("A máscara de transição aceita de 2 a 60 quadros.");
  }
  const frames = animation.frames.map(({ rgba }, frameIndex) => {
    const rows = new Array<number>(161).fill(0);
    for (let y = 0; y < 160; y++) {
      let start = -1;
      let intervals = 0;
      for (let x = 0; x <= 240; x++) {
        const offset = (y * 240 + x) * 4;
        const open = x < 240 && rgba[offset + 3] === 0;
        if (open && start < 0) start = x;
        if (!open && start >= 0) {
          if (intervals === 2) {
            throw new Error(`O quadro ${frameIndex + 1}, linha ${y + 1}, tem mais de duas aberturas transparentes.`);
          }
          rows[y] = ((rows[y] ?? 0) | (((start << 8) | x) << (intervals * 16))) >>> 0;
          intervals++;
          start = -1;
        }
        if (x < 240 && !open && (rgba[offset] || rgba[offset + 1] || rgba[offset + 2])) {
          throw new Error(`O quadro ${frameIndex + 1} contém pixels opacos que não são pretos.`);
        }
      }
    }
    return rows;
  });
  if (!frames[0]!.slice(0, 160).every((row) => row === 240) ||
      !frames.at(-1)!.every((row) => row === 0)) {
    throw new Error("O primeiro quadro precisa ser transparente e o último, totalmente preto.");
  }
  return frames;
}

export async function importTransitionMask(projectPath: string, filePath: string, id: string): Promise<ImportedAssetFile> {
  const bytes = await readFile(filePath);
  if (bytes.length > GIF_ANIMATION_LIMITS.maxSourceBytes) {
    throw new Error("O GIF da máscara excede o limite de 8 MB.");
  }
  const rows = compileTransitionMask(decodeGifAnimation(bytes, { width: 240, height: 160, maxFrames: 60 }));
  const directory = path.join(path.dirname(projectPath), "Assets", "animations");
  const name = path.basename(filePath);
  const storedFile = `${id}-${name}`;
  await mkdir(directory, { recursive: true });
  await copyFile(filePath, path.join(directory, storedFile));
  return {
    id, name, kind: "Animation Source", systemImage: "film",
    relativePath: `Assets/animations/${storedFile}`,
    metadata: { transitionMaskRows: rows, sourceOnly: true, reusableLibraryAsset: true }
  };
}
