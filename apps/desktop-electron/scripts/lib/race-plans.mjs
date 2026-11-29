import { arenaContract } from './arena-plans.mjs';
import { validatePlan } from './gameplay-exploration.mjs';

export const raceScene = 'circuito_final';
export const raceCases = ['preparation-to-grid', 'race-with-boost', 'race-without-boost'];
export const racePrerequisites = { 'race-with-boost': 'preparation-to-grid', 'race-without-boost': 'preparation-to-grid' };

export function raceContract(contract) {
  const { preparation, boost } = arenaContract(contract);
  const menu = contract.menu_project.screens;
  const race = contract.racing_project?.rooms?.findIndex(room => room.name === raceScene);
  const results = menu.findIndex(screen => screen.name === 'corrida_resultados');
  const room = contract.racing_project?.rooms?.[race];
  const start = menu[preparation]?.items?.[0];
  const track = room?.topdown_track;
  const config = room?.config;
  const challenge = room?.challenge;
  const board = { time: challenge?.result_time_text_index, best: challenge?.result_best_text_index,
    place: challenge?.result_position_text_index, medal: challenge?.result_rating_text_index };
  if (!(race >= 0 && results >= 0) || !start?.enabled
    || !start.on_select?.some(step => step.op === 'warp_runtime' && step.runtime === 'racing' && step.room === race)
    || config?.presentation !== 'topdown' || track?.checkpoints?.length !== config.checkpoints_per_lap
    || !room.on_victory?.some(step => step.op === 'warp_runtime' && step.runtime === 'menu' && step.room === results)
    || challenge?.boost_variable_index !== boost
    || !Object.values(board).every(slot => Number.isSafeInteger(slot) && slot >= 0)) {
    throw Error('O contrato exportado da Corrida Final não corresponde ao percurso Farol.');
  }
  return { preparation, race, results, boost, board,
    path: track.path_points,
    laps: config.laps_to_win, gatesPerLap: track.checkpoints.length, finishAtZero: track.finish_at_zero,
    normalSpeed: config.max_speed_x256, finishers: room.actors.length + 1 };
}

export function createRacePlan(data, eventVariables, id) {
  if (!raceCases.includes(id)) throw Error('Cenário da corrida desconhecido: ' + id);
  if (id === 'preparation-to-grid') {
    return validatePlan({ schema: 1, scene: raceScene, bootFrames: 0,
      scope: { runtimeKind: 3, currentRoom: data.preparation },
      sequence: [{ strategy: 'idle', frames: 60 }, { strategy: 'a', frames: 4 }, { strategy: 'idle', frames: 120 }],
      stateChecks: [{ id: 'boost-carried-from-arena', source: 'variable', index: data.boost,
        fromFrame: 0, toFrame: 60, sample: 'all', min: 1, max: 1 }],
      destination: { runtimeKind: 7, currentRoom: data.race, afterFrame: 60,
        objective: { variable: data.boost, equals: 1 } } });
  }
  const { path, laps, gatesPerLap, finishAtZero, normalSpeed, finishers } = data;
  return validatePlan({ schema: 1, scene: raceScene, bootFrames: 0, eventVariables,
    scope: { runtimeKind: 7, currentRoom: data.race },
    raceDrive: { frames: 2200, countdown: 346, path, laps, gatesPerLap, finishAtZero,
      normalSpeed, finishers, boostUses: id === 'race-with-boost' ? 4 : 0 },
    destination: { runtimeKind: 3, currentRoom: data.results, afterFrame: 1,
      objective: { variable: data.boost, equals: 1 } } });
}
