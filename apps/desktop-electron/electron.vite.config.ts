import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const translationRuntimeDir = fileURLToPath(new URL("./.cache/translation-runtime", import.meta.url));

export default defineConfig({
  main: {
    define: { __BUILD_DIAGNOSTICS_URL__: JSON.stringify(process.env.GBA_STUDIO_DIAGNOSTICS_URL ?? "") },
    build: {
      outDir: "dist/main",
      rollupOptions: {
        input: {
          main: resolve(__dirname, "src/main/main.ts"),
          mcp: resolve(__dirname, "src/mcp/mcp.ts"),
          cli: resolve(__dirname, "src/cli/cli.ts")
        }
      }
    }
  },
  preload: {
    build: {
      outDir: "dist/preload"
    }
  },
  renderer: {
    plugins: [react()],
    publicDir: translationRuntimeDir,
    build: {
      outDir: "dist/renderer"
    }
  }
});
