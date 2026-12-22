/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveSettingsWorkspacePresentation } from "../shared/settingsWorkspace";
import { StudioI18nProvider } from "./i18n";
import { SettingsWorkspace } from "./settingsWorkspace";

const handlers = {
  pathValidation: null, pathValidationRunning: false, engineStatus: null,
  doctorResult: null, doctorRunning: false, buildDryRunResult: null,
  buildDryRunRunning: false, hasEngineAssetc: false, hasEngineBuild: false,
  onUpdateSetting: vi.fn(), onSelectPath: vi.fn(), onValidatePaths: vi.fn(),
  onResetSection: vi.fn(), onRunEngineDoctor: vi.fn(), onRunEngineBuildDryRun: vi.fn()
};
afterEach(() => { cleanup(); window.localStorage.clear(); vi.clearAllMocks(); });

describe("settings presentation localization", () => {
  it.each([
    ["pt-BR", "Controles", "Baixo", "Teclado do Play integrado"],
    ["en-US", "Controls", "Down", "Built-in Play keyboard"],
    ["es-ES", "Controles", "Abajo", "Teclado del Play integrado"]
  ])("localizes keyboard directions and the section summary in %s", (locale, title, down, summary) => {
    window.localStorage.setItem("gbaStudio.locale", locale);
    render(<StudioI18nProvider><SettingsWorkspace presentation={deriveSettingsWorkspacePresentation({ settings: {} })} {...handlers} /></StudioI18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`${title}(?: |$)`) }));
    expect(screen.getByLabelText(down)).toHaveValue("ArrowDown,s");
    expect(document.getElementById("settings-section-controls")).toHaveTextContent(summary);
    expect(screen.queryByLabelText("Bass")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: down } });
    expect(screen.getByRole("button", { name: new RegExp(`^(?:Open|Abrir) ${title}`) })).toBeInTheDocument();
    expect(handlers.onUpdateSetting).not.toHaveBeenCalled();
  });
  it.each([
    ["pt-BR", "Top-down", "Calmo", "Sem jogador automático"],
    ["en-US", "Top-down", "Calm", "No automatic player"],
    ["es-ES", "Vista cenital", "Tranquilo", "Sin jugador automático"]
  ])("localizes scene metadata and preserves authored sprite references in %s", (locale, title, preset, empty) => {
    window.localStorage.setItem("gbaStudio.locale", locale);
    const data = { settings: {}, assets: [{ name: "Buscar cenas", kind: "Sprite" }] };
    render(<StudioI18nProvider><SettingsWorkspace scope="scene" presentation={deriveSettingsWorkspacePresentation(data)} {...handlers} /></StudioI18nProvider>);
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(preset) })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: empty })).toHaveValue("");
    expect(screen.getByRole("option", { name: "Buscar cenas" })).toHaveValue("Buscar cenas");
    expect(screen.queryByRole("option", { name: "Search scenes" })).not.toBeInTheDocument();
  });
  it("searches translated settings labels in English", () => {
    window.localStorage.setItem("gbaStudio.locale", "en-US");
    render(<StudioI18nProvider><SettingsWorkspace presentation={deriveSettingsWorkspacePresentation({ settings: {} })} {...handlers} /></StudioI18nProvider>);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "offline translation" } });
    expect(screen.getByRole("button", { name: "Open Offline translation" })).toBeInTheDocument();
  });
});

it("finds the official links in Interface by channel name or localized section title", () => {
  window.localStorage.setItem("gbaStudio.locale", "en-US");
  render(<StudioI18nProvider><SettingsWorkspace presentation={deriveSettingsWorkspacePresentation({ settings: {} })} {...handlers} /></StudioI18nProvider>);
  for (const query of ["discord", "official links", "youtube", "itch.io"]) {
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: query } });
    const result = screen.getByRole("button", { name: "Open Community and official links" });
    fireEvent.click(result);
    const channel = query === "official links" ? "Website" : new RegExp(query, "i");
    expect(screen.getByRole("button", { name: channel })).toHaveFocus();
  }
});
