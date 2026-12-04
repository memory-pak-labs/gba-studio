import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeConditionalSceneFlow } from "../src/shared/conditionalFlowAnalyzer.js";
import { buildEngineExportProjectContract } from "../src/main/exportEngineProject.js";
import { addExampleSceneSelector, EXAMPLE_SCENE_SELECTOR } from "./example-scene-selector.mjs";
import { promoteExemploGBAVerticeCampaign } from "./vertice-showcase-project.mjs";

const project = JSON.parse(readFileSync(new URL(
  "../default-assets/templates/exemplo-gba/exemplo-gba.gba-project", import.meta.url
), "utf8"));

describe("seletor de cenas do Exemplo GBA", () => {
  it("mantém uma cena própria após regenerar o template e preserva o mapa da pausa", () => {
    const regenerated = addExampleSceneSelector(project);
    expect(regenerated).toEqual(project);
    expect(analyzeConditionalSceneFlow(project).reachableScenes).toContain(EXAMPLE_SCENE_SELECTOR);
    const pause = project.rooms.find(room => room.name === "menu_start");
    expect(pause.runtime.config.items.map(item => item.targetScreenID)).toContain("mapa_menu");
    expect(pause.runtime.config.items.map(item => item.targetScreenID)).not.toContain(EXAMPLE_SCENE_SELECTOR);
    const selector = project.rooms.find(room => room.name === EXAMPLE_SCENE_SELECTOR);
    const destinations = selector.runtime.config.screens.flatMap(screen => screen.items.map(item => item.id));
    expect(selector.runtime.config.screens.map(screen => screen.items.length)).toEqual([5, 5, 5, 5, 3]);
    expect(destinations).toHaveLength(23);
    expect(new Set(destinations).size).toBe(23);
    expect(destinations).toEqual(expect.arrayContaining([
      "idioma_inicial", "porto_lumen", "penedos_vento", "mercado_suspenso", "arena_tatica", "circuito_final"
    ]));
  });

  it("regenera os recursos, o mapa de cenas e as cinco páginas aprovadas", () => {
    const regenerated = promoteExemploGBAVerticeCampaign(project);
    for (const collection of ["rooms", "scenas", "actors", "events"]) {
      const selectorEntries = data => data[collection].filter(entry =>
        entry.name === EXAMPLE_SCENE_SELECTOR || entry.roomName === EXAMPLE_SCENE_SELECTOR);
      expect(selectorEntries(regenerated)).toEqual(selectorEntries(project));
    }
    const selectorAssets = data => data.assets.filter(asset => asset.id.startsWith("seletor-"));
    expect(selectorAssets(regenerated)).toEqual(selectorAssets(project));
    expect(selectorAssets(project)).toHaveLength(34);
    expect(regenerated.editorState.sceneMapPositions[EXAMPLE_SCENE_SELECTOR])
      .toEqual(project.editorState.sceneMapPositions[EXAMPLE_SCENE_SELECTOR]);
  });

  it("exporta atalho, navegação e destinos válidos no modo desenvolvedor", () => {
    const exported = buildEngineExportProjectContract(project);
    const menu = exported.menu_project;
    const first = menu.screens[menu.scene_test_screen];
    expect(first.name).toBe(EXAMPLE_SCENE_SELECTOR);
    const pages = menu.screens.filter(screen => screen.name.startsWith(EXAMPLE_SCENE_SELECTOR));
    expect(pages).toHaveLength(5);
    expect(new Set(pages.map(page => page.resource_bank_group)).size).toBe(5);
    for (const [index, page] of pages.entries()) {
      if (index > 0) expect(menu.screens[page.previous_page_screen]).toBe(pages[index - 1]);
      if (index + 1 < pages.length) expect(menu.screens[page.next_page_screen]).toBe(pages[index + 1]);
      for (const [itemIndex] of page.items.entries()) {
        const selected = page.actors.filter(actor => actor.menu_item_index === itemIndex && actor.selected_only);
        expect(selected).toHaveLength(2);
        expect(selected.some(actor => actor.name.startsWith("seletor-previa-"))).toBe(true);
      }
    }
    for (const item of pages.flatMap(page => page.items)) {
      expect(item.on_select[0]).toMatchObject({ op: "scene_stack_clear" });
      if (item.target_screen !== undefined) {
        expect(menu.screens[item.target_screen].name).toBe("idioma_inicial");
      } else {
        expect(item.on_select.at(-1)).toMatchObject({ op: "warp_runtime", room: expect.any(Number) });
        expect(item.on_select.at(-1).room).toBeGreaterThanOrEqual(0);
      }
    }
    const port = first.items.find(item => item.label === "Porto de Lúmen");
    expect(port.on_select.at(-1)).toMatchObject({
      runtime: "topdown",
      room: exported.topdown_project.rooms.findIndex(room => room.name === "porto_lumen")
    });
    const locked = { ...project, settings: { ...project.settings, debug: { ...project.settings.debug, developerMode: false } } };
    expect(buildEngineExportProjectContract(locked).menu_project).not.toHaveProperty("scene_test_screen");
  });
});
