import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armDialogueLayout, armEventVariablesOffset, armLutaLayout } from './lib/arm-event-layout.mjs';
import { arenaCases, arenaContract, arenaScene, createArenaPlan } from './lib/arena-plans.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';

async function arenaProbe(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-arena-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_luta\s+([\da-f]+)\s+.*::(state|dialogue|event_state)$/gm)];
    function address(name, acceptsSize) {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM da Arena indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const dialogue = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const luta = armLutaLayout(scratch, gameplayDevkitArm, include);
    const events = address('event_state', size => size >= variables + 64 * 4);
    const dialogueAddress = address('dialogue', size => size === dialogue.size);
    const state = address('state', size => size === luta.size);
    return { address: events + variables, romSha256, luta: {
      guarding: state + luta.guarding, guardPower: state + luta.guardPower, hitstun: state + luta.hitstun,
      dialogueVisible: dialogueAddress + dialogue.visible, dialogueKey: dialogueAddress + dialogue.key
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:arena -- DIRETORIO_EXPORTADO QA_DO_RELE NOVO_DIRETORIO_DE_QA [--case ID]');
  if (values.case !== undefined && !arenaCases.includes(values.case)) throw Error('Cenário desconhecido: ' + values.case);
  const [exportDir, relayOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf, builtRom } = await readGameplayExport(exportDir);
  const data = arenaContract(contract);
  const summary = JSON.parse(await readFile(join(relayOutput, 'summary.json'), 'utf8'));
  const source = 'victory-to-arena';
  if (summary.scene !== 'guardiao_rele' || typeof summary.rom !== 'string'
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a chegada aprovada do Guardião à Arena.');
  }
  const initialDirectory = join(relayOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSha256 = sha256(romBytes);
  if (initial.scope?.runtimeKind !== 12 || initial.scope.currentRoom !== data.arena || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string') {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await arenaProbe(romBytes, elf, contract.template_dir, romSha256);
  const chosen = values.case ? [values.case] : arenaCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createArenaPlan(data, probe, id)]));
  await runGameplayPilot({ scene: arenaScene, output, romFile, romSource: builtRom, plans, initialDirectory, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
