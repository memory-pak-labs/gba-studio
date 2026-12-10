import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer as createViteServer } from "vite";
import {
  cdpSession, copySmokeProject, createElectronSmokeEnv, electronExecutablePath, prepareElectronSmokeLocale,
  terminateChild, wait, waitForRenderedText
} from "./lib/electron-smoke-helpers.mjs";

const appRoot = fileURLToPath(new URL("../", import.meta.url));
const evidence = process.env.GBA_STUDIO_IMPORT_SMOKE_OUTPUT || join(appRoot, "artifacts", "asset-import", "latest");
const packaged = process.argv.includes("--packaged");
const workspace = await mkdtemp(join(tmpdir(), "GBA importação QA "));
const projectPath = join(workspace, "Projeto ação", "importacao.gba-project");
const background = "Fundo ação 01";
const sources = [
  { name: "click a.mp3", frequency: 440 },
  { name: "click-a.ogg", frequency: 820, codec: ["-ac", "2", "-c:a", "vorbis", "-strict", "-2"] },
  { name: "sino.flac", frequency: 1260 },
  { name: "toque ação.wav", frequency: 2020, codec: ["-c:a", "pcm_s24le"] }
];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const input = filename => join(workspace, filename);
const wavName = name => name.replace(/\.[^.]+$/, ".wav");

function generateInputs() {
  const python = process.env.GBA_IMPORT_FIXTURE_PYTHON || (process.platform === "win32" ? "python" : "python3");
  execFileSync(python, ["-c", "from PIL import Image; import sys; Image.new('RGB', (240,160), (240,70,30)).save(sys.argv[1])", input(background + ".jpg")]);
  for (const {name, frequency, codec = []} of sources) {
    execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i",
      `sine=frequency=${frequency}:sample_rate=44100:duration=0.55`, ...codec, input(name)]);
  }
}

async function debuggerUrl(port) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => []);
    const editor = targets.find(item => item.type === "page" && item.url.endsWith("/index.html"));
    if (editor) return editor.webSocketDebuggerUrl;
    await wait(150);
  }
  throw new Error("A janela do editor não abriu.");
}

async function waitFor(check, description) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(100);
  }
  throw new Error(description);
}

async function withEditor(label, filenames, action) {
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const selected = server.address().port;
      server.close(() => resolve(selected));
    });
  });
  const args = [`--remote-debugging-port=${port}`, ...(packaged ? [] : [appRoot])];
  const child = spawn(electronExecutablePath({ appRoot, usePackagedApp: packaged }), args, {
    cwd: appRoot, stdio: ["ignore", "pipe", "pipe"],
    env: createElectronSmokeEnv({
      GBA_STUDIO_OPEN_PROJECT: projectPath,
      GBA_STUDIO_SMOKE_USER_DATA_DIR: join(workspace, label),
      GBA_STUDIO_SMOKE_IMPORT_ASSETS: JSON.stringify(filenames.map(input))
    })
  });
  let log = "";
  child.on("error", error => { log += error.message + "\n"; });
  child.stdout.on("data", bytes => { log += bytes; });
  child.stderr.on("data", bytes => { log += bytes; });
  let cdp;
  try {
    cdp = cdpSession(await debuggerUrl(port));
    await cdp.ready;
    await prepareElectronSmokeLocale(cdp);
    await waitForRenderedText(cdp, text => text.includes("Importação QA"), "projeto de teste aberto");
    async function evaluate(expression) {
      const result = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description || result.exceptionDetails?.text);
      return result.result.value;
    }
    async function click(label) {
      await waitFor(() => evaluate(`(() => {
        const wanted = ${JSON.stringify(label)};
        const button = [...document.querySelectorAll('button, [role="menuitem"]')].find(item =>
          !item.disabled && item.getClientRects().length && [item.innerText, item.getAttribute('aria-label'), item.getAttribute('title')]
            .some(text => text?.trim() === wanted));
        button?.click();
        return Boolean(button);
      })()`), `Controle não encontrado: ${label}`);
    }
    async function screenshot(name) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
      await writeFile(join(evidence, name + ".png"), Buffer.from(shot.data, "base64"));
    }
    await click("Arquivos");
    await click("Importar");
    await click("Importar arquivos");
    return await action({
      evaluate, screenshot, click,
      waitForText: expected => waitForRenderedText(cdp, text => text.includes(expected), expected)
    });
  } catch (error) {
    if (cdp) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" }).catch(() => null);
      if (shot) await writeFile(join(evidence, label + "-falha.png"), Buffer.from(shot.data, "base64"));
    }
    throw error;
  } finally {
    cdp?.close();
    await terminateChild(child);
    await writeFile(join(evidence, label + ".log"), log);
  }
}

