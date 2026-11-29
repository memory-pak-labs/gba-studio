import { describe, expect, it } from 'vitest';
import { validatePlan, auditTrace, confirmFindings, runExploration } from './lib/gameplay-exploration.mjs';
const plan = { schema: 1, scene: 'test', bootFrames: 2, steps: 2, framesPerStep: 3, strategies: ['right', 'idle'], scope: { currentRoom: 0, runtimeKind: 1 }, bounds: { minX: 0, maxX: 20, minY: 0, maxY: 20 } };
const state = (frame, x = 1) => ({ frame, currentRoom: 0, runtimeKind: 1, player: { x, y: 2 }, variables: [0] });
describe('bounded gameplay exploration', () => {
  it('rejects impossible budgets and unknown input strategies', () => {
    expect(validatePlan(plan)).toEqual(plan);
    for (const patch of [{steps: 0}, {steps: 21}, {framesPerStep: 1.5}, {bootFrames: 601}, {strategies:['erase']}, {scope:null}, {bounds:{minX:20,maxX:0,minY:0,maxY:1}}]) expect(() => validatePlan({...plan,...patch})).toThrow();
  });
  it('separates missing telemetry, stale frames and immobility from proven invariants', () => {
    expect(auditTrace(plan, [null, null], [16]).findings[0].kind).toBe('suspected');
    const audit = auditTrace(plan, [state(1), state(1)], [16]);
    expect(audit.findings.every(f => f.kind === 'suspected')).toBe(true);
    expect(auditTrace(plan, [state(1), state(2, 21)], [16]).findings.some(f => f.code === 'player-bounds' && f.kind === 'violation')).toBe(true);
    expect(auditTrace(plan, [state(1), {...state(2, 21), currentRoom:1}], [16]).findings.some(f=>f.code==='player-bounds')).toBe(false);
  });
  it('only confirms deterministic violations repeated at the same frame', () => {
    const first = auditTrace(plan, [state(1), state(2, 21)], [16]);
    expect(confirmFindings(first, first, true)[0].status).toBe('confirmed-invariant');
    expect(confirmFindings(first, first, false)[0].status).toBe('suspected');
    expect(confirmFindings(first, {findings:[]}, true)[0].status).toBe('suspected');
  });
  it('does not invent collision or objective checks without a contract', () => {
    const audit = auditTrace(plan, [state(1), state(2)], [0]);
    expect(audit.coverage.collision).toBe('not-configured');
    expect(audit.objectiveReached).toBe(null);
  });
  it('records actual inputs and reproduces from the same state without a second provider call', async () => {
    let frame=0,x=1,keys=0,calls=0;
    const adapter={snapshot:()=>({frame,x}),restore:s=>{frame=s.frame;x=s.x;},read:()=>state(frame,x),keys:k=>{keys=k;},step:()=>{frame++;if(keys===16)x++;}};
    const report=await runExploration(plan,adapter,{choose:async()=>{calls++;return {strategy:'right',source:'test'};}});
    expect(calls).toBe(2); expect(report.inputs).toEqual([16,16,16,16,16,16]);
    expect(report.reproduced).toBe(true); expect(report.trace).toEqual(report.replayTrace);
  });
  it('rejects incorrect initial scene before sending state or inputs', async () => {
    let called=false;
    const adapter={snapshot:()=>0,read:()=>({...state(1),currentRoom:2}),keys:()=>{},step:()=>{},restore:()=>{}};
    await expect(runExploration(plan,adapter,{choose:()=>{called=true;}})).rejects.toThrow('initial-scope');
    expect(called).toBe(false);
  });
});
it('records the attempted input and partial trace when emulator execution throws', async () => {
 let frame=0,keys=0;
 const adapter={snapshot:()=>0,restore:()=>{frame=0;},read:()=>state(frame),keys:k=>{keys=k;},step:()=>{if(frame===1)throw Error('native crash');frame++;}};
 const r=await runExploration(plan,adapter);
 expect(r.executionError).toBe('emulator-exception');expect(r.reproduced).toBe(false);
 expect(r.inputs).toEqual([16,16]);expect(r.trace).toHaveLength(2);expect(keys).toBe(0);
});
it('checks declared objectives and forbidden collision flags only within scope',()=>{
 const p={...plan,objective:{variable:0,equals:1},forbiddenCollisionFlags:4};
 const a=auditTrace(p,[{...state(1),variables:[1],collision:{currentFlags:4}}],[]);
 expect(a.objectiveReached).toBe(true);expect(a.findings[0].code).toBe('forbidden-collision-flags');
});

