import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, validatePlan } from './lib/gameplay-exploration.mjs';
import { arenaContract, createArenaPlan } from './lib/arena-plans.mjs';

const probe = { address: 0x02004000, romSha256: 'a'.repeat(64),
  luta: { guarding: 0x02005000, guardPower: 0x02005002, hitstun: 0x02005004,
    dialogueVisible: 0x02006000, dialogueKey: 0x02006004 } };
let data, contract;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  contract = buildEngineExportProjectContract(JSON.parse(source));
  data = arenaContract(contract);
});

describe('piloto de jogabilidade da Arena de Arrancada', () => {
  it('requires two wins and the saved boost before entering race preparation', () => {
    for (const id of ['two-rounds-to-preparation', 'comeback-to-preparation']) {
      const plan = createArenaPlan(data, probe, id);
      expect(plan.destination).toMatchObject({ runtimeKind: 3, currentRoom: data.preparation,
        objective: { variable: data.boost, equals: 1 } });
      expect(plan.stateChecks).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'first-round-won', min: 1 }),
        expect.objectContaining({ id: 'two-rounds-won', min: 2 }),
        expect.objectContaining({ id: 'boost-locked-before-match-win', min: 0, index: data.boost, sample: 'all' }),
        expect.objectContaining({ id: 'boost-reward-dialogue', equals: 'tide_module_boost' })
      ]));
    }
    const comeback = createArenaPlan(data, probe, 'comeback-to-preparation');
    expect(comeback.stateChecks).toContainEqual(expect.objectContaining({ id: 'rival-wins-opening-round', min: 1 }));
    const incompatible = structuredClone(contract);
    incompatible.luta_project.stages[data.arena].on_victory = [];
    expect(() => arenaContract(incompatible)).toThrow('contrato exportado');
  });

  it('requires guard, chip damage and an actual counterattack with R', () => {
    const plan = createArenaPlan(data, probe, 'guard-and-counter');
    expect(plan.stayInScope).toBe(true);
    expect(plan.sequence.some(step => step.strategy === 'r')).toBe(true);
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'unguarded-kick-damage', min: data.naraHp - data.rivalKick }),
      expect.objectContaining({ id: 'guard-active-on-impact', min: 1 }),
      expect.objectContaining({ id: 'guard-costs-four-points', min: data.guardPower - 4 }),
      expect.objectContaining({ id: 'guard-shortens-hitstun', min: 3 }),
      expect.objectContaining({ id: 'counter-damages-rival', source: 'lutaRivalHp' }),
      expect.objectContaining({ id: 'counter-spends-half-gauge', source: 'lutaSuper' })
    ]));
  });

  it('does not interpret stationary super gauges as player coordinates', () => {
    const plan = { schema: 1, scene: 'arena_arrancada', bootFrames: 0, stayInScope: true,
      scope: { runtimeKind: 12, currentRoom: 0 }, sequence: [{ strategy: 'down', frames: 65 }] };
    const trace = Array.from({ length: 66 }, (_, frame) => ({ ...plan.scope, frame, player: { x: 8, y: 4 } }));
    expect(auditTrace(plan, trace, Array(65).fill(128)).findings).toEqual([]);
  });

  it('rejects unaligned guard reads and fighting checks in another runtime', () => {
    const plan = createArenaPlan(data, probe, 'guard-and-counter');
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, luta: { ...probe.luta,
      guardPower: probe.luta.guardPower + 1 } } })).toThrow('invalid-event-variables');
    expect(() => validatePlan({ ...plan, scope: { runtimeKind: 11, currentRoom: 0 } })).toThrow('invalid-state-checks');
  });
});
