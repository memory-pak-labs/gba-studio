import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

export const IMAGE_IMPORT_EXTENSIONS = ["apng", "bmp", "gif", "jpg", "jpeg", "png", "webp"];

const execFileAsync = promisify(execFile);

const normalizePng = String.raw`
from io import BytesIO
from pathlib import Path
import sys

from PIL import Image, ImageOps

data = Path(sys.argv[1]).read_bytes()
destination = Path(sys.argv[2])
formats = ("PNG", "JPEG", "WEBP", "BMP", "GIF")
with Image.open(BytesIO(data), formats=formats) as image:
    if getattr(image, "n_frames", 1) > 1:
        sys.exit(2)

    # PNG IHDR places depth, color type, compression, filtering, and interlace
    # at byte offsets 24–28. Preserve formats assetc can already read.
    if image.format == "PNG" and data[26:29] == b"\0\0\0" and (
        (data[25] == 3 and data[24] in (1, 2, 4, 8)) or
        (data[25] == 6 and data[24] == 8)
    ):
        image.verify()
        with Image.open(BytesIO(data), formats=("PNG",)) as verified:
            verified.load()
        destination.write_bytes(data)
    elif image.format == "PNG" and image.mode == "P" and data[24] in (1, 2, 4, 8):
        image.save(destination, format="PNG", bits=data[24])
    else:
        ImageOps.exif_transpose(image).convert("RGBA").save(destination, format="PNG")
`;

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

export function isAssetcCompatiblePng(bytes: Buffer): boolean {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(pngSignature)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") return false;
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
  return compression === 0 && filter === 0 && interlace === 0
    && ((color === 3 && [1, 2, 4, 8].includes(depth)) || (color === 6 && depth === 8));
}

function importPython(): string {
  const bundled = process.resourcesPath && path.join(process.resourcesPath, "Runtime", "Python",
    process.platform === "win32" ? "python.exe" : "bin/python3");
  if (bundled && existsSync(bundled)) return bundled;
  return process.env.GBA_STUDIO_PYTHON?.trim() || (process.platform === "win32" ? "python" : "python3");
}

export function pngAssetFilename(filename: string): string {
  const extension = path.extname(filename);
  return extension.toLowerCase() === ".png" ? filename : `${path.parse(filename).name}.png`;
}

export async function withImportedPng<Result>(
  sourcePath: string,
  usePng: (pngPath: string) => Promise<Result>,
  filename = path.basename(sourcePath)
): Promise<Result> {
  const directory = await mkdtemp(path.join(tmpdir(), "gbastudio-import-png-"));
  const pngPath = path.join(directory, "image.png");
  try {
    try {
      await execFileAsync(importPython(), ["-I", "-X", "utf8", "-c", normalizePng, sourcePath, pngPath], { windowsHide: true });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === 2) {
        throw new Error(`A imagem "${filename}" é animada. Importe um quadro estático ou use a importação de animações GIF.`, { cause: error });
      }
      const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
      const reason = /ModuleNotFoundError.*PIL/.test(stderr)
        ? "Conversor de imagens indisponível."
        : "Formato de imagem não reconhecido ou arquivo danificado.";
      throw new Error(`Não foi possível converter a imagem "${filename}" para PNG. ${reason}`, { cause: error });
    }
    return await usePng(pngPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
