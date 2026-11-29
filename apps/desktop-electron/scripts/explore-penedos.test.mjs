import { describe, expect, it } from 'vitest';
import { createPenedosPlans, selectPenedosCases } from './explore-penedos.mjs';

const room = {
  name: 'penedos_vento', width_tiles: 120, height_tiles: 40,
  player_collision_offset: { x: -8, y: -24 },
  npcs: [{ name: 'Caranguejo · Penedos', position: { x: 200 } }]
};
const dispatch = { initial_runtime: 'platformer', initial_room: 1, initial_scene: 'penedos_vento' };
const platformer = {
  jump_button: 'A', rooms: [{ name: 'another_room' }, room],
  scripts: [
    { name: 'penedos_teste_contato_inimigo', script: [{ op: 'add_variable', variable: 40 }] },
    { name: 'penedos_crab_patrulhar', script: [{ op: 'set_variable', variable: 43, value: 2 }] },
    { name: 'penedos_moth_patrulhar', script: [{ op: 'set_variable', variable: 44, value: 2 }] },
    { name: 'penedos_teste_queda', script: [{ op: 'add_variable', variable: 40 }] },
    { name: 'penedos_teste_checkpoint_interagir', script: [
      { op: 'add_variable', variable: 41 }, { op: 'set_variable', variable: 42 }
    ] }
  ]
};
const eventVariables = { address: 0x02001000, romSha256: 'a'.repeat(64) };
const motion = { onLadder: 0x0300101a, gliding: 0x03001035 };
const contract = {
  runtime_dispatch: dispatch,
  platformer_project: platformer,
  point_click_project: { scenes: [{ name: 'another_scene' }, { name: 'armazem_das_mares' }] },
  world_map_project: { nodes: [{ name: 'armazem', required_variable: 6, required_value: 1 }] }
};