async function verifyCartridge(bytes) {
  const coreRoot = join(appRoot, "static", "WebPlayer", "player");
  const { default: create } = await import(pathToFileURL(join(coreRoot, "mgba-core.mjs")));
  const wasm = new WebAssembly.Module(await readFile(join(coreRoot, "mgba-core.wasm")));
  const core = await create({ print() {}, printErr() {}, instantiateWasm(imports, done) {
    const instance = new WebAssembly.Instance(wasm, imports);
    done(instance);
    return instance.exports;
  } });
  assert.equal(core._gba_init(), 1);
  const segments = [];
  try {
    const pointer = core._malloc(bytes.length);
    core.HEAPU8.set(bytes, pointer);
    assert.equal(core._gba_load_rom(pointer, bytes.length), 1);
    core._free(pointer);
    let active;
    let silent = 0;
    for (let frame = 0; frame < 410; frame++) {
      core._gba_run_frame();
      const samples = new Int16Array(core.HEAPU8.buffer, core._gba_audio_samples(), core._gba_audio_sample_count() * 2);
      const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      if (peak > 100) {
        if (!active) {
          active = { frame, samples: [], rate: core._gba_audio_sample_rate() };
          segments.push(active);
        }
        for (let i = 0; i < samples.length; i += 2) active.samples.push(samples[i]);
        silent = 0;
      } else if (active && ++silent >= 8) active = undefined;
    }
    const center = core._gba_framebuffer() + (80 * 240 + 120) * 4;
    const pixel = [...core.HEAPU8.subarray(center, center + 4)];
    assert(pixel[0] > 180 && pixel[1] > 25 && pixel[1] < 110 && pixel[2] < 90, `Fundo ausente na ROM: ${pixel}`);
    assert.equal(segments.length, sources.length);
    const tones = segments.map(({ samples, frame, rate }, index) => {
      const levels = sources.map(({ frequency }) => {
        let sine = 0;
        let cosine = 0;
        for (const [sampleIndex, sample] of samples.entries()) {
          const angle = 2 * Math.PI * frequency * sampleIndex / rate;
          sine += sample * Math.sin(angle);
          cosine += sample * Math.cos(angle);
        }
        return { frequency, level: Math.hypot(sine, cosine) };
      }).sort((a, b) => b.level - a.level);
      assert.equal(levels[0].frequency, sources[index].frequency, `Som errado no evento ${index + 1}`);
      return { filename: wavName(sources[index].name), frame, frequency: levels[0].frequency };
    });
    return { backgroundPixel: pixel, tones };
  } finally {
    core._gba_destroy();
  }
}

await mkdir(evidence, { recursive: true });
const vite = await createViteServer({
  root: appRoot, configFile: false, appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null }
});

