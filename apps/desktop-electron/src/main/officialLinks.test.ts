import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAppMenuTemplate } from "./appMenu.js";
import { openEditorLink, openOfficialLink } from "./officialLinks.js";
import { officialLinks } from "../shared/officialLinks.js";

const { openExternal, showErrorBox } = vi.hoisted(() => ({
  openExternal: vi.fn(), showErrorBox: vi.fn()
}));
vi.mock("electron", () => ({
  app: { isPackaged: true, getAppPath: () => process.cwd() },
  dialog: { showErrorBox }, shell: { openExternal }
}));

const destinations = [
  "https://www.gbastudio.dev.br",
  "https://discord.gg/cfxCkryC3",
  "https://www.reddit.com/r/gbastudio/",
  "https://www.instagram.com/gbastudiodev/",
  "https://www.youtube.com/@gbastudiodev",
  "https://github.com/memory-pak-labs/gba-studio",
  "https://matheusmelo.itch.io/gba-studio",
  "https://www.patreon.com/gbastudio"
];
const frame = { url: pathToFileURL(join(process.cwd(), "dist/renderer/index.html")).href };
const editor = { mainFrame: frame } as WebContents;
const event = { sender: editor, senderFrame: frame } as IpcMainInvokeEvent;
beforeEach(() => { vi.clearAllMocks(); openExternal.mockResolvedValue(undefined); });

describe("official links", () => {
  it("opens only the eight project destinations from the editor", async () => {
    for (const link of officialLinks) expect(await openEditorLink(event, editor, link.id)).toBe(true);
    expect(openExternal.mock.calls).toEqual(destinations.map(url => [url]));
  });

  it("rejects arbitrary URLs, coercion, inherited properties and invalid IDs", async () => {
    for (const id of [destinations[0], "file:///tmp/test", "javascript:void(0)", "constructor",
      "__proto__", "toString", "Discord", null, {}, ["discord"]]) {
      expect(await openOfficialLink(id)).toBe(false);
    }
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("rejects other windows, subframes, detached frames and navigated documents", async () => {
    expect(await openEditorLink(event, undefined, "discord")).toBe(false);
    expect(await openEditorLink(event, { ...editor } as WebContents, "discord")).toBe(false);
    for (const senderFrame of [null, { ...frame }]) {
      expect(await openEditorLink({ ...event, senderFrame } as IpcMainInvokeEvent, editor, "discord")).toBe(false);
    }
    const remote = { url: "https://example.org" };
    const other = { mainFrame: remote } as WebContents;
    expect(await openEditorLink({ sender: other, senderFrame: remote } as IpcMainInvokeEvent, other, "discord")).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it.each([true, false])("opens the same destinations in the native Help menu (Mac %s)", async isMac => {
    const sendCommand = vi.fn();
    const template = createAppMenuTemplate({ sendCommand, isMac, locale: "pt-BR" });
    const help = template.find(item => item.label === "Ajuda")!;
    const items = Array.isArray(help.submenu) ? help.submenu : [];
    const links = items.find(item => item.label === "Links oficiais")?.submenu;
    const entries = Array.isArray(links) ? links : [];
    for (const item of entries) await (item.click as () => void)();
    expect(openExternal.mock.calls).toEqual(destinations.map(url => [url]));
    expect(sendCommand).not.toHaveBeenCalled();
    expect(items.map(item => item.label)).toEqual(expect.arrayContaining(["Verificar atualizações...", "Reportar problema"]));
  });

  it("reports a failure if the default browser cannot open", async () => {
    openExternal.mockRejectedValueOnce(new Error("missing browser"));
    expect(await openOfficialLink("discord")).toBe(false);
  });
});