describe('Penedos movement pilot', () => {
  it('uses the room index and dimensions of the actual export', () => {
    const plans = Object.values(createPenedosPlans(contract, eventVariables, motion));
    expect(plans).toHaveLength(18);
    for (const plan of plans) {
      expect(plan.scope).toEqual({ currentRoom: 1, runtimeKind: 1 });
      expect(plan.bounds).toMatchObject({ maxX: 959, minY: 0, maxY: 319 });
    }
  });

  it('uses the exported event slots for damage and independent spawn and checkpoint positions', () => {
    const plans = createPenedosPlans(contract, eventVariables, motion);
    const initial = plans['fall-before-checkpoint'];
    const activated = plans['damage-return-to-checkpoint'];
    expect(initial.stateChecks).toContainEqual(expect.objectContaining({ id: 'return-x', min: 56, max: 56 }));
    expect(activated.stateChecks).toContainEqual(expect.objectContaining({ id: 'return-x', min: 160, max: 160 }));
    expect(activated.stateChecks).toContainEqual(expect.objectContaining({ id: 'health-after-damage', index: 40, min: 2, max: 2 }));
    expect(activated.stateChecks).toContainEqual(expect.objectContaining({ id: 'token-retained', index: 41, min: 1 }));
    expect(activated.stateChecks).toContainEqual(expect.objectContaining({ id: 'checkpoint-retained', index: 42, min: 1 }));
    expect(activated.eventVariables).toBe(eventVariables);
    expect(() => createPenedosPlans({ ...contract, platformer_project: { ...platformer, scripts: [] } }, eventVariables)).toThrow(/variáveis/);
  });

  it('checks that an attack rewards once and dash preserves both enemy and player', () => {
    const plans = createPenedosPlans(contract, eventVariables, motion);
    const attack = plans['attack-crab'];
    const contact = plans['enemy-contact'];
    const dash = plans['dash-through-enemy'];
    const dashEndsInContact = plans['dash-ends-in-contact'];
    expect(attack.stateChecks).toContainEqual(expect.objectContaining({ id: 'enemy-defeated', index: 43, min: 2, max: 2 }));
    expect(attack.stateChecks).toContainEqual(expect.objectContaining({ id: 'single-token', index: 41, min: 1, max: 1 }));
    expect(contact.stateChecks).toContainEqual(expect.objectContaining({ id: 'health-after-contact', index: 40, min: 2, max: 2 }));
    expect(dash.stateChecks).toContainEqual(expect.objectContaining({ id: 'health-preserved', index: 40, min: 3, max: 3 }));
    expect(dash.stateChecks).toContainEqual(expect.objectContaining({ id: 'enemy-untouched', index: 43, min: 0, max: 0 }));
    expect(dash.stateChecks).toContainEqual(expect.objectContaining({ id: 'past-enemy', source: 'x', min: 224 }));
    expect(dashEndsInContact.stateChecks).toContainEqual(expect.objectContaining({ id: 'health-during-dash', index: 40, min: 3, max: 3 }));
    expect(dashEndsInContact.stateChecks).toContainEqual(expect.objectContaining({ id: 'health-after-dash', index: 40, min: 2, max: 2 }));
  });

  it('selects one case for a fast rerun and rejects an unknown name', () => {
    const plans = createPenedosPlans(contract, eventVariables, motion);
    expect(selectPenedosCases(plans, 'dash-through-enemy')).toEqual({
      'dash-through-enemy': plans['dash-through-enemy']
    });
    expect(selectPenedosCases(plans)).toBe(plans);
    expect(() => selectPenedosCases(plans, 'toString')).toThrow(/Cenário/);
  });

  it('requires the named warehouse and its unlock variable after the climbing and gliding checks', () => {
    const plan = createPenedosPlans(contract, eventVariables, motion)['entry-to-warehouse'];
    expect(plan.destination).toMatchObject({
      currentRoom: 1, runtimeKind: 5, objective: { variable: 6, equals: 1 }
    });
    expect(plan.eventVariables.platformerMotion).toEqual(motion);
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'down-uses-ladder', source: 'onLadder' }),
      expect.objectContaining({ id: 'up-uses-ladder', source: 'onLadder' }),
      expect.objectContaining({ id: 'east-gap-glide', source: 'gliding' })
    ]));
    expect(Math.max(...plan.stateChecks.map(check => check.toFrame))).toBe(plan.destination.afterFrame);
  });

  it('chains the real map entry using controller inputs and shifts the checks with them', () => {
    const campaign = { ...contract, runtime_dispatch: { initial_runtime: 'menu', initial_room: 0 } };
    const plans = createPenedosPlans(campaign, eventVariables, motion, { runtimeKind: 1, currentRoom: 1 });
    const route = plans['entry-to-warehouse'];
    const direct = createPenedosPlans(contract, eventVariables, motion)['entry-to-warehouse'];
    const prefix = route.sequence.slice(0, 4);
    const elapsed = prefix.reduce((frames, step) => frames + step.frames, 0);
    expect(route.scope).toEqual({ runtimeKind: 1, currentRoom: 1 });
    expect(route.bootFrames).toBe(0);
    expect(route.sequence.slice(4)).toEqual(direct.sequence);
    expect(route.destination.afterFrame).toBe(direct.destination.afterFrame + elapsed);
    expect(route.stateChecks[0].fromFrame).toBe(direct.stateChecks[0].fromFrame + elapsed);
    expect(plans['dash-ends-in-contact'].sequence[4]).toEqual({ strategy: 'right', frames: 50 });
    expect(() => createPenedosPlans(campaign, eventVariables, motion, { runtimeKind: 3, currentRoom: 1 })).toThrow(/Penedos/);
  });

  it('rejects a campaign boot without an arrival, a mismatched room or an incompatible jump button', () => {
    expect(() => createPenedosPlans({
      ...contract, runtime_dispatch: { ...dispatch, initial_runtime: 'cutscene' }
    })).toThrow(/Penedos/);
    expect(() => createPenedosPlans({
      ...contract, runtime_dispatch: { ...dispatch, initial_room: 0 }
    })).toThrow(/Penedos/);
    expect(() => createPenedosPlans({
      ...contract, platformer_project: { ...platformer, jump_button: 'B' }
    })).toThrow(/Penedos/);
  });
});