const sequencePlan = {
  schema: 1, scene: 'platformer', bootFrames: 2, scope: plan.scope,
  sequence: [{ strategy: 'right_a', frames: 2 }, { strategy: 'left', frames: 3 }],
  movementChecks: [
    { id: 'takeoff', axis: 'y', fromFrame: 0, toFrame: 2, sample: 'any', maxDelta: -3 },
    { id: 'reverse', axis: 'x', fromFrame: 2, toFrame: 5, sample: 'end', maxDelta: -3 },
    { id: 'bounds', axis: 'x', fromFrame: 2, toFrame: 5, sample: 'all', minDelta: -4, maxDelta: 1 }
  ]
};

describe('frame-based input sequences', () => {
  it('validates bounds, check windows and exclusive sequence mode', () => {
    expect(validatePlan(sequencePlan)).toEqual(sequencePlan);
    const movement = sequencePlan.movementChecks[0];
    for (const patch of [
      { steps: 2 }, { sequence: [] }, { sequence: [{ strategy: 'unknown', frames: 1 }] },
      { sequence: [{ strategy: 'right', frames: 121 }] },
      { movementChecks: [movement, movement] },
      { movementChecks: [{ ...movement, toFrame: 6 }] },
      { movementChecks: [{ ...movement, fromFrame: 2 }] },
      { movementChecks: [{ ...movement, minDelta: 0 }] }
    ]) {
      expect(() => validatePlan({ ...sequencePlan, ...patch })).toThrow();
    }
  });

  it('runs unequal holds exactly and confirms only replayed movement failures', async () => {
    let frame = 0, keys = 0;
    const positions = [[10, 10], [11, 8], [12, 6], [12, 7], [11, 9], [10, 10]];
    const adapter = {
      snapshot: () => 0,
      restore: (initial) => { frame = initial; },
      read: () => ({ ...state(frame, positions[frame][0]), player: { x: positions[frame][0], y: positions[frame][1] } }),
      keys: (mask) => { keys = mask; },
      step: () => { frame++; }
    };
    const result = await runExploration(sequencePlan, adapter, {
      choose: () => { throw new Error('scripted inputs should skip the provider'); }
    });
    expect(result.inputs).toEqual([17, 17, 32, 32, 32]);
    expect(result.reproduced).toBe(true);
    expect(result.movementChecks.map(({ status }) => status)).toEqual(['passed', 'failed', 'passed']);
    expect(result.findings).toEqual([
      { code: 'movement:reverse', frame: 5, kind: 'violation', status: 'confirmed-invariant' }
    ]);
    expect(keys).toBe(0);
  });

  it('marks a truncated or discontinuous check window as inconclusive', () => {
    for (const trace of [[state(0)], [state(0), null, state(2)], [
      state(0), { ...state(1), currentRoom: 2 }, state(2)
    ]]) {
      const audit = auditTrace(sequencePlan, trace, []);
      expect(audit.movementChecks[0].status).toBe('inconclusive');
      expect(audit.findings.some(({ kind }) => kind === 'violation')).toBe(false);
    }
  });
});

