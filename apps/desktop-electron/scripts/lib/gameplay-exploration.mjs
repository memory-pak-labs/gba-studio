import { auditRaceDrive, createRaceDriver, validRaceDrive } from './race-drive.mjs';

// Local testing contract. No engine coordinates or collision semantics are inferred.
export const STRATEGIES = Object.freeze({ idle: 0, right: 16, left: 32, up: 64, down: 128, a: 1, b: 2, right_a: 17, left_a: 33, down_a: 129, right_r: 272, r: 256, l: 512, right_l: 528, up_left: 96, up_right: 80, down_left: 160, down_right: 144 });
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const MAX_STEPS = 20;
const MAX_FRAMES_PER_STEP = 120;
const MAX_SEQUENCE_STEPS = 96;
const MAX_SEQUENCE_FRAMES = MAX_STEPS * MAX_FRAMES_PER_STEP;
const isStrategy = strategy => typeof strategy === 'string' && Object.hasOwn(STRATEGIES, strategy);

const TELEMETRY_VARIABLE_COUNT = 16;
const EVENT_VARIABLE_COUNT = 64;
const INVENTORY_ITEM_COUNT = 16;
const activeDialogue = state => state.menu ?? state.pointClick ?? state.isometric ?? state.dungeon
  ?? state.visualNovel ?? state.shmup ?? state.battleRpg ?? state.luta;
const stateReaders = {
  x: state => state.player?.x,
  y: state => state.player?.y,
  blockedDirections: state => state.collision?.blockedDirectionBits,
  onLadder: state => state.platformerMotion?.onLadder,
  gliding: state => state.platformerMotion?.gliding,
  dialogueVisible: state => activeDialogue(state)?.dialogueVisible,
  dialogueKey: state => activeDialogue(state)?.dialogueKey,
  isometricHeight: state => state.isometric?.height,
  isometricActorX: state => state.isometric?.actorX,
  isometricActorY: state => state.isometric?.actorY,
  inventory: (state, { index }) => (state.pointClick ?? state.dungeon ?? state.visualNovel ?? state.battleRpg)?.inventory?.[index],
  dialoguePageComplete: state => (state.menu ?? state.visualNovel)?.pageComplete,
  choiceCount: state => state.visualNovel?.choiceCount,
  selectedChoice: state => state.visualNovel?.selectedChoice,
  firstActorVisible: state => typeof state.firstActor?.visible === 'boolean' ? Number(state.firstActor.visible) : undefined,
  shmupScore: state => state.shmup?.score,
  shmupLives: state => state.shmup?.lives,
  battlePage: state => state.battleRpg?.page,
  battlePartyHp: (state, { index }) => state.battleRpg?.partyHp?.[index],
  battleDefending: (state, { index }) => state.battleRpg?.defending?.[index],
  battleAlly: state => state.battleRpg?.selectedAlly,
  battlePending: state => state.battleRpg?.pending,
  battleOutcome: state => state.battleRpg?.outcome,
  battleEnemyHp: state => state.firstActor?.x,
  battleGold: state => state.collision?.currentFlags,
  battleExperience: state => state.collision?.currentSlope,
  lutaPlayerHp: state => state.firstActor?.x,
  lutaRivalHp: state => state.firstActor?.y,
  lutaSuper: state => state.player?.x,
  lutaRound: state => state.actorCount,
  lutaWins: state => state.collision?.currentFlags,
  lutaLosses: state => state.collision?.currentSlope,
  lutaOutcome: state => state.flagBits === undefined ? undefined : state.flagBits >>> 28,
  lutaGuarding: state => state.luta?.guarding,
  lutaGuardPower: state => state.luta?.guardPower,
  lutaHitstun: state => state.luta?.hitstun,
  enemyHp: state => state.collision?.currentFlags,
  playerHp: state => state.collision?.currentSlope,
  variable: (state, { index }) => index < TELEMETRY_VARIABLE_COUNT
    ? state.variables?.[index]
    : state.extendedVariables?.[index]
};

const scopeIsKnown = scope => integer(scope?.currentRoom, 0, 65535) && integer(scope?.runtimeKind, 0, 255);
const matchesScope = (scope, state) => state?.currentRoom === scope.currentRoom && state?.runtimeKind === scope.runtimeKind;
const sameScope = (plan, state) => matchesScope(plan.scope, state);

