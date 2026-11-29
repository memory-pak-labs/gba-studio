import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { copyModuleSavedata } from '../../static/WebPlayer/player/mgba-direct-player.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export async function gameplayIdentity(rom, wasm) {
  const coreSource = await readFile(new URL('../../static/WebPlayer/player/mgba-core.mjs', import.meta.url));
  return { romSha256: sha256(rom), wasmSha256: sha256(wasm), coreSourceSha256: sha256(coreSource) };
}

export function snapshotMGBA(core) {
  const size = core._gba_state_size();
  const pointer = core._malloc(size);
  try {
    if (core._gba_save_state(pointer, size) !== 1) throw Error('snapshot');
    return {
      state: Buffer.from(core.HEAPU8.slice(pointer, pointer + size)),
      savedata: Buffer.from(copyModuleSavedata(core))
    };
  } finally {
    core._free(pointer);
  }
}

export function snapshotHashes(initial) {
  return { initialStateSha256: sha256(initial.state), initialSaveSha256: sha256(initial.savedata) };
}

export async function writeGameplaySnapshot(directory, initial) {
  const options = { flag: 'wx', mode: 0o600 };
  await writeFile(join(directory, 'initial.state'), initial.state, options);
  await writeFile(join(directory, 'initial.save'), initial.savedata, options);
}

export async function writeGameplayArrival(directory, initial, identity, telemetry) {
  await mkdir(directory, { mode: 0o700 });
  await writeGameplaySnapshot(directory, initial);
  const { runtimeKind, currentRoom, player } = telemetry;
  await writeFile(join(directory, 'initial.json'), JSON.stringify({
    schema: 1, identity, ...snapshotHashes(initial), scope: { runtimeKind, currentRoom }, player
  }, null, 2), { flag: 'wx', mode: 0o600 });
}

export async function readGameplaySnapshot(directory, manifest, identity, source) {
  if (manifest?.schema !== 1 || Object.entries(identity).some(([key, value]) => manifest.identity?.[key] !== value)) {
    throw Error(source + '-identity');
  }
  const initial = {
    state: await readFile(join(directory, 'initial.state')),
    savedata: await readFile(join(directory, 'initial.save'))
  };
  if (Object.entries(snapshotHashes(initial)).some(([key, value]) => manifest[key] !== value)) {
    throw Error(source + '-initial-hash');
  }
  return initial;
}