describe('collision and checkpoint state checks', () => {
  const withStateChecks = {
    ...sequencePlan,
    eventVariables: { address: 0x02001000, romSha256: 'a'.repeat(64) },
    stateChecks: [
      { id: 'wall-contact', source: 'blockedDirections', fromFrame: 0, toFrame: 2, sample: 'any', min: 2, max: 2 },
      { id: 'health-loss', source: 'variable', index: 27, fromFrame: 2, toFrame: 5, sample: 'all', min: 2, max: 2 },
      { id: 'respawn-x', source: 'x', fromFrame: 2, toFrame: 5, sample: 'end', min: 160, max: 160 }
    ]
  };
  const telemetry = Array.from({ length: 6 }, (_, frame) => ({
    ...state(frame, frame < 3 ? 100 + frame : 160),
    collision: { blockedDirectionBits: frame >= 2 ? 2 : 0 },
    extendedVariables: { 27: frame < 3 ? 3 : 2 }
  }));

  it('requires ROM-bound ARM RAM for extended variables and validates state windows', () => {
    expect(validatePlan(withStateChecks)).toBe(withStateChecks);
    const health = withStateChecks.stateChecks[1];
    for (const invalid of [
      { eventVariables: undefined },
      { eventVariables: { ...withStateChecks.eventVariables, address: 0x04000000 } },
      { eventVariables: { ...withStateChecks.eventVariables, address: 0x0203fffc } },
      { eventVariables: { ...withStateChecks.eventVariables, address: 0x02001001 } },
      { eventVariables: { ...withStateChecks.eventVariables, romSha256: 'bad' } },
      { stateChecks: [{ ...health, index: 64 }] },
      { stateChecks: [{ ...health, fromFrame: 5 }] },
      { stateChecks: [{ ...health, source: 'unknown' }] }
    ]) {
      expect(() => validatePlan({ ...withStateChecks, ...invalid })).toThrow();
    }
  });

  it('checks the collision bit, accepts a single HP loss and checks the absolute return position', () => {
    const audit = auditTrace(withStateChecks, telemetry, []);
    expect(audit.coverage.collision).toBe('configured');
    expect(audit.stateChecks.map(({ status }) => status)).toEqual(['passed', 'passed', 'passed']);
    const doubleDamage = telemetry.map((frame, index) => index === 4 ? { ...frame, extendedVariables: { 27: 1 } } : frame);
    const first = auditTrace(withStateChecks, doubleDamage, []);
    expect(confirmFindings(first, first, true)).toContainEqual({
      code: 'state:health-loss', frame: 4, kind: 'violation', status: 'confirmed-invariant'
    });
    expect(confirmFindings(first, audit, false)).toContainEqual({
      code: 'state:health-loss', frame: 4, kind: 'violation', status: 'suspected'
    });
  });

  it('keeps missing read-only state inconclusive instead of reporting damage or success', () => {
    const frames = telemetry.map((frame, index) => index === 4 ? { ...frame, extendedVariables: undefined } : frame);
    expect(auditTrace(withStateChecks, frames, []).stateChecks[1].status).toBe('inconclusive');
  });
});

it('confirms an unexpected room transition when the plan requires staying in the scene', () => {
  const scenario = { ...plan, stayInScope: true };
  expect(() => validatePlan({ ...scenario, stayInScope: 'yes' })).toThrow(/invalid-plan/);
  const moved = auditTrace(scenario, [state(0), { ...state(1), currentRoom: 2 }], [16]);
  expect(confirmFindings(moved, moved, true)).toContainEqual({
    code: 'scene-changed', frame: 1, kind: 'violation', status: 'confirmed-invariant'
  });
  const missing = auditTrace(scenario, [state(0), null], [16]);
  expect(missing.findings).toEqual([{ code: 'telemetry-unavailable', frame: 1, kind: 'suspected' }]);
  expect(auditTrace(plan, [state(0), { ...state(1), currentRoom: 2 }], [16]).findings[0].kind).toBe('suspected');
});
