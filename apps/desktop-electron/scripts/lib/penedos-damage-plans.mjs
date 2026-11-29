import manifest from '../../fixtures/asset-provenance/platformer-approved-manifest.json' with { type: 'json' };
import { plannedFrameCount, validatePlan } from './gameplay-exploration.mjs';

const hold = (strategy, frames) => ({ strategy, frames });
const tileSize = 8;
const exact = (id, source, fromFrame, toFrame, value) => ({
  id, source, fromFrame, toFrame, sample: 'all', min: value, max: value
});

export function penedosBeaconRoute() {
  // Reach the beacon on its higher ledge, activate it with A and clear its dialogue with B.
  return {
    approach: [
      hold('right_a', 12), hold('right', 2), hold('right_a', 16), hold('right_r', 26), hold('idle', 100)
    ],
    activate: [hold('a', 8), hold('idle', 90), hold('b', 6), hold('idle', 18), hold('b', 6), hold('idle', 18)]
  };
}

export function createPenedosDamagePlans(common, platformer, room, eventVariables) {
  const script = name => platformer.scripts?.find(item => item.name === name)?.script;
  const fallScript = script('penedos_teste_queda');
  const checkpointScript = script('penedos_teste_checkpoint_interagir');
  const health = fallScript?.find(command => command.op === 'add_variable')?.variable;
  const token = checkpointScript?.find(command => command.op === 'add_variable')?.variable;
  const checkpoint = checkpointScript?.find(command => command.op === 'set_variable')?.variable;
  if ([health, token, checkpoint].some(index => !Number.isSafeInteger(index) || index < 0 || index >= 64)
    || new Set([health, token, checkpoint]).size !== 3) throw Error('As variáveis de dano e checkpoint de Penedos estão ausentes no contrato.');

  const offset = room.player_collision_offset;
  if (!Number.isSafeInteger(offset?.x) || !Number.isSafeInteger(offset?.y)) {
    throw Error('Offset do colisor do jogador ausente no contrato de Penedos.');
  }

  const variable = (id, index, from, to, value) => ({ ...exact(id, 'variable', from, to, value), index });
  const healthAfterFall = (dropFrame, endFrame) => [
    variable('health-before-damage', health, 0, dropFrame, 3),
    { ...variable('health-during-fall', health, dropFrame, dropFrame + 22, 3), min: 2 },
    variable('health-after-damage', health, dropFrame + 22, endFrame, 2)
  ];
  const returnPosition = ({ x, y }, from, to) => [
    exact('return-x', 'x', from, to, x * tileSize + offset.x),
    exact('return-y', 'y', from, to, y * tileSize + offset.y)
  ];
  const stable = (id, axis, fromFrame, toFrame) => ({
    id, axis, fromFrame, toFrame, sample: 'all', minDelta: 0, maxDelta: 0
  });
  const fell = (fromFrame, toFrame) => ({
    id: 'below-bridge', axis: 'y', fromFrame, toFrame, sample: 'any', minDelta: tileSize
  });
  const bridgeApproach = [hold('right', 22), hold('idle', 30)];
  const bridgeFrame = plannedFrameCount({ sequence: bridgeApproach });
  const drop = [hold('down_a', 2), hold('idle', 90)];
  const unactivatedFall = [...bridgeApproach, ...drop];
  const unactivatedEnd = plannedFrameCount({ sequence: unactivatedFall });

  const { approach, activate } = penedosBeaconRoute();
  const beforeBeacon = plannedFrameCount({ sequence: approach });
  const activatedAt = beforeBeacon + activate[0].frames;
  const backToBridge = [...approach, ...activate, hold('left', 34), hold('idle', 30)];
  const beforeDamage = plannedFrameCount({ sequence: backToBridge });
  const activatedFall = [...backToBridge, ...drop];
  const activatedEnd = plannedFrameCount({ sequence: activatedFall });
  const damagePlan = { ...common, stayInScope: true, eventVariables };

  return {
    'left-boundary-collision': validatePlan({
      ...common,
      bounds: { ...common.bounds, minX: Math.min(0, offset.x) },
      sequence: [hold('left', 75), hold('right', 22)],
      movementChecks: [
        stable('blocked-under-left-input', 'x', 45, 75),
        { id: 'moves-away-from-wall', axis: 'x', fromFrame: 75, toFrame: 97, sample: 'end', minDelta: 20 }
      ],
      stateChecks: [
        { ...exact('left-edge-reached', 'x', 45, 75, 0), min: Math.min(0, offset.x) },
        exact('blocked-left', 'blockedDirections', 45, 75, 2)
      ]
    }),
    'solid-floor-blocks-drop': validatePlan({
      ...damagePlan,
      sequence: [hold('down_a', 2), hold('idle', 75)],
      movementChecks: [stable('solid-floor-support', 'y', 0, 77)],
      stateChecks: [variable('health-unchanged', health, 0, 77, 3)]
    }),
    'bridge-catches-fall': validatePlan({
      ...damagePlan,
      sequence: [hold('right', 22), hold('idle', 85)],
      movementChecks: [
        { id: 'lands-on-lower-bridge', axis: 'y', fromFrame: 0, toFrame: 52, sample: 'end', minDelta: tileSize, maxDelta: tileSize },
        stable('one-way-bridge-support', 'y', 52, 107)
      ],
      stateChecks: [variable('health-unchanged', health, 0, 107, 3)]
    }),
    'fall-before-checkpoint': validatePlan({
      ...damagePlan,
      sequence: unactivatedFall,
      movementChecks: [fell(bridgeFrame, bridgeFrame + 22)],
      stateChecks: [
        variable('checkpoint-inactive', checkpoint, 0, unactivatedEnd, 0),
        ...healthAfterFall(bridgeFrame, unactivatedEnd),
        ...returnPosition(manifest.entry, bridgeFrame + 22, unactivatedEnd)
      ]
    }),
    'damage-return-to-checkpoint': validatePlan({
      ...damagePlan,
      sequence: activatedFall,
      movementChecks: [fell(beforeDamage, beforeDamage + 22)],
      stateChecks: [
        variable('checkpoint-inactive-at-start', checkpoint, 0, beforeBeacon, 0),
        variable('checkpoint-retained', checkpoint, activatedAt, activatedEnd, 1),
        variable('token-retained', token, activatedAt, activatedEnd, 1),
        ...healthAfterFall(beforeDamage, activatedEnd),
        ...returnPosition(manifest.respawn, beforeDamage + 22, activatedEnd)
      ]
    })
  };
}
