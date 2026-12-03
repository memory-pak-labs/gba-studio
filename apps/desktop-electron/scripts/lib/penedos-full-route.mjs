import { plannedFrameCount, validatePlan } from './gameplay-exploration.mjs';
import { penedosBeaconRoute } from './penedos-damage-plans.mjs';

export function createPenedosFullRoute(common, contract, eventVariables, platformerMotion) {
  const platformer = contract.platformer_project;
  const script = name => platformer.scripts?.find(item => item.name === name)?.script;
  const checkpoint = script('penedos_teste_checkpoint_interagir')?.find(command => command.op === 'set_variable')?.variable;
  const health = script('penedos_teste_queda')?.find(command => command.op === 'add_variable')?.variable;
  const warehouse = contract.point_click_project?.scenes?.findIndex(scene => scene.name === 'armazem_das_mares') ?? -1;
  const mapNode = contract.world_map_project?.nodes?.find(node => node.name === 'armazem');
  if (warehouse < 0 || !Number.isSafeInteger(mapNode?.required_variable) || mapNode.required_value !== 1
    || !Number.isSafeInteger(health) || !Number.isSafeInteger(checkpoint)) {
    throw Error('O contrato da rota de Penedos ao Armazém está incompleto.');
  }

  const { approach, activate } = penedosBeaconRoute();
  const sequence = [...approach, ...activate];
  let frame = plannedFrameCount({ sequence });
  const beaconFrame = plannedFrameCount({ sequence: approach }) + activate[0].frames;
  const glideIndex = approach.findIndex(step => step.strategy === 'right_r');
  const firstGlideStart = plannedFrameCount({ sequence: approach.slice(0, glideIndex) });
  const firstGlideEnd = firstGlideStart + approach[glideIndex].frames;
  function hold(strategy, frames) {
    sequence.push({ strategy, frames });
    const start = frame;
    frame += frames;
    return { start, end: frame };
  }
  function crossGap(glideFrames, settleFrames) {
    hold('right_a', 12);
    hold('right', 2);
    hold('right_a', 16);
    const glide = hold('right_r', glideFrames);
    const landing = hold('idle', settleFrames);
    return { glide, landing };
  }

  hold('right', 11);
  hold('idle', 45);
  hold('left', 1);
  hold('b', 4); // Clear the west patrol before climbing back through its level.
  hold('idle', 30);
  hold('left', 3);
  hold('idle', 16);
  hold('up', 10);
  const descend = hold('down', 6);
  const climb = hold('up', 17);
  hold('right', 11);
  const west = crossGap(48, 90);
  hold('right', 12);
  hold('right_a', 12);
  hold('right', 34);
  hold('idle', 50);
  const middle = crossGap(51, 90);
  hold('right', 24);
  // Land short of the exit trigger so the route can verify the landing
  // and the checkpoint before walking into the transition.
  const east = crossGap(18, 100);
  const exit = hold('right', 22);
  hold('idle', 120);

  const sample = (id, source, fromFrame, toFrame, min, max = min, mode = 'all') => ({
    id, source, fromFrame, toFrame, min, max, sample: mode
  });
  const variable = (id, index, from, to, value) => ({ ...sample(id, 'variable', from, to, value), index });
  const glideCheck = (id, { start, end }) => sample(id, 'gliding', start, end, 1, 1, 'any');
  return validatePlan({
    ...common,
    eventVariables: { ...eventVariables, platformerMotion },
    sequence,
    destination: {
      runtimeKind: 5, currentRoom: warehouse, afterFrame: exit.start,
      objective: { variable: mapNode.required_variable, equals: mapNode.required_value }
    },
    movementChecks: [
      { id: 'descends-ladder', axis: 'y', fromFrame: descend.start, toFrame: descend.end, sample: 'end', minDelta: 8 },
      { id: 'climbs-ladder', axis: 'y', fromFrame: climb.start, toFrame: climb.end, sample: 'end', maxDelta: -20 },
      { id: 'glides-forward', axis: 'x', fromFrame: west.glide.start, toFrame: west.glide.end, sample: 'end', minDelta: 75 },
      { id: 'controlled-descent', axis: 'y', fromFrame: west.glide.start, toFrame: west.glide.end, sample: 'end', minDelta: 30, maxDelta: 75 }
    ],
    stateChecks: [
      glideCheck('entry-glide', { start: firstGlideStart, end: firstGlideEnd }),
      variable('beacon-retained', checkpoint, beaconFrame, exit.start, 1),
      sample('down-uses-ladder', 'onLadder', descend.start, descend.end, 1),
      sample('up-uses-ladder', 'onLadder', climb.start, climb.end, 1),
      glideCheck('west-gap-glide', west.glide),
      sample('west-gap-cleared', 'x', west.landing.start, west.landing.end, 416, 455, 'end'),
      glideCheck('middle-gap-glide', middle.glide),
      sample('middle-gap-cleared', 'x', middle.landing.start, middle.landing.end, 728, 780, 'end'),
      glideCheck('east-gap-glide', east.glide),
      sample('east-gap-cleared', 'x', east.landing.start, east.landing.end, 900, 935, 'end'),
      variable('health-preserved-through-crossing', health, 0, exit.start, 3)
    ]
  });
}
