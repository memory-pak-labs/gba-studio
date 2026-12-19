import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { cdpSession, createElectronSmokeEnv, electronExecutablePath, prepareElectronSmokeLocale,
  terminateChild, wait } from "./lib/electron-smoke-helpers.mjs";
import { createTemporarySmokeWorkspace } from "./lib/temporary-smoke-workspace.mjs";

// Explicit QA only. No user project, persistent profile, or automatic sharing.
const receiver = new URL(process.env.GBA_EXPORT_QA_URL);
const live = receiver.protocol === "https:";
assert.equal(receiver.pathname, "/v1/reports");
assert(!receiver.username && !receiver.password && !receiver.search && !receiver.hash);
assert(process.argv.includes("--send-fixtures"));
if (live) {
  assert.equal(process.platform, "win32");
  assert.equal(process.arch, "x64");
} else {
  assert.equal(receiver.protocol, "http:");
  assert.equal(receiver.hostname, "127.0.0.1");
}
const appRoot = process.cwd();
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const cases = [
  ["SCENE_EXCEEDS_GBA_BACKGROUND_MAP", "65×20", "Divida", { scenas: [{ name: "Estação", sceneType: "custom", width: 65, height: 20 }] }],
  ["INVALID_TILE_INDEX", "Estação", "Remapeie", { scenas: [{ name: "Estação", width: 30, height: 20, tilemap: Array(600).fill(1024) }] }],
  ["PALETTE_BANK_LIMIT_EXCEEDED", "Painel.png", "Reduza", { assets: [{ id: "bg", name: "Painel.png", kind: "Background",
    relativePath: "Painel.png", metadata: { colorMode: "4bpp", paletteBankCount: 17 } }] }],
  ["SPRITE_VRAM_OVERFLOW", "Heroi.png", "Reduza", { animations: [{ name: "Salto", spriteSheet: "Heroi.png",
    frameWidth: 64, frameHeight: 64, frameCount: 17, colorMode: "4bpp" }] }]
];

async function poll(check, label) {
  const end = Date.now() + 45_000;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await wait(150);
  }
  throw new Error(label);
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

let child, cdp;
const workspace = await createTemporarySmokeWorkspace("gbs-export-qa-", async () => {
  cdp?.close();
  if (child) await terminateChild(child);
});
try {
  const port = await unusedPort();
  const profile = join(workspace.path, "profile");
  child = spawn(electronExecutablePath({ appRoot, usePackagedApp: false }), [".", "--user-data-dir=" + profile], {
    cwd: appRoot, stdio: "inherit", env: createElectronSmokeEnv({
      ...workspace.env, GBA_STUDIO_DIAGNOSTICS_URL: receiver.href, GBA_STUDIO_OPEN_PROJECT: "",
      GBA_STUDIO_SMOKE_CDP_PORT: String(port), GBA_STUDIO_SMOKE_USER_DATA_DIR: profile,
      GBA_STUDIO_ENGINE_PACK_SOURCE: resolve("../../packages/GBAStudioEngine")
    })
  });
  const page = await poll(async () => {
    assert.equal(child.exitCode, null, "Electron exited");
    const response = await fetch("http://127.0.0.1:" + port + "/json/list", { signal: AbortSignal.timeout(1500) }).catch(() => null);
    return response?.ok && (await response.json()).find(p => p.type === "page" && p.url.includes("index.html"));
  }, "Editor unavailable");
  cdp = cdpSession(page.webSocketDebuggerUrl);
  await cdp.ready;
  await prepareElectronSmokeLocale(cdp, "pt-BR");
  async function evaluate(expression) {
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    assert(!exceptionDetails, exceptionDetails?.exception?.description ?? exceptionDetails?.text);
    return result.value;
  }
  const dialog = 'document.querySelector(".failure-sharing-dialog")';
  const seen = new Set();
  const verified = [];
  for (const [cause, detail, advice, data] of cases) {
    const request = { project: { data }, destinationRoot: workspace.path };
    const failed = await evaluate("window.gbaStudio.exportEngineProject(" + JSON.stringify(request) + ")");
    assert.equal(failed.exportCause, cause, failed.error);
    const notice = await poll(() => evaluate(dialog + "?.innerText"), "No report dialog for " + cause);
    assert(notice.includes(detail) && notice.includes(advice), notice);
    await evaluate(dialog + '.querySelector("summary").click()');
    const report = await evaluate("JSON.parse(" + dialog + '.querySelector("pre").textContent)');
    assert.match(report.id, /^[a-f0-9-]{36}$/);
    assert(!seen.has(report.id));
    seen.add(report.id);
    assert.deepEqual(report, { id: report.id, schema: 1, stage: "export", cause, editor: version,
      platform: process.platform, arch: process.arch });
    if (process.env.GBA_STUDIO_SMOKE_OUTPUT_DIR) {
      await wait(400);
      const clip = await evaluate("(() => { const { x, y, width, height } = " + dialog + ".getBoundingClientRect(); return { x, y, width, height, scale: 1 }; })()");
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", clip });
      await writeFile(join(process.env.GBA_STUDIO_SMOKE_OUTPUT_DIR, cause + ".png"), Buffer.from(shot.data, "base64"));
    }
    const preferences = await evaluate("window.gbaStudio.failureSharing.preferences()");
    assert.equal(preferences.destination, receiver.origin);
    assert.equal(preferences.automatic, false);
    assert.equal(preferences.runtimeAutomatic, false);
    await poll(() => evaluate(dialog + '?.querySelector("button.primary-button:enabled")?.innerText === "Enviar desta vez"'), "Consent unavailable");
    console.log("QA export", cause, report.id);
    await evaluate(dialog + '.querySelector("button.primary-button").click()');
    await poll(async () => {
      const error = await evaluate(dialog + '?.querySelector("[role=alert]")?.textContent');
      assert(!error, error);
      return evaluate("!" + dialog);
    }, "Receiver did not acknowledge " + cause);
    verified.push(report);
  }
  console.log("QA_EXPORT_DELIVERED=" + JSON.stringify(verified));
} finally {
  await workspace.dispose();
}
