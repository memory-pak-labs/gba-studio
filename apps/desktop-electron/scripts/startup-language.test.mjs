import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildEngineExportProjectContract } from "../src/main/exportEngineProject.js";
import { bootPreviewRuntimeAtRoom, dispatchPreviewRuntimeAction, runPreviewRuntimeEvent, tickPreviewRuntime } from "../src/shared/previewRuntime.js";

const project = JSON.parse(readFileSync(new URL("../default-assets/templates/exemplo-gba/exemplo-gba.gba-project", import.meta.url)));
const languages = [["pt-BR", 0], ["en", 1], ["es", 2]];
const scene = name => project.rooms.find(room => room.name === name);

describe("idioma na abertura do Exemplo GBA", () => {
  it("leva o fim automático e o pulo da logo à mesma seleção", () => {
    const steps = scene("logo").runtime.config.steps;
    expect(steps.at(-1)).toMatchObject({ eventName: "logo_concluir", targetSceneIndex: -1 });
    expect(steps.filter(step => step.skippable).every(step => step.onSkipEventName === "logo_concluir")).toBe(true);
    const exported = buildEngineExportProjectContract(project);
    const menuIndex = exported.menu_project.screens.findIndex(screen => screen.name === "idioma_inicial");
    expect(menuIndex).toBeGreaterThanOrEqual(0);
    const screen = exported.menu_project.screens[menuIndex];
    expect(screen.items.map(item => item.label)).toEqual(["Português", "English", "Español"]);
    for (const [index, item] of screen.items.entries()) {
      expect(item.on_select.map(command => command.op).filter(op => op !== "set_player_direction")).toEqual([
        "set_variable", "set_dialogue_language", "warp_runtime"
      ]);
      expect(item.on_select[1].locale).toBe(index + 1);
      const introIndex = exported.cutscene_project.scenes.findIndex(value => value.name === "apresentacao_exemplo");
      expect(item.on_select.at(-1)).toMatchObject({ runtime: "cutscene", room: introIndex });
    }
  });

  it.each(languages)("aplica %s antes da apresentação e entra na abertura ao confirmar", (locale, index) => {
    const room = scene("idioma_inicial");
    let state = bootPreviewRuntimeAtRoom(project, room.name, { skipBootEvents: true });
    state = runPreviewRuntimeEvent(state, room.runtime.config.items[index].eventName);
    expect(state.currentRoom.name).toBe("apresentacao_exemplo");
    state = runPreviewRuntimeEvent(state, scene("apresentacao_exemplo").eventBindings.onInit);
    expect(state.dialogueLocale).toBe(locale);
    expect(state.variables.var_language).toBe(index);
    const intro = project.dialogues.find(line => line.key === "apresentacao_exemplo");
    expect(state.activeDialogue.text).toBe(intro.translations[locale]);
    for (let frame = 0; frame < 90 && state.currentRoom.name === "apresentacao_exemplo"; frame++) {
      state = dispatchPreviewRuntimeAction(state, "action");
      state = tickPreviewRuntime(state, 1000 / 60);
    }
    expect(state.currentRoom.name).toBe("abertura");
    expect(state.dialogueLocale).toBe(locale);
  });
});
