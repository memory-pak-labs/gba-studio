import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armDialogueLayout, armEventInventoryOffset, armEventVariablesOffset } from './lib/arm-event-layout.mjs';
import { councilCases, councilContract, councilScene, createCouncilPlan } from './lib/council-plans.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';

async function councilProbe(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-council-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_visual_novel\s+([\da-f]+)\s+.*::(event_state|dialogue)$/gm)];
    function address(name, acceptsSize) {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM do Conselho indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const variableOffset = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const inventoryOffset = armEventInventoryOffset(scratch, gameplayDevkitArm, include);
    const layout = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const event = address('event_state', size => size >= Math.max(variableOffset + 64 * 4, inventoryOffset + 16 * 4));
    const dialogue = address('dialogue', size => size === layout.size);
    return { address: event + variableOffset, romSha256, visualNovel: { inventory: event + inventoryOffset,
      dialogueVisible: dialogue + layout.visible, dialogueKey: dialogue + layout.key,
      pageComplete: dialogue + layout.pageComplete, choiceCount: dialogue + layout.choiceCount, selectedChoice: dialogue + layout.selectedChoice } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:council -- DIRETORIO_EXPORTADO QA_DA_USINA NOVO_DIRETORIO_DE_QA [--case ID]');
  if (values.case !== undefined && !councilCases.includes(values.case)) throw Error('Cenário do Conselho desconhecido. Opções: ' + councilCases.join(', '));
  const [exportDir, usinaOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf } = await readGameplayExport(exportDir);
  const data = councilContract(contract);
  const summary = JSON.parse(await readFile(join(usinaOutput, 'summary.json'), 'utf8'));
  const source = 'cell-to-council';
  if (summary.scene !== 'usina_submersa' || typeof summary.rom !== 'string' || basename(summary.rom) !== romFile
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a travessia aprovada da Usina até o Conselho, com a ROM do piloto.');
  }
  const initialDirectory = join(usinaOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSource = resolve(usinaOutput, summary.rom);
  const romInfo = await stat(romSource);
  const romSha256 = sha256(romBytes);
  if (initial.scope?.runtimeKind !== 9 || initial.scope.currentRoom !== data.currentRoom || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string' || !romInfo.isFile() || romInfo.size !== romBytes.length
    || romSha256 !== sha256(await readFile(romSource))) {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await councilProbe(romBytes, elf, contract.template_dir, romSha256);
  const chosen = values.case ? [values.case] : councilCases;
  const plans = Object.fromEntries(chosen.map(id => [id, createCouncilPlan(data, probe, id)]));
  await runGameplayPilot({ scene: councilScene, output, romFile, romSource, plans, initialDirectory, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
