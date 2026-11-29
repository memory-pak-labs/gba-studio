import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armBattleRpgLayout, armDialogueLayout, armEventInventoryOffset, armEventVariablesOffset } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createRelayPlan, relayCases, relayContract, relayScene } from './lib/relay-plans.mjs';

async function relayProbe(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-relay-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_battle_rpg\s+([\da-f]+)\s+.*::(state|dialogue|battle_menu_page|event_state)$/gm)];
    function address(name, acceptsSize) {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM do Guardião indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const inventory = armEventInventoryOffset(scratch, gameplayDevkitArm, include);
    const dialogue = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const battle = armBattleRpgLayout(scratch, gameplayDevkitArm, include);
    const events = address('event_state', size => size >= Math.max(variables + 64 * 4, inventory + 16 * 4));
    const dialogueAddress = address('dialogue', size => size === dialogue.size);
    const state = address('state', size => size === battle.size);
    const { size, ...offsets } = battle;
    return { address: events + variables, romSha256, battleRpg: {
      ...Object.fromEntries(Object.entries(offsets).map(([key, offset]) => [key, state + offset])),
      inventory: events + inventory, page: address('battle_menu_page', bytes => bytes === 1),
      dialogueVisible: dialogueAddress + dialogue.visible, dialogueKey: dialogueAddress + dialogue.key
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:relay -- DIRETORIO_EXPORTADO QA_DA_TEMPESTADE NOVO_DIRETORIO_DE_QA [--case ID]');
  if (values.case !== undefined && !relayCases.includes(values.case)) throw Error('Cenário desconhecido: ' + values.case);
  const [exportDir, stormOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf, builtRom } = await readGameplayExport(exportDir);
  const data = relayContract(contract);
  const summary = JSON.parse(await readFile(join(stormOutput, 'summary.json'), 'utf8'));
  const source = 'boss-to-relay';
  if (summary.scene !== 'tempestade' || typeof summary.rom !== 'string'
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a chegada aprovada da Tempestade ao Guardião.');
  }
  const initialDirectory = join(stormOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSha256 = sha256(romBytes);
  if (initial.scope?.runtimeKind !== 11 || initial.scope.currentRoom !== data.relay || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string') {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await relayProbe(romBytes, elf, contract.template_dir, romSha256);
  const chosen = values.case ? [values.case] : relayCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createRelayPlan(data, probe, id)]));
  await runGameplayPilot({ scene: relayScene, output, romFile, romSource: builtRom, plans, initialDirectory, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
