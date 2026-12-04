import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import createMGBA from '../../static/WebPlayer/player/mgba-core.mjs';
import { copyModuleSavedata, inspectSavedataBytes, readRuntimeTelemetry,
  restoreModuleSavedata } from '../../static/WebPlayer/player/mgba-direct-player.mjs';
import { gameplayIdentity, sha256 } from './gameplay-mgba-snapshot.mjs';

// Offsets of the GBSM wrapper and UniversalSaveData v4 in save.hpp.
export function campaignCheckpoint(battery, indexes) {
  if (!indexes.every(index => Number.isInteger(index) && index >= 0 && index < 64)) return null;
  const { slot, slotSignatureOffset, recordMagicOffset, hasUniversalSlotRecord } = inspectSavedataBytes(battery);
  const base = recordMagicOffset + 40;
  if (slotSignatureOffset !== 0 || slot?.status !== 'ok' || !hasUniversalSlotRecord
    || slot.payloadSize < 40 + 28 + 64 * 4 || battery.readUInt16LE(base + 4) !== 4) return null;
  return { runtimeKind: battery[base + 6], room: battery.readInt32LE(base + 8), sequence: slot.sequence,
    variables: indexes.map(index => battery.readInt32LE(base + 28 + index * 4)) };
}

export function epilogueLoadInputs(languageSelector) {
  const boot = languageSelector === undefined ? [] : [[0, 1500, 'language'], [1, 4]];
  return [
    ...boot, [0, 1500, 'title'], [8, 4], [0, 90], [16, 4], [0, 20, 'options'],
    [1, 4], [0, 100, 'slots'], [1, 4], [0, 180, 'restored'], [128, 8], [0, 12, 'moved']
  ];
}

export function auditEpilogueSave(replay, observed) {
  const { expected, initialSaveSha256 } = replay;
  const { checkpoint, language, title, options, slots, restored, moved } = observed;
  const passedLanguageMenu = expected.languageSelector === undefined
    || (language?.runtimeKind === 3 && language.room === expected.languageSelector);
  const checks = {
    'completed-slot': checkpoint?.runtimeKind === 0 && checkpoint.room === expected.room
      && isDeepStrictEqual(checkpoint.variables, [1, 3, expected.councilChoice]),
    'opened-real-load-menu': passedLanguageMenu && title?.runtimeKind === 3 && title.room === expected.title
      && options?.runtimeKind === 3 && options.room === expected.options
      && slots?.runtimeKind === 3 && slots.room === expected.slots,
    'resumed-completed-campaign': [restored, moved].every(state => state?.runtimeKind === 0
      && state.room === expected.room && state.finished === 1 && state.phase === 3
      && state.councilChoice === expected.councilChoice && state.dialogueVisible === 0),
    'player-control-restored': Number.isFinite(restored?.y) && moved?.y > restored.y,
    'battery-preserved': (expected.languageSelector === undefined || language?.saveSha256 === initialSaveSha256)
      && title?.saveSha256 === initialSaveSha256
      && restored?.saveSha256 === initialSaveSha256 && moved?.saveSha256 === initialSaveSha256
  };
  return Object.entries(checks).map(([id, passed]) => ({ id, status: passed ? 'passed' : 'failed' }));
}

export async function epilogueSaveCore(rom) {
  const wasm = await readFile(new URL('../../static/WebPlayer/player/mgba-core.wasm', import.meta.url));
  const compiled = new WebAssembly.Module(wasm);
  const identity = await gameplayIdentity(rom, wasm);
  return { identity, async run(replay, battery) {
    if (replay.schema !== 1 || !isDeepStrictEqual(replay.identity, identity)
      || replay.initialSaveSha256 !== sha256(battery) || !isDeepStrictEqual(replay.inputs, epilogueLoadInputs(replay.expected?.languageSelector))) {
      throw Error('Use o save, a ROM e o núcleo mGBA correspondentes ao replay do epílogo.');
    }
    const core = await createMGBA({
      print() {}, printErr() {},
      instantiateWasm(imports, done) {
        const instance = new WebAssembly.Instance(compiled, imports);
        done(instance);
        return instance.exports;
      }
    });
    try {
      if (core._gba_init() !== 1) throw Error('Falha ao iniciar mGBA.');
      const pointer = core._malloc(rom.length);
      try {
        core.HEAPU8.set(rom, pointer);
        if (core._gba_load_rom(pointer, rom.length) !== 1) throw Error('Falha ao carregar ROM no mGBA.');
      } finally {
        core._free(pointer);
      }
      if (!restoreModuleSavedata(core, battery)) throw Error('Falha ao importar a bateria no mGBA.');
      const { campaignFinished, phase, councilPath, probe } = replay;
      const observed = { checkpoint: campaignCheckpoint(battery, [campaignFinished, phase, councilPath]) };
      const readWord = address => core._gba_audio_register(address) | core._gba_audio_register(address + 2) << 16;
      for (const [mask, frames, label] of replay.inputs) {
        core._gba_set_keys(mask);
        for (let i = 0; i < frames; i++) core._gba_run_frame();
        if (!label) continue;
        const state = readRuntimeTelemetry(core);
        if (!state) { observed[label] = null; continue; }
        const byte = probe.dialogueVisible;
        const variable = index => readWord(probe.address + index * 4);
        observed[label] = { runtimeKind: state.runtimeKind, room: state.currentRoom, y: state.player.y,
          finished: state.variables[campaignFinished], saveSha256: sha256(copyModuleSavedata(core)),
          ...(state.runtimeKind === 0 && { phase: variable(phase), councilChoice: variable(councilPath),
            dialogueVisible: (core._gba_audio_register(byte & ~1) >>> ((byte & 1) * 8)) & 255 }) };
      }
      return observed;
    } finally {
      core._gba_destroy();
    }
  } };
}
