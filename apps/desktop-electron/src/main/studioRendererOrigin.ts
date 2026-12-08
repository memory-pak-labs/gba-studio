import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** A renderer may be opened through a symlink to the application bundle. */
export function isStudioRenderer(url: string, appPath: string, developmentURL?: string): boolean {
  try {
    const current = new URL(url);
    current.hash = "";
    current.search = "";
    if (developmentURL && current.origin === new URL(developmentURL).origin && current.protocol !== "file:") return true;
    if (current.protocol !== "file:") return false;
    const renderer = join(appPath, "dist/renderer/index.html");
    return current.href === pathToFileURL(renderer).href || realpathSync(fileURLToPath(current)) === realpathSync(renderer);
  } catch { return false; }
}
