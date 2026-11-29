import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nativeCampaignRecorder, replayNativeCampaign } from './lib/native-campaign-replay.mjs';
import { sha256 } from './lib/gameplay-mgba-snapshot.mjs';

describe('compact campaign journal', () => {
  it('preserves restart boundaries and writes each battery snapshot only once', () => {
    const output = mkdtempSync(join(tmpdir(), 'gba-compact-test-'));
    try {
      const recorder = nativeCampaignRecorder(output);
      const battery = Buffer.from([4, 0, 1]);
      const identity = { romSha256: 'rom' };
      const failure = { error: 'checkpoint did not resume', frame: 7 };
      recorder.boot(null, 'new-game');
      recorder.step(0, 3);
      recorder.step(1, 0);
      recorder.step(0, 2);
      recorder.boot(battery, 'checkpoint-a');
      recorder.step(0, 1);
      recorder.boot(battery, 'checkpoint-b');
      recorder.step(1, 1);
      recorder.archive({ identity, endpoint: { scope: null }, passed: false, failure });
      const replay = JSON.parse(readFileSync(join(output, 'replay.json'), 'utf8'));
      const hash = sha256(battery);
      expect(replay.segments).toEqual([
        { checkpoint: 'new-game', batterySha256: null, inputs: [[0, 5]] },
        { checkpoint: 'checkpoint-a', batterySha256: hash, inputs: [[0, 1]] },
        { checkpoint: 'checkpoint-b', batterySha256: hash, inputs: [[1, 1]] }
      ]);
      expect(replay).toMatchObject({ compact: true, passed: false, failure });
      expect(readdirSync(join(output, 'batteries'))).toEqual([hash + '.save']);
      expect(readFileSync(join(output, 'batteries', hash + '.save'))).toEqual(battery);
      expect(() => replayNativeCampaign(null, null, output, replay, { romSha256: 'different' })).toThrow(/must match/);
    } finally {
      rmSync(output, { recursive: true });
    }
  });
});