try {
  generateInputs();
  await writeFile(input("Fundo inválido.png"), "arquivo sintético inválido");
  await writeFile(input("Som inválido.mp3"), "arquivo sintético inválido");
  await mkdir(dirname(projectPath), { recursive: true });
  const [{ buildProjectFromTemplate }, { createRoomInProject, updateRoomFieldsInProject }, { saveProjectFileAtomically, openProjectFile }, { summarizeGBAProject }] =
    await Promise.all(["shared/projectTemplates", "shared/roomsWorkspace", "main/projectPersistence", "shared/projectFile"]
      .map(name => vite.ssrLoadModule(`/src/${name}.ts`)));
  const data = createRoomInProject(buildProjectFromTemplate("empty", { name: "Importação QA" }), {
    id: "qa-room", name: "qa", sceneType: "custom", width: 30, height: 20
  });
  await saveProjectFileAtomically(projectPath, { data, summary: summarizeGBAProject(data) }, { appPath: appRoot });

  await withEditor("imagem-invalida", [background + ".jpg", "Fundo inválido.png"], async ({ waitForText, screenshot }) => {
    await waitForText("Fundo inválido.png");
    await waitForText("para PNG");
    await screenshot("erro-imagem");
  });
  assert.deepEqual(await readdir(join(dirname(projectPath), "Assets", "backgrounds")), []);
  console.log("Imagem inválida identificada e lote revertido.");
  await withEditor("audio-invalido", ["Som inválido.mp3"], async ({ waitForText, screenshot }) => {
    await waitForText("Som inválido.mp3");
    await waitForText("codec");
    await screenshot("erro-audio");
  });
  console.log("Áudio inválido identificado.");

  const names = [background + ".jpg", ...sources.map(({ name }) => name)];
  const before = await Promise.all(names.map(async name => hash(await readFile(input(name)))));
  await withEditor("importacao-valida", names, async ({ evaluate, waitForText, screenshot, click }) => {
    await waitForText(background + ".png");
    await waitForText("click-a.wav");
    await screenshot("assets-importados");
    await click("Salvar projeto");
    const expectedEffects = sources.map(({ name }) => wavName(name));
    const saved = await waitFor(async () => {
      const reopened = (await openProjectFile(projectPath)).project;
      return reopened?.data.audioItems?.length === expectedEffects.length ? reopened : null;
    }, "Os efeitos importados não foram salvos no projeto.");
    assert.deepEqual(saved.data.audioItems.map(({ name }) => name), expectedEffects);
    assert.equal(new Set(saved.data.audioItems.map(({ exportID }) => exportID)).size, sources.length);
    for (const {name, metadata} of saved.data.assets) {
      const bytes = await readFile(join(dirname(projectPath), metadata.source));
      if (name.endsWith(".png")) {
        assert.equal(bytes.subarray(1, 4).toString(), "PNG");
        assert.equal(bytes.readUInt32BE(16), 240);
        assert.equal(bytes.readUInt32BE(20), 160);
      } else {
        assert.equal(bytes.subarray(8, 12).toString(), "WAVE");
        assert.equal(bytes.readUInt16LE(20), 1);
        assert.equal(bytes.readUInt16LE(34), 16);
      }
    }
    console.log("Imagem e efeitos convertidos e salvos.");
    const game = updateRoomFieldsInProject(saved.data, "qa-room", { backgroundAssetName: background + ".png" });
    for (const room of [...(game.rooms ?? []), ...(game.scenas ?? [])]) {
      if (room.id === "qa-room") room.eventBindings = { onInit: "qa_play" };
    }
    const steps = expectedEffects.flatMap(name => [
      { command: "play_sfx " + JSON.stringify(name) }, { command: "wait 95" }
    ]);
    game.events = [{ id: "qa_play", name: "qa_play", category: "Cena", roomName: "qa", command: steps[0].command, steps }];
    async function buildRom(data, filename, output, buildLog) {
      const project = { data, summary: summarizeGBAProject(data) };
      const exported = await evaluate(`window.gbaStudio.exportEngineProject(${JSON.stringify({
        project, projectPath: filename, destinationRoot: join(workspace, output)
      })})`);
      assert(exported.destination && !exported.error, exported.error);
      const built = await evaluate(`window.gbaStudio.runEnginePackBuild(${JSON.stringify(exported.destination)})`);
      await writeFile(join(evidence, buildLog), JSON.stringify(built, null, 2));
      assert.equal(built.exitCode, 0, built.error || built.stderr);
      return readFile(built.summary.romPath);
    }
    const rom = await buildRom(game, projectPath, "Exportação", "build.json");
    await writeFile(join(evidence, "importacao.gba"), rom);
    assert.deepEqual(await Promise.all(names.map(async name => hash(await readFile(input(name))))), before);
    const replay = await verifyCartridge(rom);

    const legacyRoot = join(workspace, "Projeto legado");
    const legacyPath = join(legacyRoot, "legado.gba-project");
    await copySmokeProject(dirname(projectPath), legacyRoot);
    const jpegName = background + ".jpg";
    const jpegSource = "Assets/backgrounds/" + jpegName;
    const legacy = updateRoomFieldsInProject(game, "qa-room", { backgroundAssetName: jpegName });
    legacy.assets = legacy.assets.map(asset => asset.name === background + ".png"
      ? { ...asset, name: jpegName, metadata: { ...asset.metadata, source: jpegSource } }
      : asset);
    const legacyImage = join(legacyRoot, jpegSource);
    await writeFile(legacyImage, await readFile(input(jpegName)));
    await saveProjectFileAtomically(legacyPath, { data: legacy, summary: summarizeGBAProject(legacy) }, { appPath: appRoot });
    const projectBeforeBuild = await readFile(legacyPath);
    const legacyRom = await buildRom(legacy, legacyPath, "Exportação legada", "build-legado.json");
    assert.equal(hash(await readFile(legacyImage)), before[0]);
    assert.deepEqual(await readFile(legacyPath), projectBeforeBuild);
    const legacyReplay = await verifyCartridge(legacyRom);
    console.log("JPEG já salvo no projeto exportou uma ROM válida; imagem original e projeto preservados.");

    const result = {
      platform: process.platform, packaged, originalFilesUnchanged: true, image: background + ".png",
      audio: expectedEffects, invalidImageReported: true, invalidAudioReported: true,
      rom: { bytes: rom.length, sha256: hash(rom) }, mgba: replay,
      legacy: { bytes: legacyRom.length, sha256: hash(legacyRom), originalsUnchanged: true, mgba: legacyReplay }
    };
    await writeFile(join(evidence, "results.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result));
  });
} finally {
  await vite.close();
  await rm(workspace, { force: true, recursive: true, maxRetries: 3, retryDelay: 300 });
}
