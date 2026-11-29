import { validatePlan } from './gameplay-exploration.mjs';

export const councilScene = 'conselho_guardia';
export const councilCases = ['protect-coast', 'explore-routes', 'cancel-and-reselect'];

export function councilContract(contract) {
  const novel = contract.visual_novel_project;
  const currentRoom = novel?.scenes?.findIndex(scene => scene.name === councilScene);
  const scene = novel?.scenes?.[currentRoom];
  const storm = contract.shmup_project?.waves?.findIndex(wave => wave.name === 'tempestade_inicial');
  const group = novel?.choice_groups?.[scene?.choice_group];
  const choices = group?.choices;
  const intro = scene?.on_enter?.find(step =>
    step.op === 'show_dialogue' && novel.dialogue_lines?.[step.dialogue]?.key === 'conselho_nara');
  const cell = contract.world_map_project?.nodes?.find(node => node.name === 'conselho');
  const bond = choices?.[1]?.script?.find(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const data = choices?.map(({ value, script }) => ({
    path: script?.find(step => step.op === 'set_variable' && step.value === value)?.variable,
    reward: script?.find(step => step.op === 'add_inventory_item')
  }));
  if (!intro || !(storm >= 0) || choices?.length !== 2 || choices[0].value !== 1 || choices[1].value !== 2
    || novel.dialogue_lines?.[group.line]?.key !== 'conselho'
    || cell?.required_value !== 1 || ![cell.required_variable, bond, data[0].path].every(Number.isSafeInteger)
    || data[0].path !== data[1].path || data[0].reward?.quantity !== 2 || data[1].reward?.quantity !== 1
    || data[0].reward.item === data[1].reward.item
    || !choices.every(choice => choice.script?.some(step =>
      step.op === 'warp_runtime' && step.runtime === 'shmup' && step.room === storm))) {
    throw Error('O contrato exportado do Conselho está incompleto ou usa outra sequência de escolhas.');
  }
  return { currentRoom, storm, cell: cell.required_variable, bond, path: data[0].path,
    gold: data[0].reward.item, compass: data[1].reward.item };
}

export function createCouncilPlan(data, eventVariables, id) {
  if (!councilCases.includes(id)) throw Error('Cenário do Conselho desconhecido: ' + id);
  const { currentRoom, storm, cell, bond, path, gold, compass } = data;
  const sequence = [], stateChecks = [];
  let frame = 0;
  function hold(strategy, frames) {
    sequence.push({ strategy, frames });
    frame += frames;
  }
  function tap(strategy, settle = 20) {
    hold(strategy, 4);
    hold('idle', settle);
  }
  function expect(id, source, value, index, fromFrame = frame - 4, sample = 'end') {
    stateChecks.push({ id, source, ...(index !== undefined && { index }), fromFrame, toFrame: frame,
      sample, min: value, max: value });
  }
  function dialogue(id, equals) {
    stateChecks.push({ id, source: 'dialogueKey', equals, fromFrame: frame - 4, toFrame: frame, sample: 'end' });
  }

  hold('idle', 80);
  const baseline = frame;
  dialogue('nara-arrival-line', 'conselho_nara');
  expect('cell-carried-from-usina', 'variable', 1, cell);

  tap('a');
  dialogue('advance-completes-nara-line', 'conselho_nara');
  expect('nara-line-complete', 'dialoguePageComplete', 1);

  // Holding the button that finishes the line must not accept the resulting prompt.
  hold('a', 52);
  hold('idle', 12);
  dialogue('council-choice-prompt', 'conselho');
  expect('two-choices-available', 'choiceCount', 2);
  expect('protection-selected-initially', 'selectedChoice', 0);

  if (id === 'explore-routes' || id === 'cancel-and-reselect') {
    tap('down');
    expect('navigation-selects-exploration', 'selectedChoice', 1);
  }
  if (id === 'cancel-and-reselect') {
    tap('b');
    dialogue('cancel-keeps-choice-available', 'conselho');
    expect('cancel-restores-default-selection', 'selectedChoice', 0);
    tap('right');
    expect('right-selects-exploration', 'selectedChoice', 1);
    tap('up');
    expect('up-returns-to-protection', 'selectedChoice', 0);
  } else if (id === 'explore-routes') {
    tap('down');
    expect('last-option-does-not-overflow', 'selectedChoice', 1);
  } else {
    tap('up');
    expect('first-option-does-not-underflow', 'selectedChoice', 0);
  }

  hold('idle', 90);
  expect('no-alliance-until-confirmed', 'variable', 0, bond, baseline, 'all');
  expect('no-pact-until-confirmed', 'variable', 0, path, baseline, 'all');
  for (const [label, index] of [['coins', gold], ['compass', compass]]) {
    stateChecks.push({ id: 'selection-does-not-award-' + label, source: 'inventory', index, relative: true,
      fromFrame: baseline, toFrame: frame, sample: 'all', min: 0, max: 0 });
  }
  tap('a', 14);
  const explore = id === 'explore-routes';
  expect('chosen-pact-committed', 'variable', explore ? 2 : 1, path);
  expect('alliance-recorded', 'variable', 1, bond);
  for (const [label, index, quantity] of [['coins', gold, explore ? 0 : 2], ['compass', compass, explore ? 1 : 0]]) {
    stateChecks.push({ id: 'reward-' + label, source: 'inventory', index, relative: true,
      fromFrame: baseline, toFrame: frame, sample: 'end', min: quantity, max: quantity });
  }
  const afterFrame = frame;
  hold('idle', 120);
  return validatePlan({ schema: 1, scene: councilScene, bootFrames: 0, scope: { runtimeKind: 9, currentRoom },
    eventVariables, sequence, stateChecks,
    destination: { runtimeKind: 4, currentRoom: storm, afterFrame, objective: { variable: bond, equals: 1 } } });
}
