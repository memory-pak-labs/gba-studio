import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { createServer as createViteServer } from "vite";
import { cdpSession, createElectronSmokeEnv, prepareElectronSmokeLocale, terminateChild, wait, waitForRenderedText } from "./lib/electron-smoke-helpers.mjs";

const executable = process.env.GBA_STUDIO_PACKAGED_APP_PATH;
assert(executable, "Informe o executável da RC10 publicada.");
const appRoot = fileURLToPath(new URL("../", import.meta.url));
const evidence = process.env.GBA_STUDIO_IMAGE_QA_OUTPUT || join(appRoot, "artifacts", "rc10-image-compatibility");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const fixtureName = "Fundo ação.png";
const projectName = "Compatibilidade PNG QA";
const roomId = "qa-room";

function chunk(kind, bytes) {
  const tag = Buffer.from(kind, "ascii");
  const result = Buffer.alloc(bytes.length + 12);
  result.writeUInt32BE(bytes.length);
  tag.copy(result, 4);
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

function interlacedPng() {
  const width = 240;
  const height = 160;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 1], 8);
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  const rgba = Buffer.from([240, 70, 30, 255]);
  const rows = [];
  for (const [x, y, dx, dy] of passes) {
    const row = Buffer.alloc(1 + 4 * Math.ceil((width - x) / dx));
    row.fill(rgba, 1);
    for (let line = y; line < height; line += dy) rows.push(row);
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))
  ]);
}

async function waitFor(check, description, time = 30_000) {
  const deadline = Date.now() + time;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(150);
  }
  throw new Error(description);
}

async function withEditor(projectPath, profile, source, action) {
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
  const child = spawn(executable, ["--remote-debugging-port=" + port], {
    cwd: appRoot, stdio: ["ignore", "pipe", "pipe"],
    env: createElectronSmokeEnv({
      GBA_STUDIO_OPEN_PROJECT: projectPath,
      GBA_STUDIO_SMOKE_USER_DATA_DIR: profile,
      GBA_STUDIO_SMOKE_IMPORT_ASSETS: JSON.stringify([source])
    })
  });
  let log = "";
  child.on("error", error => { log += error.message + "\n"; });
  child.stdout.on("data", data => { log += data; });
  child.stderr.on("data", data => { log += data; });
  let cdp;
  async function screenshot(name) {
    const result = await cdp.send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(evidence, name + ".png"), Buffer.from(result.data, "base64"));
  }
  try {
    const target = await waitFor(async () => {
      const targets = await fetch("http://127.0.0.1:" + port + "/json/list").then(r => r.json()).catch(() => []);
      return targets.find(item => item.type === "page" && item.url.endsWith("/index.html"));
    }, "A janela do editor não abriu.", 60_000);
    cdp = cdpSession(target.webSocketDebuggerUrl);
    await cdp.ready;
    await prepareElectronSmokeLocale(cdp);
    await waitForRenderedText(cdp, text => text.includes(projectName), "projeto aberto");
    const evaluate = async expression => {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description || result.exceptionDetails?.text);
      return result.result.value;
    };
    const call = (method, ...args) => evaluate("window.gbaStudio." + method + "(..." + JSON.stringify(args) + ")");
    assert.equal((await call("getAppUpdateState")).currentVersion, "0.1.0-rc.10");
    const prefs = await call("failureSharing.preferences");
    assert.equal(prefs.automatic, false);
    assert.equal(prefs.runtimeAutomatic, false);
    async function click(label) {
      await waitFor(() => evaluate(`(() => {
        const button = [...document.querySelectorAll('button,[role="menuitem"]')].find(item =>
          !item.disabled && item.getClientRects().length > 0 &&
          [item.innerText, item.getAttribute('aria-label'), item.getAttribute('title')].some(text => text?.trim() === ${JSON.stringify(label)}));
        button?.click();
        return Boolean(button);
      })()`), "Controle não encontrado: " + label);
    }
    return await action({ evaluate, call, click, screenshot, cdp });
  } catch (error) {
    if (cdp) await screenshot(basename(profile) + "-falha").catch(() => {});
    throw error;
  } finally {
    cdp?.close();
    await terminateChild(child);
    await writeFile(join(evidence, basename(profile) + ".log"), log.slice(-20_000));
  }
}

async function verifyFrame(rom) {
  const player = join(appRoot, "static", "WebPlayer", "player");
  const { default: createCore } = await import(pathToFileURL(join(player, "mgba-core.mjs")));
  const wasm = new WebAssembly.Module(await readFile(join(player, "mgba-core.wasm")));
  const core = await createCore({ print() {}, printErr() {}, instantiateWasm(imports, done) {
    const instance = new WebAssembly.Instance(wasm, imports);
    done(instance);
    return instance.exports;
  } });
  assert.equal(core._gba_init(), 1);
  try {
    const ptr = core._malloc(rom.length);
    core.HEAPU8.set(rom, ptr);
    assert.equal(core._gba_load_rom(ptr, rom.length), 1);
    core._free(ptr);
    for (let i = 0; i < 60; i++) core._gba_run_frame();
    const center = core._gba_framebuffer() + (80 * 240 + 120) * 4;
    const pixel = [...core.HEAPU8.subarray(center, center + 4)];
    assert(pixel[0] > 180 && pixel[1] > 25 && pixel[1] < 110 && pixel[2] < 90, "A ROM não reproduziu a imagem de teste.");
    return pixel;
  } finally {
    core._gba_destroy();
  }
}

