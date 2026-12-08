import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import { isStudioRenderer } from "./studioRendererOrigin.js";
import { ipcChannels } from "../shared/ipc.js";
import type { FailureStage } from "../shared/failureSharing.js";
import { diagnosticEndpoint, FailureSharing, makeFailureReport, type FailureEvidence } from "./failureSharing.js";

declare const __BUILD_DIAGNOSTICS_URL__: string;

export function registerFailureSharing(editorWindow: () => BrowserWindow | undefined) {
  let service: FailureSharing | undefined;
  function editorURL(url: string) {
    return isStudioRenderer(url, app.getAppPath(), app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL);
  }
  function current() {
    if (!service) {
      const url = app.isPackaged ? __BUILD_DIAGNOSTICS_URL__ : process.env.GBA_STUDIO_DIAGNOSTICS_URL || __BUILD_DIAGNOSTICS_URL__;
      service = new FailureSharing(join(app.getPath("userData"), "failure-sharing-v1.json"),
        diagnosticEndpoint(url, app.isPackaged), (report, deliveryFailed) => {
          const editor = editorWindow();
          if (editor && editorURL(editor.webContents.getURL())) editor.webContents.send(ipcChannels.failureOffer, {report, deliveryFailed});
        });
    }
    return service;
  }
  function fromEditor(event: IpcMainInvokeEvent) {
    return event.sender === editorWindow()?.webContents && !!event.senderFrame && event.senderFrame === event.sender.mainFrame && editorURL(event.senderFrame.url);
  }
  function requireEditor(event: IpcMainInvokeEvent) {
    if (!fromEditor(event)) throw new Error("Operação disponível apenas no editor.");
    return current();
  }
  ipcMain.handle(ipcChannels.failurePreferences, event => requireEditor(event).preferences());
  ipcMain.handle(ipcChannels.failureAutomatic, (event, enabled) => requireEditor(event).setAutomatic(enabled));
  ipcMain.handle(ipcChannels.failureSend, (event, id) => requireEditor(event).send(id));
  ipcMain.handle(ipcChannels.failureDismiss, (event, id) => requireEditor(event).dismiss(id));

  return function observe<Args extends unknown[], Result extends FailureEvidence>(stage: FailureStage,
    action: (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result>,
    inScope?: (...args: Args) => boolean) {
    return async (event: IpcMainInvokeEvent, ...args: Args) => {
      function record(evidence: FailureEvidence) {
        if (!fromEditor(event) || (inScope && !inScope(...args))) return;
        const report = makeFailureReport(stage, evidence, {editor: app.getVersion(), platform: process.platform, arch: process.arch});
        if (report) void current().capture(report).catch(() => { /* Keep the original build outcome. */ });
      }
      let result: Result;
      try {
        result = await action(event, ...args);
      } catch (error) {
        record({error: error instanceof Error ? error.message : String(error)});
        throw error;
      }
      record(result);
      return result;
    };
  };
}
