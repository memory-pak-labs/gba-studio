import { beforeAll, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
const exposeInMainWorld = vi.fn();
const on = vi.fn();
const removeListener = vi.fn();
const sendSync = vi.fn();

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld },
  ipcRenderer: {
    invoke,
    on,
    removeListener,
    send: vi.fn(),
    sendSync
  }
}));

beforeAll(async () => {
  vi.stubGlobal("window", { location: { href: "http://127.0.0.1:4321/player/runtime.html?desktopBattery=1" } });
  await import("./preload.js");
});

describe("official links", () => {
  it("forwards a single channel ID without exposing an arbitrary URL opener", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    await api.openOfficialLink("discord");
    expect(invoke).toHaveBeenLastCalledWith("app:open-official-link", "discord");
    expect(api).not.toHaveProperty("openExternal");
  });
});

describe("preload asset bridge", () => {
  it("forwards bounded recording operations without exposing renderer execution", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    const request = { windowID: 111, action: "begin", recordingID: "record-1" };
    await api.controlRomPlayerRecording(request);
    expect(invoke).toHaveBeenLastCalledWith("rom-player:recording", request);
    expect(api).not.toHaveProperty("executeJavaScript");
  });
  it("exposes only the scoped Play battery operations", () => {
    const battery = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudioPlayerBattery")?.[1];
    expect(Object.keys(battery).sort()).toEqual(["identity", "read", "write"]);
    sendSync.mockReturnValue({ ok: true, value: null });
    battery.write("record");
    expect(sendSync).toHaveBeenLastCalledWith("rom-player:battery", "write", "record");
  });
  it("exposes cartridge transactions without arbitrary commands or executable paths", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    const request = { projectPath: "/tmp/demo.gba-project", port: "usb-one", project: { data: {} } };
    await api.cartridgeWriter.prepare(request);
    expect(invoke).toHaveBeenLastCalledWith("cartridge:prepare", request);
    await api.cartridgeWriter.write("review-1");
    expect(invoke).toHaveBeenLastCalledWith("cartridge:write", "review-1");
    expect(Object.keys(api.cartridgeWriter).sort()).toEqual(["detect", "discard", "install", "onProgress", "prepare", "status", "write"]);
  });
  it("queries the current native fullscreen state and cleans up its subscription", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    await api.getWindowFullscreen();
    expect(invoke).toHaveBeenLastCalledWith("window:get-fullscreen");
    const listener = vi.fn();
    const unsubscribe = api.onWindowFullscreenChange(listener);
    const subscription = on.mock.calls.find(([channel]) => channel === "window:fullscreen-changed")?.[1];
    subscription({}, true);
    expect(listener).toHaveBeenLastCalledWith(true);
    unsubscribe();
    expect(removeListener).toHaveBeenLastCalledWith("window:fullscreen-changed", subscription);
  });

  it("forwards both a confirmed and canceled window close to the main process", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    await api.confirmWindowClose();
    expect(invoke).toHaveBeenLastCalledWith("window:confirm-close", true);
    await api.confirmWindowClose(false);
    expect(invoke).toHaveBeenLastCalledWith("window:confirm-close", false);
  });

  it("keeps sprite import and inspection available without development preparation tools", async () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    const request = { projectPath: "/tmp/demo.gba-project", destinationDirectory: "Assets/sprites" };
    await api.importAssets(request);
    expect(invoke).toHaveBeenCalledWith("assets:import", request);

    const inspection = { projectPath: request.projectPath, source: "Assets/sprites/player.png" };
    await api.inspectAssetFile(inspection);
    expect(invoke).toHaveBeenCalledWith("assets:inspect-file", inspection);
  });

  it("does not expose the retired preparation and draft promotion services to the renderer", () => {
    const api = exposeInMainWorld.mock.calls.find(([name]) => name === "gbaStudio")?.[1];
    for (const method of ["prepareControlledEntityAsset", "prepareSpriteDraft", "promoteSpriteDraft", "discardSpriteDraft"]) {
      expect(api, method).not.toHaveProperty(method);
    }
  });
});
