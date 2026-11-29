import { validatePlan } from './gameplay-exploration.mjs';

export const stormScene = 'tempestade';
export const stormCases = ['entry-to-boss-wave', 'boss-contact', 'boss-to-relay'];
export const stormPrerequisites = { 'boss-contact': 'entry-to-boss-wave', 'boss-to-relay': 'entry-to-boss-wave' };

export function stormContract(contract) {
  const shmup = contract.shmup_project;
  const opening = shmup?.waves?.findIndex(wave => wave.name === 'tempestade_inicial');
  const boss = shmup?.waves?.findIndex(wave => wave.name === 'tempestade_farol');
  const firstWave = shmup?.waves?.[opening];
  const clear = shmup?.waves?.[boss]?.on_clear;
  const relay = contract.battle_rpg_project?.encounters?.findIndex(encounter => encounter.name === 'guardiao_rele');
  const shield = clear?.find(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const rewardDialogue = clear?.find(step => step.op === 'show_dialogue')?.dialogue;
  const drones = firstWave?.enemies;
  const bossEnemies = shmup?.waves?.[boss]?.enemies;
  const scores = [shmup?.initial_score, drones?.[0]?.score, drones?.[1]?.score, bossEnemies?.[0]?.score];
  if (!(opening >= 0 && boss >= 0 && relay >= 0) || firstWave.next_wave !== boss
    || drones?.length !== 2 || bossEnemies?.length !== 1 || !shmup.score_enabled
    || !scores.every(score => Number.isSafeInteger(score) && score >= 0) || !scores.slice(1).every(Boolean)
    || !Number.isSafeInteger(shield) || shield < 0 || shield > 15 || shmup.initial_lives !== 3
    || shmup.dialogue_lines?.[rewardDialogue]?.key !== 'tide_module_shield'
    || !clear.some(step => step.op === 'warp_runtime' && step.runtime === 'battle_rpg' && step.room === relay)) {
    throw Error('O contrato exportado da Tempestade não corresponde ao percurso do piloto.');
  }
  const [initialScore, patrolPoints, cargoPoints, bossPoints] = scores;
  const dronesScore = initialScore + patrolPoints + cargoPoints;
  return { opening, boss, relay, shield, patrolScore: initialScore + patrolPoints, dronesScore,
    victoryScore: dronesScore + bossPoints };
}

export function createStormPlan(data, eventVariables, id) {
  if (!stormCases.includes(id)) throw Error('Cenário da Tempestade desconhecido: ' + id);
  const openingWave = id === 'entry-to-boss-wave';
  const scope = { runtimeKind: 4, currentRoom: openingWave ? data.opening : data.boss };
  const plan = { schema: 1, scene: stormScene, bootFrames: 0, scope, eventVariables, sequence: [], stateChecks: [] };
  function hold(strategy, frames) {
    plan.sequence.push({ strategy, frames });
  }
  function expect(id, source, value, fromFrame, toFrame, sample = 'end', index) {
    plan.stateChecks.push({ id, source, fromFrame, toFrame, sample, min: value, max: value,
      ...(index !== undefined && { index }) });
  }

  if (openingWave) {
    hold('idle', 4); hold('up', 14); hold('a', 90); hold('down', 22); hold('a', 115);
    expect('starts-with-three-lives', 'shmupLives', 3, 0, 4, 'all');
    expect('patrol-drone-destroyed', 'shmupScore', data.patrolScore, 45, 108, 'any');
    expect('cargo-drone-destroyed', 'shmupScore', data.dronesScore, 145, 165, 'any');
    expect('opening-wave-does-not-award-shield', 'variable', 0, 0, 165, 'all', data.shield);
    plan.destination = { runtimeKind: 4, currentRoom: data.boss, afterFrame: 165,
      objective: { variable: data.shield, equals: 0 } };
  } else if (id === 'boss-contact') {
    // Approach below the boss's projectiles to isolate collision damage.
    hold('up', 17);
    hold('right', 63);
    hold('left', 63);
    hold('idle', 57);
    expect('lives-before-contact', 'shmupLives', 3, 55, 65, 'end');
    expect('contact-removes-one-life', 'shmupLives', 2, 65, 80, 'end');
    expect('boss-survives-contact', 'firstActorVisible', 1, 0, 200, 'all');
    expect('contact-does-not-score', 'shmupScore', data.dronesScore, 0, 200, 'all');
    expect('contact-does-not-award-shield', 'variable', 0, 0, 200, 'all', data.shield);
    plan.stayInScope = true;
  } else {
    hold('up', 31); hold('a', 100); hold('idle', 30); hold('a', 4); hold('idle', 90); hold('a', 4); hold('idle', 120);
    expect('boss-starts-visible', 'firstActorVisible', 1, 0, 31, 'all');
    expect('shield-unavailable-during-combat', 'variable', 0, 0, 128, 'all', data.shield);
    expect('boss-defeated-by-shots', 'shmupScore', data.victoryScore, 70, 128, 'end');
    expect('boss-disappears-after-defeat', 'firstActorVisible', 0, 100, 128, 'end');
    expect('shield-awarded', 'variable', 1, 158, 180, 'end', data.shield);
    plan.stateChecks.push({ id: 'shield-dialogue', source: 'dialogueKey', equals: 'tide_module_shield',
      fromFrame: 150, toFrame: 180, sample: 'any' });
    plan.destination = { runtimeKind: 11, currentRoom: data.relay, afterFrame: 180,
      objective: { variable: data.shield, equals: 1 } };
  }
  return validatePlan(plan);
}
