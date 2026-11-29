import { councilContract } from './council-plans.mjs';
import { validatePlan } from './gameplay-exploration.mjs';
import { stormContract } from './storm-plans.mjs';

export const relayScene = 'guardiao_rele';
export const relayCases = ['cancel-and-full-health', 'victory-to-arena'];

export function relayContract(contract) {
  const battle = contract.battle_rpg_project;
  const { relay, shield } = stormContract(contract);
  const encounter = battle.encounters[relay];
  const [nara, mechanic] = encounter.party;
  const guardian = encounter.enemies?.[0];
  const arena = contract.luta_project?.stages?.findIndex(stage => stage.name === 'arena_arrancada');
  const victory = encounter.on_victory ?? [];
  const cleared = victory.find(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const { gold, experience } = encounter.rewards ?? {};
  const intro = encounter.on_enter?.find(step => step.op === 'show_dialogue'
    && battle.dialogue_lines?.[step.dialogue]?.key === 'relay_support');
  if (!(arena >= 0) || !Number.isSafeInteger(cleared) || cleared < 0 || cleared > 15
    || ![gold, experience].every(value => Number.isSafeInteger(value) && value > 0)
    || encounter.party.length !== 2 || encounter.enemies?.length !== 1
    || nara?.abilities?.map(move => move.kind).join() !== 'attack,magic'
    || mechanic?.abilities?.map(move => move.kind).join() !== 'heal,defend'
    || guardian?.abilities?.map(move => move.kind).join() !== 'attack,defend'
    || !intro || !victory.some(step => step.op === 'warp_runtime' && step.runtime === 'luta' && step.room === arena)) {
    throw Error('O contrato exportado do Guardião do Relé não corresponde ao percurso do piloto.');
  }
  return { relay, arena, cleared, shield, gold, experience, goldItem: councilContract(contract).gold,
    naraHp: nara.unit.max_hp, mechanicHp: mechanic.unit.max_hp, guardianHp: guardian.unit.max_hp,
    guardianAttack: Math.max(1, guardian.unit.attack - nara.unit.defense),
    attack: Math.max(1, nara.unit.attack - guardian.unit.defense),
    technique: Math.max(1, nara.abilities[1].power + nara.unit.attack - Math.floor(guardian.unit.defense / 2)) };
}

export function createRelayPlan(data, eventVariables, id) {
  if (!relayCases.includes(id)) throw Error('Cenário do Guardião desconhecido: ' + id);
  const plan = { schema: 1, scene: relayScene, bootFrames: 0, scope: { runtimeKind: 11, currentRoom: data.relay },
    eventVariables, sequence: [], stateChecks: [] };
  const pages = { root: 0, moves: 1, targets: 2, notice: 5 };
  let frame = 0;
  function hold(strategy, frames) {
    const previous = plan.sequence.at(-1);
    if (previous?.strategy === strategy && previous.frames + frames <= 120) previous.frames += frames;
    else plan.sequence.push({ strategy, frames });
    frame += frames;
  }
  function tap(strategy, settle = 2) {
    hold(strategy, 4);
    hold('idle', settle);
  }
  function wait(frames) {
    for (; frames > 120; frames -= 120) hold('idle', 120);
    if (frames > 0) hold('idle', frames);
  }
  function check(id, source, value, { from = frame - 2, sample = 'end', index, relative } = {}) {
    plan.stateChecks.push({ id, source, fromFrame: from, toFrame: frame, sample, min: value, max: value,
      ...(index === undefined ? {} : { index }), ...(relative === undefined ? {} : { relative }) });
  }
  function pickParty(member) {
    tap('down');
    tap('a');
    tap(member);
    tap('a');
  }
  function startMovesFromParty() {
    tap('a'); // Dismiss the party selection notice.
    tap('up');
    tap('a');
  }

  wait(180);
  plan.stateChecks.push({ id: 'intro-support-dialogue', source: 'dialogueKey', equals: 'relay_support',
    fromFrame: 0, toFrame: frame, sample: 'any' });
  check('shield-carried-from-storm', 'variable', 1, { index: data.shield });
  tap('b', 15);
  tap('b', 15);
  wait(12);
  const base = frame;
  tap('a');
  check('moves-opened', 'battlePage', pages.moves);

  if (id === 'cancel-and-full-health') {
    tap('b');
    check('cancel-returns-to-root', 'battlePage', pages.root);
    pickParty('down');
    startMovesFromParty();
    tap('a');
    check('heal-opens-ally-targets', 'battlePage', pages.targets);
    tap('down');
    tap('a');
    check('full-health-mechanic-targeted', 'battleAlly', 1);
    check('unavailable-heal-shows-notice', 'battlePage', pages.notice);
    wait(48);
    tap('a');
    check('notice-returns-to-root', 'battlePage', pages.root);
    for (const [name, value, index] of [['nara', data.naraHp, 0], ['mechanic', data.mechanicHp, 1]]) {
      check(name + '-stays-at-full-health', 'battlePartyHp', value, { index, from: base, sample: 'all' });
    }
    check('unavailable-heal-does-not-use-turn', 'battlePending', 0, { from: base, sample: 'all' });
    check('guardian-stays-at-full-health', 'battleEnemyHp', data.guardianHp, { from: base, sample: 'all' });
    check('reward-not-credited', 'inventory', 0, { index: data.goldItem, relative: true, from: base, sample: 'all' });
    return validatePlan({ ...plan, stayInScope: true });
  }

  tap('a');
  check('normal-attack-hits-guardian', 'battleEnemyHp', data.guardianHp - data.attack);
  check('enemy-turn-queued-after-attack', 'battlePending', 1);
  wait(100);
  check('guardian-counter-damages-nara', 'battlePartyHp', data.naraHp - data.guardianAttack, { index: 0 });
  pickParty('down');
  check('mechanic-selected', 'x', 1);
  startMovesFromParty();
  tap('a');
  check('heal-opens-ally-targets', 'battlePage', pages.targets);
  tap('a');
  wait(4);
  check('heal-targets-nara', 'battleAlly', 0);
  check('mechanic-restores-nara-hp', 'battlePartyHp', data.naraHp, { index: 0 });
  wait(100);
  tap('a');
  tap('down');
  tap('a');
  wait(4);
  check('mechanic-raises-defense', 'battleDefending', 1, { index: 1 });
  wait(100);
  pickParty('up');
  tap('a');
  tap('up');

  for (let turn = 0; turn < 9; turn++) {
    if (turn === 8) {
      check('wallet-unchanged-before-victory', 'inventory', 0,
        { index: data.goldItem, relative: true, from: base, sample: 'all' });
    }
    hold('a', 6);
    hold('down', 6);
    tap('a');
    if (turn === 0) check('nara-technique-damages-guardian', 'battleEnemyHp', data.guardianHp - data.attack - data.technique);
    if (turn < 8) wait(80);
  }
  check('guardian-defeated', 'battleEnemyHp', 0);
  check('battle-victory', 'battleOutcome', 1);
  check('victory-reports-gold', 'battleGold', data.gold);
  check('victory-reports-experience', 'battleExperience', data.experience);
  wait(260);
  check('campaign-relay-cleared', 'variable', 1, { index: data.cleared });
  check('victory-credits-wallet', 'inventory', data.gold, { index: data.goldItem, relative: true, from: base });
  plan.destination = { runtimeKind: 12, currentRoom: data.arena, afterFrame: frame,
    objective: { variable: data.cleared, equals: 1 } };
  wait(120);
  return validatePlan(plan);
}
