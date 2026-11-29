import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, plannedFrameCount, validatePlan } from './lib/gameplay-exploration.mjs';
import { createUsinaPlan, usinaCases, usinaContract, usinaPrerequisites } from './lib/usina-plans.mjs';

const probe = { address: 0x02004000, romSha256: 'd'.repeat(64),
  dungeon: { inventory: 0x02005000, dialogues: [{ dialogueVisible: 0x02006000, dialogueKey: 0x02006004 }] } };
let data;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = usinaContract(buildEngineExportProjectContract(JSON.parse(source)));
});

describe('Usina Submersa gameplay pilot', () => {
  it('chains the three distinct authored rooms and the Conselho checkpoint', () => {
    const plans = Object.fromEntries(usinaCases.map(id => [id, createUsinaPlan(data, probe, id)]));
    expect(usinaPrerequisites['sentinel-to-cell']).toBe('valves-to-sentinel');
    expect(usinaPrerequisites['cell-to-council']).toBe('sentinel-to-cell');
    expect(plans['valves-to-sentinel'].destination).toMatchObject({ runtimeKind: 6, currentRoom: data.sentinel });
    expect(plans['sentinel-to-cell'].destination).toMatchObject({ runtimeKind: 6, currentRoom: data.cellRoom });
    expect(plans['cell-to-council'].destination).toMatchObject({
      runtimeKind: 9, currentRoom: data.council, objective: { variable: data.cellFlag, equals: 1 }
    });
    for (const plan of Object.values(plans)) expect(plannedFrameCount(plan)).toBeLessThanOrEqual(2400);
    expect(plans['wrong-valve-order'].stateChecks).toContainEqual(expect.objectContaining({ id: 'circuit-still-reset', min: 0, max: 0 }));
    expect(plans['exit-without-cell'].stayInScope).toBe(true);
    expect(plans['cell-to-council'].stateChecks).toContainEqual(expect.objectContaining({ id: 'repeat-keeps-one-cell', index: data.item, max: 1 }));
  });

  it('detects a second chart inside the dungeon and validates its memory probes', () => {
    const check = { id: 'single-chart', source: 'inventory', index: 3, min: 1, max: 1, fromFrame: 0, toFrame: 1, sample: 'end' };
    const plan = { schema: 1, scene: 'usina', bootFrames: 0, scope: { runtimeKind: 6, currentRoom: 1 },
      sequence: [{ strategy: 'a', frames: 1 }], eventVariables: probe, stateChecks: [check] };
    expect(validatePlan(plan)).toBe(plan);
    expect(() => validatePlan({ ...plan, scope: { runtimeKind: 2, currentRoom: 1 } })).toThrow('invalid-state-checks');
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, dungeon: { ...probe.dungeon, dialogues: [] } } }))
      .toThrow('invalid-event-variables');
    const trace = [1, 2].map((n, frame) => ({ ...plan.scope, frame, player: { x: 9, y: 3 }, dungeon: { inventory: { 3: n } } }));
    expect(auditTrace(plan, trace, [1]).stateChecks).toEqual([
      { id: 'single-chart', status: 'failed', frame: 1, observed: { min: 2, max: 2, end: 2 } }
    ]);
  });
});
