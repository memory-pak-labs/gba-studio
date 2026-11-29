import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { armDialogueLayout, armEventInventoryOffset, armEventVariablesOffset } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createWarehousePlans, warehouseScene } from './lib/warehouse-plans.mjs';

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, compact: { type: 'boolean' }, 'from-penedos': { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 3) {
    throw Error('Uso: npm run playtest:warehouse -- DIRETORIO_EXPORTADO QA_DA_CAMPANHA NOVO_DIRETORIO_DE_QA [--case ID] [--compact] [--from-penedos]');
  }
  const [exportDir, campaignOutput, output] = positionals.map(value => resolve(value));
  const { contract, romFile, romBytes, builtRom, elf } = await readGameplayExport(exportDir);
  const initialDirectory = values['from-penedos'] ? join(campaignOutput, 'entry-to-warehouse', 'arrival')
    : join(campaignOutput, 'warehouse-entry');
  if (values['from-penedos']) {
    const summary = JSON.parse(await readFile(join(campaignOutput, 'summary.json'), 'utf8'));
    if (summary.scene !== 'penedos_vento' || !summary.cases?.some(test =>
      test.id === 'entry-to-warehouse' && test.status === 'passed' && test.replay === test.id)) {
      throw Error('É necessária a travessia aprovada do piloto de Penedos ao Armazém.');
    }
  }
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSha256 = sha256(romBytes);
  const warehouse = contract.point_click_project?.scenes?.findIndex(scene => scene.name === warehouseScene);
  if (!(warehouse >= 0) || initial.scope?.runtimeKind !== 5 || initial.scope.currentRoom !== warehouse
    || initial.identity?.romSha256 !== romSha256 || typeof contract.template_dir !== 'string') {
    throw Error('A entrada no Armazém e o Engine Pack devem vir da mesma exportação.');
  }

  const scratch = await mkdtemp(join(tmpdir(), 'gba-warehouse-elf-'));
  let eventVariables;
  try {
    await verifyGameplayElf(romBytes, elf, scratch);
    const table = execFileSync(join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump'),
      ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([a-f0-9]+)\s+\w\s+.*?\s\.ewram_runtime_point_click\s+([a-f0-9]+)\s+.*::(event_state|dialogue)$/gm)];
    const address = (name, accepts) => {
      const matches = symbols.filter(symbol => symbol[3] === name && accepts(parseInt(symbol[2], 16)));
      if (matches.length !== 1) throw Error('Layout ARM do Armazém indisponível: ' + name);
      return parseInt(matches[0][1], 16);
    };
    const include = resolve(contract.template_dir, '../../include');
    const variables = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const inventory = armEventInventoryOffset(scratch, gameplayDevkitArm, include);
    const dialogue = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const state = address('event_state', size => size >= Math.max(variables + 64 * 4, inventory + 16 * 4));
    const dialogueState = address('dialogue', size => size === dialogue.size);
    eventVariables = { address: state + variables, romSha256, pointClick: {
      inventory: state + inventory, dialogueVisible: dialogueState + dialogue.visible, dialogueKey: dialogueState + dialogue.key
    } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  let plans = createWarehousePlans(contract, initial.player, eventVariables);
  if (values.case !== undefined) {
    if (!Object.hasOwn(plans, values.case)) throw Error('Cenário do Armazém desconhecido. Opções: ' + Object.keys(plans).join(', '));
    plans = { [values.case]: plans[values.case] };
  }
  await runGameplayPilot({ scene: warehouseScene, output, romFile, romBytes, romSource: values.compact ? builtRom : undefined, compact: values.compact, plans, initialDirectory });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
