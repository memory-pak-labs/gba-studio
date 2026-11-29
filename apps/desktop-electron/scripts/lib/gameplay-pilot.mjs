import { spawnSync } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plannedFrameCount } from './gameplay-exploration.mjs';

const explorer = fileURLToPath(new URL('../explore-gameplay.mjs', import.meta.url));

export async function readGameplayExport(exportDir) {
  const contract = JSON.parse(await readFile(join(exportDir, 'export_project.json'), 'utf8'));
  const target = contract.build?.target;
  if (typeof target !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(target)) throw new Error('Alvo da ROM inválido.');
  const romFile = target + '.gba';
  const builtRom = join(exportDir, 'build', romFile);
  const romInfo = await stat(builtRom);
  if (!romInfo.isFile() || romInfo.size > 32 * 1024 * 1024) throw new Error('Arquivo de ROM inválido.');
  const romBytes = await readFile(builtRom);
  return { contract, romFile, romBytes, builtRom, elf: join(exportDir, 'build', target + '.elf') };
}

export async function runGameplayPilot({ scene, output, romFile, romBytes, plans, initialDirectory, initialDirectories, romSource, prerequisites, compact }) {
  await mkdir(output, { mode: 0o700 });
  const rom = romSource ?? join(output, romFile);
  if (!romSource) await writeFile(rom, romBytes, { flag: 'wx', mode: 0o600 });

  const cases = [];
  for (const [id, plan] of Object.entries(plans)) {
    const prerequisite = prerequisites?.[id];
    if (prerequisite && !cases.some(test => test.id === prerequisite && test.status === 'passed')) {
      cases.push({ id, status: 'inconclusive', reason: 'prerequisite-not-passed', prerequisite, checks: [], findings: [], replay: null });
      console.log(id + ' · aguardou ' + prerequisite);
      continue;
    }
    const planPath = join(output, id + '.plan.json');
    const caseOutput = join(output, id);
    await writeFile(planPath, JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
    const args = [explorer, '--rom', rom, '--plan', planPath, '--out', caseOutput];
    const source = prerequisite ? join(output, prerequisite, 'arrival') : initialDirectories?.[id] ?? initialDirectory;
    if (compact) args.push('--compact');
    if (source) args.push('--initial', source);
    const child = spawnSync(process.execPath, args, {
      encoding: 'utf8', timeout: 55_000
    });
    let result;
    try { result = JSON.parse(child.stdout); } catch { result = null; }
    const replayReady = result?.ok === true && result.reproduced === true;
    const status = replayReady && child.status === 0 ? 'passed'
      : replayReady && child.status === 1 ? 'failed' : 'inconclusive';
    cases.push({
      id,
      status,
      plannedFrames: plannedFrameCount(plan),
      frames: result?.frames ?? null,
      checks: [...(result?.movementChecks ?? []), ...(result?.stateChecks ?? [])],
      findings: result?.findings ?? [],
      reason: result?.code ?? (child.error?.code || (result ? null : 'explorer-no-result')),
      report: result?.ok ? join(id, 'report.json') : null,
      failure: result?.ok === false ? join(id, 'failure.json') : null,
      replay: replayReady ? id : null
    });
    console.log(id + ' · ' + status);
  }

  const outcome = cases.some(test => test.status === 'failed') ? 'failed'
    : cases.some(test => test.status === 'inconclusive') ? 'inconclusive' : 'passed';
  const summaryPath = join(output, 'summary.json');
  await writeFile(summaryPath, JSON.stringify({ schema: 1, scene, rom: relative(output, rom), outcome, cases }, null, 2), {
    flag: 'wx', mode: 0o600
  });
  console.log(summaryPath);
  process.exitCode = { passed: 0, failed: 1, inconclusive: 2 }[outcome];
  return { outcome, cases };
}