function validObjective(goal) {
  return integer(goal?.variable, 0, TELEMETRY_VARIABLE_COUNT - 1) && Number.isSafeInteger(goal?.equals);
}

function waitingForDestination(plan, state, frame) {
  return plan.destination && frame >= plan.destination.afterFrame && !scopeIsKnown(state);
}

function validCheckWindow(check, frameCount) {
  return check && typeof check.id === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(check.id)
    && ['any', 'end', 'all'].includes(check.sample)
    && integer(check.fromFrame, 0, frameCount - 1)
    && integer(check.toFrame, check.fromFrame + 1, frameCount);
}

function validRange(min, max) {
  return (min !== undefined || max !== undefined)
    && (min === undefined || Number.isFinite(min))
    && (max === undefined || Number.isFinite(max))
    && (min ?? -Infinity) <= (max ?? Infinity);
}

function validChecks(checks, acceptsCheck) {
  return Array.isArray(checks) && integer(checks.length, 1, 20)
    && checks.every(acceptsCheck) && new Set(checks.map(check => check.id)).size === checks.length;
}

function validRamRead(address, bytes) {
  return integer(address, 0x02000000, 0x02040000 - bytes) || integer(address, 0x03000000, 0x03008000 - bytes);
}

const validWord = address => address % 4 === 0 && validRamRead(address, 4);
const dialogueProbe = plan => plan.scope.runtimeKind === 3 ? plan.eventVariables?.menu
  : plan.scope.runtimeKind === 5 ? plan.eventVariables?.pointClick : plan.scope.runtimeKind === 2 ? plan.eventVariables?.isometric
    : plan.scope.runtimeKind === 6 ? plan.eventVariables?.dungeon?.dialogues?.[0]
      : plan.scope.runtimeKind === 9 ? plan.eventVariables?.visualNovel : plan.scope.runtimeKind === 4 ? plan.eventVariables?.shmup
        : plan.scope.runtimeKind === 11 ? plan.eventVariables?.battleRpg
          : plan.scope.runtimeKind === 12 ? plan.eventVariables?.luta : undefined;
const inventoryProbe = plan => plan.scope.runtimeKind === 5 ? plan.eventVariables?.pointClick
  : plan.scope.runtimeKind === 6 ? plan.eventVariables?.dungeon
    : plan.scope.runtimeKind === 9 ? plan.eventVariables?.visualNovel
      : plan.scope.runtimeKind === 11 ? plan.eventVariables?.battleRpg : undefined;

