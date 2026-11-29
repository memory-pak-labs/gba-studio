import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { armDialogueLayout, armEventInventoryOffset, armEventVariablesOffset } from './lib/arm-event-layout.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createUsinaPlan, usinaCases, usinaContract, usinaPrerequisites, usinaScene } from './lib/usina-plans.mjs';

async function usinaProbe(rom, elf, templateDir, romSha256) {
  const scratch = await mkdtemp(join(tmpdir(), 'gba-usina-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const objdump = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-objdump');
    const table = execFileSync(objdump, ['-t', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const symbols = [...table.matchAll(/^([\da-f]+)\s+\w\s+.*?\s\.[\w.]+_runtime_dungeon_crawler\s+([\da-f]+)\s+.*::(event_state|interaction_dialogue|dungeon_dialogue|map_dialogue)$/gm)];
    function address(name, acceptsSize) {
      const found = symbols.filter(match => match[3] === name && acceptsSize(parseInt(match[2], 16)));
      if (found.length !== 1) throw Error('Layout ARM da Usina indisponível: ' + name);
      return parseInt(found[0][1], 16);
    }
    const include = resolve(templateDir, '../../include');
    const varOffset = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    const inventory = armEventInventoryOffset(scratch, gameplayDevkitArm, include);
    const layout = armDialogueLayout(scratch, gameplayDevkitArm, include);
    const event = address('event_state', size => size >= Math.max(varOffset + 64 * 4, inventory + 16 * 4));
    const dialogues = ['interaction_dialogue', 'dungeon_dialogue', 'map_dialogue'].map(name => {
      const dialogue = address(name, size => size === layout.size);
      return { dialogueVisible: dialogue + layout.visible, dialogueKey: dialogue + layout.key };
    });
    return { address: event + varOffset, romSha256, dungeon: { inventory: event + inventory, dialogues } };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  if (positionals.length !== 3) throw Error('Uso: npm run playtest:usina -- DIRETORIO_EXPORTADO QA_DO_MERCADO NOVO_DIRETORIO_DE_QA [--case ID]');
  if (values.case !== undefined && !usinaCases.includes(values.case)) throw Error('Cenário da Usina desconhecido. Opções: ' + usinaCases.join(', '));
  const [exportDir, marketOutput, output] = positionals.map(name => resolve(name));
  const { contract, romFile, romBytes, elf } = await readGameplayExport(exportDir);
  const data = usinaContract(contract), romSha256 = sha256(romBytes);
  const summary = JSON.parse(await readFile(join(marketOutput, 'summary.json'), 'utf8'));
  const source = 'entry-to-plant';
  if (summary.scene !== 'mercado_suspenso' || typeof summary.rom !== 'string' || basename(summary.rom) !== romFile
    || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
    throw Error('É necessária a travessia aprovada do Mercado até a Usina, com a ROM do piloto.');
  }
  const initialDirectory = join(marketOutput, source, 'arrival');
  const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
  const romSource = resolve(marketOutput, summary.rom);
  const romInfo = await stat(romSource);
  if (initial.scope?.runtimeKind !== 6 || initial.scope.currentRoom !== data.intake || initial.identity?.romSha256 !== romSha256
    || typeof contract.template_dir !== 'string' || !romInfo.isFile() || romInfo.size !== romBytes.length
    || romSha256 !== sha256(await readFile(romSource))) {
    throw Error('Use a chegada, o Engine Pack e a ROM da mesma exportação.');
  }
  const probe = await usinaProbe(romBytes, elf, contract.template_dir, romSha256);
  const selected = new Set();
  for (let id = values.case; id; id = usinaPrerequisites[id]) selected.add(id);
  const order = selected.size ? usinaCases.filter(id => selected.has(id)) : usinaCases;
  const plans = Object.fromEntries(order.map(id => [id, createUsinaPlan(data, probe, id)]));
  await runGameplayPilot({ scene: usinaScene, output, romFile, romSource, plans, initialDirectory, prerequisites: usinaPrerequisites, compact: true });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
