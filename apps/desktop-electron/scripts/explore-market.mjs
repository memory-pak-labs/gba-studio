import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armEventVariablesOffset, armIsometricGameplayLayout } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createMarketPlan, marketCases, marketContract, marketScene } from './lib/market-plans.mjs';

async function marketProbe(rom, elf, templateDir, guardIndex, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-market-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_isometric\s+([\da-f]+)\s+.*::(actors|dialogue|event_state)$/gm)];
    const address = (name, acceptsSize) => {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM do Mercado indisponível: ' + name);
      return parseInt(found[0][1], 16);
    };
    const include = resolve(templateDir, '../../include');
    const offset = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const { actor, dialogue } = armIsometricGameplayLayout(scratch, gameplayDevkitArm, include);
    const eventState = address('event_state', size => offset + 64 * 4 <= size);
    const actors = address('actors', size => size % actor.size === 0 && size >= (guardIndex + 1) * actor.size);
    const guard = actors + actor.size * guardIndex;
    const dialogueState = address('dialogue', size => size === dialogue.size);
    return { address: eventState + offset, romSha256, isometric: {
      height: actors + actor.z, actorX: guard + actor.x, actorY: guard + actor.y,
      dialogueVisible: dialogueState + dialogue.visible, dialogueKey: dialogueState + dialogue.key
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, compact: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:market -- DIRETORIO_EXPORTADO QA_DO_OBSERVATORIO NOVO_DIRETORIO_DE_QA [--case ID] [--compact]');
  if (values.case !== undefined && !marketCases.includes(values.case)) throw Error('Cenário do Mercado desconhecido. Opções: ' + marketCases.join(', '));
  const [exportDir, observatoryOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, builtRom, elf } = await readGameplayExport(exportDir);
  const data = marketContract(contract);
  const romSha256 = sha256(romBytes);
  const summary = JSON.parse(await readFile(join(observatoryOutput, 'summary.json'), 'utf8'));
  const source = 'entry-to-market';
  if (summary.scene !== 'observatorio_do_farol' || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a travessia aprovada do Observatório até o Mercado.');
  }
  const initialDirectory = join(observatoryOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  if (initial.scope?.runtimeKind !== 2 || initial.scope.currentRoom !== data.currentRoom || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string') throw Error('Use a chegada ao Mercado, o Engine Pack e a ROM da mesma exportação.');
  const probe = await marketProbe(romBytes, elf, contract.template_dir, data.guardIndex, romSha256);
  const chosen = values.case ? [values.case] : marketCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createMarketPlan(data, initial.player, probe, id)]));
  await runGameplayPilot({ scene: marketScene, output, romFile, romBytes, romSource: values.compact ? builtRom : undefined, compact: values.compact, plans, initialDirectory });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
