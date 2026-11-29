import { validatePlan } from './gameplay-exploration.mjs';

export const usinaScene = 'usina_submersa';
export const usinaPrerequisites = {
  'sentinel-to-cell': 'valves-to-sentinel',
  'sentinel-blocks-passage': 'valves-to-sentinel',
  'cell-to-council': 'sentinel-to-cell',
  'exit-without-cell': 'sentinel-to-cell'
};
export const usinaCases = [
  'valves-to-sentinel', 'wrong-valve-order', 'sentinel-to-cell',
  'sentinel-blocks-passage', 'cell-to-council', 'exit-without-cell'
];

const offsets = [[0,-1], [1,0], [0,1], [-1,0]];
const directionNames = ['north', 'east', 'south', 'west'];
const stages = ['coast_usina_a_ready', 'coast_usina_b_ready', 'coast_usina_c_ready'];

export function usinaContract(contract) {
  const dungeon = contract.dungeon_crawler_project;
  const roomIndex = name => dungeon?.rooms?.findIndex(room => room.name === name);
  const intake = roomIndex(usinaScene), sentinel = roomIndex('usina_combate'), cellRoom = roomIndex('usina_saida');
  const council = contract.visual_novel_project?.scenes?.findIndex(room => room.name === 'conselho_guardia');
  const entrance = dungeon?.rooms?.[intake], combat = dungeon?.rooms?.[sentinel], exit = dungeon?.rooms?.[cellRoom];
  const transition = (room, runtime, destination) => room?.triggers?.find(trigger => trigger.on_enter?.some(command =>
    command.op === 'warp_runtime' && command.runtime === runtime && command.room === destination));
  const core = transition(entrance, 'dungeon_crawler', sentinel);
  const cleared = transition(combat, 'dungeon_crawler', cellRoom);
  const door = transition(exit, 'visual_novel', council);
  const cell = exit?.actors?.find(actor => actor.cell);
  const item = cell?.on_interact?.find(command => command.op === 'add_inventory_item');
  const chart = contract.point_click_project?.scenes?.find(room => room.name === 'armazem_das_mares')?.hotspots
    ?.find(hotspot => hotspot.name === 'Carta Náutica')?.on_click?.find(command => command.op === 'add_inventory_item')?.item;
  const marketFlag = contract.world_map_project?.nodes?.find(node => node.name === 'usina')?.required_variable;
  const commandFlag = (trigger, value) => trigger?.on_enter?.find(command => command.op === 'jump_if_variable_equals' && command.value === value)?.variable;
  const cellFlag = commandFlag(door, 1), fightFlag = commandFlag(cleared, 0);
  const valves = stages.map(key => entrance?.actors.find(actor => actor.on_interact?.some(command =>
    command.op === 'show_dialogue' && dungeon.dialogue_lines?.[command.dialogue]?.key === key)));
  const circuit = valves[0]?.on_interact.find(command => command.op === 'set_variable' && command.value === 1)?.variable;
  if (![intake, sentinel, cellRoom, council, item?.item, chart, marketFlag, cellFlag, fightFlag, circuit]
    .every(n => Number.isSafeInteger(n) && n >= 0) || !core || !cleared || !door || valves.some(valve => !valve)
    || !combat.battle_enabled || dungeon.battle?.max_hp !== 3 || item.quantity !== 1) {
    throw Error('A progressão da Usina está incompleta no contrato exportado.');
  }
  return { dungeon, intake, sentinel, cellRoom, council, valves, circuit,
    core: core.area, passedSentinel: cleared.area, door: door.area, item: item.item, chart, marketFlag, cellFlag, fightFlag };
}

function routeTo(room, start, target) {
  const key = (x, y) => y * room.width_tiles + x;
  const from = key(start.x, start.y), to = key(target.x, target.y);
  const previous = new Map([[from, null]]), queue = [from];
  for (let i = 0; i < queue.length && !previous.has(to); i++) {
    const current = queue[i], x = current % room.width_tiles, y = Math.floor(current / room.width_tiles);
    offsets.forEach(([dx, dy], direction) => {
      const nx = x + dx, ny = y + dy, next = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= room.width_tiles || ny >= room.height_tiles
        || previous.has(next) || room.collision_flags[next] & 1) return;
      previous.set(next, { current, direction });
      queue.push(next);
    });
  }
  if (!previous.has(to)) return null;
  const path = [];
  for (let tile = to; tile !== from;) {
    const entry = previous.get(tile);
    path.push(entry.direction);
    tile = entry.current;
  }
  return path.reverse();
}

