import { validatePlan } from './gameplay-exploration.mjs';

export const viewport = { minX: 0, maxX: 239, minY: 0, maxY: 159 };
export const inside = (area, x, y) =>
  x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;

export function pointClickRoom(contract, name, player, eventVariables) {
  const project = contract.point_click_project;
  const currentRoom = project?.scenes?.findIndex(scene => scene.name === name);
  const scene = project?.scenes?.[currentRoom];
  const speed = scene?.cursor_speed ?? project?.cursor_speed;
  if (!scene || !Number.isSafeInteger(speed) || speed < 1 || speed > 4
    || !Number.isSafeInteger(player?.x) || !Number.isSafeInteger(player?.y)
    || !inside({ x: 0, y: 0, width: 240, height: 160 }, player.x, player.y)) {
    throw Error('O contrato ou a entrada da cena é incompatível com o piloto: ' + name);
  }
  function hotspot(name) {
    const target = scene.hotspots?.find(entry => entry.name === name);
    const area = target?.area;
    if (!['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(area?.[key]))
      || area.width < speed * 2 || area.height < speed * 2
      || !inside({ x: 0, y: 0, width: 240, height: 160 }, area.x, area.y)
      || area.x + area.width > 240 || area.y + area.height > 160) throw Error('Hotspot inválido no piloto: ' + name);
    return target;
  }
  const common = {
    schema: 1, scene: name, bootFrames: 0, bounds: viewport,
    scope: { runtimeKind: 5, currentRoom }, eventVariables
  };
  return { scene, hotspot, route: () => createRoute(common, player, speed) };
}

export const flag = target => target.on_click?.findLast(step => step.op === 'set_variable' && step.value === 1)?.variable;
export const awardedItem = target => target.on_click?.find(step => step.op === 'add_inventory_item' && step.quantity === 1)?.item;

function createRoute(common, player, speed) {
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
  function dialogue(id, target, { freeze = false, key } = {}) {
    aim(target);
    hold('a', 4);
    hold('idle', 14);
    if (key) {
      stateChecks.push({ id: id + '-dialogue', source: 'dialogueKey', fromFrame: frame - 4, toFrame: frame, sample: 'all', equals: key });
    } else {
      expect(id + '-dialogue', 'dialogueVisible', 1, undefined, frame - 4, 'all');
    }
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
  function depart(exit, destination) {
    aim(exit);
    const afterFrame = frame;
    hold('a', 4);
    hold('idle', 120);
    return validatePlan({
      ...common, sequence, stateChecks, ...(movementChecks.length > 0 && { movementChecks }),
      destination: { ...destination, afterFrame, objective: { variable: flag(exit), equals: 1 } }
    });
  }
  return { hold, move, dialogue, closeDialogue, finish, depart, expect, position: cursor };
}
