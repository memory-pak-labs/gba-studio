import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from "electron";
import { join } from "node:path";
import { isStudioRenderer } from "./studioRendererOrigin.js";
import { ipcChannels } from "../shared/ipc.js";
import type { BuildFailureStage, FailureReport } from "../shared/failureSharing.js";
import { createFailureReport, diagnosticEndpoint, FailureSharing, makeFailureReport, type FailureEvidence } from "./failureSharing.js";
import { exportFailureDetails } from "./assetcInputError.js";
import { rendererFailureCode, RuntimeDiagnostics } from "./runtimeDiagnostics.js";

declare const __BUILD_DIAGNOSTICS_URL__: string;

export function registerFailureSharing(editorWindow: () => BrowserWindow | undefined) {
  let service: FailureSharing | undefined;
  let runtime: RuntimeDiagnostics | undefined;
  let readyContents: WebContents | undefined;
  let manual: FailureReport | null = null;
  const identity = () => ({editor: app.getVersion(), platform: process.platform, arch: process.arch});

  function editorURL(url: string) {
    return isStudioRenderer(url, app.getAppPath(), app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL);
  }
  function current() {
    if (!service) {
      const url = app.isPackaged ? __BUILD_DIAGNOSTICS_URL__ : process.env.GBA_STUDIO_DIAGNOSTICS_URL || __BUILD_DIAGNOSTICS_URL__;
      service = new FailureSharing(join(app.getPath("userData"), "failure-sharing-v1.json"),
        diagnosticEndpoint(url, app.isPackaged), (report, deliveryFailed, localMessage) => {
          if (readyContents && !readyContents.isDestroyed() && editorURL(readyContents.getURL())) {
            readyContents.send(ipcChannels.failureOffer, {report, deliveryFailed, ...(localMessage ? {localMessage} : {})});
          }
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
  function deliverRuntime() {
    const journal = runtime;
    if (!journal || !readyContents) return;
    for (const report of journal.reports()) {
      void current().capture(report, () => journal.acknowledge(report.id)).catch(() => {});
    }
  }
  function watch(window: BrowserWindow): void {
    if (!current().preferences().destination) return;
    if (!runtime) {
      runtime = new RuntimeDiagnostics(join(app.getPath("userData"), "runtime-diagnostics-v1.json"), identity());
      runtime.start();
      app.once("will-quit", () => runtime?.finish());
    }
    const contents = window.webContents;
    const clearReady = () => { if (readyContents === contents) readyContents = undefined; };
    let unresponsive = false;
    const markUnresponsive = () => {
      if (unresponsive || !editorURL(contents.getURL())) return;
      unresponsive = true;
      runtime?.record("WINDOW_UNRESPONSIVE");
    };
    const markResponsive = () => {
      if (!unresponsive || contents.isCrashed()) return;
      unresponsive = false;
      runtime?.healthy();
      deliverRuntime();
    };

    // Chromium's unresponsive event can depend on input. A foreground probe also
    // detects a stuck renderer during an operation while the user is waiting.
    const intervalMs = 3000;
    const timeoutMs = 10_000;
    let latestTick = Date.now();
    let probe: { startedAt: number } | undefined;
    const heartbeat = setInterval(() => {
      const now = Date.now();
      const tickGap = now - latestTick;
      latestTick = now;
      if (readyContents !== contents || !editorURL(contents.getURL()) || !window.isFocused() || !window.isVisible() ||
          tickGap < 0 || tickGap > intervalMs * 2) {
        probe = undefined;
        return;
      }
      if (probe) {
        if (now - probe.startedAt >= timeoutMs) markUnresponsive();
        return;
      }
      const currentProbe = {startedAt: now};
      probe = currentProbe;
      void contents.executeJavaScript("void 0").then(() => {
        if (probe === currentProbe) markResponsive();
      }).catch(() => { /* Navigation and process exits have their own signals. */ }).finally(() => {
        if (probe === currentProbe) probe = undefined;
      });
    }, intervalMs);
    heartbeat.unref();

    contents.on("did-start-navigation", details => {
      if (details.isMainFrame && !details.isSameDocument) {
        clearReady();
        probe = undefined;
        unresponsive = false;
      }
    });
    contents.on("unresponsive", markUnresponsive);
    contents.on("responsive", markResponsive);
    contents.on("render-process-gone", (_event, details) => {
      const cause = rendererFailureCode(details.reason);
      if (cause && editorWindow() === window) runtime?.record(cause);
      probe = undefined;
      unresponsive = false;
      clearReady();
    });
    contents.once("destroyed", () => {
      clearInterval(heartbeat);
      probe = undefined;
      clearReady();
    });
    window.once("session-end", () => runtime?.finish());
  }

  ipcMain.handle(ipcChannels.failurePreferences, event => requireEditor(event).preferences());
  ipcMain.handle(ipcChannels.failureAutomatic, (event, enabled, kind) => requireEditor(event).setAutomatic(enabled, kind));
  ipcMain.handle(ipcChannels.failureSend, async (event, id, description) => {
    const sent = await requireEditor(event).send(id, description);
    if (sent) deliverRuntime();
    return sent;
  });
  ipcMain.handle(ipcChannels.failureDismiss, (event, id) => {
    requireEditor(event).dismiss(id);
    deliverRuntime();
  });
  ipcMain.handle(ipcChannels.failureReady, event => {
    const sharing = requireEditor(event);
    readyContents = event.sender;
    runtime?.healthy();
    sharing.offerPending();
    deliverRuntime();
  });
  ipcMain.handle(ipcChannels.failureReportProblem, async event => {
    const sharing = requireEditor(event);
    if (!sharing.preferences().destination) return false;
    if (manual) {
      sharing.offerPending();
      return true;
    }
    const report = createFailureReport("manual", "USER_REPORTED", identity());
    manual = report;
    const captured = await sharing.capture(report, () => { manual = null; });
    if (!captured) manual = null;
    return captured;
  });

  function observe<Args extends unknown[], Result extends FailureEvidence>(stage: BuildFailureStage,
    action: (event: IpcMainInvokeEvent, ...args: Args) => Promise<Result>,
    inScope?: (...args: Args) => boolean) {
    return async (event: IpcMainInvokeEvent, ...args: Args) => {
      function record(evidence: FailureEvidence) {
        if (!fromEditor(event) || (inScope && !inScope(...args))) return;
        const report = makeFailureReport(stage, evidence, identity());
        if (!report) return;
        const hasLocalDetail = report.stage === "assetc" && report.cause === evidence.assetcCause ||
          (report.stage === "export" || report.stage === "web-export") && report.cause === evidence.exportCause;
        void current().capture(report, undefined, hasLocalDetail ? evidence.error : undefined)
          .catch(() => { /* Keep the original build outcome. */ });
      }
      let result: Result;
      try {
        result = await action(event, ...args);
      } catch (error) {
        record(exportFailureDetails(error));
        throw error;
      }
      record(result);
      return result;
    };
  }
  return {observe, watch};
}
