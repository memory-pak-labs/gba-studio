import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { validatePlan } from './lib/gameplay-exploration.mjs';
import { armEventVariablesOffset, armPlatformerMotionLayout } from './lib/arm-event-layout.mjs';
import { createPenedosDamagePlans } from './lib/penedos-damage-plans.mjs';
import { createPenedosCombatPlans } from './lib/penedos-combat-plans.mjs';
import { gameplayDevkitArm, verifyGameplayElf } from './lib/gameplay-elf.mjs';
import { readGameplayExport, runGameplayPilot } from './lib/gameplay-pilot.mjs';
import { createPenedosFullRoute } from './lib/penedos-full-route.mjs';

const sceneName = 'penedos_vento';
const tileSize = 8;
const hold = (strategy, frames) => ({ strategy, frames });

export function createPenedosPlans(contract, eventVariables, platformerMotion, initial) {
  const dispatch = contract.runtime_dispatch;
  const currentRoom = initial?.currentRoom ?? dispatch?.initial_room;
  const platformer = contract.platformer_project;
  const room = platformer?.rooms?.[currentRoom];
  const enteredPenedos = initial ? initial.runtimeKind === 1
    : dispatch?.initial_runtime === 'platformer' && dispatch.initial_scene === sceneName;
  if (!enteredPenedos
    || !Number.isSafeInteger(currentRoom) || currentRoom < 0
    || room?.name !== sceneName || platformer.jump_button !== 'A'
    || !Number.isSafeInteger(room.width_tiles) || room.width_tiles < 1
    || !Number.isSafeInteger(room.height_tiles) || room.height_tiles < 1) {
    throw new Error('Use a exportação de Penedos do Vento gerada por build-platformer-playtest.mjs, com salto em A.');
  }

  const common = {
    schema: 1,
    scene: sceneName,
    bootFrames: initial ? 0 : 240,
    scope: { currentRoom, runtimeKind: 1 },
    bounds: { minX: 0, maxX: room.width_tiles * tileSize - 1, minY: 0, maxY: room.height_tiles * tileSize - 1 }
  };
  const takeoff = (fromFrame, toFrame, maxDelta = -6) => ({
    id: 'takeoff', axis: 'y', fromFrame, toFrame, sample: 'any', maxDelta
  });
  const land = (toFrame, heightDelta = 0) => ({
    id: 'land-on-bridge', axis: 'y', fromFrame: 0, toFrame, sample: 'end',
    minDelta: heightDelta - 2, maxDelta: heightDelta + 2
  });
  const moveRight = (fromFrame, toFrame, minDelta) => ({
    id: 'move-right', axis: 'x', fromFrame, toFrame, sample: 'end', minDelta
  });
  const moveLeft = (fromFrame, toFrame, maxDelta) => ({
    id: 'move-left', axis: 'x', fromFrame, toFrame, sample: 'end', maxDelta
  });
  const plans = {
    'walk-reverse-stop': validatePlan({
      ...common,
      sequence: [hold('right', 22), hold('left', 22), hold('idle', 40)],
      movementChecks: [
        moveRight(0, 22, 12), moveLeft(22, 44, -12),
        { id: 'stay-stopped', axis: 'x', fromFrame: 60, toFrame: 84, sample: 'all', minDelta: -1, maxDelta: 1 }
      ]
    }),
    'jump-short': validatePlan({
      ...common,
      sequence: [hold('a', 3), hold('idle', 91)],
      movementChecks: [
        takeoff(0, 18, -4),
        { id: 'short-jump-height', axis: 'y', fromFrame: 0, toFrame: 24, sample: 'all', minDelta: -14 },
        land(94)
      ]
    }),
    'jump-held': validatePlan({
      ...common,
      sequence: [hold('a', 18), hold('idle', 76)],
      movementChecks: [takeoff(0, 24, -20), land(94)]
    }),
    'jump-early': validatePlan({
      ...common,
      sequence: [hold('right', 4), hold('right_a', 5), hold('right', 18), hold('idle', 90)],
      // The early release lands before the end of the one-tile-lower bridge section.
      movementChecks: [takeoff(4, 22), moveRight(4, 27, 12), land(117, tileSize)]
    }),
    'jump-late': validatePlan({
      ...common,
      sequence: [hold('right', 20), hold('right_a', 8), hold('idle', 90)],
      movementChecks: [moveRight(0, 20, 12), takeoff(20, 38), land(118)]
    }),
    'jump-air-reverse': validatePlan({
      ...common,
      sequence: [hold('right_a', 12), hold('left', 16), hold('idle', 86)],
      movementChecks: [takeoff(0, 12), moveRight(0, 12, 6), moveLeft(12, 28, -6), land(114)]
    }),
    ...createPenedosDamagePlans(common, platformer, room, eventVariables),
    ...createPenedosCombatPlans(common, platformer, room, eventVariables, Boolean(initial)),
    'entry-to-warehouse': createPenedosFullRoute(common, contract, eventVariables, platformerMotion)
  };
  if (!initial) return plans;
  return Object.fromEntries(Object.entries(plans).map(([id, plan]) => [id, campaignApproach(id, plan)]));
}