await mkdir(evidence, { recursive: true });
const root = await mkdtemp(join(tmpdir(), "GBA imagem QA "));
const vite = await createViteServer({
  root: appRoot, configFile: false, appType: "custom", server: { middlewareMode: true, hmr: false, watch: null }
});
try {
  const [{ buildProjectFromTemplate }, { createRoomInProject, updateRoomFieldsInProject },
    { saveProjectFileAtomically, openProjectFile }, { summarizeGBAProject }] = await Promise.all(
    ["shared/projectTemplates", "shared/roomsWorkspace", "main/projectPersistence", "shared/projectFile"].map(name => vite.ssrLoadModule("/src/" + name + ".ts")));
  const project = data => ({ data, summary: summarizeGBAProject(data) });
  const initial = createRoomInProject(buildProjectFromTemplate("empty", { name: projectName }), {
    id: roomId, name: "Cena QA", sceneType: "custom", width: 30, height: 20
  });
  const source = join(root, fixtureName);
  const original = interlacedPng();
  await writeFile(source, original);
  const newPath = join(root, "Importado na RC10", "teste.gba-project");
  await mkdir(dirname(newPath), { recursive: true });
  await saveProjectFileAtomically(newPath, project(initial), { appPath: appRoot });

  const fresh = await withEditor(newPath, join(root, "perfil-importação"), source, async editor => {
    await editor.click("Arquivos");
    await editor.click("Importar");
    await editor.click("Importar arquivos");
    await waitForRenderedText(editor.cdp, text => text.includes(fixtureName), "PNG listado após a importação");
    await editor.screenshot("imagem-importada-na-rc10");
    await editor.click("Salvar projeto");
    const saved = await waitFor(async () => {
      const opened = (await openProjectFile(newPath)).project;
      return opened?.data.assets?.some(asset => asset.name === fixtureName) ? opened : null;
    }, "O PNG importado não foi salvo.");
    const relativePath = saved.data.assets.find(asset => asset.name === fixtureName).metadata.source;
    const bytes = await readFile(join(dirname(newPath), relativePath));
    assert.deepEqual([...bytes.subarray(24, 29)], [8, 6, 0, 0, 0]);
    assert.notEqual(hash(original), hash(bytes));
    const data = updateRoomFieldsInProject(saved.data, roomId, { backgroundAssetName: fixtureName });
    await saveProjectFileAtomically(newPath, project(data), { appPath: appRoot });
    const exported = await editor.call("exportEngineProject", { project: project(data), projectPath: newPath, destinationRoot: join(dirname(newPath), "export") });
    assert(exported.destination && !exported.error, exported.error);
    const built = await editor.call("runEnginePackBuild", exported.destination);
    assert.equal(built.exitCode, 0, built.error || built.stderr);
    const rom = await readFile(built.summary.romPath);
    assert(rom.length > 192 && rom[0xb2] === 0x96, "Cabeçalho da ROM inválido.");
    const pixel = await verifyFrame(rom);
    console.log("PNG importado convertido; exportação, build e mGBA passaram.");
    return { data, relativePath, proof: { interlace: bytes[28], sha256: hash(bytes), rom: basename(built.summary.romPath), bytes: rom.length, romSha256: hash(rom), pixel } };
  });

  const oldPath = join(root, "Imagem preexistente", "teste.gba-project");
  const oldImage = join(dirname(oldPath), fresh.relativePath);
  await mkdir(dirname(oldImage), { recursive: true });
  await writeFile(oldImage, original);
  await saveProjectFileAtomically(oldPath, project(fresh.data), { appPath: appRoot });
  const legacy = await withEditor(oldPath, join(root, "perfil-preexistente"), source, async editor => {
    const opened = await editor.call("openProjectAtPath", oldPath);
    assert(opened.project, opened.error);
    const result = await editor.call("exportEngineProject", { project: opened.project, projectPath: oldPath, destinationRoot: join(dirname(oldPath), "export") });
    assert(result.canceled === false && result.error?.includes("PNG precisa ser nao entrelacado"), result.error);
    const report = await waitFor(() => editor.evaluate('JSON.parse(document.querySelector(".failure-sharing-dialog pre")?.textContent ?? "null")'), "O relatório da falha não apareceu.");
    assert.equal(report.stage, "assetc");
    assert.equal(report.cause, "INVALID_IMAGE");
    assert.equal(report.editor, "0.1.0-rc.10");
    await editor.evaluate('document.querySelector(".failure-sharing-dialog summary").click()');
    await editor.screenshot("relatorio-imagem-preexistente");
    await editor.click("Agora não");
    assert.deepEqual(await readFile(oldImage), original);
    assert(!(await readdir(dirname(oldPath), { recursive: true })).some(file => file.endsWith(".gba")));
    console.log("PNG preexistente rejeitado pelo assetc; relatório conferido; nenhuma ROM gerada.");
    return { interlace: original[28], stage: report.stage, cause: report.cause, romGenerated: false };
  });
  assert.deepEqual(await readFile(source), original);
  const result = { version: "0.1.0-rc.10", platform: process.platform, arch: process.arch, inputSha256: hash(original), legacy, fresh: fresh.proof };
  await writeFile(join(evidence, "resultado.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
} finally {
  await vite.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
}
