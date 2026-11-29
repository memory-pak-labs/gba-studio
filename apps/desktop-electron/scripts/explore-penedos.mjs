import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { plannedFrameCount, validatePlan } from './lib/gameplay-exploration.mjs';
import { armEventVariablesOffset, armPlatformerMotionLayout } from './lib/arm-event-layout.mjs';
import { createPenedosDamagePlans } from './lib/penedos-damage-plans.mjs';
import { createPenedosCombatPlans } from './lib/penedos-combat-plans.mjs';
import { createPenedosFullRoute } from './lib/penedos-full-route.mjs';

const sceneName = 'penedos_vento';
const tileSize = 8;
const explorer = fileURLToPath(new URL('./explore-gameplay.mjs', import.meta.url));
const hold = (strategy, frames) => ({ strategy, frames });

export function createPenedosPlans(contract, eventVariables, platformerMotion) {
  const dispatch = contract.runtime_dispatch;
  const currentRoom = dispatch?.initial_room;
  const platformer = contract.platformer_project;
  const room = platformer?.rooms?.[currentRoom];
  if (dispatch?.initial_runtime !== 'platformer' || dispatch.initial_scene !== sceneName
    || !Number.isSafeInteger(currentRoom) || currentRoom < 0
    || room?.name !== sceneName || platformer.jump_button !== 'A'
    || !Number.isSafeInteger(room.width_tiles) || room.width_tiles < 1
    || !Number.isSafeInteger(room.height_tiles) || room.height_tiles < 1) {
    throw new Error('Use a exportação de Penedos do Vento gerada por build-platformer-playtest.mjs, com salto em A.');
  }

  const common = {
    schema: 1,
    scene: sceneName,
    bootFrames: 240,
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
  return {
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
    ...createPenedosCombatPlans(common, platformer, room, eventVariables),
    'entry-to-warehouse': createPenedosFullRoute(common, contract, eventVariables, platformerMotion)
  };
}

async function createEventVariablesProbe(rom, elf, templateDir) {
  const devkitarm = process.env.DEVKITARM ?? join(process.env.DEVKITPRO ?? '/opt/devkitpro', 'devkitARM');
  const tool = name => join(devkitarm, 'bin', 'arm-none-eabi-' + name);
  const scratch = await mkdtemp(join(tmpdir(), 'gba-penedos-elf-'));
  try {
    const rawPath = join(scratch, 'linked.gba');
    execFileSync(tool('objcopy'), ['-O', 'binary', elf, rawPath]);
    const raw = await readFile(rawPath);
    // gbafix fills the cartridge header. The entry branch and payload must match the ELF.
    if (raw.length !== rom.length || !raw.subarray(0, 4).equals(rom.subarray(0, 4))
      || !raw.subarray(0xc0).equals(rom.subarray(0xc0))) throw Error('O ELF não corresponde à ROM de Penedos.');
    const symbols = execFileSync(tool('nm'), ['-S', '-C', elf], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const matches = [...symbols.matchAll(/^([\da-f]+) ([\da-f]+) [bBdD] .*::platformer_event_state$/gm)];
    const include = resolve(templateDir, '../../include');
    const offset = armEventVariablesOffset(scratch, devkitarm, include);
    if (matches.length !== 1 || offset + 64 * 4 > parseInt(matches[0][2], 16)) {
      throw Error('Layout ARM do estado de eventos de Penedos indisponível.');
    }
    const layout = armPlatformerMotionLayout(scratch, devkitarm, include);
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
  const { values, positionals } = parseArgs({ options: { case: { type: 'string' } }, allowPositionals: true });
  const [exportArg, outputArg] = positionals;
  if (positionals.length !== 2 || !exportArg || !outputArg) {
    throw new Error('Uso: npm run playtest:penedos -- DIRETORIO_EXPORTADO NOVO_DIRETORIO_DE_QA [--case ID]');
  }

  const exportDir = resolve(exportArg);
  const output = resolve(outputArg);
  const contract = JSON.parse(await readFile(join(exportDir, 'export_project.json'), 'utf8'));
  const target = contract.build?.target;
  if (typeof target !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(target)) throw new Error('Alvo da ROM inválido.');
  const romFile = target + '.gba';
  const builtRom = join(exportDir, 'build', romFile);
  const romInfo = await stat(builtRom);
  if (!romInfo.isFile() || romInfo.size > 32 * 1024 * 1024) throw new Error('Arquivo de ROM inválido.');
  if (typeof contract.template_dir !== 'string') throw Error('Diretório do Engine Pack de Penedos ausente no contrato.');
  const romBytes = await readFile(builtRom);
  const elf = join(exportDir, 'build', target + '.elf');
  const { eventVariables, platformerMotion } = await createEventVariablesProbe(romBytes, elf, contract.template_dir);
  const plans = selectPenedosCases(createPenedosPlans(contract, eventVariables, platformerMotion), values.case);
  await mkdir(output, { mode: 0o700 });
  const rom = join(output, romFile);
  await writeFile(rom, romBytes, { flag: 'wx', mode: 0o600 });

  const cases = [];
  for (const [id, plan] of Object.entries(plans)) {
    const planPath = join(output, id + '.plan.json');
    const caseOutput = join(output, id);
    await writeFile(planPath, JSON.stringify(plan, null, 2), { flag: 'wx', mode: 0o600 });
    const child = spawnSync(process.execPath, [explorer, '--rom', rom, '--plan', planPath, '--out', caseOutput], {
      encoding: 'utf8', timeout: 55_000
    });
    let result;
    try { result = JSON.parse(child.stdout); } catch { result = null; }
    const replayReady = result?.ok === true && result.reproduced === true;
    const status = replayReady && child.status === 0 ? 'passed'
      : replayReady && child.status === 1 ? 'failed' : 'inconclusive';
    cases.push({
      id,
      status,
      plannedFrames: plannedFrameCount(plan),
      frames: result?.frames ?? null,
      checks: [...(result?.movementChecks ?? []), ...(result?.stateChecks ?? [])],
      findings: result?.findings ?? [],
      reason: result?.code ?? (child.error?.code || (result ? null : 'explorer-no-result')),
      report: result?.ok ? join(id, 'report.json') : null,
      failure: result?.ok === false ? join(id, 'failure.json') : null,
      replay: replayReady ? id : null
    });
    console.log(id + ' · ' + status);
  }

  const outcome = cases.some(test => test.status === 'failed') ? 'failed'
    : cases.some(test => test.status === 'inconclusive') ? 'inconclusive' : 'passed';
  const summaryPath = join(output, 'summary.json');
  await writeFile(summaryPath, JSON.stringify({ schema: 1, scene: sceneName, rom: romFile, outcome, cases }, null, 2), {
    flag: 'wx', mode: 0o600
  });
  console.log(summaryPath);
  process.exitCode = { passed: 0, failed: 1, inconclusive: 2 }[outcome];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
