/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { officialLinks, officialLinksText } from "../shared/officialLinks";
import { localeOptions, StudioI18nProvider } from "./i18n";
import { WelcomeScreen } from "./WelcomeScreen";
import { SettingsInterfaceSection } from "./SettingsInterfaceSection";

const open = vi.fn();
beforeEach(() => {
  localStorage.setItem("gbaStudio.locale", "pt-BR");
  vi.stubGlobal("gbaStudio", { getRecentProjects: async () => [], openOfficialLink: open.mockResolvedValue(true) });
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each(["welcome", "settings"])("shows all official links with icons and sends only their IDs in %s", async view => {
  render(<StudioI18nProvider>{view === "settings" ? <SettingsInterfaceSection /> :
    <WelcomeScreen status="" onCreateProject={vi.fn()} onOpenProject={vi.fn()} onOpenRecentProject={vi.fn()} />}
  </StudioI18nProvider>);
  const section = within(screen.getByRole("region", { name: "Comunidade e links oficiais" }));
  const buttons = section.getAllByRole("button");
  expect(buttons).toHaveLength(8);
  expect(section.getByRole("button", { name: "Discord" })).toBeVisible();
  for (const button of buttons) {
    expect(button.querySelector(".official-link-icon")).toBeTruthy();
    fireEvent.click(button);
  }
  expect(open.mock.calls).toEqual(officialLinks.map(link => [link.id]));
  open.mockRejectedValueOnce(new Error("IPC failed"));
  fireEvent.click(buttons[1]);
  expect(await section.findByRole("alert")).toHaveTextContent("navegador");
  fireEvent.click(buttons[0]);
  expect(section.queryByRole("alert")).toBeNull();
});

it("supplies a localized section, menu, site name and failure for every supported language", () => {
  const english = officialLinksText("en-US");
  for (const { locale } of localeOptions) {
    const copy = officialLinksText(locale);
    for (const key of ["title", "menu", "site", "error"] as const) expect(copy[key].trim()).not.toBe("");
    if (locale !== "en-US") expect(copy.title).not.toBe(english.title);
  }
  expect(officialLinksText("invalid")).toEqual(english);
});
