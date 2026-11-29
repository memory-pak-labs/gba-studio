import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readGameplayExport } from './lib/gameplay-pilot.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';

const scripts = fileURLToPath(new URL('.', import.meta.url));
const native = 'playtest-exemplo-campaign-native.mjs';
const exclusive = { flag: 'wx', mode: 0o600 };
const json = async filename => JSON.parse(await readFile(filename, 'utf8'));
const exitCode = { passed: 0, failed: 1, inconclusive: 2 };

async function main() {
  const { values, positionals } = parseArgs({ options: { female: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 2) throw Error('Uso: npm run playtest:campaign -- EXPORT NOVO_DIRETORIO_DE_QA [--female]');
  const [exportDir, output] = positionals.map(path => resolve(path));
  const { builtRom, romBytes } = await readGameplayExport(exportDir);
  const romSha256 = sha256(romBytes);
  const contract = '--contract=' + join(exportDir, 'export_project.json');
  await mkdir(output, { mode: 0o700 });

  const stages = [];
  async function stage(id, script, args, { routeCase, nativeRun = false, requires } = {}) {
    if (requires && !stages.find(run => run.id === requires)?.canContinue) {
      stages.push({ id, status: 'inconclusive', reason: 'prerequisite-not-passed', requires });
      return;
    }
    const child = spawnSync(process.execPath, [join(scripts, script), ...args], {
      encoding: 'utf8', timeout: 300_000, maxBuffer: 4 * 1024 * 1024
    });
    const directory = join(output, id);
    const log = id + '.log';
    await writeFile(join(output, log), [child.stdout, child.stderr, child.error?.message].filter(Boolean).join('\n'), exclusive);
    const filename = nativeRun ? 'result.json' : 'summary.json';
    const report = await json(join(directory, filename)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const reportMatches = report && (nativeRun ? report.romSha256 === romSha256
      : typeof report.rom === 'string' && resolve(directory, report.rom) === builtRom);
    const status = !reportMatches || child.status === null ? 'inconclusive'
      : child.status === 0 && (nativeRun ? report.passed : report.outcome === 'passed') ? 'passed'
        : child.status === 1 ? 'failed' : 'inconclusive';
    const cases = report?.cases ?? [];
    const ending = report?.evidence?.find(entry => entry.label === 'title-after-campaign-ending')?.state;
    const canContinue = !!reportMatches && (routeCase
      ? cases.some(test => test.id === routeCase && test.status === 'passed' && test.replay === routeCase)
      : status === 'passed');
    const problems = cases.filter(test => test.status !== 'passed')
      .map(({ id, status, reason, replay }) => ({ id, status, reason, replay: replay ? join(directory, replay, 'replay.json') : null }))
      .map(test => ({ ...test, replay: test.replay && relative(output, test.replay) }));
    stages.push({ id, status, canContinue, ...(routeCase && { routeCase }), log, problems,
      report: report ? join(id, filename) : null, ...(report?.replay && { replay: join(id, report.replay) }),
      ...(ending && { titleReached: ending.runtimeKind === 3 && ending.variables[14] === 1 }) });
    console.log(id + ' · ' + status);
    if (status !== 'passed') {
      for (const problem of problems) {
        console.log('  ' + problem.id + ' · ' + problem.status + (problem.reason ? ' · ' + problem.reason : ''));
      }
      if (child.stderr) console.error(child.stderr.trimEnd());
      if (child.error) console.error(child.error.message);
    }
  }

  const qa = id => join(output, id);
  const profile = values.female ? ['--female'] : [];
  await stage('opening', native, [builtRom, qa('opening'), contract, '--penedos-entry', '--compact', ...profile], { nativeRun: true });
  await stage('penedos', 'explore-penedos.mjs', [exportDir, qa('penedos'),
    '--initial', join(qa('opening'), 'penedos-entry'), '--compact'], { requires: 'opening', routeCase: 'entry-to-warehouse' });
  const traversal = [
    ['warehouse', 'penedos', 'entry-to-observatory', ['--from-penedos', '--compact']],
    ['observatory', 'warehouse', 'entry-to-market', ['--compact']],
    ['market', 'observatory', 'entry-to-plant', ['--compact']],
    ['usina', 'market', 'cell-to-council', []],
    ['council', 'usina', 'protect-coast', []],
    ['storm', 'council', 'boss-to-relay', []],
    ['relay', 'storm', 'victory-to-arena', []],
    ['arena', 'relay', 'two-rounds-to-preparation', []],
    ['race', 'arena', 'race-with-boost', []],
    ['epilogue', 'race', null, []]
  ];
  for (const [id, previous, routeCase, options] of traversal) {
    await stage(id, 'explore-' + id + '.mjs', [exportDir, qa(previous), qa(id), ...options],
      { requires: previous, routeCase });
  }
  await stage('checkpoints', native, [builtRom, qa('checkpoints'), contract, '--finale', '--compact', ...profile], { nativeRun: true });

  const sequence = await json(join(qa('checkpoints'), 'replay.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const checkpointRestarts = sequence?.segments?.slice(1).map(segment => segment.checkpoint) ?? [];
  const checkpointStage = stages.find(stage => stage.id === 'checkpoints');
  if (checkpointStage.status === 'passed') console.log('Cold checkpoint loads passed: ' + checkpointRestarts.length);
  const finished = checkpointStage.titleReached && checkpointRestarts.length > 0;
  const outcome = stages.some(stage => stage.status === 'failed') ? 'failed'
    : !finished || stages.some(stage => stage.status !== 'passed') ? 'inconclusive' : 'passed';
  const summary = join(output, 'summary.json');
  await writeFile(summary, JSON.stringify({ schema: 1, outcome, rom: relative(output, builtRom),
    romSha256, female: !!values.female, stages, checkpointRestarts }, null, 2) + '\n', exclusive);
  console.log(summary);
  process.exitCode = exitCode[outcome];
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
