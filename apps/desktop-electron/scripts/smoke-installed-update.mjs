import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { cdpSession, copySmokeProject, createElectronSmokeEnv, prepareElectronSmokeLocale, terminateChild, wait } from './lib/electron-smoke-helpers.mjs';
import { findLinuxUpdatedProcess, findWindowsUpdatedProcess } from './updater-qa-fixture.mjs';
import { macBundleFiles, startPublishedUpdaterFixture, verifyPublishedMacBundle } from './prepare-published-updater-qa.mjs';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asar = createRequire(import.meta.url)('@electron/asar');
const execFileAsync = promisify(execFile);
const root = path.resolve(process.env.GBA_UPDATER_QA_ROOT ?? '');
if (!process.env.GBA_UPDATER_QA_ROOT) throw new Error('QA root is required');
const fixture = JSON.parse(await readFile(path.join(root, 'fixture.json'), 'utf8'));
const projectDir = path.join(root, 'project');
const project = path.join(projectDir, 'exemplo-gba.gba-project');
const dialogueTestText = 'Nova fala.';
const evidence = path.join(root, 'evidence');
await mkdir(evidence, { recursive: true });
await copySmokeProject(path.join(appRoot, 'default-assets/templates/exemplo-gba'), projectDir);
const hash = async (file, algorithm, encoding) => {
  const digest = createHash(algorithm);
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest(encoding);
};
const targetHash = await hash(fixture.targetInstaller, 'sha256', 'hex');
const targetSha512 = await hash(fixture.targetInstaller, 'sha512', 'base64');
const targetSize = (await stat(fixture.targetInstaller)).size;
const targetName = fixture.published ? fixture.targetFile.url : path.basename(fixture.targetInstaller);
const feed = JSON.stringify({ version: fixture.targetVersion, files: [{ url: targetName, sha512: targetSha512, size: targetSize }], path: targetName, sha512: targetSha512, releaseDate: new Date().toISOString() });
const requests = [];
const published = fixture.published ? await startPublishedUpdaterFixture(root, fixture, requests) : null;
const server = published?.server ?? createServer((req, res) => {
  const name = new URL(req.url, 'http://127.0.0.1').pathname;
  requests.push(name);
  if (name.endsWith('.yml')) { res.writeHead(200, { 'Content-Type': 'application/yaml' }); res.end(feed); return; }
  if (name === `/${targetName}`) {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': targetSize });
    createReadStream(fixture.targetInstaller).pipe(res); return;
  }
  res.writeHead(404); res.end();
});
if (!published) await new Promise((resolve, reject) => { server.once('error', reject); server.listen(fixture.port, '127.0.0.1', resolve); });
const requestedInstaller = () => requests.some(request => request.endsWith(`/${targetName}`));
let port = fixture.port + 1;
const env = createElectronSmokeEnv({
  GBA_STUDIO_SMOKE_CDP_PORT: String(port), GBA_STUDIO_SMOKE_USER_DATA_DIR: path.join(root, 'profile'),
  GBA_STUDIO_OPEN_PROJECT: project, APPIMAGE_EXTRACT_AND_RUN: '1', ELECTRON_DISABLE_SANDBOX: '1'
});
delete env.GBA_STUDIO_OFFLINE_SMOKE;
let child;
let logs = '';
let exited = false;
let cdp;
const checks = fixture.checks ?? [];
function launchForInspection(executable = fixture.sourceExecutable, afterUpdate = false) {
  if (afterUpdate) {
    // The original debugger can retain its listening port briefly after the update.
    port = fixture.port + 2;
    env.GBA_STUDIO_SMOKE_CDP_PORT = String(port);
  }
  exited = false;
  const args = fixture.platform === 'linux' ? ['--no-sandbox'] : [];
  if (published) args.push(`--user-data-dir=${env.GBA_STUDIO_SMOKE_USER_DATA_DIR}`, ...published.args);
  child = spawn(executable, args, { cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.on('error', error => { logs += String(error); });
  child.stdout.on('data', (data) => { logs += data; });
  child.stderr.on('data', (data) => { logs += data; });
  child.once('exit', () => { exited = true; });
}
launchForInspection();
const assert = (condition, message) => { if (!condition) throw new Error(message); checks.push(message); console.log(`PASS ${message}`); };
const poll = async (fn, label, ms = 120_000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { try { const value = await fn(); if (value) return value; } catch { /* Wait for app, renderer or installer. */ } await wait(250); }
  throw new Error(`Timed out: ${label}`);
};
async function connect() {
  const target = await poll(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_500) });
    if (!response.ok) return null;
    return (await response.json()).find((item) => item.type === 'page' && item.url.includes('index.html') && item.webSocketDebuggerUrl);
  }, 'editor DevTools');
  const session = cdpSession(target.webSocketDebuggerUrl);
  await session.ready; return session;
}
const evaluate = async (expression) => {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result?.value;
};
const waitFor = (expression, label, ms) => poll(() => evaluate(expression), label, ms);
async function click(label, selector = 'document') {
  await poll(() => evaluate(`
    (() => {
      const root = ${selector};
      const button = [...(root?.querySelectorAll('button') ?? [])].find(
        item => item.textContent.trim() === ${JSON.stringify(label)}
          && !item.disabled && item.getClientRects().length > 0
      );
      if (!button) return false;
      button.click();
      return true;
    })()
  `), 'enabled button ' + label);
}
async function screenshot(name) {
  const result = await cdp.send('Page.captureScreenshot', { format: 'png' });
  await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'));
}

