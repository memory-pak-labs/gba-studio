import { validatePlan } from './gameplay-exploration.mjs';

export const warehouseScene = 'armazem_das_mares';
const viewport = { minX: 0, maxX: 239, minY: 0, maxY: 159 };
const inside = (area, x, y) =>
  x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;

export function createWarehousePlans(contract, player, eventVariables) {
  const project = contract.point_click_project;
  const currentRoom = project?.scenes?.findIndex(scene => scene.name === warehouseScene);
  const observatoryRoom = project?.scenes?.findIndex(scene => scene.name === 'observatorio_do_farol');
  const scene = project?.scenes?.[currentRoom];
  const speed = scene?.cursor_speed ?? project?.cursor_speed;
  if (!scene || !(observatoryRoom >= 0) || !Number.isSafeInteger(speed) || speed < 1 || speed > 4
    || !Number.isSafeInteger(player?.x) || !Number.isSafeInteger(player?.y)
    || !inside({ x: 0, y: 0, width: 240, height: 160 }, player.x, player.y)) {
    throw Error('O contrato ou a entrada do Armazém é incompatível com o piloto.');
  }

  const hotspot = name => {
    const target = scene.hotspots?.find(entry => entry.name === name);
    const area = target?.area;
    if (!['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(area?.[key]))
      || area.width < speed * 2 || area.height < speed * 2
      || !inside({ x: 0, y: 0, width: 240, height: 160 }, area.x, area.y)
      || area.x + area.width > 240 || area.y + area.height > 160) throw Error('Hotspot inválido no Armazém: ' + name);
    return target;
  };
  const chart = hotspot('Carta Náutica');
  const chest = hotspot('Baú Vermelho');
  const radio = hotspot('Rádio de Lúmen');
  const exit = hotspot('Saída do Armazém');
  const flag = target => target.on_click?.findLast(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const item = target => target.on_click?.find(step => step.op === 'add_inventory_item' && step.quantity === 1)?.item;
  const stage = chart.on_click?.find(step => step.op === 'jump_if_variable_equals' && step.value === 1)?.variable;
  const grip = contract.world_map_project?.nodes?.find(node => node.name === 'armazem');
  const common = {
    schema: 1, scene: warehouseScene, bootFrames: 0, bounds: viewport,
    scope: { runtimeKind: 5, currentRoom }, eventVariables
  };
  const checkFields = [stage, flag(chart), flag(chest), flag(radio), flag(exit), item(chart), item(chest), grip?.required_variable];
  if (!checkFields.every(Number.isSafeInteger) || grip.required_value !== 1
    || !exit.on_click?.some(step => step.op === 'warp_runtime' && step.runtime === 'point_click' && step.room === observatoryRoom)) {
    throw Error('Progressão do Armazém ausente no contrato exportado.');
  }

  function route() {
    const sequence = [], stateChecks = [], movementChecks = [];
    const cursor = { x: player.x, y: player.y };
    let frame = 0;
    function hold(strategy, frames) {
      if (!frames) return;
      for (let remaining = frames; remaining > 0; remaining -= 120) {
        sequence.push({ strategy, frames: Math.min(120, remaining) });
      }
      frame += frames;
    }
    const expect = (id, source, value, index, from = frame - 4, sample = 'end') =>
      stateChecks.push({ id, source, ...(index !== undefined && { index }), fromFrame: from, toFrame: frame, sample, min: value, max: value });

    function move(x, y) {
      for (const [axis, point, backward, forward] of [['x', x, 'left', 'right'], ['y', y, 'up', 'down']]) {
        const ticks = Math.round((point - cursor[axis]) / speed);
        hold(ticks < 0 ? backward : forward, Math.abs(ticks));
        cursor[axis] = Math.max(0, Math.min(axis === 'x' ? viewport.maxX : viewport.maxY, cursor[axis] + ticks * speed));
        hold('idle', 4);
      }
    }
    function aim(target) {
      const { x, y, width, height } = target.area;
      move(x + Math.floor(width / 2), y + Math.floor(height / 2));
    }
    function dialogue(id, target, freeze = false) {
      aim(target);
      hold('a', 4);
      hold('idle', 14);
      expect(id + '-dialogue', 'dialogueVisible', 1, undefined, frame - 4, 'all');
      if (freeze) {
        const start = frame;
        hold('right', 8);
        hold('idle', 4);
        movementChecks.push({ id: 'dialogue-freezes-cursor', axis: 'x', fromFrame: start, toFrame: frame, sample: 'all', minDelta: 0, maxDelta: 0 });
      }
      closeDialogue(id);
    }
    function closeDialogue(id) {
      // B advances pages without clicking the hotspot again when the dialogue closes.
      for (let page = 0; page < 5; page++) {
        hold('b', 4);
        hold('idle', 16);
      }
      expect(id + '-closed', 'dialogueVisible', 0);
    }
    function finish() {
      const plan = { ...common, sequence, stateChecks, ...(movementChecks.length > 0 && { movementChecks }) };
      return validatePlan({ ...plan, stayInScope: true });
    }
    function depart() {
      aim(exit);
      const afterFrame = frame;
      hold('a', 4);
      hold('idle', 120);
      return validatePlan({
        ...common, sequence, stateChecks, ...(movementChecks.length > 0 && { movementChecks }),
        destination: { runtimeKind: 5, currentRoom: observatoryRoom, afterFrame, objective: { variable: flag(exit), equals: 1 } }
      });
    }
    hold('idle', 20);
    expect('arrival-dialogue', 'dialogueVisible', 1);
    closeDialogue('arrival-dialogue');
    return { hold, move, dialogue, finish, depart, expect, position: cursor };
  }

  const full = route();
  full.expect('module-at-entry', 'variable', 1, grip.required_variable);
  full.expect('mission-at-entry', 'variable', 1, stage);
  full.expect('chapter-pending-at-entry', 'variable', 0, flag(exit));
  full.dialogue('chart', chart, true);
  full.expect('chart-collected', 'variable', 1, flag(chart));
  full.expect('one-chart', 'inventory', 1, item(chart));
  full.dialogue('chest', chest);
  full.expect('chest-opened', 'variable', 1, flag(chest));
  full.expect('one-relay', 'inventory', 1, item(chest));
  full.dialogue('radio', radio);
  full.expect('radio-heard', 'variable', 1, flag(radio));

  const variations = route();
  variations.dialogue('locked-chest', chest);
  variations.expect('locked-chest-grants-no-relay', 'inventory', 0, item(chest));
  variations.expect('locked-chest-stays-closed', 'variable', 0, flag(chest));
  variations.dialogue('first-chart', chart);
  variations.dialogue('repeat-chart', chart);
  variations.expect('chart-awarded-once', 'inventory', 1, item(chart));
  variations.dialogue('first-chest', chest);
  variations.dialogue('repeat-chest', chest);
  variations.expect('relay-awarded-once', 'inventory', 1, item(chest));

  const direct = route();
  direct.expect('no-chart-before-exit', 'inventory', 0, item(chart));
  direct.expect('no-relay-before-exit', 'inventory', 0, item(chest));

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
    'entry-to-observatory': full.depart(),
    'locked-and-repeated-hotspots': variations.depart(),
    'direct-exit': direct.depart(),
    'cursor-and-empty-click': cursor.finish()
  };
}