function validEventVariables(probe) {
  const address = probe?.address;
  const motion = probe?.platformerMotion;
  const menu = probe?.menu;
  const pointClick = probe?.pointClick;
  const iso = probe?.isometric;
  const dungeon = probe?.dungeon;
  const novel = probe?.visualNovel;
  const shmup = probe?.shmup;
  const battle = probe?.battleRpg;
  const luta = probe?.luta;
  const racing = probe?.racing;
  return typeof probe?.romSha256 === 'string' && /^[a-f0-9]{64}$/.test(probe.romSha256)
    && address % 4 === 0 && validRamRead(address, EVENT_VARIABLE_COUNT * 4)
    && (motion === undefined || (validRamRead(motion?.onLadder, 1) && validRamRead(motion?.gliding, 1)
      && motion.onLadder !== motion.gliding))
    && (menu === undefined || (validWord(menu?.dialogueKey) && validRamRead(menu.dialogueVisible, 1)
      && validRamRead(menu.pageComplete, 1)))
    && (pointClick === undefined || (pointClick?.inventory % 4 === 0
      && validRamRead(pointClick.inventory, INVENTORY_ITEM_COUNT * 4)
      && validRamRead(pointClick.dialogueVisible, 1)
      && (pointClick.dialogueKey === undefined || validWord(pointClick.dialogueKey))))
    && (iso === undefined || (validWord(iso?.height) && validWord(iso.actorX) && validWord(iso.actorY)
      && validWord(iso.dialogueKey) && validRamRead(iso.dialogueVisible, 1)))
    && (dungeon === undefined || (dungeon?.inventory % 4 === 0 && validRamRead(dungeon.inventory, INVENTORY_ITEM_COUNT * 4)
      && Array.isArray(dungeon.dialogues) && integer(dungeon.dialogues.length, 1, 3)
      && dungeon.dialogues.every(dialogue => validWord(dialogue?.dialogueKey) && validRamRead(dialogue.dialogueVisible, 1))))
    && (racing === undefined || (['x', 'y', 'speed', 'laps', 'checkpoints'].every(key => validWord(racing?.[key]))
      && ['heading', 'lastCheckpoint', 'boostCharges', 'result'].every(key => validRamRead(racing[key], 1))
      && racing.boostFrames % 2 === 0 && validRamRead(racing.boostFrames, 2)
      && validRamRead(racing.board?.result, 1)
      && ['time', 'best', 'place', 'medal'].every(key => validRamRead(racing.board[key], 9))))
    && (luta === undefined || (validWord(luta?.dialogueKey) && validRamRead(luta.dialogueVisible, 1)
      && validRamRead(luta.guarding, 1) && luta.guardPower % 2 === 0 && validRamRead(luta.guardPower, 2)
      && luta.hitstun % 2 === 0 && validRamRead(luta.hitstun, 2)))
    && (battle === undefined || (validWord(battle?.dialogueKey) && validRamRead(battle.dialogueVisible, 1)
      && validWord(battle.selectedAlly) && validRamRead(battle.pending, 1)
      && validRamRead(battle.outcome, 1) && validRamRead(battle.page, 1)
      && battle.partyHp % 4 === 0 && validRamRead(battle.partyHp, 16)
      && validRamRead(battle.partyDefending, 4) && battle.inventory % 4 === 0
      && validRamRead(battle.inventory, INVENTORY_ITEM_COUNT * 4)))
    && (shmup === undefined || (validWord(shmup?.dialogueKey) && validRamRead(shmup.dialogueVisible, 1)
      && shmup.score % 2 === 0 && validRamRead(shmup.score, 2) && validRamRead(shmup.lives, 1)))
    && (novel === undefined || (novel?.inventory % 4 === 0 && validRamRead(novel.inventory, INVENTORY_ITEM_COUNT * 4)
      && validWord(novel.dialogueKey) && validRamRead(novel.dialogueVisible, 1) && validRamRead(novel.pageComplete, 1)
      && validWord(novel.choiceCount) && validWord(novel.selectedChoice)));
}

export function plannedFrameCount(plan) {
  return plan.raceDrive?.frames ?? (plan.sequence
    ? plan.sequence.reduce((total, step) => total + step.frames, 0)
    : plan.steps * plan.framesPerStep);
}