const reportDialog = "document.querySelector('.failure-sharing-dialog')";

async function sendReport(preview, kind, origin) {
  await screenshot(`report-${kind}-preview.png`);
  await click('Enviar desta vez', reportDialog);
  const outcome = await waitFor(`(() => {
    const error = ${reportDialog}?.querySelector('[role="alert"]')?.textContent;
    if (error) return { error };
    if (!${reportDialog} && document.body.innerText.includes('Relatório enviado.')) return { delivered: true };
    return null;
  })()`, `HTTPS delivery confirmation for ${kind}`, 30_000);
  assert(outcome.delivered === true, `Receiver accepted the ${kind} test report: ${preview.id}${outcome.error ? ' — ' + outcome.error : ''}`);
  await screenshot(`report-${kind}-delivered.png`);
  await writeFile(path.join(evidence, `report-${kind}-delivery.json`), `${JSON.stringify({ ...preview, destination: origin }, null, 2)}\n`);
}

async function verifyReportDelivery(endpoint) {
  const receiver = new URL(endpoint);
  assert(receiver.protocol === 'https:', 'Diagnostics receiver uses HTTPS');
  const preferences = () => evaluate('window.gbaStudio.failureSharing.preferences()');
  const initial = await preferences();
  assert(initial.destination === receiver.origin, 'Updated installer embeds the expected diagnostics destination');
  assert(initial.automatic === false && initial.runtimeAutomatic === false, 'Automatic reports are disabled before consent');

  // The inspection relaunch is deliberate. Discard any interruption it recorded.
  await evaluate('window.gbaStudio.failureSharing.ready()');
  if (await evaluate(`Boolean(${reportDialog})`)) {
    const interruption = await evaluate(`JSON.parse(${reportDialog}.querySelector('pre').textContent)`);
    assert(interruption.stage === 'runtime', 'Existing report is from the inspection relaunch');
    await click('Agora não', reportDialog);
    await waitFor(`!${reportDialog}`, 'dismissed inspection report');
  }
  await evaluate("document.querySelector('.project-action-menu-wrap > button').click()");
  await click('Reportar problema', "document.querySelector('.project-action-menu')");
  await waitFor(`Boolean(${reportDialog}?.querySelector('textarea'))`, 'manual report form');
  await evaluate(`${reportDialog}.querySelector('summary').click()`);
  const description = `QA Windows ${fixture.targetVersion} ${randomUUID()}`;
  await evaluate(`(() => {
    const textarea = ${reportDialog}.querySelector('textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, ${JSON.stringify(description)});
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const preview = await waitFor(`(() => {
    const report = JSON.parse(${reportDialog}.querySelector('pre').textContent);
    return report.description === ${JSON.stringify(description)} ? report : null;
  })()`, 'report preview with test description');
  assert(preview.editor === fixture.targetVersion && preview.platform === 'win32', 'Report identifies the updated Windows application');
  assert(preview.stage === 'manual' && preview.cause === 'USER_REPORTED', 'Preview identifies a user-initiated report');
  assert(Object.keys(preview).sort().join(',') === 'arch,cause,description,editor,id,platform,schema,stage', 'Preview contains only the allowed diagnostic fields');
  await sendReport(preview, 'manual', receiver.origin);

  // Trigger a compiler failure in a disposable directory through the same IPC as Play.
  const brokenProject = path.join(root, 'broken-project');
  await mkdir(brokenProject, { recursive: true });
  await writeFile(path.join(brokenProject, 'main.cpp'), '#error QA_INTENTIONAL_BUILD_FAILURE\n');
  const build = await evaluate(`window.gbaStudio.runEnginePackBuild(${JSON.stringify(brokenProject)})`);
  assert(build.ran && build.exitCode !== 0 && build.stderr?.includes('QA_INTENTIONAL_BUILD_FAILURE'), 'Bundled compiler failed on the intentional test input');
  await waitFor(`Boolean(${reportDialog}?.querySelector('input[type="checkbox"]'))`, 'build failure consent');
  assert(await evaluate(`${reportDialog}.querySelector('input[type="checkbox"]').checked === false`), 'Build failure waits for consent with automatic reporting unchecked');
  await evaluate(`${reportDialog}.querySelector('summary').click()`);
  const failure = await evaluate(`JSON.parse(${reportDialog}.querySelector('pre').textContent)`);
  assert(failure.stage === 'build' && failure.editor === fixture.targetVersion && failure.platform === 'win32', 'Build failure is reported by the updated Windows application');
  assert(Object.keys(failure).sort().join(',') === 'arch,cause,editor,id,platform,schema,stage', 'Build report omits the compiler output, local paths and project data');
  await sendReport(failure, 'build', receiver.origin);

  const final = await preferences();
  assert(final.automatic === false && final.runtimeAutomatic === false, 'Sending once keeps automatic reports disabled');
}

try {
  cdp = await connect();
  await waitFor("Boolean(document.querySelector('.app-shell'))", 'initial editor');
  await prepareElectronSmokeLocale(cdp, 'pt-BR');
  const initial = await evaluate('window.gbaStudio.getAppUpdateState()');
  assert(initial.status !== 'disabled' && initial.currentVersion === fixture.version, 'Installed updater is enabled at the source version');
  const available = await evaluate('window.gbaStudio.checkAppUpdates()');
  if (published) assert(available.status === 'available' && available.version === fixture.targetVersion, `GitHub provider found target version: ${JSON.stringify(available)}`);
  await waitFor("document.body.innerText.includes('Uma nova versão está disponível')", 'available update');
  assert(!requestedInstaller(), 'Checking does not download without confirmation');
  await click('Baixar atualização');
  await waitFor("document.body.innerText.includes('Atualização pronta para instalar')", 'downloaded update', 300_000);
  assert(requestedInstaller(), 'Target installer was downloaded from the local feed');
  await screenshot('update-downloaded.png');
  await click('Reiniciar e atualizar');
  await waitFor("Boolean(document.querySelector('.studio-dialog-card'))", 'restart confirmation');
  await click('Mais tarde', "document.querySelector('.studio-dialog-card')");
  assert(!exited, 'Canceling restart keeps the application open');
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',metaKey:true,ctrlKey:true,bubbles:true}))");
  await waitFor("Boolean(document.querySelector('.studio-command-palette'))", 'command palette');
  await evaluate("[...document.querySelectorAll('.studio-command-results button')].find(b=>b.textContent.includes('Criar diálogo')).click()");
  const dialogueDialog = await waitFor(`(() => {
    if (document.querySelector('.dialogue-composer-dialog textarea')) return 'composer';
    if (document.querySelector('.studio-dialog-card input')) return 'prompt';
    return null;
  })()`, 'dialogue creation');
  if (dialogueDialog === 'composer') {
    await evaluate(`(() => {
      const field = document.querySelector('.dialogue-composer-dialog textarea[aria-label="Texto do diálogo"]');
      const { set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      set.call(field, ${JSON.stringify(dialogueTestText)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await click('Criar fala', "document.querySelector('.dialogue-composer-dialog')");
  } else {
    await click('OK', "document.querySelector('.studio-dialog-card')");
  }
  await waitFor("Boolean(document.querySelector('.topbar-project em.dirty'))", 'dirty project');
  await wait(300);
  const blocked = await evaluate('window.gbaStudio.installAppUpdate()');
  assert(!blocked.ok, 'Main process blocks installation with unsaved changes');
  const before = JSON.parse(await readFile(project, 'utf8'));
  const dialogueKeys = new Set(before.dialogues.map((item) => item.key));
  await click('Reiniciar e atualizar');
  await waitFor("document.body.innerText.includes('Salvar antes de atualizar')", 'save confirmation');
  await screenshot('update-save-confirmation.png');
  await click('Salvar e reiniciar', "document.querySelector('.studio-dialog-card')");
  await poll(() => exited, 'source application exits', 180_000);
  const savedText = await readFile(project, 'utf8');
  const saved = JSON.parse(savedText);
  assert(saved.dialogues.some((item) => !dialogueKeys.has(item.key) && item.text === dialogueTestText), 'New dialogue is saved before the update completes');
  cdp.close();
  if (fixture.platform === 'win32') {
    // NSIS uses ExecShellAsUser; the restarted process does not inherit the QA CDP environment.
    const restartedPid = await poll(async () => {
      asar.uncacheAll();
      const installed = JSON.parse(asar.extractFile(path.join(path.dirname(fixture.sourceExecutable), 'resources', 'app.asar'), 'package.json').toString());
      if (installed.version !== fixture.targetVersion) return null;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='gba-studio.exe'\" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress"]);
      const values = JSON.parse(stdout || '[]');
      return findWindowsUpdatedProcess(Array.isArray(values) ? values : [values], fixture.sourceExecutable);
    }, 'Windows installation and automatic restart', 180_000);
    assert(Boolean(restartedPid), 'Windows installed the target version and automatically restarted it');
    // Relaunch the isolated instance with QA variables solely to inspect the saved project.
    process.kill(restartedPid);
    await poll(async () => {
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', `if (Get-Process -Id ${restartedPid} -ErrorAction SilentlyContinue) { 'running' } else { 'exited' }; exit 0`]);
      return stdout.trim() === 'exited';
    }, 'updated instance exits', 30_000);
    launchForInspection(fixture.sourceExecutable, true);
  } else if (fixture.platform === 'darwin') {
    const contents = path.dirname(path.dirname(fixture.sourceExecutable));
    const bundle = path.dirname(contents);
    const restartedPid = await poll(async () => {
      const archive = path.join(contents, 'Resources', 'app.asar');
      asar.uncache(archive);
      if (JSON.parse(asar.extractFile(archive, 'package.json').toString()).version !== fixture.targetVersion) return null;
      const { stdout } = await execFileAsync('/bin/ps', ['-ww', '-axo', 'pid=,command=']);
      for (const line of stdout.split('\n')) {
        const match = line.trim().match(/^(\d+)\s+(.+)$/);
        if (match && (match[2] === fixture.sourceExecutable || match[2].startsWith(`${fixture.sourceExecutable} `))) {
          return Number(match[1]);
        }
      }
      return null;
    }, 'macOS installation and automatic restart', 240_000);
    assert(Boolean(restartedPid), 'macOS installed and automatically restarted the updated bundle');
    checks.push(await verifyPublishedMacBundle(bundle));
    const actualHashes = await Promise.all(macBundleFiles
      .map(file => hash(path.join(contents, file), 'sha256', 'hex')));
    assert(JSON.stringify(actualHashes) === JSON.stringify(fixture.targetBundleHashes), 'Installed app matches the signed and notarized target bundle');
    process.kill(restartedPid);
    await poll(() => {
      try { process.kill(restartedPid, 0); return false; }
      catch (error) { if (error.code !== 'ESRCH') throw error; return true; }
    }, 'updated instance exits', 30_000);
    launchForInspection(fixture.sourceExecutable, true);
  } else {
    const installedImage = path.join(path.dirname(fixture.sourceExecutable), targetName);
    let observedAppPid;
    let observedSince = 0;
    const restarted = await poll(async () => {
      if (await hash(installedImage, 'sha256', 'hex') !== targetHash) return null;
      const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,args=']);
      const processes = stdout.split('\n').map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean)
        .map(([, pid, ppid, args]) => ({ pid: Number(pid), ppid: Number(ppid), args }));
      const match = findLinuxUpdatedProcess(processes, installedImage);
      if (!match) { observedAppPid = undefined; return null; }
      if (observedAppPid !== match.appPid) { observedAppPid = match.appPid; observedSince = Date.now(); return null; }
      return Date.now() - observedSince >= 2_000 ? match : null;
    }, 'Linux installation and automatic restart', 180_000);
    assert(Boolean(restarted), 'Linux installed the target AppImage and automatically restarted it');
    // Inspect a fresh instance with the same QA profile after confirming the automatic restart.
    // This is a disposable QA instance and the project has already been saved.
    // Terminate it even when Electron has not yet installed its SIGTERM handlers.
    process.kill(restarted.appPid, 'SIGKILL');
    await poll(async () => {
      for (const pid of [restarted.appPid, restarted.launcherPid]) {
        try { process.kill(pid, 0); return false; }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
      return true;
    }, 'updated instance exits', 30_000);
    launchForInspection(installedImage, true);
  }
  cdp = await connect();
  await waitFor("Boolean(document.querySelector('.app-shell'))", 'updated editor', 180_000);
  const updated = await evaluate('window.gbaStudio.getAppUpdateState()');
  assert(updated.currentVersion === fixture.targetVersion, 'Updated application restarted at the target version');
  assert(!await evaluate("Boolean(document.querySelector('.topbar-project em.dirty'))"), 'Saved project reopens without pending changes');
  if (published) {
    assert(await evaluate("Boolean(document.querySelector('.topbar-project'))"), 'Updated editor reopened the saved project');
    assert(await readFile(project, 'utf8') === savedText, 'Project bytes match the version saved before updating');
    await writeFile(path.join(evidence, 'tested-feed.json'), `${JSON.stringify(published.feed, null, 2)}\n`);
  }
  if (fixture.platform === 'linux') {
    const installedImage = path.join(path.dirname(fixture.sourceExecutable), targetName);
    assert(await hash(installedImage, 'sha256', 'hex') === targetHash, 'Installed AppImage matches the downloaded target');
  }
  await screenshot('updated-editor.png');
  if (process.env.GBA_UPDATER_QA_DIAGNOSTICS_URL) {
    await verifyReportDelivery(process.env.GBA_UPDATER_QA_DIAGNOSTICS_URL);
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify({ ok: true, platform: fixture.platform, architecture: process.arch, sourceVersion: fixture.version, targetVersion: fixture.targetVersion, localFeed: true, sourcePackage: fixture.sourceFile, targetPackage: fixture.targetFile, checks, requests }, null, 2)}\n`);
} catch (error) {
  let diagnostics = '';
  if (cdp) {
    try {
      diagnostics = JSON.stringify(await evaluate(`({
        notices: [...document.querySelectorAll('.app-update-notice')].map(item => item.innerText),
        buttons: [...document.querySelectorAll('.app-update-notice button')].map(item => ({
          label: item.textContent.trim(), disabled: item.disabled, visible: item.getClientRects().length > 0
        })),
        dialogs: [...document.querySelectorAll('.studio-dialog-card')].map(item => ({
          title: item.querySelector('h2')?.textContent,
          buttons: [...item.querySelectorAll('button')].map(button => button.textContent.trim()),
          error: item.querySelector('[role="alert"]')?.textContent
        }))
      })`));
      await screenshot('update-failure.png');
    } catch { /* The app may already have closed. */ }
  }
  if (fixture.platform === 'linux') {
    try {
      const { stdout } = await execFileAsync('ps', ['-eo', 'pid,ppid,stat,args']);
      diagnostics += '\n' + stdout.split('\n').filter((line) => line.includes(root) || line.includes('appimage_extracted')).join('\n');
      const installedImage = path.join(path.dirname(fixture.sourceExecutable), targetName);
      diagnostics += `\nTarget image SHA-256: ${await hash(installedImage, 'sha256', 'hex')} (expected ${targetHash})`;
    } catch (diagnosticError) { diagnostics += `\nDiagnostic error: ${diagnosticError}`; }
  }
  await writeFile(path.join(evidence, 'failure.json'), `${JSON.stringify({ error: String(error?.stack ?? error), platform: fixture.platform, checks, requests, diagnostics, logs: logs.slice(-12000) }, null, 2)}\n`);
  throw error;
} finally {
  if (cdp) { try { void cdp.send('Runtime.evaluate', { expression: 'window.close()' }).catch(() => {}); } catch { /* Renderer already closed. */ } cdp.close(); }
  if (!exited) await terminateChild(child);
  server.close();
  server.closeAllConnections();
  await writeFile(path.join(evidence, 'electron.log'), logs.slice(-30000));
}
