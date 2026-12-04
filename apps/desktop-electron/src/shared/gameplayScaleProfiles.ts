import { GBA_VIEWPORT_PIXELS } from "./focusSceneViewport.js";
import { gbaTileSizePx } from "./gbaRendering.js";
import { ROOM_SCALE_PROFILES, type RoomScaleProfileID } from "./roomScaleProfiles.js";
import { isometricGameplayModeForSceneTypeChoice, normalizeSceneTypeId, sceneTypeLabel, sceneTypeSelectionValue } from "./sceneTypes.js";

const labels = ["Plano amplo", "Plano equilibrado", "Plano próximo"] as const;

const catalog = {
  racing: {
    axis: "width",
    subject: "Largura visível do carro na largada",
    sizes: [16, 24, 32],
    guidance: "Dimensione a pista e os rivais pelo carro. Confira a leitura das curvas com a vista de cima ou a visão traseira escolhida na cena."
  },
  luta: {
    axis: "height",
    subject: "Altura visível do lutador em guarda",
    sizes: [40, 56, 64],
    guidance: "Alinhe os pés dos lutadores ao piso. Confira se os dois cabem na arena com golpes, saltos e HUD."
  },
  battleRpg: {
    axis: "height",
    subject: "Altura visível de um aliado em repouso",
    sizes: [32, 48, 56],
    guidance: "Componha aliados, inimigos e efeitos junto aos comandos da batalha. Reserve espaço para os alvos e os números de dano."
  },
  dungeonCrawler: {
    axis: "height",
    subject: "Altura visível do inimigo na arte de perto",
    sizes: [32, 48, 60],
    guidance: "Prepare as variações de distância do inimigo e alinhe portas e paredes à grade do mapa e à perspectiva da primeira pessoa."
  },
  shmup: {
    axis: "height",
    subject: "Altura visível da nave em voo normal",
    sizes: [16, 24, 32],
    guidance: "Dimensione inimigos e projéteis pela nave. Deixe rotas de desvio e separe o contraste dos tiros do fundo em movimento."
  },
  isometricAdventure: {
    axis: "height",
    subject: "Altura visível do aventureiro em repouso",
    sizes: [24, 36, 48],
    guidance: "Alinhe os pés dos atores aos losangos do piso. Confira portas, rampas e oclusão nos mesmos eixos da projeção."
  },
  isometricTactical: {
    axis: "height",
    subject: "Altura visível de uma unidade em repouso",
    sizes: [24, 32, 48],
    guidance: "Alinhe cada unidade ao centro da célula. Mantenha seleção, alcance e unidades vizinhas legíveis em diferentes alturas."
  }
} as const;

export type GameplayScaleType = keyof typeof catalog;
export const GAMEPLAY_SCALE_TYPES = Object.keys(catalog) as GameplayScaleType[];

export function gameplayScaleType(sceneType: string): GameplayScaleType | undefined {
  return Object.hasOwn(catalog, sceneType) ? sceneType as GameplayScaleType : undefined;
}

export function scaleSceneType(sceneType: string, runtime: unknown): string {
  const config = (runtime as { config?: { gameplayMode?: string } } | undefined)?.config;
  return sceneTypeSelectionValue(normalizeSceneTypeId(sceneType, sceneType),
    isometricGameplayModeForSceneTypeChoice(sceneType) ?? config?.gameplayMode);
}

export function gameplayScaleOptions(sceneType: GameplayScaleType) {
  const { axis, subject, sizes, guidance } = catalog[sceneType];
  return {
    sceneType,
    label: sceneTypeLabel(sceneType),
    profiles: ROOM_SCALE_PROFILES.map(({ id }, index) => ({
      sceneType,
      id,
      label: labels[index],
      reference: { axis, subject, pixels: sizes[index] },
      viewport: { ...GBA_VIEWPORT_PIXELS, scale: 1 as const },
      tileSizePx: gbaTileSizePx,
      guidance
    }))
  };
}

export function gameplayScaleBrief(sceneType: GameplayScaleType, id: RoomScaleProfileID) {
  return gameplayScaleOptions(sceneType).profiles.find(profile => profile.id === id)!;
}
