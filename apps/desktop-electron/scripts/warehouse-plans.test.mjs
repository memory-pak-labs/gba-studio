import { describe, expect, it } from 'vitest';
import { auditTrace, plannedFrameCount, validatePlan } from './lib/gameplay-exploration.mjs';
import { createWarehousePlans } from './lib/warehouse-plans.mjs';

const position = { x: 64, y: 64 };
const probe = {
  address: 0x02002000, romSha256: 'f'.repeat(64),
  pointClick: { dialogueVisible: 0x02000120, inventory: 0x02002100 }
};
const flag = variable => ({ op: 'set_variable', variable, value: 1 });
const item = index => ({ op: 'add_inventory_item', item: index, quantity: 1 });
const hotspot = (name, x, y, width, height, on_click) => ({ name, area: { x, y, width, height }, on_click });
const scenes = [
  { name: 'observatorio_do_farol' },
  {
    name: 'armazem_das_mares', cursor_speed: 2,
    hotspots: [
      hotspot('Carta Náutica', 40, 72, 72, 16, [
        { op: 'jump_if_variable_equals', variable: 51, value: 1 },
        item(6), flag(52)
      ]),
      hotspot('Baú Vermelho', 192, 80, 48, 48, [item(7), flag(53)]),
      hotspot('Rádio de Lúmen', 184, 56, 24, 24, [flag(54)]),
      hotspot('Saída do Armazém', 136, 32, 48, 72, [
        flag(12), { op: 'warp_runtime', runtime: 'point_click', room: 0 }
      ])
    ]
  }
];
const contract = {
  point_click_project: { scenes },
  world_map_project: { nodes: [{ name: 'armazem', required_variable: 5, required_value: 1 }] }
};

describe('warehouse gameplay pilot', () => {
  it('uses the campaign contract for room, chapter and inventory checks', () => {
    const plans = createWarehousePlans(contract, position, probe);
    const full = plans['entry-to-observatory'];
    const direct = plans['direct-exit'];
    const repeats = plans['locked-and-repeated-hotspots'];
    expect(Object.keys(plans)).toHaveLength(4);
    expect(full.scope).toEqual({ runtimeKind: 5, currentRoom: 1 });
    expect(full.destination).toMatchObject({ runtimeKind: 5, currentRoom: 0, objective: { variable: 12, equals: 1 } });
    expect(direct.destination.objective).toEqual(full.destination.objective);
    expect(plannedFrameCount(direct)).toBeLessThan(plannedFrameCount(full));
    expect(full.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'arrival-dialogue', source: 'dialogueVisible', min: 1 }),
      expect.objectContaining({ id: 'arrival-dialogue-closed', source: 'dialogueVisible', max: 0 }),
      expect.objectContaining({ id: 'mission-at-entry', source: 'variable', index: 51 }),
      expect.objectContaining({ id: 'one-chart', source: 'inventory', index: 6 }),
      expect.objectContaining({ id: 'radio-heard', source: 'variable', index: 54 })
    ]));
    expect(repeats.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'locked-chest-grants-no-relay', index: 7, max: 0 }),
      expect.objectContaining({ id: 'relay-awarded-once', index: 7, min: 1, max: 1 })
    ]));
  });

  it('rejects export drift that removes the destination or turns the empty click into a hotspot', () => {
    const moved = structuredClone(contract);
    moved.point_click_project.scenes[1].hotspots[0].area = { x: 112, y: 104, width: 16, height: 16 };
    expect(() => createWarehousePlans(moved, position, probe)).toThrow(/clique vazio/);
    const changedExit = structuredClone(contract);
    changedExit.point_click_project.scenes[1].hotspots[3].on_click.pop();
    expect(() => createWarehousePlans(changedExit, position, probe)).toThrow(/Progressão/);
  });

  it('detects duplicate items from the trace and validates the scope and RAM probes', () => {
    const check = { id: 'single-chart', source: 'inventory', index: 6, min: 1, max: 1, fromFrame: 0, toFrame: 1, sample: 'end' };
    const plan = { schema: 1, scene: 'warehouse', bootFrames: 0, scope: { runtimeKind: 5, currentRoom: 1 },
      sequence: [{ strategy: 'a', frames: 1 }], eventVariables: probe, stateChecks: [check] };
    validatePlan(plan);
    const trace = [1, 2].map((n, frame) => ({
      ...plan.scope, frame, player: position, pointClick: { inventory: { 6: n } }
    }));
    expect(auditTrace(plan, trace, [1]).stateChecks).toEqual([
      { id: 'single-chart', status: 'failed', frame: 1, observed: { min: 2, max: 2, end: 2 } }
    ]);
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, pointClick: { ...probe.pointClick, dialogueVisible: 0x04000000 } } }))
      .toThrow('invalid-event-variables');
    expect(() => validatePlan({ ...plan, stateChecks: [{ ...check, index: 16 }] })).toThrow('invalid-state-checks');
    expect(() => validatePlan({ ...plan, scope: { ...plan.scope, runtimeKind: 1 } })).toThrow('invalid-state-checks');
  });
});
