import { describe, expect, it } from 'vitest';
import { createPenedosPlans } from './explore-penedos.mjs';

const room = {
  name: 'penedos_vento', width_tiles: 120, height_tiles: 40,
  player_collision_offset: { x: -8, y: -24 }
};
const dispatch = { initial_runtime: 'platformer', initial_room: 1, initial_scene: 'penedos_vento' };
const platformer = {
  jump_button: 'A', rooms: [{ name: 'another_room' }, room],
  scripts: [
    { name: 'penedos_teste_queda', script: [{ op: 'add_variable', variable: 40 }] },
    { name: 'penedos_teste_checkpoint_interagir', script: [
      { op: 'add_variable', variable: 41 }, { op: 'set_variable', variable: 42 }
    ] }
  ]
};
const eventVariables = { address: 0x02001000, romSha256: 'a'.repeat(64) };
const contract = { runtime_dispatch: dispatch, platformer_project: platformer };

describe('Penedos movement pilot', () => {
  it('uses the room index and dimensions of the actual export', () => {
    const plans = Object.values(createPenedosPlans(contract, eventVariables));
    expect(plans).toHaveLength(11);
    for (const plan of plans) {
      expect(plan.scope).toEqual({ currentRoom: 1, runtimeKind: 1 });
      expect(plan.bounds).toMatchObject({ maxX: 959, minY: 0, maxY: 319 });
    }
  });

  it('uses the exported event slots for damage and independent spawn and checkpoint positions', () => {
    const plans = createPenedosPlans(contract, eventVariables);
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

  it('rejects a campaign boot, a mismatched room or an incompatible jump button', () => {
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
