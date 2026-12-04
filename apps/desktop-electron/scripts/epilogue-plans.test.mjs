import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildEngineExportProjectContract } from '../src/main/exportEngineProject.js';
import { createEpiloguePlans, epilogueContract, epiloguePrerequisites } from './lib/epilogue-plans.mjs';
import { auditEpilogueSave, campaignCheckpoint, epilogueLoadInputs } from './lib/epilogue-save.mjs';
import { validatePlan } from './lib/gameplay-exploration.mjs';

const romSha256 = 'a'.repeat(64);
const probes = {
  menu: { romSha256, address: 0x02001000,
    menu: { dialogueKey: 0x02002000, dialogueVisible: 0x02002004, pageComplete: 0x02002005 } },
  topdown: { romSha256, address: 0x02003000, dialogueVisible: 0x02004000 }
};
let data;

beforeAll(() => {
  const source = readFileSync(new URL('../default-assets/templates/exemplo-gba/exemplo-gba.gba-project', import.meta.url), 'utf8');
  data = epilogueContract(buildEngineExportProjectContract(JSON.parse(source)));
}, 30_000);

describe('piloto de jogabilidade do epílogo', () => {
  it.each([[1, 'showcase_epilogue_community'], [2, 'showcase_epilogue_exploration']])(
    'matches Council choice %i, then checks the shared ending and return to title', (choice, councilLine) => {
      const plans = createEpiloguePlans(data, probes, choice);
      const results = plans['results-to-port'];
      expect(results.stateChecks.filter(check => check.source === 'dialogueKey').map(check => check.equals))
        .toEqual([councilLine, 'epilogo']);
      expect(results.destination).toMatchObject({ runtimeKind: 0, currentRoom: data.port,
        objective: { variable: data.campaignFinished, equals: 1 } });
      for (const [id, prerequisite] of Object.entries(epiloguePrerequisites)) {
        const { runtimeKind, currentRoom } = plans[prerequisite].destination;
        expect(plans[id].scope).toEqual({ runtimeKind, currentRoom });
      }
      for (const id of ['lighthouse-to-title', 'skip-port-to-title']) {
        expect(plans[id].destination).toMatchObject({ runtimeKind: 3, currentRoom: data.title,
          objective: { variable: data.campaignFinished, equals: 1 } });
      }
      expect(plans['skip-port-to-title'].sequence.some(step => step.strategy === 'b')).toBe(true);
    }
  );

  it('requires a matching menu dialogue layout and a Council choice from the arrival save', () => {
    expect(() => createEpiloguePlans(data, probes, 0)).toThrow(/escolha do Conselho/);
    const results = createEpiloguePlans(data, probes, 1)['results-to-port'];
    expect(() => validatePlan({ ...results, eventVariables: probes.topdown })).toThrow(/invalid-state-checks/);
    expect(() => validatePlan({ ...results, eventVariables: {
      ...probes.menu, menu: { ...probes.menu.menu, pageComplete: 1 }
    } })).toThrow(/invalid-event-variables/);
  });

  it('confirms the boot language before testing the final checkpoint', () => {
    expect(data.languageSelector).toBeGreaterThanOrEqual(0);
    const fromLogo = epilogueLoadInputs(data.languageSelector);
    expect(fromLogo.slice(0, 3)).toEqual([[0, 1500, 'language'], [1, 4], [0, 1500, 'title']]);
    expect(fromLogo.slice(2)).toEqual(epilogueLoadInputs(undefined));
  });

  it('flags a resumed tour, a rewritable battery, and a character left without control', () => {
    const replay = { initialSaveSha256: 'battery',
      expected: { room: data.lighthouse, title: data.title, options: data.options, slots: data.slots, councilChoice: 2 } };
    const restored = { runtimeKind: 0, room: data.lighthouse, finished: 1, phase: 3, councilChoice: 2,
      dialogueVisible: 0, saveSha256: 'battery', y: 216 };
    const observed = { checkpoint: { runtimeKind: 0, room: data.lighthouse, variables: [1, 3, 2] },
      title: { runtimeKind: 3, room: data.title, saveSha256: 'battery' },
      options: { runtimeKind: 3, room: data.options }, slots: { runtimeKind: 3, room: data.slots },
      restored, moved: { ...restored, y: 224 } };
    const failures = state => auditEpilogueSave(replay, state).filter(check => check.status === 'failed').map(check => check.id);
    expect(failures(observed)).toEqual([]);
    const languageReplay = { ...replay, expected: { ...replay.expected, languageSelector: data.languageSelector } };
    const language = { runtimeKind: 3, room: data.languageSelector, saveSha256: 'battery' };
    expect(auditEpilogueSave(languageReplay, { ...observed, language }).every(check => check.status === 'passed')).toBe(true);
    expect(auditEpilogueSave(languageReplay, observed).filter(check => check.status === 'failed').map(check => check.id))
      .toEqual(['opened-real-load-menu', 'battery-preserved']);
    expect(failures({ ...observed, restored: { ...restored, phase: 2 },
      moved: { ...restored, saveSha256: 'rewritten' } }))
      .toEqual(['resumed-completed-campaign', 'player-control-restored', 'battery-preserved']);
    expect(campaignCheckpoint(Buffer.alloc(32768), [data.campaignFinished])).toBeNull();
    expect(failures({ ...observed, checkpoint: null })).toEqual(['completed-slot']);
  });
});
