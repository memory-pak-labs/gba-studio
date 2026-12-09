import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { availableParallelism } from "node:os";

const projectFixtureTests = [
  "src/main/galleryAnnexIsolation.test.ts",
  "src/main/tideAnnexExport.test.ts",
  "src/renderer/roomsWorkspace.test.tsx",
  "src/shared/sceneAnalysis.test.ts",
  "src/shared/projectCompactOpen.test.ts",
  "scripts/opening-medium-shot-promotion.test.mjs",
  "scripts/arena-plans.test.mjs",
  "scripts/council-plans.test.mjs",
  "scripts/epilogue-plans.test.mjs",
  "scripts/market-plans.test.mjs",
  "scripts/observatory-plans.test.mjs",
  "scripts/race-plans.test.mjs",
  "scripts/relay-plans.test.mjs",
  "scripts/storm-plans.test.mjs",
  "scripts/usina-plans.test.mjs"
];

export default defineConfig({
  plugins: [react()],
  test: {
    // Cap concurrent large fixtures to limit host memory pressure.
    maxWorkers: Math.min(4, availableParallelism()),
    environment: "node",
    testTimeout: 90_000,
    environmentMatchGlobs: [
      ["src/renderer/**/*.test.tsx", "happy-dom"]
    ],
    setupFiles: ["./src/renderer/test/setup.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [...configDefaults.exclude, ...projectFixtureTests, "src/shared/projectOpenPerf.test.ts"],
          sequence: { groupOrder: 0 }
        }
      },
      {
        extends: true,
        test: {
          name: "project-integration",
          include: projectFixtureTests,
          hookTimeout: 30_000,
          pool: "threads",
          maxWorkers: 1,
          fileParallelism: false,
          // The canonical project export is prepared in beforeAll hooks.
          hookTimeout: 90_000,
          // Full-project fixtures need a quiet CPU and heap after parallel unit work.
          sequence: { groupOrder: 1 }
        }
      },
      {
        extends: true,
        test: {
          name: "project-open-perf",
          include: ["src/shared/projectOpenPerf.test.ts"],
          pool: "threads",
          maxWorkers: 1,
          fileParallelism: false,
          // Use a separate worker pool after the functional suite releases its work.
          sequence: { groupOrder: 2 }
        }
      }
    ]
  }
});
