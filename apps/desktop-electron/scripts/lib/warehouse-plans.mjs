import { awardedItem, flag, inside, pointClickRoom, viewport } from './point-click-plans.mjs';

export const warehouseScene = 'armazem_das_mares';

export function createWarehousePlans(contract, player, eventVariables) {
  const { scene, hotspot, route: newRoute } = pointClickRoom(contract, warehouseScene, player, eventVariables);
  const observatoryRoom = contract.point_click_project.scenes.findIndex(entry => entry.name === 'observatorio_do_farol');
  const destination = { runtimeKind: 5, currentRoom: observatoryRoom };
  const chart = hotspot('Carta Náutica');
  const chest = hotspot('Baú Vermelho');
  const radio = hotspot('Rádio de Lúmen');
  const exit = hotspot('Saída do Armazém');
  const stage = chart.on_click?.find(step => step.op === 'jump_if_variable_equals' && step.value === 1)?.variable;
  const grip = contract.world_map_project?.nodes?.find(node => node.name === 'armazem');
  const checkFields = [stage, flag(chart), flag(chest), flag(radio), flag(exit), awardedItem(chart), awardedItem(chest), grip?.required_variable];
  if (observatoryRoom < 0 || !checkFields.every(Number.isSafeInteger) || grip.required_value !== 1
    || !exit.on_click?.some(step => step.op === 'warp_runtime' && step.runtime === 'point_click' && step.room === observatoryRoom)) {
    throw Error('Progressão do Armazém ausente no contrato exportado.');
  }

  function route() {
    const route = newRoute();
    route.hold('idle', 20);
    route.expect('arrival-dialogue', 'dialogueVisible', 1);
    route.closeDialogue('arrival-dialogue');
    return route;
  }

  const full = route();
  full.expect('module-at-entry', 'variable', 1, grip.required_variable);
  full.expect('mission-at-entry', 'variable', 1, stage);
  full.expect('chapter-pending-at-entry', 'variable', 0, flag(exit));
  full.dialogue('chart', chart, { freeze: true });
  full.expect('chart-collected', 'variable', 1, flag(chart));
  full.expect('one-chart', 'inventory', 1, awardedItem(chart));
  full.dialogue('chest', chest);
  full.expect('chest-opened', 'variable', 1, flag(chest));
  full.expect('one-relay', 'inventory', 1, awardedItem(chest));
  full.dialogue('radio', radio);
  full.expect('radio-heard', 'variable', 1, flag(radio));

  const variations = route();
  variations.dialogue('locked-chest', chest);
  variations.expect('locked-chest-grants-no-relay', 'inventory', 0, awardedItem(chest));
  variations.expect('locked-chest-stays-closed', 'variable', 0, flag(chest));
  variations.dialogue('first-chart', chart);
  variations.dialogue('repeat-chart', chart);
  variations.expect('chart-awarded-once', 'inventory', 1, awardedItem(chart));
  variations.dialogue('first-chest', chest);
  variations.dialogue('repeat-chest', chest);
  variations.expect('relay-awarded-once', 'inventory', 1, awardedItem(chest));

  const direct = route();
  direct.expect('no-chart-before-exit', 'inventory', 0, awardedItem(chart));
  direct.expect('no-relay-before-exit', 'inventory', 0, awardedItem(chest));

  const cursor = route();
  cursor.move(viewport.minX, viewport.minY);
  cursor.hold('left', 8);
  cursor.hold('up', 8);
  cursor.expect('left-boundary', 'x', viewport.minX);
  cursor.expect('top-boundary', 'y', viewport.minY);
  cursor.move(viewport.maxX, viewport.maxY);
  cursor.hold('right', 8);
  cursor.hold('down', 8);
  cursor.expect('right-boundary', 'x', viewport.maxX);
  cursor.expect('bottom-boundary', 'y', viewport.maxY);
  cursor.move(116, 112);
  const empty = cursor.position;
  if (scene.hotspots.some(target => inside(target.area, empty.x, empty.y))) {
    throw Error('O ponto reservado para clique vazio agora contém um hotspot.');
  }
  cursor.expect('empty-target-x', 'x', empty.x);
  cursor.expect('empty-target-y', 'y', empty.y);
  cursor.hold('a', 4);
  cursor.hold('idle', 12);
  cursor.expect('empty-click-stays-quiet', 'dialogueVisible', 0);
  cursor.hold('b', 4);
  cursor.hold('idle', 12);
  cursor.expect('cancel-stays-in-warehouse', 'dialogueVisible', 0);
  cursor.expect('chart-untouched', 'variable', 0, flag(chart));
  cursor.expect('chest-untouched', 'variable', 0, flag(chest));
  cursor.expect('radio-untouched', 'variable', 0, flag(radio));
  cursor.expect('completion-untouched', 'variable', 0, flag(exit));

  return {
    'entry-to-observatory': full.depart(exit, destination),
    'locked-and-repeated-hotspots': variations.depart(exit, destination),
    'direct-exit': direct.depart(exit, destination),
    'cursor-and-empty-click': cursor.finish()
  };
}