function createRoute(room, scope, eventVariables) {
  const player = { ...room.player_start, direction: directionNames.indexOf(room.player_start.direction) };
  const sequence = [], stateChecks = [];
  let frame = 0;
  function hold(strategy, frames) {
    sequence.push({ strategy, frames }); frame += frames;
  }
  function tap(strategy, settle = 24) {
    hold(strategy, 16); hold('idle', settle);
  }
  function face(direction) {
    const turn = (direction - player.direction + 4) % 4;
    for (let i = 0; i < (turn === 3 ? 1 : turn); i++) tap(turn === 3 ? 'left' : 'right');
    player.direction = direction;
  }
  function follow(path) {
    for (const direction of path) {
      face(direction); tap('up');
      const [dx, dy] = offsets[direction];
      player.x += dx; player.y += dy;
    }
  }
  function walk(target) {
    const path = routeTo(room, player, target);
    if (!path) throw Error('Caminho de QA bloqueado no mapa exportado da Usina.');
    follow(path);
  }
  function approach(actor) {
    const choices = offsets.flatMap(([dx, dy], direction) => {
      const target = { x: actor.position.x - dx, y: actor.position.y - dy };
      if (target.x < 0 || target.y < 0 || target.x >= room.width_tiles || target.y >= room.height_tiles) return [];
      const path = routeTo(room, player, target);
      return path ? [{ path, direction }] : [];
    });
    const best = choices.sort((a, b) => a.path.length - b.path.length)[0];
    if (!best) throw Error('Válvula sem ponto de interação alcançável no contrato.');
    follow(best.path); face(best.direction);
  }
  function expect(id, source, value, index) {
    stateChecks.push({ id, source, ...(index !== undefined && { index }), fromFrame: frame - 4, toFrame: frame,
      sample: 'end', min: value, max: value });
  }
  function dialogue(id, equals) {
    stateChecks.push({ id, source: 'dialogueKey', equals, fromFrame: frame - 4, toFrame: frame, sample: 'end' });
  }
  function close(pages) {
    for (let i = 0; i < pages; i++) {
      hold('b', 4); hold('idle', 16);
    }
  }
  function checkEntry(key) {
    hold('idle', 48);
    expect('entry-x', 'x', player.x);
    expect('entry-y', 'y', player.y);
    dialogue('entry-dialogue', key);
    close(2);
    expect('entry-ready', 'dialogueVisible', 0);
  }
  function beforeDoor(door, label) {
    walk({ x: door.x, y: door.y + 1 }); face(0);
    expect(label + '-x', 'x', door.x);
    expect(label + '-y', 'y', door.y + 1);
  }
  function finish(destination) {
    const fields = destination ? { destination: { ...destination, afterFrame: frame } } : { stayInScope: true };
    if (destination) { tap('up'); hold('idle', 120); }
    return validatePlan({ schema: 1, scene: usinaScene, bootFrames: 0, scope, eventVariables,
      bounds: { minX: 0, minY: 0, maxX: room.width_tiles - 1, maxY: room.height_tiles - 1 }, sequence, stateChecks, ...fields });
  }
  return { tap, expect, dialogue, close, checkEntry, beforeDoor, approach, finish };
}