export function validatePlan(plan) {
  if (!plan || plan.schema !== 1 || typeof plan.scene !== 'string' || !plan.scene.trim() || plan.scene.length > 128
    || !integer(plan.bootFrames, 0, 600)
    || (plan.stayInScope !== undefined && typeof plan.stayInScope !== 'boolean')
    || !scopeIsKnown(plan.scope)) throw new Error('invalid-plan');
  if (plan.raceDrive !== undefined) {
    if (plan.scope.runtimeKind !== 7 || !plan.eventVariables?.racing || plan.destination?.runtimeKind !== 3
      || !validRaceDrive(plan.raceDrive, MAX_SEQUENCE_FRAMES)
      || ['sequence', 'steps', 'framesPerStep', 'strategies'].some(field => Object.hasOwn(plan, field))) throw new Error('invalid-plan');
  } else if (plan.sequence !== undefined) {
    if (!Array.isArray(plan.sequence) || !integer(plan.sequence.length, 1, MAX_SEQUENCE_STEPS)
      || plan.sequence.some(step => !step || !isStrategy(step.strategy) || !integer(step.frames, 1, MAX_FRAMES_PER_STEP))
      || plannedFrameCount(plan) > MAX_SEQUENCE_FRAMES
      || ['steps', 'framesPerStep', 'strategies'].some(field => Object.hasOwn(plan, field))) throw new Error('invalid-plan');
  } else if (!integer(plan.steps, 1, MAX_STEPS) || !integer(plan.framesPerStep, 1, MAX_FRAMES_PER_STEP)
    || !Array.isArray(plan.strategies) || !integer(plan.strategies.length, 1, 9)
    || plan.strategies.some(strategy => !isStrategy(strategy))
    || new Set(plan.strategies).size !== plan.strategies.length) throw new Error('invalid-plan');

  const frameCount = plannedFrameCount(plan);
  if (plan.destination !== undefined && (plan.stayInScope || !scopeIsKnown(plan.destination)
    || matchesScope(plan.scope, plan.destination) || !integer(plan.destination.afterFrame, 0, frameCount - 1)
    || !validObjective(plan.destination.objective))) throw new Error('invalid-destination');
  if (plan.movementChecks !== undefined && !validChecks(plan.movementChecks, check =>
    validCheckWindow(check, frameCount) && ['x', 'y'].includes(check.axis) && validRange(check.minDelta, check.maxDelta)
  )) throw new Error('invalid-movement-checks');

  if (plan.eventVariables !== undefined && !validEventVariables(plan.eventVariables)) throw new Error('invalid-event-variables');
  const variableCount = plan.eventVariables ? EVENT_VARIABLE_COUNT : TELEMETRY_VARIABLE_COUNT;
  if (plan.stateChecks !== undefined && !validChecks(plan.stateChecks, check =>
    validCheckWindow(check, frameCount) && typeof check.source === 'string' && Object.hasOwn(stateReaders, check.source)
    && (check.source !== 'variable' || integer(check.index, 0, variableCount - 1))
    && (!['onLadder', 'gliding'].includes(check.source) || plan.eventVariables?.platformerMotion)
    && (!['dialogueVisible', 'dialogueKey'].includes(check.source) || dialogueProbe(plan))
    && (!['isometricHeight', 'isometricActorX', 'isometricActorY'].includes(check.source)
      || (plan.scope.runtimeKind === 2 && plan.eventVariables?.isometric))
    && (check.source !== 'inventory' || (inventoryProbe(plan) && integer(check.index, 0, INVENTORY_ITEM_COUNT - 1)))
    && (check.relative === undefined || (check.source === 'inventory' && typeof check.relative === 'boolean'))
    && (check.source !== 'dialoguePageComplete' || dialogueProbe(plan)?.pageComplete !== undefined)
    && (!['choiceCount', 'selectedChoice'].includes(check.source)
      || (plan.scope.runtimeKind === 9 && plan.eventVariables?.visualNovel))
    && (!['shmupScore', 'shmupLives'].includes(check.source) || (plan.scope.runtimeKind === 4 && plan.eventVariables?.shmup))
    && (!check.source.startsWith('luta') || (plan.scope.runtimeKind === 12 && plan.eventVariables?.luta))
    && (!check.source.startsWith('battle') || (plan.scope.runtimeKind === 11 && plan.eventVariables?.battleRpg))
    && (!['battlePartyHp', 'battleDefending'].includes(check.source) || integer(check.index, 0, 3))
    && (!['enemyHp', 'playerHp'].includes(check.source) || plan.scope.runtimeKind === 6)
    && (!plan.destination || check.id !== 'destination')
    && (check.source === 'dialogueKey'
      ? dialogueProbe(plan)?.dialogueKey && typeof check.equals === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(check.equals)
      : validRange(check.min, check.max))
  )) throw new Error('invalid-state-checks');
  if (plan.bounds && (!['minX','maxX','minY','maxY'].every(k => Number.isFinite(plan.bounds[k])) || plan.bounds.minX > plan.bounds.maxX || plan.bounds.minY > plan.bounds.maxY)) throw new Error('invalid-bounds');
  if (plan.objective && !validObjective(plan.objective)) throw new Error('invalid-objective');
  if (plan.forbiddenCollisionFlags !== undefined && !integer(plan.forbiddenCollisionFlags, 1, 0xffffffff)) throw new Error('invalid-collision-mask');
  return plan;
}
function auditCheck(plan, trace, check, read, min, max, relative) {
  const { id, fromFrame, toFrame, sample } = check;
  const window = trace.slice(fromFrame, toFrame + 1);
  if (window.length !== toFrame - fromFrame + 1
    || window.some(state => !sameScope(plan, state) || !Number.isFinite(state?.frame))
    || window.at(-1).frame <= window[0].frame) return { id, status: 'inconclusive' };

  const values = window.map(state => read(state, check));
  const keyed = check.source === 'dialogueKey';
  if (!values.every(keyed ? value => typeof value === 'string' : Number.isFinite)) return { id, status: 'inconclusive' };
  const baseline = relative ? values[0] : 0;
  const scored = values.slice(1).map(value => keyed ? value : value - baseline);
  const matches = keyed ? value => value === check.equals
    : value => value >= (min ?? -Infinity) && value <= (max ?? Infinity);
  const last = scored.at(-1);
  const firstOutside = sample === 'all' ? scored.findIndex(value => !matches(value)) : -1;
  const passed = sample === 'all' ? firstOutside < 0
    : sample === 'any' ? scored.some(matches) : matches(last);
  let observed;
  if (keyed) {
    observed = { keys: [...new Set(scored)], end: last };
  } else {
    const low = Math.min(...scored), high = Math.max(...scored);
    observed = relative ? { minDelta: low, maxDelta: high, endDelta: last } : { min: low, max: high, end: last };
  }
  if (passed) return { id, status: 'passed', observed };
  return { id, status: 'failed', frame: firstOutside < 0 ? toFrame : fromFrame + firstOutside + 1, observed };
}