function campaignApproach(id, plan) {
  // The map entry starts one tile left of the direct-development spawn.
  // Walk onto the bridge and align the moving patrol for each tested interaction.
  const laterPatrol = ['jump-late', 'damage-return-to-checkpoint', 'enemy-contact', 'dash-ends-in-contact'].includes(id);
  const [wait, walk] = laterPatrol ? [168, 5] : [156, 4];
  const prefix = [hold('idle', 120), hold('idle', wait - 120), hold('right', walk), hold('idle', 23)];
  const elapsed = wait + walk + 23;
  const shift = checks => checks?.map(check => ({
    ...check, fromFrame: check.fromFrame + elapsed, toFrame: check.toFrame + elapsed
  }));
  return validatePlan({ ...plan, sequence: [...prefix, ...plan.sequence],
    ...(plan.stateChecks && { stateChecks: shift(plan.stateChecks) }),
    ...(plan.movementChecks && { movementChecks: shift(plan.movementChecks) }),
    ...(plan.destination && { destination: { ...plan.destination, afterFrame: plan.destination.afterFrame + elapsed } }) });
}

async function createEventVariablesProbe(rom, elf, templateDir) {
  const nm = join(gameplayDevkitArm, 'bin', 'arm-none-eabi-nm');
  const scratch = await mkdtemp(join(tmpdir(), 'gba-penedos-elf-'));
  try {
    await verifyGameplayElf(rom, elf, scratch);
    const symbols = execFileSync(nm, ['-S', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const matches = [...symbols.matchAll(/^([\da-f]+) ([\da-f]+) [bBdD] .*::platformer_event_state$/gm)];
    const include = resolve(templateDir, '../../include');
    const offset = armEventVariablesOffset(scratch, gameplayDevkitArm, include);
    if (matches.length !== 1 || offset + 64 * 4 > parseInt(matches[0][2], 16)) {
      throw Error('Layout ARM do estado de eventos de Penedos indisponível.');
    }
    const layout = armPlatformerMotionLayout(scratch, gameplayDevkitArm, include);
    const players = [...symbols.matchAll(/^([\da-f]+) ([\da-f]+) [bBdD] .*::player$/gm)]
      .filter(([, , size]) => parseInt(size, 16) === layout.size);
    if (players.length !== 1) throw Error('Layout ARM do jogador de Penedos indisponível.');
    const player = parseInt(players[0][1], 16);
    return {
      eventVariables: { address: parseInt(matches[0][1], 16) + offset, romSha256: createHash('sha256').update(rom).digest('hex') },
      platformerMotion: { onLadder: player + layout.onLadder, gliding: player + layout.gliding }
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function selectPenedosCases(plans, caseId) {
  if (caseId === undefined) return plans;
  if (!Object.hasOwn(plans, caseId)) throw Error('Cenário de Penedos desconhecido. Opções: ' + Object.keys(plans).join(', '));
  return { [caseId]: plans[caseId] };
}

async function main() {
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' }, initial: { type: 'string' }, compact: { type: 'boolean' } }, allowPositionals: true });
  const [exportArg, outputArg] = positionals;
  if (positionals.length !== 2 || !exportArg || !outputArg) {
    throw new Error('Uso: npm run playtest:penedos -- DIRETORIO_EXPORTADO NOVO_DIRETORIO_DE_QA [--case ID] [--initial CHEGADA] [--compact]');
  }

  const { contract, romFile, romBytes, builtRom, elf } = await readGameplayExport(resolve(exportArg));
  if (typeof contract.template_dir !== 'string') throw Error('Diretório do Engine Pack de Penedos ausente no contrato.');
  const { eventVariables, platformerMotion } = await createEventVariablesProbe(romBytes, elf, contract.template_dir);
  const initialDirectory = values.initial === undefined ? undefined : resolve(values.initial);
  const initial = initialDirectory ? JSON.parse(await readFile(join(initialDirectory, 'initial.json'), 'utf8')) : undefined;
  if (initial && (!initial.scope || initial.identity?.romSha256 !== eventVariables.romSha256)) {
    throw Error('Use a chegada a Penedos e a ROM da mesma exportação.');
  }
  const plans = selectPenedosCases(createPenedosPlans(contract, eventVariables, platformerMotion, initial?.scope), values.case);
  await runGameplayPilot({ scene: sceneName, output: resolve(outputArg), romFile, romBytes, plans, initialDirectory,
    romSource: values.compact ? builtRom : undefined, compact: values.compact });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
