import { validatePlan } from './gameplay-exploration.mjs';
import { relayContract } from './relay-plans.mjs';

export const arenaScene = 'arena_arrancada';
export const arenaCases = ['guard-and-counter', 'two-rounds-to-preparation', 'comeback-to-preparation'];

export function arenaContract(contract) {
  const luta = contract.luta_project;
  const { arena, cleared } = relayContract(contract);
  const stage = luta.stages[arena];
  const preparation = contract.menu_project?.screens?.findIndex(screen => screen.name === 'corrida_preparacao');
  const victory = stage.on_victory ?? [];
  const dialogue = victory.findIndex(step => step.op === 'show_dialogue'
    && luta.dialogue_lines?.[step.dialogue]?.key === 'tide_module_boost');
  const boost = victory.slice(0, dialogue).findLast(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const rewardPath = victory.slice(dialogue + 1);
  const [nara, rival] = [stage.player1?.[0], stage.player2?.[0]];
  const config = stage.config;
  if (!(preparation >= 0) || dialogue < 0 || !Number.isSafeInteger(boost) || boost < 0 || boost > 15
    || !rewardPath.some(step => step.op === 'save_game' && step.slot === 0)
    || !rewardPath.some(step => step.op === 'warp_runtime' && step.runtime === 'menu' && step.room === preparation)
    || config?.rounds_to_win !== 2 || !config.alpha_counter_enabled || !config.chip_damage_enabled
    || !nara?.unit || !rival?.unit || !Number.isSafeInteger(nara.combo_stats?.guard_power)) {
    throw Error('O contrato exportado da Arena não corresponde ao percurso do piloto.');
  }
  const damage = (base, attacker, defender) => Math.max(1,
    base + Math.floor(attacker.attack / 4) - Math.floor(defender.defense / 6));
  return { arena, preparation, cleared, boost, naraHp: nara.unit.max_hp, rivalHp: rival.unit.max_hp,
    punch: damage(5, nara.unit, rival.unit), kick: damage(4, nara.unit, rival.unit),
    rivalKick: damage(4, rival.unit, nara.unit), guardPower: nara.combo_stats.guard_power,
    superMax: config.max_super_gauge, superOnHit: config.super_gauge_gain_on_hit,
    superOnReceive: config.super_gauge_gain_on_receive };
}

export function createArenaPlan(data, eventVariables, id) {
  if (!arenaCases.includes(id)) throw Error('Cenário da Arena desconhecido: ' + id);
  const plan = { schema: 1, scene: arenaScene, bootFrames: 0,
    scope: { runtimeKind: 12, currentRoom: data.arena }, eventVariables, sequence: [], stateChecks: [] };
  let frame = 0;
  function hold(strategy, frames) {
    plan.sequence.push({ strategy, frames });
    frame += frames;
  }
  function wait(frames) {
    for (; frames > 120; frames -= 120) hold('idle', 120);
    if (frames > 0) hold('idle', frames);
  }
  function tap(strategy) {
    hold(strategy, 4);
    hold('idle', 12);
  }
  function check(id, source, value, { from = frame - 6, sample = 'end', index } = {}) {
    plan.stateChecks.push({ id, source, fromFrame: from, toFrame: frame, sample, min: value, max: value,
      ...(index === undefined ? {} : { index }) });
  }
  function punchMany(count) {
    for (let hit = 0; hit < count; hit++) tap('a');
  }

  if (id === 'guard-and-counter') {
    hold('right', 25);
    punchMany(7);
    check('unguarded-kick-damage', 'lutaPlayerHp', data.naraHp - data.rivalKick);
    hold('down', 72);
    const chip = Math.max(1, Math.floor(data.rivalKick / 4));
    const beforeCounter = 6 * data.superOnHit + 2 * data.superOnReceive;
    const rivalBeforeCounter = data.rivalHp - 6 * data.punch;
    check('guard-active-on-impact', 'lutaGuarding', 1);
    check('guard-absorbs-most-damage', 'lutaPlayerHp', data.naraHp - data.rivalKick - chip);
    check('guard-costs-four-points', 'lutaGuardPower', data.guardPower - 4);
    check('guard-shortens-hitstun', 'lutaHitstun', 3);
    check('meter-before-counter', 'lutaSuper', beforeCounter);
    check('rival-hp-before-counter', 'lutaRivalHp', rivalBeforeCounter);
    tap('r');
    check('counter-damages-rival', 'lutaRivalHp', rivalBeforeCounter - 8);
    check('counter-spends-half-gauge', 'lutaSuper', beforeCounter - data.superMax / 2 + data.superOnHit);
    check('guard-releases', 'lutaGuarding', 0);
    check('guard-gauge-recovers', 'lutaGuardPower', data.guardPower);
    check('no-boost-during-fight', 'variable', 0, { from: 0, sample: 'all', index: data.boost });
    return validatePlan({ ...plan, stayInScope: true });
  }

  const comeback = id === 'comeback-to-preparation';
  if (comeback) {
    wait(1289);
    check('rival-wins-opening-round', 'lutaLosses', 1);
    check('nara-healed-for-next-round', 'lutaPlayerHp', data.naraHp);
  }
  tap('a');
  check('punch-out-of-range-misses', 'lutaRivalHp', data.rivalHp, { from: frame - 16, sample: 'all' });
  check('relay-clear-carried-into-arena', 'variable', 1, { index: data.cleared });
  hold('right', 25);
  tap('a');
  check('punch-connects', 'lutaRivalHp', data.rivalHp - data.punch);
  tap('b');
  check('kick-connects', 'lutaRivalHp', data.rivalHp - data.punch - data.kick);
  punchMany(11);
  check('hits-charge-super', 'lutaSuper', data.superMax);
  tap('l');
  check('first-round-won', 'lutaWins', 1);
  check('next-round-started', 'lutaRound', comeback ? 3 : 2);
  check('next-round-resets-rival-hp', 'lutaRivalHp', data.rivalHp);

  hold('right', 25);
  tap('a');
  tap('b');
  punchMany(10);
  check('super-ready-in-last-round', 'lutaSuper', data.superMax);
  if (comeback) {
    check('boost-locked-before-match-win', 'variable', 0, { from: 0, sample: 'all', index: data.boost });
  }
  tap('l');
  check('l-spends-super', 'lutaSuper', data.superOnHit);
  if (!comeback) {
    check('special-chips-guarded-rival', 'lutaRivalHp', data.rivalHp - 11 * data.punch - data.kick - 6);
    check('boost-locked-before-match-win', 'variable', 0, { from: 0, sample: 'all', index: data.boost });
    tap('a');
  }
  check('rival-defeated', 'lutaRivalHp', 0);
  check('two-rounds-won', 'lutaWins', 2);
  check('match-victory', 'lutaOutcome', 3);
  const won = frame;
  wait(120);
  plan.stateChecks.push({ id: 'boost-reward-dialogue', source: 'dialogueKey',
    equals: 'tide_module_boost', fromFrame: won, toFrame: frame, sample: 'all' });
  check('boost-awarded', 'variable', 1, { index: data.boost });
  tap('b');
  tap('b');
  check('reward-dialogue-dismissed', 'dialogueVisible', 0);
  plan.destination = { runtimeKind: 3, currentRoom: data.preparation, afterFrame: frame,
    objective: { variable: data.boost, equals: 1 } };
  wait(120);
  return validatePlan(plan);
}