function auditDestination(plan, trace) {
  const id = 'destination';
  const frame = trace.length - 1;
  const last = trace[frame];
  const { destination } = plan;
  if (!scopeIsKnown(last)) return { id, status: 'inconclusive' };
  const objectiveValue = last.variables?.[destination.objective.variable];
  const observed = { runtimeKind: last.runtimeKind, currentRoom: last.currentRoom, objectiveValue };
  let reason;
  if (sameScope(plan, last)) {
    if (frame < plannedFrameCount(plan)) return { id, status: 'inconclusive', observed };
    reason = 'not-reached';
  } else if (!matchesScope(destination, last)) reason = 'wrong-scene';
  else if (frame < destination.afterFrame) reason = 'too-early';
  else if (!Number.isFinite(objectiveValue)) return { id, status: 'inconclusive', observed };
  else if (objectiveValue !== destination.objective.equals) reason = 'objective-mismatch';
  return reason ? { id, status: 'failed', frame, reason, observed } : { id, status: 'passed', frame, observed };
}

export function auditTrace(plan, trace, inputs) {
  const findings = [];
  const add = (code, frame, kind) => { if (!findings.some(f => f.code === code)) findings.push({code,frame,kind}); };
  let objectiveReached = plan.objective ? false : null;
  let stagnant = 0, idleClock = 0;
  const stagnationFrames = plan.framesPerStep ?? 60;
  for (let i = 0; i < trace.length; i++) {
    const s = trace[i], before = trace[i-1];
    if (waitingForDestination(plan, s, i)) continue;
    if (!s || !Number.isFinite(s.frame) || !Number.isFinite(s.player?.x) || !Number.isFinite(s.player?.y)) { add('telemetry-unavailable',i,'suspected'); continue; }
    if (!sameScope(plan, s)) {
      if (!plan.destination) add('scene-changed', i, plan.stayInScope ? 'violation' : 'suspected');
      continue;
    }
    if (plan.bounds && (s.player.x < plan.bounds.minX || s.player.x > plan.bounds.maxX || s.player.y < plan.bounds.minY || s.player.y > plan.bounds.maxY)) add('player-bounds',i,'violation');
    if (plan.forbiddenCollisionFlags !== undefined) {
      if (!Number.isInteger(s.collision?.currentFlags)) add('collision-telemetry-unavailable',i,'suspected');
      else if ((s.collision.currentFlags & plan.forbiddenCollisionFlags) !== 0) add('forbidden-collision-flags',i,'violation');
    }
    if (plan.objective) {
      if (!Array.isArray(s.variables) || !Number.isFinite(s.variables[plan.objective.variable])) add('objective-telemetry-unavailable',i,'suspected');
      else if (s.variables[plan.objective.variable] === plan.objective.equals) objectiveReached = true;
    }
    if (before?.player && sameScope(plan,before)) {
      idleClock = s.frame === before.frame ? idleClock+1 : 0;
      // The fighting runtime publishes super gauges in the player coordinates.
      stagnant = plan.scope.runtimeKind !== 12 && (inputs[i-1] & 240)
        && s.player.x === before.player.x && s.player.y === before.player.y ? stagnant+1 : 0;
      // Deliberate blocking at a wall/menu is not a confirmed bug.
      if (idleClock >= stagnationFrames) add('runtime-clock-stalled',i,'suspected');
      if (stagnant >= stagnationFrames) add('player-not-moving',i,'suspected');
    }
  }
  const coverage = {
    bounds: plan.bounds ? 'configured' : 'not-configured',
    collision: plan.forbiddenCollisionFlags !== undefined || plan.stateChecks?.some(check => check.source === 'blockedDirections')
      ? 'configured' : 'not-configured',
    objective: plan.objective || plan.destination ? 'configured' : 'not-configured'
  };
  const movement = plan.movementChecks?.map(check =>
    auditCheck(plan, trace, check, stateReaders[check.axis], check.minDelta, check.maxDelta, true));
  const state = (plan.stateChecks ?? []).map(check =>
    auditCheck(plan, trace, check, stateReaders[check.source], check.min, check.max, check.relative === true));
  if (plan.raceDrive) state.push(...auditRaceDrive(plan.raceDrive, trace, inputs));
  if (plan.destination) {
    const arrival = auditDestination(plan, trace);
    state.push(arrival);
    if (!plan.objective && arrival.status !== 'inconclusive') objectiveReached = arrival.status === 'passed';
  }
  for (const [category, checks] of [['movement', movement], ['state', state]]) {
    for (const check of checks ?? []) {
      if (check.status === 'failed') add(category + ':' + check.id, check.frame, 'violation');
    }
  }
  return {
    findings, objectiveReached, coverage,
    ...(movement && { movementChecks: movement }), ...(state.length > 0 && { stateChecks: state })
  };
}
export function confirmFindings(first, repeated, identical) {
  return first.findings.map(f => ({...f,status: f.kind === 'violation' && identical && repeated.findings.some(r => r.code === f.code && r.frame === f.frame && r.kind === 'violation') ? 'confirmed-invariant' : 'suspected'}));
}
export async function replayInputs(adapter, initial, inputs) {
  adapter.restore(initial);
  const trace = [adapter.read()];
  try { for (const mask of inputs) { adapter.keys(mask); adapter.step(); trace.push(adapter.read()); } }
  finally { adapter.keys(0); }
  return trace;
}
export async function runExploration(plan, adapter, provider) {
  validatePlan(plan);
  const initial = adapter.snapshot(), trace = [adapter.read()], inputs = [], decisions = [];
  let executionError = null;
  const canContinue = () => sameScope(plan, trace.at(-1)) || waitingForDestination(plan, trace.at(-1), inputs.length);
  if (!sameScope(plan, trace[0])) throw new Error('initial-scope-mismatch');
  function advance(mask, frames) {
    for (let frame = 0; frame < frames; frame++) {
      inputs.push(mask);
      adapter.keys(mask);
      adapter.step();
      trace.push(adapter.read());
      if (!canContinue()) break;
    }
  }
  try {
    if (plan.raceDrive) {
      const drive = createRaceDriver(plan.raceDrive);
      while (inputs.length < plan.raceDrive.frames && canContinue()) {
        const mask = drive(trace.at(-1), inputs.length);
        advance(mask, Math.min(2, plan.raceDrive.frames - inputs.length));
      }
    } else {
      const schedule = plan.sequence ?? Array.from({ length: plan.steps }, (_, step) => ({
        strategy: plan.strategies[step % plan.strategies.length],
        frames: plan.framesPerStep
      }));
      for (const [step, { strategy: local, frames }] of schedule.entries()) {
        if (!canContinue()) break;
        const decision = provider && !plan.sequence
          ? await provider.choose({ latest: trace.at(-1), previous: trace[Math.max(0, trace.length - 1 - frames)], step }, plan.strategies, local)
          : { strategy: local, source: 'local' };
        const strategy = plan.strategies?.includes(decision?.strategy) ? decision.strategy : local;
        decisions.push({ ...decision, strategy, step });
        advance(STRATEGIES[strategy], frames);
      }
    }
  } catch { executionError = 'emulator-exception'; }
  finally { adapter.keys(0); }
  let replayTrace = [];
  try { replayTrace = await replayInputs(adapter,initial,inputs); }
  catch { executionError = 'emulator-exception'; }
  const reproduced = !executionError && JSON.stringify(trace) === JSON.stringify(replayTrace);
  const audit = auditTrace(plan,trace,inputs);
  return {
    ...audit, inputs, trace, replayTrace, decisions, reproduced, executionError,
    findings: confirmFindings(audit, auditTrace(plan, replayTrace, inputs), reproduced)
  };
}
