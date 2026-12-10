import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, plannedFrameCount, STRATEGIES, validatePlan } from './lib/gameplay-exploration.mjs';
import { createStormPlan, stormCases, stormContract, stormPrerequisites } from './lib/storm-plans.mjs';

const probe = { address: 0x02004000, romSha256: 'c'.repeat(64),
  shmup: { score: 0x0200500e, lives: 0x02005010, dialogueVisible: 0x02006000, dialogueKey: 0x02006004 } };
let contract, data;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  contract = buildEngineExportProjectContract(JSON.parse(source));
  data = stormContract(contract);
}, 30_000);

describe('piloto de jogabilidade da Tempestade', () => {
  it('chains the wave traversals and requires the reward dialogue and carried shield at the Relay', () => {
    const [opening, contact, victory] = stormCases.map(id => createStormPlan(data, probe, id));
    expect(stormPrerequisites).toEqual({ 'boss-contact': 'entry-to-boss-wave', 'boss-to-relay': 'entry-to-boss-wave' });
    expect(opening.destination).toMatchObject({ ...contact.scope, objective: { variable: data.shield, equals: 0 } });
    expect(victory.scope).toEqual(contact.scope);
    expect(victory.destination).toMatchObject({ runtimeKind: 11, currentRoom: data.relay,
      objective: { variable: data.shield, equals: 1 } });
    expect(victory.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'boss-defeated-by-shots', min: data.victoryScore }),
      expect.objectContaining({ id: 'shield-dialogue', equals: 'tide_module_shield' })
    ]));
    const changed = structuredClone(contract);
    changed.shmup_project.waves[data.boss].on_clear = [];
    expect(() => stormContract(changed)).toThrow('contrato exportado');
  });

  it('detects disappearing and awarding the shield after ramming the boss without firing', () => {
    const plan = createStormPlan(data, probe, 'boss-contact');
    const frames = plannedFrameCount(plan);
    const inputs = plan.sequence.flatMap(step => Array(step.frames).fill(STRATEGIES[step.strategy]));
    expect(inputs.every(mask => (mask & STRATEGIES.a) === 0)).toBe(true);
    const trace = Array.from({ length: frames + 1 }, (_, frame) => ({
      ...plan.scope, frame, player: { x: frame, y: 64 },
      firstActor: { visible: true }, shmup: { score: data.dronesScore, lives: frame < 70 ? 3 : 2 },
      variables: { [data.shield]: 0 }
    }));
    expect(auditTrace(plan, trace, inputs).findings).toEqual([]);
    for (const sample of trace.slice(70)) sample.firstActor.visible = false;
    for (const sample of trace.slice(132)) sample.variables[data.shield] = 1;
    expect(auditTrace(plan, trace, inputs).findings.map(finding => [finding.code, finding.frame])).toEqual([
      ['state:boss-survives-contact', 70], ['state:contact-does-not-award-shield', 132]
    ]);
  });

  it('rejects unaligned and out-of-range flight probes and flight checks on other runtimes', () => {
    const plan = createStormPlan(data, probe, 'boss-contact');
    for (const change of [{ score: probe.shmup.score + 1 }, { lives: 0x04000000 }, { dialogueKey: 0x08000000 }]) {
      expect(() => validatePlan({ ...plan, eventVariables: { ...probe, shmup: { ...probe.shmup, ...change } } }))
        .toThrow('invalid-event-variables');
    }
    expect(() => validatePlan({ ...plan, scope: { runtimeKind: 9, currentRoom: 0 } })).toThrow('invalid-state-checks');
  });
});
