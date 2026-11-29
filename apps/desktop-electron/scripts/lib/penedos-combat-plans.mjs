import manifest from '../../fixtures/asset-provenance/platformer-approved-manifest.json' with { type: 'json' };
import { plannedFrameCount, validatePlan } from './gameplay-exploration.mjs';

const hold = (strategy, frames) => ({ strategy, frames });
const frames = sequence => plannedFrameCount({ sequence });
const stateRange = (id, source, fromFrame, toFrame, min, max = min) => ({
  id, source, fromFrame, toFrame, sample: 'all', min, max
});

export function createPenedosCombatPlans(common, platformer, room, eventVariables, campaignEntry = false) {
  const variableOf = (name, op, value) => platformer.scripts?.find(item => item.name === name)?.script
    ?.find(command => command.op === op && (value === undefined || command.value === value))?.variable;
  const health = variableOf('penedos_teste_contato_inimigo', 'add_variable');
  const token = variableOf('penedos_teste_checkpoint_interagir', 'add_variable');
  const crab = variableOf('penedos_crab_patrulhar', 'set_variable', 2);
  const moth = variableOf('penedos_moth_patrulhar', 'set_variable', 2);
  const slots = [health, token, crab, moth];
  if (slots.some(index => !Number.isSafeInteger(index) || index < 0 || index >= 64)
    || new Set(slots).size !== slots.length) throw Error('As variáveis de combate de Penedos estão ausentes no contrato.');
  const crabX = room.npcs?.find(npc => npc.name === 'Caranguejo · Penedos')?.position?.x;
  if (!Number.isSafeInteger(crabX)) throw Error('A posição de patrulha do caranguejo de Penedos está ausente.');

  const base = { ...common, stayInScope: true, eventVariables };
  const variable = (id, index, from, to, min, max = min) => ({
    ...stateRange(id, 'variable', from, to, min, max), index
  });
  const attack = (approach, enemy, otherEnemy) => {
    const attackAt = frames(approach);
    const sequence = [...approach, hold('b', 4), hold('idle', 35), hold('b', 3), hold('idle', 35)];
    const end = frames(sequence);
    return validatePlan({
      ...base,
      sequence,
      stateChecks: [
        variable('enemy-untouched-before-attack', enemy, 0, attackAt, 0),
        { ...variable('enemy-hit', enemy, attackAt, attackAt + 10, 1), sample: 'any' },
        variable('enemy-defeated', enemy, attackAt + 30, end, 2),
        variable('other-enemy-untouched', otherEnemy, 0, end, 0),
        variable('no-early-reward', token, 0, attackAt, 0),
        variable('single-token', token, attackAt + 10, end, 1),
        variable('health-preserved', health, 0, end, 3)
      ]
    });
  };

  const contact = [hold('right', 62), hold('idle', 60)];
  const contactEnd = frames(contact);
  const returnX = manifest.entry.x * 8 + room.player_collision_offset.x;
  const groundY = manifest.entry.y * 8 + room.player_collision_offset.y;

  const dashSequence = (approach, settle = 60) =>
    [hold('right', approach), hold('right_l', 1), hold('right', 6), hold('idle', settle)];
  const dashStart = 54;
  const pass = dashSequence(dashStart);
  const passEnd = frames(pass);
  // With the map-entry patrol phase, two more approach frames leave the
  // player within contact distance as the dash expires.
  const earlyDashStart = campaignEntry ? 50 : 48;
  const earlyDash = dashSequence(earlyDashStart, campaignEntry ? 58 : 60);
  const earlyDashEnd = frames(earlyDash);
  return {
    'attack-crab': attack([hold('right', 54)], crab, moth),
    'attack-moth-in-air': attack([
      hold('right', 27), hold('idle', 15), hold('a', 12), hold('idle', 2), hold('a', 5)
    ], moth, crab),
    'enemy-contact': validatePlan({
      ...base,
      sequence: contact,
      stateChecks: [
        stateRange('approaches-enemy', 'x', 48, 59, crabX - 40, crabX),
        stateRange('stays-on-ground-near-enemy', 'y', 48, 75, groundY),
        variable('health-before-contact', health, 0, 55, 3),
        variable('health-during-contact', health, 55, 75, 2, 3),
        variable('health-after-contact', health, 75, contactEnd, 2),
        stateRange('returned-to-entry', 'x', 75, contactEnd, returnX),
        variable('enemy-untouched', crab, 0, contactEnd, 0),
        variable('no-attack-reward', token, 0, contactEnd, 0)
      ]
    }),
    'dash-through-enemy': validatePlan({
      ...base,
      sequence: pass,
      movementChecks: [
        { id: 'dash-advances', axis: 'x', fromFrame: dashStart, toFrame: dashStart + 20, sample: 'any', minDelta: 40 }
      ],
      stateChecks: [
        // The patrol stays within two tiles of its anchor. Clear it with the whole player collider.
        stateRange('past-enemy', 'x', dashStart + 32, passEnd, crabX + 24, common.bounds.maxX),
        variable('health-preserved', health, 0, passEnd, 3),
        variable('enemy-untouched', crab, 0, passEnd, 0),
        variable('no-attack-reward', token, 0, passEnd, 0)
      ]
    }),
    'dash-ends-in-contact': validatePlan({
      ...base,
      sequence: earlyDash,
      movementChecks: [
        { id: 'reaches-patrol-during-dash', axis: 'x', fromFrame: earlyDashStart, toFrame: 62, sample: 'any', minDelta: 40 }
      ],
      stateChecks: [
        variable('health-during-dash', health, 0, 62, 3),
        variable('health-at-end-of-dash', health, 62, 75, 2, 3),
        variable('health-after-dash', health, 75, earlyDashEnd, 2),
        stateRange('returned-to-entry', 'x', 75, earlyDashEnd, returnX),
        variable('enemy-untouched', crab, 0, earlyDashEnd, 0),
        variable('no-attack-reward', token, 0, earlyDashEnd, 0)
      ]
    }),
    'dash-button-and-cooldown': validatePlan({
      ...base,
      sequence: [hold('b', 4), hold('idle', 14), hold('l', 2), hold('idle', 12), hold('l', 2), hold('idle', 32)],
      movementChecks: [
        { id: 'b-does-not-dash', axis: 'x', fromFrame: 0, toFrame: 18, sample: 'all', minDelta: -1, maxDelta: 1 },
        { id: 'l-triggers-dash', axis: 'x', fromFrame: 18, toFrame: 32, sample: 'end', minDelta: 40 },
        { id: 'repeat-respects-cooldown', axis: 'x', fromFrame: 32, toFrame: 66, sample: 'all', minDelta: 0, maxDelta: 20 }
      ],
      stateChecks: [variable('health-preserved', health, 0, 66, 3)]
    })
  };
}
