import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { auditTrace, validatePlan } from './lib/gameplay-exploration.mjs';
import { createRelayPlan, relayContract } from './lib/relay-plans.mjs';

const probe = { address: 0x02004000, romSha256: 'a'.repeat(64),
  battleRpg: { partyHp: 0x02005000, partyDefending: 0x02005020, selectedAlly: 0x02005024,
    pending: 0x02005028, outcome: 0x02005029, page: 0x0200502a, inventory: 0x02006000,
    dialogueVisible: 0x02007000, dialogueKey: 0x02007004 } };
let data;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = relayContract(buildEngineExportProjectContract(JSON.parse(source)));
});

describe('piloto de jogabilidade do Guardião do Relé', () => {
  it('checks turn order, allied abilities and the authored reward before the Arena', () => {
    const plan = createRelayPlan(data, probe, 'victory-to-arena');
    expect(plan.destination).toMatchObject({ runtimeKind: 12, currentRoom: data.arena,
      objective: { variable: data.cleared, equals: 1 } });
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'enemy-turn-queued-after-attack', min: 1 }),
      expect.objectContaining({ id: 'mechanic-restores-nara-hp', min: data.naraHp, index: 0 }),
      expect.objectContaining({ id: 'mechanic-raises-defense', min: 1, index: 1 }),
      expect.objectContaining({ id: 'victory-reports-gold', min: data.gold }),
      expect.objectContaining({ id: 'victory-reports-experience', min: data.experience }),
      expect.objectContaining({ id: 'wallet-unchanged-before-victory', min: 0, relative: true, sample: 'all' }),
      expect.objectContaining({ id: 'victory-credits-wallet', min: data.gold, index: data.goldItem, relative: true })
    ]));
  });

  it('checks that cancelling and an unavailable heal do not consume a turn', () => {
    const plan = createRelayPlan(data, probe, 'cancel-and-full-health');
    expect(plan.stayInScope).toBe(true);
    expect(plan.stateChecks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'cancel-returns-to-root', source: 'battlePage' }),
      expect.objectContaining({ id: 'full-health-mechanic-targeted', min: 1 }),
      expect.objectContaining({ id: 'mechanic-stays-at-full-health', min: data.mechanicHp, sample: 'all' }),
      expect.objectContaining({ id: 'unavailable-heal-does-not-use-turn', min: 0, sample: 'all' })
    ]));
  });

  it('fails when gold is reported but its inventory delta is zero', () => {
    const victory = createRelayPlan(data, probe, 'victory-to-arena');
    const credit = { ...victory.stateChecks.find(check => check.id === 'victory-credits-wallet'), fromFrame: 0, toFrame: 2 };
    const plan = validatePlan({ ...victory, sequence: [{ strategy: 'idle', frames: 2 }], destination: undefined,
      stateChecks: [credit] });
    const trace = [5, 5, 5].map((gold, frame) => ({ ...plan.scope, frame, player: { x: 0, y: 0 },
      collision: { currentFlags: data.gold }, battleRpg: { inventory: { [data.goldItem]: gold } } }));
    expect(auditTrace(plan, trace, [0, 0]).findings).toEqual([
      { code: 'state:victory-credits-wallet', kind: 'violation', frame: 2 }
    ]);
    trace[2].battleRpg.inventory[data.goldItem] += data.gold;
    expect(auditTrace(plan, trace, [0, 0]).findings).toEqual([]);
  });

  it('rejects an invalid RAM region or a party index outside the battle layout', () => {
    const plan = createRelayPlan(data, probe, 'victory-to-arena');
    expect(() => validatePlan({ ...plan, eventVariables: { ...probe, battleRpg: { ...probe.battleRpg,
      partyHp: 0x0203fff8 } } })).toThrow('invalid-event-variables');
    const stateChecks = plan.stateChecks.map(check =>
      check.id === 'mechanic-raises-defense' ? { ...check, index: 4 } : check);
    expect(() => validatePlan({ ...plan, stateChecks })).toThrow('invalid-state-checks');
  });
});
