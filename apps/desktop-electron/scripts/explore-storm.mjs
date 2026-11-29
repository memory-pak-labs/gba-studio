import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { councilCases } from './lib/council-plans.mjs';
import { armDialogueLayout, armEventVariablesOffset, armShmupLayout } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createStormPlan, stormCases, stormContract, stormPrerequisites, stormScene } from './lib/storm-plans.mjs';

async function stormProbe(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-storm-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_shmup\s+([\da-f]+)\s+.*::(event_state|dialogue|shmup_state)$/gm)];
    function address(name, acceptsSize) {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM da Tempestade indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const dialogue = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const flight = armShmupLayout(scratch, gameplayDevkitArm, include);
    const events = address('event_state', size => size >= variables + 64 * 4);
    const dialogueAddress = address('dialogue', size => size === dialogue.size);
    const flightAddress = address('shmup_state', size => size === flight.size);
    return { address: events + variables, romSha256, shmup: {
      score: flightAddress + flight.score, lives: flightAddress + flight.lives,
      dialogueVisible: dialogueAddress + dialogue.visible, dialogueKey: dialogueAddress + dialogue.key
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, 'council-case': { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:storm -- DIRETORIO_EXPORTADO QA_DO_CONSELHO NOVO_DIRETORIO_DE_QA [--case ID] [--council-case ID]');
  if (values.case !== undefined && !stormCases.includes(values.case)) throw Error('Cenário desconhecido. Opções: ' + stormCases.join(', '));
  const source = values['council-case'] ?? 'protect-coast';
  if (!councilCases.includes(source)) throw Error('Cenário do Conselho desconhecido: ' + source);
  const [exportDir, councilOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf } = await readGameplayExport(exportDir);
  const data = stormContract(contract);
  const summary = JSON.parse(await readFile(join(councilOutput, 'summary.json'), 'utf8'));
  if (summary.scene !== 'conselho_guardia' || typeof summary.rom !== 'string' || basename(summary.rom) !== romFile
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a chegada aprovada à Tempestade pelo cenário do Conselho: ' + source);
  }
  const initialDirectory = join(councilOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSource = resolve(councilOutput, summary.rom);
  const romInfo = await stat(romSource);
  const romSha256 = sha256(romBytes);
  if (initial.scope?.runtimeKind !== 4 || initial.scope.currentRoom !== data.opening || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string' || !romInfo.isFile() || romInfo.size !== romBytes.length
    || romSha256 !== sha256(await readFile(romSource))) {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await stormProbe(romBytes, elf, contract.template_dir, romSha256);
  const chosen = values.case ? stormCases.filter(id => id === values.case || id === stormPrerequisites[values.case]) : stormCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createStormPlan(data, probe, id)]));
  await runGameplayPilot({ scene: stormScene, output, romFile, romSource, plans, prerequisites: stormPrerequisites,
    initialDirectory, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
