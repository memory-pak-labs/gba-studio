import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, validatePlan } from './lib/gameplay-exploration.mjs';
import { createObservatoryPlan, observatoryCases } from './lib/observatory-plans.mjs';

const position = { x: 128, y: 96 };
const probe = {
  address: 0x02001000, romSha256: 'b'.repeat(64),
  pointClick: { inventory: 0x02002000, dialogueVisible: 0x02003000, dialogueKey: 0x02003004 }
};
let contract;
beforeAll(() => {
  const source = JSON.parse(readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url)));
  contract = buildEngineExportProjectContract(source);
});

describe('Observatory gameplay plans', () => {
  it('uses the exported destination and requires observable progress through the telescope and tide table', () => {
    const full = createObservatoryPlan(contract, position, probe, 'entry-to-market');
    const early = createObservatoryPlan(contract, position, probe, 'table-before-alignment');
    const missing = createObservatoryPlan(contract, position, probe, 'table-without-chart');
    expect(observatoryCases['table-without-chart']).toBe('direct-exit');
    expect(full.destination).toMatchObject({
      runtimeKind: 2, currentRoom: contract.isometric_project.rooms.findIndex(room => room.name === 'mercado_suspenso'),
      objective: { variable: 11, equals: 1 }
    });
    expect(full.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'first-adjustment-dialogue', source: 'dialogueKey', equals: 'telescope_adjust' }),
      expect.objectContaining({ id: 'second-adjustment-dialogue', source: 'dialogueKey', equals: 'signal_stars' }),
      expect.objectContaining({ id: 'alignment-keeps-two', min: 2, max: 2 }),
      expect.objectContaining({ id: 'tide-table-dialogue', source: 'dialogueKey', equals: 'signal_code' })
    ]));
    expect(early.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'table-before-telescope-dialogue', equals: 'signal_need_observation' }),
      expect.objectContaining({ id: 'table-after-one-adjustment-dialogue', equals: 'signal_need_observation' })
    ]));
    expect(missing.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'chart-at-entry', source: 'inventory', max: 0 }),
      expect.objectContaining({ id: 'table-without-chart-dialogue', equals: 'signal_need_chart' }),
      expect.objectContaining({ id: 'code-requires-chart', max: 0 })
    ]));
  });

  it('rejects a missing key probe and detects the wrong rendered dialogue key', () => {
    const check = { id: 'chart-hint', source: 'dialogueKey', equals: 'signal_need_chart', fromFrame: 0, toFrame: 2, sample: 'all' };
    const plan = { schema: 1, scene: 'observatory', bootFrames: 0, scope: { runtimeKind: 5, currentRoom: 1 },
      sequence: [{ strategy: 'a', frames: 2 }], eventVariables: probe, stateChecks: [check] };
    expect(validatePlan(plan)).toBe(plan);
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, pointClick: { ...probe.pointClick, dialogueKey: undefined } } }))
      .toThrow('invalid-state-checks');
    const trace = ['', 'signal_need_chart', 'signal_need_parts'].map((dialogueKey, frame) => ({
      ...plan.scope, frame, player: position, pointClick: { dialogueKey }
    }));
    expect(auditTrace(plan, trace, [1, 1]).stateChecks).toEqual([
      { id: 'chart-hint', status: 'failed', frame: 2, observed: { keys: ['signal_need_chart', 'signal_need_parts'], end: 'signal_need_parts' } }
    ]);
  });
});
