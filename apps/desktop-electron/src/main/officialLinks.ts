import { app, shell, type IpcMainInvokeEvent, type WebContents } from "electron";
import { officialLinks } from "../shared/officialLinks.js";
import { isStudioRenderer } from "./studioRendererOrigin.js";

export async function openOfficialLink(id: unknown): Promise<boolean> {
  const link = officialLinks.find(entry => entry.id === id);
  if (!link || !link.url.startsWith("https://")) return false;
  try {
    await shell.openExternal(link.url);
    return true;
  } catch {
    return false;
  }
}

export function openEditorLink(event: IpcMainInvokeEvent, editor: WebContents | undefined, id: unknown) {
  const frame = event.senderFrame;
  if (!editor || event.sender !== editor || !frame || frame !== editor.mainFrame) return false;
  if (!isStudioRenderer(frame.url, app.getAppPath(), app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL)) return false;
  return openOfficialLink(id);
}
