import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createServer as createViteServer } from 'vite';
import { cdpSession, createElectronSmokeEnv, prepareElectronSmokeLocale, terminateChild, wait } from './lib/electron-smoke-helpers.mjs';

const [executable, version, endpoint, evidence] = process.argv.slice(2);
assert(executable && version && endpoint && evidence, 'An installed editor, version, receiver URL and evidence directory are required');
const receiver = new URL(endpoint);
assert.equal(receiver.protocol, 'https:');
const appRoot = process.cwd();
const vite = await createViteServer({ root: appRoot, configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null } });

async function poll(fn, label, timeout = 45_000) {
  const end = Date.now() + timeout;
  let lastError;
  while (Date.now() < end) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) { lastError = error; }
    await wait(220);
  }
  throw new Error(label, { cause: lastError });
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function legacyWav() {
  const bytes = Buffer.alloc(50);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(22050, 24);
  bytes.writeUInt32LE(22050 * 3, 28);
  bytes.writeUInt16LE(3, 32);
  bytes.writeUInt16LE(24, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(6, 40);
  return bytes;
}

try {
  const [{buildProjectFromTemplate},{createRoomInProject},{appendImportedAssetsToProject},
    {saveProjectFileAtomically},{summarizeGBAProject},{encodeRgbaPng}] = await Promise.all(
    ['shared/projectTemplates','shared/roomsWorkspace','shared/filesWorkspace',
      'main/projectPersistence','shared/projectFile','main/gifAnimationImport'].map(name => vite.ssrLoadModule('/src/' + name + '.ts')));
  const cases = [
    { name: 'QA RC13 PNG', filename: 'Fundo da estação.png', kind: 'Background', cause: 'INVALID_PNG_DIMENSIONS',
      detail: '239 × 160', bytes: () => encodeRgbaPng(239, 160, new Uint8Array(239 * 160 * 4).fill(255)) },
    { name: 'QA RC13 WAV', filename: 'Toque da estação.wav', kind: 'SFX', cause: 'UNSUPPORTED_WAV_BIT_DEPTH',
      detail: '24 bits', bytes: legacyWav }
  ];
  for (const item of cases) {
    const directory = join(evidence, '..', 'assetc-case-' + item.kind);
    const project = join(directory, 'Projeto.gba-project');
    await mkdir(join(directory, 'Assets'), { recursive: true });
    await writeFile(join(directory, 'Assets', item.filename), item.bytes());
    const blank = createRoomInProject(buildProjectFromTemplate('empty', { name: item.name }),
      { id: 'qa-room', name: 'QA', sceneType: 'custom', width: 30, height: 20 });
    const data = appendImportedAssetsToProject(blank, [
      { id: 'assetc-test', name: item.filename, relativePath: 'Assets/' + item.filename, kind: item.kind, systemImage: 'photo' }
    ]);
    if (item.kind === 'Background') {
      for (const room of [...(data.rooms ?? []), ...(data.scenas ?? [])].filter(room => room.id === 'qa-room')) {
        room.backgroundAssetName = item.filename;
        room.gbStudioUseBackgroundLayout = true;
      }
    }
    await saveProjectFileAtomically(project, { data, summary: summarizeGBAProject(data) }, { appPath: appRoot });
    const port = await unusedPort();
    const profile = join(directory, 'profile');
    const child = spawn(executable, ['--user-data-dir=' + profile], {
      cwd: appRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: createElectronSmokeEnv({ GBA_STUDIO_OPEN_PROJECT: project, GBA_STUDIO_SMOKE_USER_DATA_DIR: profile,
        GBA_STUDIO_SMOKE_CDP_PORT: String(port) })
    });
    let cdp;
    let logs = '';
    child.on('error', error => { logs += String(error); });
    child.stdout.on('data', chunk => { logs += chunk; });
    child.stderr.on('data', chunk => { logs += chunk; });
    try {
      const target = await poll(async () => {
        const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1500) });
        return (await response.json()).find(page => page.type === 'page' && page.url.includes('index.html'));
      }, 'Installed editor did not open');
      cdp = cdpSession(target.webSocketDebuggerUrl);
      await cdp.ready;
      await prepareElectronSmokeLocale(cdp, 'pt-BR');
      async function evaluate(expression) {
        const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description ?? result.exceptionDetails?.text);
        return result.result?.value;
      }
      await poll(() => evaluate('document.body.innerText.includes(' + JSON.stringify(item.name) + ') && Boolean(document.querySelector("button.run-button:not(:disabled)"))'), 'Play unavailable');
      const preferences = await evaluate('window.gbaStudio.failureSharing.preferences()');
      assert.equal(preferences.destination, receiver.origin);
      assert.equal(preferences.automatic, false);
      assert.equal(preferences.runtimeAutomatic, false);
      await evaluate('document.querySelector("button.run-button").click()');
      const dialog = 'document.querySelector(".failure-sharing-dialog")';
      const notice = await poll(() => evaluate(dialog + '?.innerText'), 'Build diagnostic dialog did not open');
      assert(notice.includes(item.filename) && notice.includes(item.detail), notice);
      await evaluate(dialog + '.querySelector("summary").click()');
      const report = await poll(() => evaluate('JSON.parse(' + dialog + '.querySelector("pre").textContent)'), 'Report preview missing');
      assert.equal(report.editor, version);
      assert.equal(report.platform, 'win32');
      assert.equal(report.arch, 'x64');
      assert.equal(report.stage, 'assetc');
      assert.equal(report.cause, item.cause);
      assert.deepEqual(Object.keys(report).sort(), ['arch','cause','editor','id','platform','schema','stage']);
      assert(!JSON.stringify(report).includes(item.filename));
      const record = join(evidence, 'report-' + item.cause + '.json');
      await writeFile(record, JSON.stringify({ ...report, delivered: false }, null, 2) + '\n');
      await evaluate('[...' + dialog + '.querySelectorAll("button")].find(button => button.textContent.trim() === "Enviar desta vez").click()');
      const outcome = await poll(() => evaluate('(() => { const error = ' + dialog + '?.querySelector("[role=alert]")?.textContent; return error ? { error } : (!' + dialog + ' && document.body.innerText.includes("Relatório enviado.") ? { delivered: true } : null); })()'),
        'No acknowledgement from the live receiver');
      assert.equal(outcome.delivered, true, outcome.error);
      await writeFile(record, JSON.stringify({ ...report, delivered: true }, null, 2) + '\n');
      console.log('PASS ' + item.cause + ' · ' + report.id);
    } finally {
      cdp?.close();
      await terminateChild(child);
      await writeFile(join(evidence, 'assetc-' + item.kind + '.log'), logs.slice(-16000));
    }
  }
} finally {
  await vite.close();
}
