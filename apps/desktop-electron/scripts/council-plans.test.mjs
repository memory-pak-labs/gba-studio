import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, validatePlan } from './lib/gameplay-exploration.mjs';
import { councilContract, createCouncilPlan } from './lib/council-plans.mjs';

const scope = { runtimeKind: 9, currentRoom: 0 };
const probe = { address: 0x02004000, romSha256: 'c'.repeat(64),
  visualNovel: { inventory: 0x02005000, dialogueVisible: 0x02006000, dialogueKey: 0x02006004,
    pageComplete: 0x02006008, choiceCount: 0x0200600c, selectedChoice: 0x02006010 } };
let data;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = councilContract(buildEngineExportProjectContract(JSON.parse(source)));
});

describe('piloto de jogabilidade do Conselho Guardia', () => {
  it('checks each pact and its own reward before the same Storm destination', () => {
    const protect = createCouncilPlan(data, probe, 'protect-coast');
    const explore = createCouncilPlan(data, probe, 'explore-routes');
    for (const [plan, pact, coins, compass] of [[protect, 1, 2, 0], [explore, 2, 0, 1]]) {
      expect(plan.scope).toEqual(scope);
      expect(plan.destination).toMatchObject({ runtimeKind: 4, currentRoom: data.storm, objective: { variable: data.bond, equals: 1 } });
      expect(plan.stateChecks).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'chosen-pact-committed', index: data.path, min: pact }),
        expect.objectContaining({ id: 'reward-coins', index: data.gold, min: coins, relative: true }),
        expect.objectContaining({ id: 'reward-compass', index: data.compass, min: compass, relative: true })
      ]));
    }
  });

  it('requires the choice prompt and gates rewards and alliance until confirmation after cancelling', () => {
    const plan = createCouncilPlan(data, probe, 'cancel-and-reselect');
    expect(plan.sequence.some(step => step.strategy === 'b')).toBe(true);
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'advance-completes-nara-line', equals: 'conselho_nara' }),
      expect.objectContaining({ id: 'two-choices-available', min: 2 }),
      expect.objectContaining({ id: 'cancel-keeps-choice-available', equals: 'conselho' }),
      expect.objectContaining({ id: 'no-alliance-until-confirmed', sample: 'all', max: 0 }),
      expect.objectContaining({ id: 'selection-does-not-award-compass', sample: 'all', relative: true, max: 0 })
    ]));
  });

  it('measures reward changes from the incoming inventory and rejects incompatible probes', () => {
    const check = { id: 'compass-once', source: 'inventory', relative: true, index: 5,
      min: 1, max: 1, sample: 'end', fromFrame: 0, toFrame: 2 };
    const plan = { schema: 1, scene: 'council', bootFrames: 0, scope, eventVariables: probe,
      sequence: [{ strategy: 'a', frames: 2 }], stateChecks: [check] };
    expect(validatePlan(plan)).toBe(plan);
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe,
      visualNovel: { ...probe.visualNovel, selectedChoice: 0x04000000 } } })).toThrow('invalid-event-variables');
    expect(() => validatePlan({ ...plan, stateChecks: [{ ...check, source: 'selectedChoice' }] })).toThrow('invalid-state-checks');
    const trace = [4, 4, 5].map((n, frame) => ({ ...scope, frame, player: { x: 0, y: 0 }, visualNovel: { inventory: { 5: n } } }));
    expect(auditTrace(plan, trace, [1, 1]).stateChecks).toEqual([
      { id: 'compass-once', status: 'passed', observed: { minDelta: 0, maxDelta: 1, endDelta: 1 } }
    ]);
  });
});
