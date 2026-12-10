import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { validatePlan } from './lib/gameplay-exploration.mjs';
import { auditRaceDrive } from './lib/race-drive.mjs';
import { createRacePlan, raceContract } from './lib/race-plans.mjs';

const probe = { address: 0x02004000, romSha256: 'a'.repeat(64), racing: {
  x: 0x02004000, y: 0x02004004, speed: 0x02004008, laps: 0x0200400c, checkpoints: 0x02004010,
  heading: 0x02004014, lastCheckpoint: 0x02004015, boostCharges: 0x02004016, result: 0x02004017, boostFrames: 0x02004018,
  board: { result: 0x02005000, time: 0x02005020, best: 0x02005040, medal: 0x02005060, place: 0x02005080 }
} };
let data;
beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = raceContract(buildEngineExportProjectContract(JSON.parse(source)));
}, 30_000);

describe('piloto de jogabilidade da Corrida Final', () => {
  it('links Arena preparation and both Farol runs to the results screen', () => {
    const prep = createRacePlan(data, probe, 'preparation-to-grid');
    expect(prep.destination).toMatchObject({ runtimeKind: 7, currentRoom: data.race, objective: { variable: data.boost, equals: 1 } });
    for (const [id, uses] of [['race-with-boost', 4], ['race-without-boost', 0]]) {
      const plan = createRacePlan(data, probe, id);
      expect(plan.raceDrive).toMatchObject({ laps: 3, gatesPerLap: 4, boostUses: uses });
      expect(plan.destination).toMatchObject({ runtimeKind: 3, currentRoom: data.results });
      expect(() => validatePlan({ ...plan, sequence: prep.sequence })).toThrow('invalid-plan');
    }
  });

  it('audits ordered checkpoints, an empty L attempt, charge cap, speed and victory', () => {
    const drive = { ...createRacePlan(data, probe, 'race-with-boost').raceDrive, laps: 1, boostUses: 1 };
    const trace = [
      { checkpoints: 0, laps: 0, boostCharges: 1, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 0, laps: 0, boostCharges: 0, boostFrames: 44, result: 0, speed: 1536 },
      { checkpoints: 0, laps: 0, boostCharges: 0, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 0, laps: 0, boostCharges: 0, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 1, lastCheckpoint: 1, laps: 0, boostCharges: 1, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 2, lastCheckpoint: 2, laps: 0, boostCharges: 2, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 3, lastCheckpoint: 3, laps: 0, boostCharges: 3, boostFrames: 0, result: 0, speed: 1024 },
      { checkpoints: 4, lastCheckpoint: 0, laps: 1, boostCharges: 3, boostFrames: 0, result: 1, speed: 1024 }
    ].map(racing => ({ racing }));
    trace.push({ racingResults: { result: 1, time: '00:18.00', best: '00:18.00', place: '1/3', medal: 'OURO' } });
    const inputs = [513, 1, 513, 1, 1, 1, 1, 0];
    const failures = () => auditRaceDrive(drive, trace, inputs).filter(check => check.status !== 'passed').map(check => check.id);
    expect(failures()).toEqual([]);
    trace[5].racing.lastCheckpoint = 0;
    trace[7].racing.boostCharges = 4;
    trace[8].racingResults.place = '2/3';
    expect(failures()).toEqual(['ordered-checkpoints', 'boost-charge-accounting', 'result-board']);
  });
});
