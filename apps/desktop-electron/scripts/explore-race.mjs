import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armEventVariablesOffset, armRaceResultLayout, armRacingLayout } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createRacePlan, raceCases, raceContract, racePrerequisites, raceScene } from './lib/race-plans.mjs';

async function raceProbe(rom, elf, templateDir, romSha256, slots) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-race-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s(\.[\w.]+)\s+([\da-f]+)\s+.*::(runtime_state|event_state)$/gm)];
    function address(name, acceptsSection, acceptsSize) {
      const found = symbols.filter(match => match[4] === name && acceptsSection(match[2]) && acceptsSize(parseInt(match[3], 16)));
      if (found.length !== 1) throw Error('Layout ARM da Corrida Final indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const { size, ...offsets } = armRacingLayout(scratch, gameplayDevkitArm, include);
    const results = armRaceResultLayout(scratch, gameplayDevkitArm, include);
    if (results.stride < 9 || Object.values(slots).some(slot => slot >= results.slots)) throw Error('Textos do placar fora do layout ARM.');
    const raceEvents = address('event_state', section => section.endsWith('_runtime_racing'), bytes => bytes >= variables + 64 * 4);
    const menuEvents = address('event_state', section => section.endsWith('_runtime_menu'),
      bytes => bytes >= Math.max(results.result + 1, results.text + results.slots * results.stride));
    const state = address('runtime_state', section => section === '.data' || section.endsWith('_runtime_racing'), bytes => bytes === size);
    const board = Object.fromEntries(Object.entries(slots).map(([key, slot]) => [key, menuEvents + results.text + slot * results.stride]));
    return { address: raceEvents + variables, romSha256, racing: {
      ...Object.fromEntries(Object.entries(offsets).map(([key, value]) => [key, state + value])),
      board: { ...board, result: menuEvents + results.result }
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:race -- DIRETORIO_EXPORTADO QA_DA_ARENA NOVO_DIRETORIO_DE_QA [--case ID]');
  if (values.case !== undefined && !raceCases.includes(values.case)) throw Error('Cenário desconhecido: ' + values.case);
  const [exportDir, arenaOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf, builtRom } = await readGameplayExport(exportDir);
  const data = raceContract(contract);
  const summary = JSON.parse(await readFile(join(arenaOutput, 'summary.json'), 'utf8'));
  const source = 'two-rounds-to-preparation';
  if (summary.scene !== 'arena_arrancada' || typeof summary.rom !== 'string'
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a chegada aprovada da Arena à preparação da Corrida Final.');
  }
  const initialDirectory = join(arenaOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSha256 = sha256(romBytes);
  if (initial.scope?.runtimeKind !== 3 || initial.scope.currentRoom !== data.preparation || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string') {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await raceProbe(romBytes, elf, contract.template_dir, romSha256, data.board);
  const chosen = values.case ? raceCases.filter(id => id === values.case || id === racePrerequisites[values.case]) : raceCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createRacePlan(data, probe, id)]));
  await runGameplayPilot({ scene: raceScene, output, romFile, romSource: builtRom, plans,
    prerequisites: racePrerequisites, initialDirectory, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
