import { describe, expect, it } from 'vitest';
import { createPenedosPlans } from './explore-penedos.mjs';

const room = { name: 'penedos_vento', width_tiles: 120, height_tiles: 40 };
const dispatch = { initial_runtime: 'platformer', initial_room: 1, initial_scene: 'penedos_vento' };
const platformer = { jump_button: 'A', rooms: [{ name: 'another_room' }, room] };
const contract = { runtime_dispatch: dispatch, platformer_project: platformer };

describe('Penedos movement pilot', () => {
  it('uses the room index and dimensions of the actual export', () => {
    const plans = Object.values(createPenedosPlans(contract));
    expect(plans).toHaveLength(6);
    for (const plan of plans) {
      expect(plan.scope).toEqual({ currentRoom: 1, runtimeKind: 1 });
      expect(plan.bounds).toEqual({ minX: 0, maxX: 959, minY: 0, maxY: 319 });
    }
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
