import { EventEmitter } from "node:events";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipcChannels } from "../shared/ipc.js";
import { registerFailureSharing } from "./failureSharingIpc.js";
import { AssetcInputError } from "./assetcInputError.js";

const host = vi.hoisted(() => ({
  directory: "",
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
}));
vi.mock("electron", () => ({
  app: { getPath: () => host.directory, getVersion: () => "0.1.0-rc.8", getAppPath: () => process.cwd(), once: vi.fn() },
  ipcMain: { handle: (name: string, handler: (...args: any[]) => unknown) => host.handlers.set(name, handler) }
}));
const url = pathToFileURL(join(process.cwd(), "dist/renderer/index.html")).href;
const editor = Object.assign(new EventEmitter(), {
  mainFrame: {url}, send: vi.fn(), getURL: () => url, isDestroyed: () => false, isCrashed: () => false,
  executeJavaScript: vi.fn<() => Promise<void>>()
});
const surface = Object.assign(new EventEmitter(), { webContents: editor, isFocused: vi.fn(() => true), isVisible: () => true });
const window = surface as unknown as BrowserWindow;
const event = {sender:editor,senderFrame:editor.mainFrame} as unknown as IpcMainInvokeEvent;
function register() {
  return registerFailureSharing(() => window);
}
beforeEach(() => {
  host.directory = mkdtempSync(join(tmpdir(), "gba-sharing-ipc-"));
  host.handlers.clear();
  editor.removeAllListeners();
  (window as unknown as EventEmitter).removeAllListeners();
  editor.send.mockClear();
  editor.executeJavaScript.mockReset().mockResolvedValue(undefined);
  surface.isFocused.mockReset().mockReturnValue(true);
  editor.mainFrame.url = url;
  vi.stubEnv("GBA_STUDIO_DIAGNOSTICS_URL", "https://diagnostics.example.test/v1/reports");
  vi.stubEnv("ELECTRON_RENDERER_URL", "");
});
afterEach(() => {
  editor.emit("destroyed");
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(host.directory, {recursive:true, force:true});
});
it("only the editor's own document can change consent, send or discard an occurrence", async () => {
  register();
  const handlers = [...host.handlers.values()];
  for (const invalid of [{...event, sender:{}}, {...event, senderFrame:{url}}]) {
    for (const handler of handlers) await expect(Promise.resolve().then(() => handler(invalid as IpcMainInvokeEvent, true))).rejects.toThrow();
  }
  editor.mainFrame.url = "https://example.test/";
  for (const handler of handlers) await expect(Promise.resolve().then(() => handler(event, true))).rejects.toThrow();
  editor.mainFrame.url = url;
  expect(host.handlers.get(ipcChannels.failurePreferences)!(event)).toMatchObject({automatic:false});
});
it("reports a blocking Play preflight once and preserves the caller's result or exception", async () => {
  const {observe} = register();
  host.handlers.get(ipcChannels.failureReady)!(event);
  const result = { ran:true, exitCode:1, error:"private diagnostic" };
  const doctor = observe("preflight", async (_event, _play: boolean) => result, play => play);
  expect(await doctor(event,false)).toBe(result);
  expect(editor.send).not.toHaveBeenCalled();
  expect(await doctor(event,true)).toBe(result);
  expect(editor.send.mock.calls[0][1].report).toMatchObject({stage:"preflight",cause:"UNKNOWN"});
  const error = new Error("private export details");
  const run = observe("web-export", async () => { throw error; });
  await expect(run(event)).rejects.toBe(error);
  expect(editor.send.mock.calls[1][1].report).toMatchObject({stage:"web-export"});
  expect(JSON.stringify(editor.send.mock.calls)).not.toContain("private");
});


it("keeps the asset filename in the local dialog when an export throws a typed failure", async () => {
  const {observe} = register();
  host.handlers.get(ipcChannels.failureReady)!(event);
  const error = new AssetcInputError('Arquivo "privado.png". Dimensões inválidas.', "INVALID_PNG_DIMENSIONS");
  const run = observe("web-export", async () => { throw error; });
  await expect(run(event)).rejects.toBe(error);
  const offer = editor.send.mock.calls[0][1];
  expect(offer.localMessage).toBe(error.message);
  expect(offer.report).toMatchObject({ stage: "assetc", cause: "INVALID_PNG_DIMENSIONS" });
  expect(JSON.stringify(offer.report)).not.toContain("privado.png");
});

it("offers a repeated unresponsive signal once, only after the editor recovers", () => {
  const {watch} = register();
  watch(window);
  host.handlers.get(ipcChannels.failureReady)!(event);
  editor.emit("unresponsive");
  editor.emit("unresponsive");
  expect(editor.send).not.toHaveBeenCalled();
  editor.emit("responsive");
  editor.emit("responsive");
  expect(editor.send).toHaveBeenCalledOnce();
  expect(editor.send.mock.calls[0][1].report).toMatchObject({stage: "runtime", cause: "WINDOW_UNRESPONSIVE"});
});


it("detects a frozen foreground renderer without a Chromium event and offers the report after its response", async () => {
  vi.useFakeTimers();
  let resume!: () => void;
  const probe = new Promise<void>(resolve => { resume = resolve; });
  editor.executeJavaScript.mockImplementationOnce(() => probe);
  const {watch} = register();
  watch(window);
  host.handlers.get(ipcChannels.failureReady)!(event);

  surface.isFocused.mockReturnValue(false);
  await vi.advanceTimersByTimeAsync(18_000);
  expect(editor.executeJavaScript).not.toHaveBeenCalled();

  surface.isFocused.mockReturnValue(true);
  await vi.advanceTimersByTimeAsync(18_000);
  expect(editor.executeJavaScript).toHaveBeenCalledOnce();
  expect(editor.send).not.toHaveBeenCalled();
  resume();
  await vi.advanceTimersByTimeAsync(0);
  expect(editor.send).toHaveBeenCalledOnce();
  expect(editor.send.mock.calls[0][1].report).toMatchObject({cause: "WINDOW_UNRESPONSIVE"});
});

it("shows the blocked scene locally and sends only a typed export code", async () => {
  const {observe} = register();
  host.handlers.get(ipcChannels.failureReady)!(event);
  const blocked = { error: "Cena particular excede o mapa.", exportCause: "SCENE_EXCEEDS_GBA_BACKGROUND_MAP" } as const;
  await observe("export", async () => blocked)(event);
  const offer = editor.send.mock.calls[0][1];
  expect(offer.localMessage).toBe(blocked.error);
  expect(offer.report).toMatchObject({ stage: "export", cause: blocked.exportCause });
  expect(JSON.stringify(offer.report)).not.toContain("particular");
});
