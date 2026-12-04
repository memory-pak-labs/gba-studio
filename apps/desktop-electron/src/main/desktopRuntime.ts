import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const electronApp: typeof import("electron").app | undefined =
  process.versions.electron && process.env.ELECTRON_RUN_AS_NODE !== "1"
    ? createRequire(import.meta.url)("electron").app
    : undefined;

const sourceRoot = fileURLToPath(new URL("../../", import.meta.url));
export const desktopAppDirectory = electronApp?.getAppPath() ??
  (existsSync(join(sourceRoot, "package.json")) ? sourceRoot : dirname(sourceRoot));