export function createUsinaPlan(data, eventVariables, id) {
  const { dungeon, intake, sentinel, cellRoom, council, valves, circuit, core, passedSentinel, door,
    item, chart, marketFlag, cellFlag, fightFlag } = data;
  const isCircuit = ['valves-to-sentinel', 'wrong-valve-order'].includes(id);
  const isBattle = ['sentinel-to-cell', 'sentinel-blocks-passage'].includes(id);
  const currentRoom = isCircuit ? intake : isBattle ? sentinel : cellRoom;
  const route = createRoute(dungeon.rooms[currentRoom], { runtimeKind: 6, currentRoom }, eventVariables);
  const { tap, expect, dialogue, close, checkEntry, beforeDoor, approach, finish } = route;

  if (isCircuit) {
    checkEntry('usina_objetivo');
    expect('market-open-at-entry', 'variable', 1, marketFlag);
    expect('circuit-new', 'variable', 0, circuit);
    expect('intake-initially-closed', 'firstActorVisible', 1);
    function activate(slot, key, state, pages) {
      approach(valves[slot]); tap('a');
      dialogue('valve-' + (slot + 1), key);
      expect('circuit-after-valve-' + (slot + 1), 'variable', state, circuit);
      close(pages);
    }
    activate(0, stages[0], 1, 1);
    expect('intake-visual-switch', 'firstActorVisible', 0);
    if (id === 'wrong-valve-order') {
      activate(2, 'coast_usina_order', 0, 3);
      expect('intake-visual-reset', 'firstActorVisible', 1);
      beforeDoor(core, 'locked-core');
      tap('up');
      dialogue('core-requires-valves', 'coast_usina_order');
      expect('circuit-still-reset', 'variable', 0, circuit);
      return finish();
    }
    activate(1, stages[1], 2, 1);
    activate(2, stages[2], 3, 2);
    beforeDoor(core, 'at-core');
    return finish({ runtimeKind: 6, currentRoom: sentinel, objective: { variable: marketFlag, equals: 1 } });
  }

  if (isBattle) {
    checkEntry('usina_combate_objetivo');
    expect('sentinel-alive', 'firstActorVisible', 1);
    expect('valves-retained', 'variable', 3, circuit);
    expect('fight-pending', 'variable', 0, fightFlag);
    if (id === 'sentinel-blocks-passage') {
      tap('up'); tap('up');
      expect('sentinel-still-blocks', 'y', dungeon.rooms[sentinel].player_start.y);
      expect('fight-not-bypassed', 'variable', 0, fightFlag);
      return finish();
    }
    expect('chart-at-battle-start', 'inventory', 1, chart);
    tap('a');
    expect('enemy-hp-at-start', 'enemyHp', 3);
    expect('player-hp-at-start', 'playerHp', 3);
    for (let hit = 1; hit <= 3; hit++) {
      tap('a', 32);
      expect('enemy-hp-after-hit-' + hit, 'enemyHp', 3 - hit);
      expect('player-hp-after-hit-' + hit, 'playerHp', Math.max(1, 3 - hit));
    }
    expect('sentinel-hidden', 'firstActorVisible', 0);
    expect('battle-keeps-one-chart', 'inventory', 1, chart);
    beforeDoor(passedSentinel, 'clear-passage');
    return finish({ runtimeKind: 6, currentRoom: cellRoom, objective: { variable: fightFlag, equals: 1 } });
  }

  if (!['cell-to-council', 'exit-without-cell'].includes(id)) throw Error('Cenário da Usina desconhecido: ' + id);
  checkEntry('usina_saida_objetivo');
  expect('sentinel-victory-preserved', 'variable', 1, fightFlag);
  expect('cell-available', 'firstActorVisible', 1);
  expect('cell-not-in-inventory', 'inventory', 0, item);
  if (id === 'exit-without-cell') {
    beforeDoor(door, 'at-locked-exit'); tap('up');
    dialogue('exit-requires-cell', 'usina_saida_bloqueada');
    expect('cell-flag-still-clear', 'variable', 0, cellFlag);
    return finish();
  }
  tap('a'); dialogue('cell-recovered', 'usina_celula_recuperada');
  expect('cell-flag-set', 'variable', 1, cellFlag);
  expect('collected-cell-hidden', 'firstActorVisible', 0);
  expect('cell-added-once', 'inventory', 1, item);
  close(2); tap('a');
  expect('repeat-does-not-open-dialogue', 'dialogueVisible', 0);
  expect('repeat-keeps-one-cell', 'inventory', 1, item);
  beforeDoor(door, 'at-council-exit');
  return finish({ runtimeKind: 9, currentRoom: council, objective: { variable: cellFlag, equals: 1 } });
}
