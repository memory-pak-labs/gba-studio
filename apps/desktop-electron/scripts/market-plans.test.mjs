import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, plannedFrameCount, STRATEGIES, validatePlan } from './lib/gameplay-exploration.mjs';
import { createMarketPlan, marketContract } from './lib/market-plans.mjs';

const player = { x: 17, y: 36 };
const probe = {
  address: 0x02001000, romSha256: 'e'.repeat(64),
  isometric: { height: 0x02002000, actorX: 0x02002100, actorY: 0x02002104,
    dialogueVisible: 0x02003000, dialogueKey: 0x02003004 }
};
let data;
beforeAll(() => {
  const template = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = marketContract(buildEngineExportProjectContract(JSON.parse(template)));
});

describe('Mercado Suspenso gameplay pilot', () => {
  it('uses the authored cargo, guard movement, upper deck and Usina destination', () => {
    const plan = createMarketPlan(data, player, probe, 'entry-to-plant');
    expect(plan.destination).toMatchObject({ runtimeKind: 6, currentRoom: data.plant, objective: { variable: data.shortcut, equals: 1 } });
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'cargo-x', min: data.cargo.x }),
      expect.objectContaining({ id: 'guard-clears-passage-x', min: data.passage.x }),
      expect.objectContaining({ id: 'guard-does-not-move-twice', min: data.passage.x, max: data.passage.x }),
      expect.objectContaining({ id: 'crosses-cleared-tile-height', min: data.guard.z })
    ]));
    expect(plannedFrameCount(plan)).toBeLessThanOrEqual(2400);
    expect(STRATEGIES.down_right).toBe(16 | 128);
  });

  it('selects the locked door with two B presses without advancing the campaign', () => {
    const plan = createMarketPlan(data, player, probe, 'exit-before-cargo');
    expect(plan.stayInScope).toBe(true);
    expect(plan.destination).toBeUndefined();
    expect(plan.sequence.slice(-10, -6).map(step => step.strategy)).toEqual(['b', 'idle', 'b', 'idle']);
    expect(plan.stateChecks).toContainEqual(expect.objectContaining({ id: 'exit-requires-cargo', equals: 'mercado_saida_bloqueada' }));
    expect(plan.stateChecks).toContainEqual(expect.objectContaining({ id: 'still-locked', max: 0, sample: 'all' }));
  });

  it('binds isometric probes to the runtime and detects a guard who stays in the passage', () => {
    const check = { id: 'guard-moves', source: 'isometricActorX', min: 23, max: 23, fromFrame: 0, toFrame: 1, sample: 'end' };
    const plan = { schema: 1, scene: 'market', bootFrames: 0, scope: { runtimeKind: 2, currentRoom: 0 },
      sequence: [{ strategy: 'a', frames: 1 }], eventVariables: probe, stateChecks: [check] };
    expect(validatePlan(plan)).toBe(plan);
    expect(() => validatePlan({ ...plan, scope: { ...plan.scope, runtimeKind: 5 } })).toThrow('invalid-state-checks');
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, isometric: { ...probe.isometric, actorX: 0x04000000 } } })).toThrow('invalid-event-variables');
    const trace = [0, 1].map(frame => ({ ...plan.scope, frame, player, isometric: { actorX: 24 } }));
    expect(auditTrace(plan, trace, [1]).stateChecks).toEqual([
      { id: 'guard-moves', status: 'failed', frame: 1, observed: { min: 24, max: 24, end: 24 } }
    ]);
  });
});
