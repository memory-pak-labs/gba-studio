import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Compute the ABI with the ARM compiler. The object is metadata and is never loaded into the GBA.
const sourceInclude = fileURLToPath(new URL('../../../../packages/GBAStudioEngine/engine/include', import.meta.url));

function armLayout(temporaryRoot, devkitarm, include, header, expressions) {
  const directory = fs.mkdtempSync(path.join(temporaryRoot, 'owned-oracle-'));
  try {
    const cpp = path.join(directory, 'offset.cpp'), object = path.join(directory, 'offset.o');
    const declarations = Object.entries(expressions).map(([name, value]) => 'char oracle_' + name + '[(' + value + ')+1];');
    fs.writeFileSync(cpp, '#include <cstddef>\n#include "gbs/' + header + '"\nextern "C" {' + declarations.join('\n') + '}');
    execFileSync(path.join(devkitarm, 'bin', 'arm-none-eabi-g++'), ['-std=c++17', '-mcpu=arm7tdmi', '-mthumb', '-I', include, '-c', cpp, '-o', object]);
    const symbols = execFileSync(path.join(devkitarm, 'bin', 'arm-none-eabi-nm'), ['-S', object], { encoding: 'utf8' });
    const offsets = new Map([...symbols.matchAll(/^[\da-f]+ ([\da-f]+) B oracle_(\w+)$/gm)]
      .map(([, size, name]) => [name, parseInt(size, 16) - 1]));
    return Object.fromEntries(Object.keys(expressions).map(name => {
      if (!offsets.has(name)) throw Error('ARM layout field is unavailable: ' + name);
      return [name, offsets.get(name)];
    }));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

export function armEventVariablesOffset(temporaryRoot, devkitarm = process.env.DEVKITARM ?? '/opt/devkitpro/devkitARM', include = sourceInclude) {
  return armLayout(temporaryRoot, devkitarm, include, 'event.hpp', {
    variables: 'offsetof(gbs::EventState, variables)'
  }).variables;
}

export function armPlatformerMotionLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'platformer.hpp', {
    size: 'sizeof(gbs::PlatformerActor)',
    onLadder: 'offsetof(gbs::PlatformerActor, on_ladder)',
    gliding: 'offsetof(gbs::PlatformerActor, gliding)'
  });
}

export function armIsometricGameplayLayout(temporaryRoot, devkitarm, include) {
  const actor = armLayout(temporaryRoot, devkitarm, include, 'isometric.hpp', {
    size: 'sizeof(gbs::IsoActor)',
    x: 'offsetof(gbs::IsoActor, tile) + offsetof(gbs::IsoCoord, x)',
    y: 'offsetof(gbs::IsoActor, tile) + offsetof(gbs::IsoCoord, y)',
    z: 'offsetof(gbs::IsoActor, tile) + offsetof(gbs::IsoCoord, z)'
  });
  return { actor, dialogue: armDialogueLayout(temporaryRoot, devkitarm, include) };
}

export function armDialogueLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'dialogue.hpp', {
    size: 'sizeof(gbs::DialogueState)',
    visible: 'offsetof(gbs::DialogueState, visible)',
    key: 'offsetof(gbs::DialogueState, key)',
    pageComplete: 'offsetof(gbs::DialogueState, page_complete)',
    choiceCount: 'offsetof(gbs::DialogueState, choice_count)',
    selectedChoice: 'offsetof(gbs::DialogueState, selected_choice)'
  });
}

export function armEventInventoryOffset(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'event.hpp', {
    inventory: 'offsetof(gbs::EventState, inventory)'
  }).inventory;
}

export function armShmupLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'shmup.hpp', {
    size: 'sizeof(gbs::ShmupRuntimeState)',
    score: 'offsetof(gbs::ShmupRuntimeState, score)',
    lives: 'offsetof(gbs::ShmupRuntimeState, lives)'
  });
}

export function armBattleRpgLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'battle_rpg.hpp', {
    size: 'sizeof(gbs::BattleRpgRuntimeState)',
    partyHp: 'offsetof(gbs::BattleRpgRuntimeState, party_hp)',
    partyDefending: 'offsetof(gbs::BattleRpgRuntimeState, party_defending)',
    selectedAlly: 'offsetof(gbs::BattleRpgRuntimeState, selected_ally)',
    pending: 'offsetof(gbs::BattleRpgRuntimeState, enemy_turn_pending)',
    outcome: 'offsetof(gbs::BattleRpgRuntimeState, outcome)'
  });
}

export function armLutaLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'luta.hpp', {
    size: 'sizeof(gbs::LutaRuntimeState)',
    guarding: 'offsetof(gbs::LutaRuntimeState, p1_guarding)',
    guardPower: 'offsetof(gbs::LutaRuntimeState, p1_guard_power)',
    hitstun: 'offsetof(gbs::LutaRuntimeState, p1_hitstun)'
  });
}

export function armRacingLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'racing.hpp', {
    size: 'sizeof(gbs::RacingRuntimeState)',
    x: 'offsetof(gbs::RacingRuntimeState, position_x256)',
    y: 'offsetof(gbs::RacingRuntimeState, position_y256)',
    speed: 'offsetof(gbs::RacingRuntimeState, speed_x256)',
    heading: 'offsetof(gbs::RacingRuntimeState, heading)',
    laps: 'offsetof(gbs::RacingRuntimeState, lap_count)',
    checkpoints: 'offsetof(gbs::RacingRuntimeState, checkpoint_count)',
    lastCheckpoint: 'offsetof(gbs::RacingRuntimeState, last_checkpoint)',
    boostCharges: 'offsetof(gbs::RacingRuntimeState, boost_charges)',
    boostFrames: 'offsetof(gbs::RacingRuntimeState, boost_frames)',
    result: 'offsetof(gbs::RacingRuntimeState, race_result)'
  });
}

export function armRaceResultLayout(temporaryRoot, devkitarm, include) {
  return armLayout(temporaryRoot, devkitarm, include, 'event.hpp', {
    result: 'offsetof(gbs::EventState, racing_result)',
    text: 'offsetof(gbs::EventState, text_variables)',
    stride: 'sizeof(((gbs::EventState*)nullptr)->text_variables[0])',
    slots: 'gbs::text_variable_count'
  });
}
