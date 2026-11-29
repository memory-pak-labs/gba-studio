import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { runtimeNativeSymbols } from './lib/native-ui-diagnostics.mjs';
import { createWarehousePlans, warehouseScene } from './lib/warehouse-plans.mjs';

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, compact: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 3) {
    throw Error('Uso: npm run playtest:warehouse -- DIRETORIO_EXPORTADO QA_DA_CAMPANHA NOVO_DIRETORIO_DE_QA [--case ID] [--compact]');
  }
  const [exportDir, campaignOutput, output] = positionals.map(value => resolve(value));
  const { contract, romFile, romBytes, builtRom, elf } = await readGameplayExport(exportDir);
  const initialDirectory = join(campaignOutput, 'warehouse-entry');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const { diagnostics, romSha256, elfSha256 } = JSON.parse(await readFile(join(campaignOutput, 'abi', 'report.json'), 'utf8'));
  if (sha256(romBytes) !== romSha256 || initial.identity?.romSha256 !== romSha256
    || sha256(await readFile(elf)) !== elfSha256) {
    throw Error('A entrada e o diagnóstico da campanha devem vir da mesma ROM do Armazém.');
  }

  const scratch = await mkdtemp(join(tmpdir(), 'gba-warehouse-elf-'));
  try {
    await verifyGameplayElf(romBytes, elf, scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  const { event, dialogue } = diagnostics.layouts;
  const symbols = runtimeNativeSymbols(diagnostics.symbols, 5);
  const address = (name, size) => {
    const matches = symbols.filter(symbol => symbol.name.endsWith('::' + name) && symbol.size === size);
    if (matches.length !== 1) throw Error('Layout ARM do Armazém indisponível: ' + name);
    return matches[0].address;
  };
  const state = address('event_state', event.size);
  const dialogueState = address('dialogue', dialogue.size);
  const eventVariables = {
    address: state + event.variables, romSha256,
    pointClick: {
      inventory: state + event.inventory,
      dialogueVisible: dialogueState + dialogue.visible,
      dialogueKey: dialogueState + dialogue.key
    }
  };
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
