import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";
import { isStudioRenderer } from "./studioRendererOrigin.js";
import { join } from "node:path";
import { cartridgeWriterChannels as channels, type CartridgePrepareRequest } from "../shared/cartridgeWriter.js";
import { CartridgeWriter } from "./cartridgeWriter.js";
import { ManagedCfbTool } from "./cfbTool.js";
import { cartridgeToolsRoot } from "./cfbBundle.js";
import { buildProjectRomArtifact } from "./webRomPipeline.js";

let writer: CartridgeWriter | undefined;
export function cartridgeWriteInProgress(): boolean { return writer?.isWriting ?? false; }

export function registerCartridgeWriterIpc(): void {
  const root = join(app.getPath("userData"), "cartridge-writer");
  writer = new CartridgeWriter({
    root, tool: new ManagedCfbTool(root, process.platform, process.arch, fetch, cartridgeToolsRoot(app.isPackaged, app.getAppPath(), process.resourcesPath)),
    build: request => buildProjectRomArtifact({ data: request.project.data, projectPath: request.projectPath }),
    progress: (owner, progress) => {
      const window = BrowserWindow.getAllWindows().find(w => w.webContents.id === owner);
      if (window && !window.isDestroyed()) window.webContents.send(channels.progress, progress);
    }
  });
  function owner(event: IpcMainInvokeEvent): number {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error("Solicitação do gravador fora da janela do editor.");
    if (!isStudioRenderer(event.senderFrame.url, app.getAppPath(), process.env.ELECTRON_RENDERER_URL)) throw new Error("Origem não autorizada para o gravador.");
    return event.sender.id;
  }
  ipcMain.handle(channels.status, event => writer!.status(owner(event)));
  ipcMain.handle(channels.install, event => { owner(event); return writer!.install(); });
  ipcMain.handle(channels.detect, event => { owner(event); return writer!.detect(); });
  ipcMain.handle(channels.prepare, (event, request: CartridgePrepareRequest) => writer!.prepare(owner(event), request));
  ipcMain.handle(channels.write, (event, token: string) => writer!.write(owner(event), token));
  ipcMain.handle(channels.discard, event => writer!.discard(owner(event)));
  app.on("web-contents-created", (_event, contents) => contents.once("destroyed", () => writer?.discard(contents.id)));
}
