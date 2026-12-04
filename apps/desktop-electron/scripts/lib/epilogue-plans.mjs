import { councilContract } from './council-plans.mjs';
import { validatePlan } from './gameplay-exploration.mjs';

export const epilogueScene = 'epilogue';
export const epiloguePrerequisites = {
  'port-to-lighthouse': 'results-to-port',
  'lighthouse-to-title': 'port-to-lighthouse',
  'skip-port-to-title': 'results-to-port'
};

export function epilogueContract(contract) {
  const { path: councilPath } = councilContract(contract);
  const { screens, dialogue_lines: lines } = contract.menu_project;
  const room = name => contract.topdown_project.rooms.findIndex(entry => entry.name === name);
  const screen = name => screens.findIndex(entry => entry.name === name);
  const results = screen('corrida_resultados');
  const title = screen('title');
  const options = screen('title_options');
  const slots = screen('carregar_jogo');
  const languageScreen = screen('idioma_inicial');
  const startsAtLogo = contract.runtime_dispatch?.initial_scene === 'logo';
  const languageSelector = startsAtLogo && languageScreen >= 0 ? languageScreen : undefined;
  const port = room('porto_lumen');
  const lighthouse = room('farol_interior');
  const continueItem = screens[results]?.items[2];
  const commands = continueItem?.on_select ?? [];
  const campaignFinished = commands.find(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const phase = commands.findLast(step => step.op === 'set_variable' && step.value === 1)?.variable;
  const epilogueLines = commands.filter(step => step.op === 'show_dialogue').map(step => lines[step.dialogue]?.key);
  if ([results, title, options, slots, port, lighthouse].some(index => index < 0)
    || !continueItem?.enabled || !commands.some(step => step.op === 'warp_runtime' && step.runtime === 'topdown' && step.room === port)
    || !commands.some(step => step.op === 'jump_if_variable_equals' && step.variable === councilPath && step.value === 2)
    || !(campaignFinished >= 0 && campaignFinished < 16 && phase >= 16 && phase < 64)
    || epilogueLines.join() !== 'showcase_epilogue_community,showcase_epilogue_exploration,epilogo'
    || screens[title].items[0]?.target_screen !== options || screens[options].items[1]?.target_screen !== slots
    || !screens[slots].items[0]?.on_select?.some(step => step.op === 'load_game' && step.slot === 0)) {
    throw Error('O contrato exportado do epílogo não corresponde ao caminho dos resultados ao save final.');
  }
  return { results, title, options, slots, languageSelector, port, lighthouse, campaignFinished, phase, councilPath,
    councilLines: epilogueLines.slice(0, 2) };
}

export function createEpiloguePlans(data, probes, councilChoice) {
  const { results, title, port, lighthouse, campaignFinished, phase, councilPath, councilLines } = data;
  const councilLine = councilLines[councilChoice - 1];
  if (!councilLine) throw Error('O save da Corrida Final precisa trazer a escolha do Conselho.');
  const scenario = (runtimeKind, currentRoom, eventVariables, targetKind, targetRoom, afterFrame, steps, stateChecks) =>
    validatePlan({ schema: 1, scene: epilogueScene, bootFrames: 0, scope: { runtimeKind, currentRoom },
      eventVariables, sequence: steps.map(([strategy, frames]) => ({ strategy, frames })), stateChecks,
      destination: { runtimeKind: targetKind, currentRoom: targetRoom, afterFrame,
        objective: { variable: campaignFinished, equals: 1 } } });
  const check = (id, source, min, max, fromFrame, toFrame, sample = 'all') =>
    ({ id, source, min, max, fromFrame, toFrame, sample });
  const variable = (id, index, value, fromFrame, toFrame, sample) =>
    ({ ...check(id, 'variable', value, value, fromFrame, toFrame, sample), index });
  const dialogue = (id, equals, fromFrame, toFrame) =>
    ({ id, source: 'dialogueKey', equals, fromFrame, toFrame, sample: 'all' });
  return {
    'results-to-port': scenario(3, results, probes.menu, 0, port, 229, [
      ['idle', 30], ['down', 3], ['idle', 15], ['down', 3], ['idle', 15], ['a', 4], ['idle', 120],
      ['a', 4], ['idle', 15], ['a', 4], ['idle', 15], ['a', 4], ['idle', 120]
    ], [
      variable('awaiting-continue', campaignFinished, 0, 0, 66),
      variable('council-choice-carried', councilPath, councilChoice, 0, 66),
      variable('campaign-marked-completed', campaignFinished, 1, 190, 226),
      dialogue('council-ending-line', councilLine, 190, 208),
      check('council-line-ready', 'dialoguePageComplete', 1, 1, 190, 208),
      dialogue('epilogue-ending-line', 'epilogo', 215, 227),
      check('epilogue-line-ready', 'dialoguePageComplete', 1, 1, 215, 227)
    ]),
    'port-to-lighthouse': scenario(0, port, probes.topdown, 0, lighthouse, 350,
      Array.from({ length: 5 }, () => ['idle', 120]), [
        variable('port-tour-phase', phase, 1, 0, 240)
      ]),
    'lighthouse-to-title': scenario(0, lighthouse, probes.topdown, 3, title, 275,
      Array.from({ length: 4 }, () => ['idle', 120]), [
        variable('lighthouse-tour-phase', phase, 2, 0, 170),
        variable('tour-finished', phase, 3, 275, 307, 'any')
      ]),
    'skip-port-to-title': scenario(0, port, probes.topdown, 3, title, 84,
      [['idle', 80], ['b', 4], ['idle', 120]], [
        variable('port-tour-before-skip', phase, 1, 0, 80)
      ])
  };
}
