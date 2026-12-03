import { validatePlan } from './gameplay-exploration.mjs';

export const marketScene = 'mercado_suspenso';
export const marketCases = ['entry-to-plant', 'exit-before-cargo', 'guard-after-cargo'];

// Timings measured on native free movement from the Observatory checkpoint.
// Diagonal D-pad chords move along a single axis of the collision grid.
const toCargo = [
  ['up_left', 8], ['down_left', 8], ['up_left', 16], ['up_right', 197],
  ['down_right', 144], ['up_right', 64], ['down_right', 246], ['down_left', 16],
  ['down_right', 32], ['down_left', 50], ['idle', 8]
];
const cargoToPassage = [
  ['up_left', 31], ['up_right', 16], ['up_left', 64], ['up_right', 32],
  ['up_left', 130], ['up_right', 16], ['up_left', 86], ['up_right', 228],
  ['down_right', 32], ['up_right', 48], ['idle', 8]
];
const toLockedExit = [
  ['up_left', 8], ['down_left', 8], ['up_left', 16], ['up_right', 197],
  ['down_right', 112], ['up_right', 294], ['down_right', 48], ['up_right', 50],
  ['idle', 8]
];

export function marketContract(contract) {
  const rooms = contract.isometric_project?.rooms;
  const currentRoom = rooms?.findIndex(room => room.name === marketScene);
  const room = rooms?.[currentRoom];
  const plant = contract.dungeon_crawler_project?.rooms?.findIndex(room => room.name === 'usina_submersa');
  const node = name => contract.world_map_project?.nodes?.find(node => node.name === name);
  const shortcut = node('usina')?.required_variable;
  const arrived = node('mercado')?.required_variable;
  const cargo = room?.tile_events?.find(tile => tile.on_interact?.some(step => step.op === 'move_actor_relative'));
  const advance = room?.tile_events?.find(tile => tile.on_interact?.some(step =>
    step.op === 'warp_runtime' && step.runtime === 'dungeon_crawler' && step.room === plant));
  const movement = cargo?.on_interact.find(step => step.op === 'move_actor_relative');
  const guard = room?.actors?.[movement?.actor]?.tile;
  const dialogue = id => contract.isometric_project?.dialogue_lines?.findIndex(line => line.key === id);
  if (!room || room.grid?.movement_model !== 'free' || !(plant >= 0)
    || !Number.isSafeInteger(shortcut) || !Number.isSafeInteger(arrived)
    || node('usina').required_value !== 1 || node('mercado').required_value !== 1
    || !guard || !advance || !cargo.on_interact.some(step => step.op === 'set_variable' && step.variable === shortcut && step.value === 1)
    || !advance.on_interact.some(step => step.op === 'jump_if_variable_equals' && step.variable === shortcut && step.value === 1)
    || ![cargo.area, advance.area, guard].every(point => ['x', 'y', 'z'].every(axis => Number.isSafeInteger(point[axis])))
    || ![dialogue('mercado_ponte_organizada'), dialogue('mercado_saida_bloqueada')].every(index => index >= 0)) {
    throw Error('Progressão do Mercado ausente ou incompatível no contrato exportado.');
  }
  return { room, currentRoom, plant, shortcut, arrived, cargo: cargo.area, exit: advance.area, guard,
    guardIndex: movement.actor, passage: { x: guard.x + movement.x, y: guard.y + movement.y, z: guard.z } };
}

export function createMarketPlan(data, player, eventVariables, caseId) {
  if (player?.x !== 17 || player?.y !== 36) throw Error('O piloto espera a chegada ao Mercado pelo Observatório em (17, 36).');
  const { room, currentRoom, plant, shortcut, arrived, cargo, exit, guard, passage } = data;
  const stateChecks = [], sequence = [];
  let frame = 0;
  function hold(strategy, frames) {
    for (let rest = frames; rest > 0; rest -= 120) sequence.push({ strategy, frames: Math.min(rest, 120) });
    frame += frames;
  }
  const walk = path => path.forEach(([strategy, frames]) => hold(strategy, frames));
  function expect(id, source, value, index, fromFrame = frame - 4, sample = 'end') {
    stateChecks.push({ id, source, ...(index !== undefined && { index }), fromFrame, toFrame: frame, sample, min: value, max: value });
  }
  function playerAt(id, point) {
    expect(id + '-x', 'x', point.x);
    expect(id + '-y', 'y', point.y);
    if (point.z !== undefined) expect(id + '-height', 'isometricHeight', point.z);
  }
  function openDialogue(id, key) {
    hold('a', 4);
    hold('idle', 18);
    stateChecks.push({ id, source: 'dialogueKey', fromFrame: frame - 4, toFrame: frame, sample: 'end', equals: key });
  }
  function closeDialogue() {
    walk([['b', 4], ['idle', 18], ['b', 4], ['idle', 30]]);
  }
  const common = { schema: 1, scene: marketScene, bootFrames: 0, scope: { runtimeKind: 2, currentRoom },
    bounds: { minX: 0, minY: 0, maxX: room.width_tiles - 1, maxY: room.height_tiles - 1 },
    sequence, stateChecks, eventVariables };

  hold('idle', 48);
  playerAt('arrival', player);
  expect('observatory-complete', 'variable', 1, arrived);
  expect('shortcut-closed-initially', 'variable', 0, shortcut);
  expect('guard-before-cargo-x', 'isometricActorX', guard.x);
  expect('guard-before-cargo-y', 'isometricActorY', guard.y);

  if (caseId === 'exit-before-cargo') {
    walk(toLockedExit);
    playerAt('locked-exit', exit);
    // B cycles through the adjacent guard and then the exit tile under the player.
    walk([['b', 4], ['idle', 12], ['b', 4], ['idle', 12]]);
    openDialogue('exit-requires-cargo', 'mercado_saida_bloqueada');
    closeDialogue();
    expect('still-locked', 'variable', 0, shortcut, 48, 'all');
    expect('locked-dialogue-closed', 'dialogueVisible', 0);
    return validatePlan({ ...common, stayInScope: true });
  }

  walk(toCargo);
  playerAt('cargo', cargo);
  openDialogue('delivery-confirmed', 'mercado_ponte_organizada');
  expect('shortcut-opened', 'variable', 1, shortcut);
  expect('guard-clears-passage-x', 'isometricActorX', passage.x);
  expect('guard-clears-passage-y', 'isometricActorY', passage.y);
  closeDialogue();
  openDialogue('delivery-already-registered', 'mercado_ponte_ja_organizada');
  expect('guard-does-not-move-twice', 'isometricActorX', passage.x);
  closeDialogue();
  walk(cargoToPassage);
  playerAt('crosses-cleared-tile', guard);

  if (caseId === 'guard-after-cargo') {
    openDialogue('guard-acknowledges-delivery', 'mercado_guarda_carga_registrada');
    for (let page = 0; page < 5; page++) walk([['b', 4], ['idle', 18]]);
    expect('guard-dialogue-closed', 'dialogueVisible', 0);
    return validatePlan({ ...common, stayInScope: true });
  }

  if (caseId !== 'entry-to-plant') throw Error('Cenário do Mercado desconhecido: ' + caseId);
  walk([['down_right', 20], ['idle', 8]]);
  const afterFrame = frame;
  hold('a', 4);
  hold('idle', 120);
  return validatePlan({ ...common,
    destination: { runtimeKind: 6, currentRoom: plant, afterFrame, objective: { variable: shortcut, equals: 1 } }
  });
}
