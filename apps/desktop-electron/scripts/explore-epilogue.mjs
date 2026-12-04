import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { armDialogueLayout, armEventVariablesOffset } from './lib/arm-event-layout.mjs';
import { createEpiloguePlans, epilogueContract, epiloguePrerequisites, epilogueScene } from './lib/epilogue-plans.mjs';
import { auditEpilogueSave, campaignCheckpoint, epilogueLoadInputs, epilogueSaveCore } from './lib/epilogue-save.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { raceScene } from './lib/race-plans.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const exclusive = { flag: 'wx', mode: 0o600 };
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n', exclusive);

async function epilogueProbes(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-epilogue-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const table = execFileSync(join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump'),
      ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.ewram_runtime_(menu|topdown)\s+([\da-f]+)\s+.*::(event_state|dialogue)$/gm)];
    const include = resolve(templateDir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const dialogue = armDialogueLayout(scratch, gameplayDevkitArm, include);
    return Object.fromEntries(['menu', 'topdown'].map(kind => {
      function address(name, accepts) {
        const matching = symbols.filter(symbol => symbol[2] === kind && symbol[4] === name
          && accepts(Number.parseInt(symbol[3], 16)));
        if (matching.length !== 1) throw Error('Layout ARM do epílogo indisponível: ' + kind + '/' + name);
        return Number.parseInt(matching[0][1], 16);
      }
      const base = address('dialogue', size => size === dialogue.size);
      const fields = { dialogueKey: base + dialogue.key, dialogueVisible: base + dialogue.visible,
        pageComplete: base + dialogue.pageComplete };
      return [kind, { romSha256, address: address('event_state', size => size >= variables + 64 * 4) + variables,
        ...(kind === 'menu' ? { menu: fields } : { dialogueVisible: fields.dialogueVisible }) }];
    }));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function verifyCompletedSave(output, id, core, data, councilChoice, probe, battery, room) {
  const directory = join(output, id + '-save');
  await mkdir(directory, { mode: 0o700 });
  const { campaignFinished, phase, councilPath, title, options, slots, languageSelector } = data;
  const replay = { schema: 1, identity: core.identity, initialSaveSha256: sha256(battery),
    campaignFinished, phase, councilPath, probe, inputs: epilogueLoadInputs(languageSelector),
    expected: { room, title, options, slots, councilChoice, languageSelector } };
  await writeFile(join(directory, 'initial.save'), battery, exclusive);
  // Keep the input and battery available even if the cold load throws.
  await writeJson(join(directory, 'replay.json'), replay);
  const report = await runSaveReplay(core, replay, battery);
  await writeJson(join(directory, 'report.json'), report);
  console.log(id + '-save · ' + report.status);
  return { id: id + '-save', status: report.status, checks: report.checks, replay: relative(output, directory) };
}

async function runSaveReplay(core, replay, battery, previous) {
  const observed = await core.run(replay, battery);
  const repeated = await core.run(replay, battery);
  const reproduced = isDeepStrictEqual(observed, repeated)
    && (previous === undefined || isDeepStrictEqual(observed, previous));
  const checks = auditEpilogueSave(replay, observed);
  const status = !reproduced ? 'inconclusive' : checks.some(check => check.status === 'failed') ? 'failed' : 'passed';
  return { compact: true, status, reproduced, checks, observed };
}

async function replaySave(directory, builtRom) {
  const replay = await json(join(directory, 'replay.json'));
  const battery = await readFile(join(directory, 'initial.save'));
  const core = await epilogueSaveCore(await readFile(builtRom));
  const previous = await json(join(directory, 'report.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  const report = await runSaveReplay(core, replay, battery, previous?.observed);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = { passed: 0, failed: 1, inconclusive: 2 }[report.status];
}

async function main() {
  const { values, positionals } = parseArgs({ options: { 'replay-save': { type: 'string' } }, allowPositionals: true });
  if (values['replay-save'] && positionals.length === 1) {
    await replaySave(resolve(values['replay-save']), resolve(positionals[0]));
    return;
  }
  if (values['replay-save'] !== undefined || positionals.length !== 3) {
    throw Error('Uso: npm run playtest:epilogue -- EXPORT QA_DA_CORRIDA NOVO_DIRETORIO_DE_QA\n'
      + 'Replay do save: npm run playtest:epilogue -- ROM --replay-save DIRETORIO_DO_REPLAY');
  }
  const [exportDir, raceOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf, builtRom } = await readGameplayExport(exportDir);
  const data = epilogueContract(contract);
  const source = 'race-with-boost';
  const race = await json(join(raceOutput, 'summary.json'));
  if (race.scene !== raceScene || !race.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a chegada aprovada da Corrida Final ao placar.');
  }
  const initialDirectory = join(raceOutput, source, 'arrival');
  const initial = await json(join(initialDirectory, 'initial.json'));
  const romSha256 = sha256(romBytes);
  const battery = await readFile(join(initialDirectory, 'initial.save'));
  if (initial.scope?.runtimeKind !== 3 || initial.scope.currentRoom !== data.results
    || initial.identity?.romSha256 !== romSha256 || sha256(battery) !== initial.initialSaveSha256
    || typeof contract.template_dir !== 'string') {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const councilChoice = campaignCheckpoint(battery, [data.councilPath])?.variables[0];
  const probes = await epilogueProbes(romBytes, elf, contract.template_dir, romSha256);
  const plans = createEpiloguePlans(data, probes, councilChoice);
  await mkdir(output, { mode: 0o700 });
  const routesDir = join(output, 'routes');
  const routeRun = await runGameplayPilot({ scene: epilogueScene, output: routesDir, romFile, romSource: builtRom,
    plans, prerequisites: epiloguePrerequisites, initialDirectory, compact: true });
  const core = await epilogueSaveCore(romBytes);
  const saves = [];
  for (const [id, room] of [['lighthouse-to-title', data.lighthouse], ['skip-port-to-title', data.port]]) {
    if (!routeRun.cases.some(test => test.id === id && test.status === 'passed')) {
      saves.push({ id: id + '-save', status: 'inconclusive', reason: 'prerequisite-not-passed' });
      continue;
    }
    const save = await readFile(join(routesDir, id, 'arrival', 'initial.save'));
    saves.push(await verifyCompletedSave(output, id, core, data, councilChoice, probes.topdown, save, room));
  }
  const statuses = [routeRun.outcome, ...saves.map(save => save.status)];
  const outcome = statuses.includes('failed') ? 'failed' : statuses.includes('inconclusive') ? 'inconclusive' : 'passed';
  await writeJson(join(output, 'summary.json'), { schema: 1, scene: epilogueScene, outcome,
    rom: relative(output, builtRom), routes: 'routes/summary.json', councilChoice, saves });
  console.log(join(output, 'summary.json'));
  process.exitCode = { passed: 0, failed: 1, inconclusive: 2 }[outcome];
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
