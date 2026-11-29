import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { validatePlan } from './lib/gameplay-exploration.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createObservatoryPlan, observatoryCases, observatoryScene } from './lib/observatory-plans.mjs';
import { warehouseScene } from './lib/warehouse-plans.mjs';

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, compact: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 3) {
    throw Error('Uso: npm run playtest:observatory -- DIRETORIO_EXPORTADO QA_DO_ARMAZEM NOVO_DIRETORIO_DE_QA [--case ID] [--compact]');
  }
  if (values.case !== undefined && !Object.hasOwn(observatoryCases, values.case)) {
    throw Error('Cenário do Observatório desconhecido. Opções: ' + Object.keys(observatoryCases).join(', '));
  }
  const [exportDir, warehouseOutput, output] = positionals.map(value => resolve(value));
  const { contract, romFile, romBytes, builtRom } = await readGameplayExport(exportDir);
  const romSha256 = sha256(romBytes);
  const summary = JSON.parse(await readFile(join(warehouseOutput, 'summary.json'), 'utf8'));
  const expectedRoom = contract.point_click_project?.scenes?.findIndex(scene => scene.name === observatoryScene);
  const cases = values.case ? [values.case] : Object.keys(observatoryCases);
  const fixtures = new Map();
  const plans = {}, initialDirectories = {};
  for (const id of cases) {
    const source = observatoryCases[id];
    if (!fixtures.has(source)) {
      if (summary.scene !== warehouseScene || !summary.cases?.some(test => test.id === source && test.status === 'passed' && test.replay === source)) {
        throw Error('É necessária uma chegada aprovada do piloto do Armazém: ' + source);
      }
      const directory = join(warehouseOutput, source);
      const initialDirectory = join(directory, 'arrival');
      const initial = JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8'));
      const replay = JSON.parse(await readFile(join(directory, 'replay.json'), 'utf8'));
      const { eventVariables, destination } = validatePlan(replay.plan);
      if (initial.scope?.runtimeKind !== 5 || initial.scope.currentRoom !== expectedRoom
        || destination?.runtimeKind !== 5 || destination?.currentRoom !== expectedRoom
        || initial.identity?.romSha256 !== romSha256 || replay.identity?.romSha256 !== romSha256
        || eventVariables?.romSha256 !== romSha256 || !eventVariables.pointClick?.dialogueKey) {
        throw Error('Gere uma nova chegada pelo piloto do Armazém com a mesma ROM e os diagnósticos atuais.');
      }
      fixtures.set(source, { initialDirectory, player: initial.player, eventVariables });
    }
    const { initialDirectory, player, eventVariables } = fixtures.get(source);
    plans[id] = createObservatoryPlan(contract, player, eventVariables, id);
    initialDirectories[id] = initialDirectory;
  }
  await runGameplayPilot({ scene: observatoryScene, output, romFile, romBytes, romSource: values.compact ? builtRom : undefined, compact: values.compact, plans, initialDirectories });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
