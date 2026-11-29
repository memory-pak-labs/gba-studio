import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyModuleSavedata, readRuntimeTelemetry, restoreModuleSavedata } from '../../static/WebPlayer/player/mgba-direct-player.mjs';
import { sha256 } from './gameplay-mgba-snapshot.mjs';

export function bootNativeRom(core, rom, battery) {
  assert.equal(core._gba_init(), 1);
  const pointer = core._malloc(rom.length);
  try {
    core.HEAPU8.set(rom, pointer);
    assert.equal(core._gba_load_rom(pointer, rom.length), 1);
  } finally {
    core._free(pointer);
  }
  if (battery) assert.equal(restoreModuleSavedata(core, battery), true);
}

export function nativeEndpoint(core) {
  const telemetry = readRuntimeTelemetry(core);
  return {
    scope: telemetry && { runtimeKind: telemetry.runtimeKind, currentRoom: telemetry.currentRoom },
    telemetrySha256: sha256(JSON.stringify(telemetry)),
    batterySha256: sha256(copyModuleSavedata(core))
  };
}

export function nativeCampaignRecorder(directory) {
  const segments = [];
  const batteries = new Set();
  return {
    boot(battery, checkpoint) {
      const batterySha256 = battery ? sha256(battery) : null;
      if (battery && !batteries.has(batterySha256)) {
        const saves = join(directory, 'batteries');
        mkdirSync(saves, { recursive: true, mode: 0o700 });
        writeFileSync(join(saves, batterySha256 + '.save'), battery, { flag: 'wx', mode: 0o600 });
        batteries.add(batterySha256);
      }
      segments.push({ checkpoint, batterySha256, inputs: [] });
    },
    step(keys, frames) {
      if (frames === 0) return;
      const { inputs } = segments.at(-1);
      if (inputs.at(-1)?.[0] === keys) inputs.at(-1)[1] += frames;
      else inputs.push([keys, frames]);
    },
    archive({ identity, endpoint, passed, failure }) {
      writeFileSync(join(directory, 'replay.json'), JSON.stringify({
        schema: 1, compact: true, identity, segments, endpoint, passed, failure
      }) + '\n', { flag: 'wx', mode: 0o600 });
    }
  };
}

export function replayNativeCampaign(core, rom, directory, replay, identity) {
  const { segments } = replay;
  assert.equal(replay.schema, 1);
  assert.deepEqual(replay.identity, identity, 'ROM and mGBA must match the archived run');
  assert.ok(Array.isArray(segments) && segments.length > 0 && segments.length <= 64);
  assert.equal(segments[0].batterySha256, null, 'a campaign begins with empty battery');
  let total = 0;
  try {
    for (const [index, { batterySha256, inputs }] of segments.entries()) {
      if (index > 0) core._gba_destroy();
      assert.ok(batterySha256 === null || /^[a-f0-9]{64}$/.test(batterySha256));
      const battery = batterySha256 === null ? null : readFileSync(join(directory, 'batteries', batterySha256 + '.save'));
      if (battery) assert.equal(sha256(battery), batterySha256);
      bootNativeRom(core, rom, battery);
      assert.ok(Array.isArray(inputs));
      for (const [keys, frames] of inputs) {
        assert.ok(Number.isSafeInteger(keys) && keys >= 0 && keys <= 1023);
        assert.ok(Number.isSafeInteger(frames) && frames > 0 && total + frames <= 500_000);
        core._gba_set_keys(keys);
        for (let frame = 0; frame < frames; frame++) core._gba_run_frame();
        total += frames;
      }
    }
    const endpoint = nativeEndpoint(core);
    assert.deepEqual(endpoint, replay.endpoint, 'mGBA terminal telemetry and SRAM must reproduce');
    return { reproduced: true, passed: replay.passed, frames: total, endpoint, failure: replay.failure };
  } finally {
    core._gba_destroy();
  }
}
