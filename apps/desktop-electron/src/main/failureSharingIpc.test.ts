import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipcChannels } from "../shared/ipc.js";
import { registerFailureSharing } from "./failureSharingIpc.js";

const host = vi.hoisted(() => ({
  directory: "",
  handlers: new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
}));
vi.mock("electron", () => ({
  app: { getPath: () => host.directory, getVersion: () => "0.1.0-rc.8", getAppPath: () => process.cwd() },
  ipcMain: { handle: (name: string, handler: (...args: any[]) => unknown) => host.handlers.set(name, handler) }
}));
const url = pathToFileURL(join(process.cwd(), "dist/renderer/index.html")).href;
const editor = { mainFrame: {url}, send: vi.fn(), getURL: () => url };
const event = {sender:editor,senderFrame:editor.mainFrame} as unknown as IpcMainInvokeEvent;
function register() {
  return registerFailureSharing(() => ({webContents:editor} as unknown as BrowserWindow));
}
beforeEach(() => {
  host.directory = mkdtempSync(join(tmpdir(), "gba-sharing-ipc-"));
  host.handlers.clear(); editor.send.mockClear(); editor.mainFrame.url = url;
  vi.stubEnv("GBA_STUDIO_DIAGNOSTICS_URL", "https://diagnostics.example.test/v1/reports");
  vi.stubEnv("ELECTRON_RENDERER_URL", "");
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(host.directory, {recursive:true, force:true}); });
it("only the editor's own document can change consent, send or discard an occurrence", () => {
  register();
  const handlers = [...host.handlers.values()];
  for (const invalid of [{...event, sender:{}}, {...event, senderFrame:{url}}]) {
    for (const handler of handlers) expect(() => handler(invalid as IpcMainInvokeEvent, true)).toThrow();
  }
  editor.mainFrame.url = "https://example.test/";
  for (const handler of handlers) expect(() => handler(event, true)).toThrow();
  editor.mainFrame.url = url;
  expect(host.handlers.get(ipcChannels.failurePreferences)!(event)).toMatchObject({automatic:false});
});
it("reports a blocking Play preflight once and preserves the caller's result or exception", async () => {
  const observe = register();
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
