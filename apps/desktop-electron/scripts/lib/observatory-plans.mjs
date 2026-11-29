import { flag, pointClickRoom } from './point-click-plans.mjs';

export const observatoryScene = 'observatorio_do_farol';
export const observatoryCases = {
  'entry-to-market': 'entry-to-observatory',
  'table-before-alignment': 'entry-to-observatory',
  'table-without-chart': 'direct-exit'
};

export function createObservatoryPlan(contract, player, eventVariables, caseId) {
  const { hotspot, route: newRoute } = pointClickRoom(contract, observatoryScene, player, eventVariables);
  const telescope = hotspot('Telescópio');
  const table = hotspot('Mesa da Maré');
  const exit = hotspot('Saída do Observatório');
  const marketRoom = contract.isometric_project?.rooms?.findIndex(room => room.name === 'mercado_suspenso');
  const alignment = telescope.on_click?.find(step => step.op === 'add_variable' && step.amount === 1)?.variable;
  const chart = table.on_click?.find(step => step.op === 'jump_if_inventory_at_least' && step.quantity === 1)?.item;
  const warehouse = contract.world_map_project?.nodes?.find(node => node.name === 'observatorio');
  const observation = flag(telescope), code = flag(table);
  if (!(marketRoom >= 0) || ![alignment, chart, observation, code, flag(exit), warehouse?.required_variable].every(Number.isSafeInteger)
    || warehouse.required_value !== 1
    || !exit.on_click?.some(step => step.op === 'warp_runtime' && step.runtime === 'isometric' && step.room === marketRoom)) {
    throw Error('Progressão do Observatório ausente no contrato exportado.');
  }

  const route = newRoute();
  const { dialogue, expect } = route;
  route.hold('idle', 32);
  expect('entry-ready', 'dialogueVisible', 0);
  expect('warehouse-complete-at-entry', 'variable', 1, warehouse.required_variable);
  expect('chart-at-entry', 'inventory', caseId === 'table-without-chart' ? 0 : 1, chart);

  function adjustTelescope() {
    dialogue('first-adjustment', telescope, { key: 'telescope_adjust' });
    expect('alignment-partial', 'variable', 1, alignment);
    expect('observation-still-locked', 'variable', 0, observation);
  }
  function alignTelescope() {
    dialogue('second-adjustment', telescope, { key: 'signal_stars' });
    expect('alignment-complete', 'variable', 2, alignment);
    expect('observation-unlocked', 'variable', 1, observation);
  }
  function readTable() {
    dialogue('tide-table', table, { key: 'signal_code', freeze: true });
    expect('code-314-unlocked', 'variable', 1, code);
  }

  if (caseId === 'entry-to-market') {
    expect('observatory-pending-at-entry', 'variable', 0, flag(exit));
    expect('alignment-new-at-entry', 'variable', 0, alignment);
    adjustTelescope();
    alignTelescope();
    dialogue('repeat-alignment', telescope, { key: 'signal_stars' });
    expect('alignment-keeps-two', 'variable', 2, alignment);
    readTable();
  } else if (caseId === 'table-before-alignment') {
    dialogue('table-before-telescope', table, { key: 'signal_need_observation' });
    expect('table-code-locked', 'variable', 0, code);
    adjustTelescope();
    dialogue('table-after-one-adjustment', table, { key: 'signal_need_observation' });
    expect('table-code-still-locked', 'variable', 0, code);
    alignTelescope();
    readTable();
  } else if (caseId === 'table-without-chart') {
    adjustTelescope();
    alignTelescope();
    dialogue('table-without-chart', table, { key: 'signal_need_chart' });
    expect('code-requires-chart', 'variable', 0, code);
  } else {
    throw Error('Cenário do Observatório desconhecido: ' + caseId);
  }

  return route.depart(exit, { runtimeKind: 2, currentRoom: marketRoom });
}
