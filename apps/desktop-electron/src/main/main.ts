import { registerFailureSharing } from "./failureSharingIpc.js";
import { ExportBudgetError, exportFailureDetails } from "./assetcInputError.js";
import { AudioPreviewSession } from "./engineAudioPreview.js";
import type { PrepareAudioPreviewRequest } from "../shared/audioPreview.js";
import type { OpenDialogOptions, SaveDialogOptions } from "electron";
import { isAppLocale, localizeNativeDialog } from "./nativeUiLocale.js";
import { createSceneAnalysisService, JevDecisionProvider } from "./sceneAnalysisService.js";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { canRestartForAppUpdate, createAppUpdateService, supportsIntegratedUpdates } from "./appUpdates.js";
import { writeFile } from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from "electron";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { prepareEngineProjectExport, resolveSmokeEngineExportRoot } from "./exportEngineProject.js";
import { prepareWebProjectExport, resolveSmokeWebExportRoot, writeWebProjectExport } from "./exportWebProject.js";
import { buildProjectRomArtifact } from "./webRomPipeline.js";
import { launchRomInEmulator } from "./launchRomInEmulator.js";
import { openRomPlayerWindow, resolveWebPlayerRoot } from "./romPlayerWindow.js";
import { controlRomPlayerRecording } from "./romPlayerRecording.js";
import { openEditorLink } from "./officialLinks.js";
import { installAppMenu } from "./appMenu.js";
import { createProjectSaveQueue } from "./projectSaveQueue.js";
import { writeEngineSchemaExport } from "./engineProjectExport.js";
import { projectPersistentBuildCacheEnabled } from "./engineBuildCache.js";
import { PlayRomCache, type PlayRomInputs } from "./playRomCache.js";
import { writeProjectMemoryReport } from "./projectMemoryReport.js";
import { writeRomOccupancyArtifact } from "./romOccupancyArtifact.js";
import { readProjectEnginePackPath } from "../shared/engineRomPipeline.js";
import { inspectEnginePack, readEnginePackVersion, runSelectedEnginePackBuild, runSelectedEnginePackBuildDryRun, runSelectedEnginePackDoctor } from "./enginePack.js";
import { AUDIO_IMPORT_EXTENSIONS, copyFilesIntoProjectAssets, copyReferenceImageIntoProjectAssets, createBlankModAsset, reimportFileIntoProjectAsset } from "./importAssets.js";
import { IMAGE_IMPORT_EXTENSIONS } from "./assetImageImport.js";
import { importTransitionMask } from "./transitionMaskImport.js";
import { importGifAnimationIntoProjectAssets } from "./gifAnimationImport.js";
import { inspectAssetFile } from "./inspectAssetFile.js";
import { readTrackerModuleForEditing } from "./trackerModuleImport.js";
import { prepareTiledMapImport } from "./importTiledMap.js";
import {
  fetchPluginRepository,
  installPluginFromRepositoryEntry,
  installPluginIntoProject,
  loadProjectPlugins
} from "./gbaStudioPluginLoader.js";
import { serializeProjectPluginRegistry } from "../shared/gbaStudioPlugins.js";
import { loadLaunchProject, resolveLaunchProject, resolveCurrentLaunchProjectPath, resolveLaunchProjectPath } from "./launchProject.js";
import { preloadScriptPath } from "./mainPaths.js";
import { projectOpenDialogOptions, projectSaveDialogOptions } from "./projectDialogs.js";
import { decodeSoundEffectWithElectron } from "./electronSoundEffectDecoder.js";
import { SFX_EXTENSIONS } from "./soundEffectImport.js";
import { resolveAudioSampleRate } from "../shared/audioContract.js";
import { occupiedProjectDestinationMessage, openProjectFile, resolveProjectSaveDestination, saveProjectFileAtomically } from "./projectPersistence.js";
import { translateStudioMessage } from "../shared/studioUiMessages.js";
import { createExternalAssetWatcher, type ExternalAssetWatcher } from "./externalAssetWatcher.js";
import { publishEnginePackRomToProjectRoot } from "./projectRomPublication.js";
import { analyzePreparedProjectBudget } from "./projectBudgetAnalysis.js";
import { listRecentProjects } from "./recentProjects.js";
import { configureSmokeDevToolsPort, isPreviewVisualSmokeMode, previewVisualSmokeUrl } from "./smoke.js";
import { registerRecentProjectDocument, resolveSmokeProjectSavePath } from "./smokePaths.js";
import { validateSettingsPathTargets } from "./settingsPathValidation.js";
import { resolveMainWindowBounds, resolveMainWindowChrome } from "./windowOptions.js";
import { createWindowCloseGuard } from "./windowCloseGuard.js";
import { cartridgeWriteInProgress, registerCartridgeWriterIpc } from "./cartridgeWriterIpc.js";
import { registerDesktopAssetProtocol } from "./desktopAssetProtocol.js";
import {
  registerTranslationModelProtocol,
  registerTranslationModelProtocolScheme,
  registerTranslationPackIpcHandlers
} from "./translationPacks.js";
import { prepareAudioExport } from "../shared/audioWorkspace.js";
import { prepareDialogueExport } from "../shared/dialoguesWorkspace.js";
import { prepareEventExport } from "../shared/eventsWorkspace.js";
import { createCodexMcpServerRegistration, createMcpServerRegistration } from "../shared/mcpSettings.js";
import { createLocalMcpRegistrationInput } from "./mcpRegistration.js";
import { parseMcpServerArguments } from "../mcp/mcpServerArguments.js";
import { runMcpServer } from "../mcp/mcpServer.js";
import { runCli } from "../cli/runCli.js";
import {
  ipcChannels,
  type AnalyzeProjectBudgetRequest,
  type EnginePackInvocationOptions,
  type ExportAudioRequest,
  type ExportDialogueRequest,
  type FetchPluginRepositoryRequest,
  type InstallPluginFromCatalogRequest,
  type ExportEngineProjectRequest,
  type ExternalAssetChangeEvent,
  type ExportEventRequest,
  type ExportWebProjectRequest,
  type GenerateSpriteReferenceAssetRequest,
  type ImportAssetsRequest,
  type InspectAssetFileRequest,
  type ImportTiledMapRequest,
  type InstallProjectPluginRequest,
  type LaunchRomInEmulatorRequest,
  type LoadProjectPluginsRequest,
  type McpServerRegistrationRequest,
  type OpenProjectResult,
  type OpenRomPlayerWindowRequest,
  type SaveProjectRequest,
  type SelectPathRequest,
  type ValidateSettingsPathsRequest
} from "../shared/ipc.js";
import type { WindowDocumentState } from "../shared/windowDocumentState.js";
import { DEFAULT_APP_LOCALE } from "../shared/appLocale.js";
import { configureRendererCompilation } from "./rendererCompilation.js";

configureRendererCompilation(app);
configureSmokeDevToolsPort();
registerTranslationModelProtocolScheme();

let appLocale: string = DEFAULT_APP_LOCALE;
let editorWindow: BrowserWindow | undefined;
const projectSaves = createProjectSaveQueue();
function showLocalizedOpenDialog(options: OpenDialogOptions) {
  return dialog.showOpenDialog(localizeNativeDialog({ buttonLabel: "Abrir", ...options }, appLocale));
}
function showLocalizedSaveDialog(options: SaveDialogOptions) {
  return dialog.showSaveDialog(localizeNativeDialog({ buttonLabel: "Salvar", ...options }, appLocale));
}
ipcMain.handle(ipcChannels.openOfficialLink, (event, id: unknown) =>
  openEditorLink(event, targetWindow()?.webContents, id)
);

ipcMain.handle(ipcChannels.setAppLocale, (_event, locale: unknown) => {
  if (!isAppLocale(locale)) throw new Error("Unsupported application locale.");
  appLocale = locale;
  installAppMenu(locale, () => editorWindow);
});

const mcpServerMode = process.argv.includes("--mcp");
const cliPosition = process.argv.indexOf("--cli");
const headlessMode = mcpServerMode || cliPosition >= 0;

const windowCloseGuards = new WeakMap<BrowserWindow, ReturnType<typeof createWindowCloseGuard>>();
const windowDocumentStates = new WeakMap<BrowserWindow, WindowDocumentState>();
let appUpdates: ReturnType<typeof createAppUpdateService> | undefined;
let pendingExternalProjectOpen: OpenProjectResult | null = null;
let externalAssetWatcher: ExternalAssetWatcher | null = null;
const desktopAssetProjectRoots = new Set<string>();

function targetWindow(): BrowserWindow | undefined {
  return editorWindow && !editorWindow.isDestroyed() ? editorWindow : undefined;
}

function deliverExternalProjectOpen(result: OpenProjectResult): void {
  const window = targetWindow();
  if (!window || window.webContents.isLoading()) {
    pendingExternalProjectOpen = result;
    return;
  }

  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  window.webContents.send(ipcChannels.externalProjectOpen, result);
}

function watchProjectAssets(projectPath: string): void {
  externalAssetWatcher?.dispose();
  externalAssetWatcher = null;
  const event: Omit<ExternalAssetChangeEvent, "relativePaths"> = { projectPath };
  try {
    externalAssetWatcher = createExternalAssetWatcher({
      assetsRoot: join(dirname(projectPath), "Assets"),
      onChange: (relativePaths) => {
        const window = targetWindow();
        if (!window || window.isDestroyed() || window.webContents.isLoading()) return;
        window.webContents.send(ipcChannels.externalAssetChange, { ...event, relativePaths });
      }
    });
  } catch {
    // A project without a readable Assets folder remains usable; explicit import still works.
  }
}

async function openExternalProject(projectPath: string): Promise<void> {
  const result = await loadLaunchProject(projectPath);
  deliverExternalProjectOpen(result);
}

function registerRecentProject(result: OpenProjectResult): void {
  if (!result.error && !result.canceled && result.path && result.project) {
    desktopAssetProjectRoots.add(resolve(dirname(result.path)));
    registerRecentProjectDocument(result.path, path => app.addRecentDocument(path));
    watchProjectAssets(result.path);
  }
}

function loadRendererSurface(window: BrowserWindow, query?: Record<string, string>): void {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    Object.entries(query ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));
    void window.loadURL(url.toString());
    return;
  }

  void window.loadFile(join(__dirname, "../renderer/index.html"), query ? { query } : undefined);
}

function createWindow(): BrowserWindow {
  const mainWindowBounds = resolveMainWindowBounds(screen.getPrimaryDisplay().workAreaSize);
  const window = new BrowserWindow({
    ...mainWindowBounds,
    ...resolveMainWindowChrome(process.platform),
    show: false,
    title: "GBA Studio",
    backgroundColor: "#151719",
    webPreferences: {
      preload: preloadScriptPath(__dirname),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  editorWindow = window;
  watchEditorFailures(window);
  window.on("closed", () => {
    if (editorWindow === window) editorWindow = undefined;
  });
  const closeGuard = createWindowCloseGuard(() => {
    window.webContents.send(ipcChannels.appCommand, "window:request-close");
  });

  window.once("ready-to-show", () => {
    if (window.isDestroyed()) return;
    if (!window.isMaximized()) window.maximize();
    window.show();
    window.focus();
  });

  window.on("close", (event) => {
    if (cartridgeWriteInProgress()) {
      event.preventDefault();
      return;
    }
    if (!window.webContents.isCrashed() && appUpdates?.state().status !== "installing") closeGuard.handleClose(event);
  });
  windowCloseGuards.set(window, closeGuard);

  window.on("enter-full-screen", () => {
    window.webContents.send(ipcChannels.windowFullscreenChanged, true);
  });
  window.on("leave-full-screen", () => {
    window.webContents.send(ipcChannels.windowFullscreenChanged, false);
  });

  loadRendererSurface(window);

  window.webContents.once("did-finish-load", () => {
    if (!pendingExternalProjectOpen) return;
    const pending = pendingExternalProjectOpen;
    pendingExternalProjectOpen = null;
    deliverExternalProjectOpen(pending);
  });

  return window;
}

ipcMain.handle(ipcChannels.getWindowFullscreen, (event) =>
  BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false
);

ipcMain.handle(ipcChannels.confirmWindowClose, (event, confirmed = true) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) return;

  const closeGuard = windowCloseGuards.get(window);
  if (!confirmed) {
    closeGuard?.cancelClose();
    return;
  }

  const resumeAppQuit = closeGuard?.confirmClose();
  window.close();
  if (resumeAppQuit) app.quit();
});

ipcMain.handle(ipcChannels.setWindowDocumentState, (event, state: WindowDocumentState) => {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window) return;

  windowDocumentStates.set(window, state);

  window.setTitle(state.title);
  if (process.platform === "darwin") {
    window.setRepresentedFilename(state.representedFilename);
    window.setDocumentEdited(state.dirty);
  }
});

ipcMain.handle(ipcChannels.getLaunchProject, async () => {
  const result = await resolveLaunchProject();
  registerRecentProject(result);
  return result;
});

ipcMain.handle(ipcChannels.getRecentProjects, async () => listRecentProjects());

ipcMain.handle(ipcChannels.openProjectAtPath, async (_event, projectPath: string) => {
  const result = await loadLaunchProject(projectPath);
  registerRecentProject(result);
  return result;
});

ipcMain.handle(ipcChannels.openProject, async () => {
  const result = await showLocalizedOpenDialog(projectOpenDialogOptions());

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const opened = await openProjectFile(result.filePaths[0]);
  registerRecentProject(opened);
  return opened;
});

ipcMain.handle(ipcChannels.saveProject, (_event, request: SaveProjectRequest) => projectSaves.run(async () => {
  const selectedDestination =
    request.path ??
    resolveSmokeProjectSavePath() ??
    (
      await showLocalizedSaveDialog(projectSaveDialogOptions(request.project.summary.name))
    ).filePath;

  if (!selectedDestination) {
    return { canceled: true };
  }

  const destination = resolveProjectSaveDestination(
    request.path,
    selectedDestination,
    request.project.summary.name
  );

  try {
    await saveProjectFileAtomically(destination, request.project, {
      appPath: app.getAppPath(),
      sourceProjectPath: request.sourcePath,
      requireEmptyDestination: !request.path,
      bundledAssetConflictPolicy: request.path ? "preserve" : "replace"
    });
    desktopAssetProjectRoots.add(resolve(dirname(destination)));
    registerRecentProjectDocument(destination, path => app.addRecentDocument(path));
    watchProjectAssets(destination);
    return { canceled: false, path: destination };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      canceled: false,
      path: destination,
      error: message === occupiedProjectDestinationMessage ? translateStudioMessage(appLocale, message) : message
    };
  }
}));

ipcMain.handle(ipcChannels.exportDialogue, async (_event, request: ExportDialogueRequest) => {
  const prepared = prepareDialogueExport(request.project.data, request.key);
  if (!prepared) {
    return { canceled: false, error: "Dialogo nao encontrado para exportacao." };
  }

  const destination = (
    await showLocalizedSaveDialog({
      title: "Exportar dialogo",
      defaultPath: prepared.fileName,
      filters: [{ name: "GBA Studio Dialogue", extensions: ["json"] }]
    })
  ).filePath;

  if (!destination) {
    return { canceled: true };
  }

  try {
    await writeFile(destination, prepared.contents, "utf8");
    return { canceled: false, path: destination };
  } catch (error) {
    return {
      canceled: false,
      path: destination,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.exportAudio, async (_event, request: ExportAudioRequest) => {
  const prepared = prepareAudioExport(request.project.data, request.audioID);
  if (!prepared) {
    return { canceled: false, error: "Audio nao encontrado para exportacao." };
  }

  const destination = (
    await showLocalizedSaveDialog({
      title: "Exportar audio",
      defaultPath: prepared.fileName,
      filters: [{ name: "GBA Studio Audio", extensions: ["json"] }]
    })
  ).filePath;

  if (!destination) {
    return { canceled: true };
  }

  try {
    await writeFile(destination, prepared.contents, "utf8");
    return { canceled: false, path: destination };
  } catch (error) {
    return {
      canceled: false,
      path: destination,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.exportEvent, async (_event, request: ExportEventRequest) => {
  const prepared = prepareEventExport(request.project.data, request.eventID);
  if (!prepared) {
    return { canceled: false, error: "Evento nao encontrado para exportacao." };
  }

  const destination = (
    await showLocalizedSaveDialog({
      title: "Exportar evento",
      defaultPath: prepared.fileName,
      filters: [{ name: "GBA Studio Event", extensions: ["json"] }]
    })
  ).filePath;

  if (!destination) {
    return { canceled: true };
  }

  try {
    await writeFile(destination, prepared.contents, "utf8");
    return { canceled: false, path: destination };
  } catch (error) {
    return {
      canceled: false,
      path: destination,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.loadProjectPlugins, async (_event, request: LoadProjectPluginsRequest) => {
  if (!request.projectPath?.trim()) {
    return { ok: false, error: "Projeto sem caminho salvo." };
  }

  try {
    const registry = await loadProjectPlugins(request.projectPath);
    return {
      ok: true,
      registry: serializeProjectPluginRegistry(registry)
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.installProjectPlugin, async (_event, request: InstallProjectPluginRequest) => {
  if (!request.projectPath?.trim()) {
    return { ok: false, error: "Salve o projeto antes de instalar plugins." };
  }

  const result = await installPluginIntoProject(request.projectPath, request.sourcePath, {
    replacingExisting: request.replacingExisting
  });
  if (!result.ok || !result.registry) {
    return { ok: false, error: result.error ?? "Falha ao instalar plugin." };
  }

  return {
    ok: true,
    pluginId: result.pluginId,
    destination: result.destination,
    registry: serializeProjectPluginRegistry(result.registry),
    importedAssets: result.importedAssets
  };
});

ipcMain.handle(ipcChannels.fetchPluginRepository, async (_event, request: FetchPluginRepositoryRequest) => {
  const fetched = await fetchPluginRepository(request.repositoryURL);
  if ("error" in fetched) {
    return { ok: false, error: fetched.error };
  }
  return { ok: true, repository: fetched.repository };
});

ipcMain.handle(ipcChannels.installPluginFromCatalog, async (_event, request: InstallPluginFromCatalogRequest) => {
  if (!request.projectPath?.trim()) {
    return { ok: false, error: "Salve o projeto antes de instalar plugins." };
  }

  const result = await installPluginFromRepositoryEntry(
    request.projectPath,
    request.repositoryBaseURL,
    request.entry,
    { replacingExisting: request.replacingExisting }
  );
  if (!result.ok || !result.registry) {
    return { ok: false, error: result.error ?? "Falha ao instalar plugin." };
  }

  return {
    ok: true,
    pluginId: result.pluginId,
    destination: result.destination,
    registry: serializeProjectPluginRegistry(result.registry)
  };
});

ipcMain.handle(ipcChannels.revealPath, (_event, revealPath: string) => {
  if (!revealPath) {
    return { ok: false, error: "Caminho vazio." };
  }

  shell.showItemInFolder(revealPath);
  return { ok: true, path: revealPath };
});

ipcMain.handle(ipcChannels.launchRomInEmulator, (_event, request: LaunchRomInEmulatorRequest) =>
  launchRomInEmulator(request)
);

ipcMain.handle(ipcChannels.openRomPlayerWindow, async (event, request: OpenRomPlayerWindowRequest) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  return openRomPlayerWindow({
    locale: appLocale,
    romPath: request.romPath,
    title: request.title,
    saveScope: request.saveScope,
    replay: request.replay,
    keyboardBindings: request.keyboardBindings,
    recordInput: request.recordInput,
    recordingID: request.recordingID,
    recordingLaunch: request.recordingLaunch,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    packaged: app.isPackaged,
    parent,
    mainDirectory: __dirname,
    onTelemetry: (telemetry) => {
      if (!parent || parent.isDestroyed()) return;
      parent.webContents.send(ipcChannels.romPlayerTelemetry, telemetry);
    }
  });
});

ipcMain.handle(ipcChannels.controlRomPlayerRecording, (event, request: { windowID: number; action: "begin" | "flush"; recordingID?: string }) => controlRomPlayerRecording(event.sender.id, request));

ipcMain.handle(ipcChannels.selectPath, async (_event, request: SelectPathRequest) => {
  const properties = request.mode === "directory"
    ? ["openDirectory", "createDirectory"]
    : request.mode === "file-or-directory"
      ? ["openFile", "openDirectory", "createDirectory"]
      : ["openFile"];

  const result = await showLocalizedOpenDialog({
    title: request.title,
    defaultPath: request.defaultPath,
    properties: properties as Array<"openDirectory" | "openFile" | "createDirectory">,
    ...(request.filters ? { filters: request.filters } : {})
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const selectedPath = result.filePaths[0];
  return {
    canceled: false,
    path: selectedPath
  };
});

ipcMain.handle(ipcChannels.validateSettingsPaths, (_event, request: ValidateSettingsPathsRequest) => {
  return validateSettingsPathTargets(request.targets);
});

ipcMain.handle(ipcChannels.getMcpServerRegistration, (_event, request: McpServerRegistrationRequest) => {
  return createMcpServerRegistration(createLocalMcpRegistrationInput({
    appPath: app.getAppPath(),
    executablePath: process.execPath,
    isPackaged: app.isPackaged,
    projectPath: request.projectPath,
    enginePackPath: request.enginePackPath
  }));
});

ipcMain.handle(ipcChannels.getCodexMcpServerRegistration, (_event, request: McpServerRegistrationRequest) => {
  return createCodexMcpServerRegistration(createLocalMcpRegistrationInput({
    appPath: app.getAppPath(),
    executablePath: process.execPath,
    isPackaged: app.isPackaged,
    projectPath: request.projectPath,
    enginePackPath: request.enginePackPath
  }));
});

function smokeImportAssetPaths(): string[] | null {
  const rawValue = process.env.GBA_STUDIO_SMOKE_IMPORT_ASSETS?.trim();
  if (!rawValue) return null;

  try {
    const parsed = JSON.parse(rawValue);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    }
  } catch {
    // Fall back to path-delimited input for ad-hoc smoke runs.
  }

  return rawValue
    .split(delimiter)
    .map((item) => item.trim())
    .filter(Boolean);
}

ipcMain.handle(ipcChannels.importAssets, async (_event, request: ImportAssetsRequest) => {
  if (!request.projectPath) {
    return { canceled: false, error: "Salve o projeto antes de importar assets." };
  }

  const maskScope = request.scope === "transition-mask";
  const audioScope = request.scope === "audio";
  const animationScope = request.scope === "animation";
  const tilesetScope = request.scope === "tileset";
  const spriteScope = request.scope === "sprite";
  const smokeAssetPaths = request.replaceRelativePath ? null : smokeImportAssetPaths();
  const result = smokeAssetPaths ? { canceled: smokeAssetPaths.length === 0, filePaths: smokeAssetPaths } : await showLocalizedOpenDialog({
    title: request.replaceRelativePath ? "Substituir arquivo" : maskScope ? "Importar máscara GIF" : animationScope ? "Importar animação GIF" : audioScope ? "Importar áudio MOD/WAV/SF2" : tilesetScope ? "Importar tileset" : spriteScope ? "Importar sprite" : "Importar assets",
    properties: request.replaceRelativePath || maskScope || animationScope ? ["openFile"] : ["openFile", "multiSelections"],
    filters: animationScope || maskScope
      ? [
        { name: "Animação GIF", extensions: ["gif"] },
        { name: "Todos os arquivos", extensions: ["*"] }
      ]
      : audioScope
      ? [
        { name: "Áudio", extensions: AUDIO_IMPORT_EXTENSIONS },
        { name: "Todos os arquivos", extensions: ["*"] }
      ]
      : tilesetScope || spriteScope
        ? [
          { name: "Imagens", extensions: IMAGE_IMPORT_EXTENSIONS },
          { name: "Todos os arquivos", extensions: ["*"] }
        ]
      : [
        {
          name: "Assets comuns",
          extensions: [...IMAGE_IMPORT_EXTENSIONS, ...AUDIO_IMPORT_EXTENSIONS]
        },
        { name: "Todos os arquivos", extensions: ["*"] }
      ]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  try {
    if (maskScope) {
      return { canceled: false, assets: [await importTransitionMask(request.projectPath, result.filePaths[0]!, randomUUID())] };
    }
    if (animationScope) {
      const imported = await importGifAnimationIntoProjectAssets(request.projectPath, result.filePaths[0]!, randomUUID);
      return { canceled: false, assets: imported.assets, animation: imported.sequence };
    }
    const soundEffectsSelected = result.filePaths.some(file => SFX_EXTENSIONS.includes(extname(file).slice(1).toLowerCase()));
    const audioSettings = soundEffectsSelected && !request.replaceRelativePath
      ? (await openProjectFile(request.projectPath)).project?.data.settings as { audio?: { sampleRate?: number } } | undefined
      : undefined;
    const assets = request.replaceRelativePath
      ? [await reimportFileIntoProjectAsset(
        request.projectPath,
        result.filePaths[0],
        request.replaceRelativePath,
        randomUUID
      )]
      : await copyFilesIntoProjectAssets(
        request.projectPath,
        result.filePaths,
        randomUUID,
        {
          scope: request.scope,
          sfxSampleRate: resolveAudioSampleRate(audioSettings?.audio?.sampleRate),
          decodeSoundEffect: decodeSoundEffectWithElectron
        }
      );
    return { canceled: false, assets };
  } catch (error) {
    return {
      canceled: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.inspectAssetFile, async (_event, request: InspectAssetFileRequest) => {
  return inspectAssetFile(request);
});
ipcMain.handle(ipcChannels.readTrackerModule, (_event, request: import("../shared/trackerModuleEditing.js").ReadTrackerModuleRequest) => readTrackerModuleForEditing(request));
ipcMain.handle(ipcChannels.createBlankMod, async (_event, request: import("../shared/trackerModuleEditing.js").CreateBlankModRequest) => {
  try {
    return await createBlankModAsset(request, randomUUID);
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : String(cause) };
  }
});

ipcMain.handle(ipcChannels.importTiledMap, async (_event, request: ImportTiledMapRequest) => {
  if (!request.projectPath) {
    return { canceled: false, error: "Salve o projeto antes de importar mapa Tiled." };
  }

  const result = await showLocalizedOpenDialog({
    title: "Importar mapa Tiled",
    properties: ["openFile"],
    filters: [
      { name: "Tiled map", extensions: ["json", "tmx"] },
      { name: "Todos os arquivos", extensions: ["*"] }
    ]
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  try {
    const prepared = await prepareTiledMapImport(request.projectPath, result.filePaths[0]!);
    return {
      canceled: false,
      sourcePath: prepared.sourcePath,
      parsed: prepared.parsed,
      importedTileset: prepared.importedTileset,
      backgroundAssetName: prepared.backgroundAssetName
    };
  } catch (error) {
    return {
      canceled: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.generateSpriteReferenceAsset, async (_event, request: GenerateSpriteReferenceAssetRequest) => {
  if (!request.projectPath) {
    return { canceled: false, error: "Salve o projeto antes de gerar o sprite." };
  }

  if (!request.referenceAssetName) {
    return { canceled: false, error: "A referencia nao possui imagem de origem." };
  }

  try {
    const copied = await copyReferenceImageIntoProjectAssets(request);
    return { canceled: false, ...copied };
  } catch (error) {
    return {
      canceled: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

ipcMain.handle(ipcChannels.inspectEnginePack, (_event, preferredPath?: string) => inspectEnginePack({ preferredPath }));
const playRomCache = new PlayRomCache();
const {observe: observeFailure, watch: watchEditorFailures} = registerFailureSharing(targetWindow);
ipcMain.handle(ipcChannels.runEnginePackDoctor, observeFailure("preflight", async (_event, options?: EnginePackInvocationOptions) => {
  const selectedPath = inspectEnginePack({ preferredPath: options?.enginePackPath }).selected?.path;
  const result = await runSelectedEnginePackDoctor(options);
  playRomCache.doctorCompleted(options?.projectDir, result, selectedPath);
  return result;
}, options => options?.preparingRom === true));
ipcMain.handle(ipcChannels.runEnginePackBuildDryRun, (_event, projectDir: string, enginePackPath?: string) =>
  runSelectedEnginePackBuildDryRun(projectDir, enginePackPath)
);
ipcMain.handle(ipcChannels.runEnginePackBuild, observeFailure("build", async (
  _event,
  projectDir: string,
  enginePackPath?: string,
  projectPath?: string
) => {
  const selectedPath = inspectEnginePack({ preferredPath: enginePackPath }).selected?.path;
  const built = await runSelectedEnginePackBuild(projectDir, enginePackPath);
  const romPath = built.error ? null : built.summary?.romPath;
  const occupancy = romPath
    ? await writeRomOccupancyArtifact(romPath)
    : null;
  const memory = romPath
    ? await writeProjectMemoryReport({
        assetReportPath: join(projectDir, "asset_pack_report.json"),
        romPath
      }).catch((error) => {
        console.warn("[main] writeProjectMemoryReport failed:", error);
        return null;
      })
    : null;
  const published = await publishEnginePackRomToProjectRoot(built, projectPath);
  const result = published.summary
    ? {
      ...published,
      summary: {
        ...published.summary,
        ...(occupancy ? {
          romOccupancyPath: occupancy.path,
          romOccupancy: occupancy.report
        } : {}),
        ...(memory ? {
          memoryReportPath: memory.path,
          memoryReport: memory.report
        } : {})
      }
    }
    : published;
  const changedInputs = await playRomCache.buildCompleted(projectDir, result, selectedPath);
  if (changedInputs) return { ran: true, exitCode: null, error: changedInputs };
  return result;
}));
// Opt-in, user-owned credential, main process only. No key is persisted or bridged.
const analyzeScene = createSceneAnalysisService({
  provider: process.env.GBA_STUDIO_JEV_ENABLED === "1" && process.env.TYPESAFE_API_KEY
    ? new JevDecisionProvider(process.env.TYPESAFE_API_KEY, process.env.GBA_STUDIO_JEV_MODEL || "jev-1.13.0")
    : undefined
});
ipcMain.handle(ipcChannels.analyzeScene, async (event, request) => {
  if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Origem de análise inválida.");
  }
  return analyzeScene(request);
});
const audioPreviewSessions = new Map<number, AudioPreviewSession>();
const audioPreviewIdleThrottling = new Map<number, boolean>();
ipcMain.handle(ipcChannels.prepareAudioPreview, async (event, request: PrepareAudioPreviewRequest) => {
  if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error("Origem de prévia inválida.");
  if (!request || typeof request.requestID !== "string" || !request.requestID || request.requestID.length > 100 || !request.data || typeof request.audioID !== "string" || !["pattern", "sequence"].includes(request.scope)) throw new Error("Seleção de áudio inválida.");
  let session = audioPreviewSessions.get(event.sender.id);
  if (!session) {
    session = new AudioPreviewSession(); audioPreviewSessions.set(event.sender.id, session);
    const ownerID = event.sender.id; const owned = session;
    event.sender.once("destroyed", () => { audioPreviewSessions.delete(ownerID); audioPreviewIdleThrottling.delete(ownerID); void owned.dispose(); });
  }
  const selected = inspectEnginePack({ preferredPath: readProjectEnginePackPath(request.data) }).selected;
  if (!selected?.hasAssetc || !selected.hasGbsbuild || !selected.assetcPath || !selected.gbsbuildPath) return { requestID: request.requestID, error: "Configure um Engine Pack com assetc e compilador para ouvir a prévia." };
  if (!audioPreviewIdleThrottling.has(event.sender.id)) audioPreviewIdleThrottling.set(event.sender.id, event.sender.getBackgroundThrottling());
  event.sender.setBackgroundThrottling(false);
  try {
    return await session.prepare(request, { enginePackPath: selected.path, assetcPath: selected.assetcPath, gbsbuildPath: selected.gbsbuildPath,
      webPlayerRoot: resolveWebPlayerRoot({ appPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged }) });
  } catch (error) { return { requestID: request.requestID, error: error instanceof Error ? error.message : String(error) }; }
});
ipcMain.handle(ipcChannels.stopAudioPreview, async (event, requestID: string) => {
  if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) return;
  const session = audioPreviewSessions.get(event.sender.id);
  const stopped = await session?.stop(requestID);
  if (stopped && !session?.active && !event.sender.isDestroyed()) {
    event.sender.setBackgroundThrottling(audioPreviewIdleThrottling.get(event.sender.id) ?? true);
    audioPreviewIdleThrottling.delete(event.sender.id);
  }
});

ipcMain.handle(ipcChannels.analyzeProjectBudget, async (_event, request: AnalyzeProjectBudgetRequest) => {
  const preferredEnginePackPath = readProjectEnginePackPath(request.project.data);
  const enginePackStatus = inspectEnginePack({ preferredPath: preferredEnginePackPath });
  const selectedEnginePack = enginePackStatus.selected;
  if (!selectedEnginePack?.assetcPath || !selectedEnginePack.hasAssetc) {
    return {
      ok: false,
      error: preferredEnginePackPath
        ? `Engine Pack configurado em Settings nao possui assetc: ${preferredEnginePackPath}`
        : "Nenhum GBAStudioEnginePack com assetc foi localizado."
    };
  }

  const pluginRegistry = request.projectPath
    ? await loadProjectPlugins(request.projectPath)
    : undefined;
  return analyzePreparedProjectBudget({
    assetcPath: selectedEnginePack.assetcPath,
    enginePackPath: selectedEnginePack.path,
    enginePackVersion: await readEnginePackVersion(selectedEnginePack.path) ?? undefined,
    pluginRegistry,
    project: request.project.data,
    projectPath: request.projectPath
  });
});
ipcMain.handle(ipcChannels.exportEngineProject, observeFailure("export", async (_event, request: ExportEngineProjectRequest) => {
  const preferredEnginePackPath = readProjectEnginePackPath(request.project.data);
  const enginePackStatus = inspectEnginePack({ preferredPath: preferredEnginePackPath });
  const selectedEnginePack = enginePackStatus.selected;
  if (!selectedEnginePack?.assetcPath || !selectedEnginePack.hasAssetc) {
    return {
      canceled: false,
      error: preferredEnginePackPath
        ? `Engine Pack configurado em Settings nao possui assetc: ${preferredEnginePackPath}`
        : "Nenhum GBAStudioEnginePack com assetc foi localizado."
    };
  }

  const playInputs: PlayRomInputs | null = request.reusePlayRom && request.projectPath ? {
    projectPath: request.projectPath,
    data: request.project.data,
    enginePack: selectedEnginePack,
    developmentStartScene: request.developmentStartScene,
    bundledAssetRoots: [join(app.getAppPath(), "default-assets/templates"), join(process.resourcesPath, "default-assets/templates")]
  } : null;
  if (playInputs) {
    const cached = await playRomCache.reuse(playInputs);
    if (cached) return cached;
  }

  const pluginRegistry = request.projectPath
    ? await loadProjectPlugins(request.projectPath)
    : undefined;
  const prepared = prepareEngineProjectExport(request.project.data, {
    enginePackPath: selectedEnginePack.path,
    enginePackVersion: await readEnginePackVersion(selectedEnginePack.path) ?? undefined,
    pluginRegistry,
    developmentStartScene: request.developmentStartScene
  });
  if (!prepared.generated) {
    return { canceled: false, error: prepared.error ?? "Falha ao preparar exportacao Engine Pack.", exportCause: prepared.exportCause };
  }

  const generated = prepared.generated;
  const smokeExportRoot = resolveSmokeEngineExportRoot();
  const configuredExportRoot = request.destinationRoot?.trim();
  const result = smokeExportRoot
    ? { canceled: false, filePaths: [smokeExportRoot] }
    : configuredExportRoot
      ? { canceled: false, filePaths: [configuredExportRoot] }
    : await showLocalizedOpenDialog({
        title: "Escolher pasta para exportar Engine Pack",
        properties: ["openDirectory", "createDirectory"]
      });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const destination = join(result.filePaths[0], generated.target);
  try {
    const candidate = playInputs ? await playRomCache.begin(playInputs, [
      ...generated.assets.map(asset => asset.source),
      ...(generated.audioPack?.sourceCopies.map(asset => asset.source) ?? [])
    ]) : null;
    const written = await writeEngineSchemaExport({
      destination,
      prepared: generated,
      assetcPath: selectedEnginePack.assetcPath,
      projectPath: request.projectPath,
      cacheEnabled: projectPersistentBuildCacheEnabled(request.project.data)
    });
    const exported = {
      canceled: false,
      destination: written.destination,
      files: written.files,
      warnings: written.warnings,
      target: generated.target
    };
    playRomCache.exported(destination, candidate, exported);
    return exported;
  } catch (error) {
    return {
      canceled: false,
      destination,
      target: generated.target,
      ...exportFailureDetails(error)
    };
  }
}));

ipcMain.handle(ipcChannels.exportWebProject, observeFailure("web-export", async (_event, request: ExportWebProjectRequest) => {
  const prepared = prepareWebProjectExport(request.project.data);
  if (!prepared.generated) {
    return { canceled: false, error: prepared.error ?? "Falha ao preparar exportacao Web." };
  }

  const generated = prepared.generated;
  const smokeExportRoot = resolveSmokeWebExportRoot();
  const result = smokeExportRoot
    ? { canceled: false, filePaths: [smokeExportRoot] }
    : await showLocalizedOpenDialog({
        title: "Escolher pasta para exportar Web / itch.io",
        properties: ["openDirectory", "createDirectory"]
      });

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const destination = join(result.filePaths[0], `${generated.target}-web`);
  try {
    const written = await writeWebProjectExport({
      destination,
      generated,
      projectPath: request.projectPath,
      projectData: request.project.data,
      requireRom: true,
      buildRom: request.projectPath
        ? async () => {
            const built = await buildProjectRomArtifact({
              data: request.project.data,
              projectPath: request.projectPath as string
            });
            if (built.error) {
              if (built.exportCause) throw new ExportBudgetError(built.error, built.exportCause);
              throw new Error(built.error);
            }
            return built.romPath;
          }
        : undefined
    });
    return {
      canceled: false,
      destination: written.destination,
      files: written.files,
      target: written.target,
      romResolved: written.romResolved,
      romSource: written.romSource,
      romWarning: written.romWarning
    };
  } catch (error) {
    return {
      canceled: false,
      destination,
      target: generated.target,
      ...exportFailureDetails(error)
    };
  }
}));

// Keep each headless invocation independent from the editor's single-instance lock.
const singleInstanceLock = headlessMode || app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else if (!headlessMode) {
  app.on("second-instance", (_event, argv, cwd) => {
    const externalProjectPath = resolveLaunchProjectPath({ argv, cwd, env: {} });
    if (externalProjectPath) {
      void openExternalProject(externalProjectPath);
    }
    const window = targetWindow();
    window?.show();
    window?.focus();
  });
}

app.on("open-file", (event, projectPath) => {
  event.preventDefault();
  void openExternalProject(projectPath);
});

void app.whenReady().then(async () => {
  if (!singleInstanceLock) return;
  if (cliPosition >= 0) {
    app.exit(await runCli(process.argv.slice(cliPosition + 1), app.getAppPath()));
    return;
  }
  if (mcpServerMode) {
    try {
      await runMcpServer(parseMcpServerArguments(process.argv.slice(2)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Não foi possível iniciar o servidor MCP: ${message}\n`);
      app.exit(1);
    }
    return;
  }

  installAppMenu(DEFAULT_APP_LOCALE, () => editorWindow);
  // MCP and development processes never contact the update provider.
  const supportedInstallation = supportsIntegratedUpdates({
    isPackaged: app.isPackaged, platform: process.platform, resourcesPath: process.resourcesPath,
    executablePath: process.execPath, appImage: process.env.APPIMAGE, exists: existsSync
  });
  let updater: (typeof import("electron-updater"))["autoUpdater"] | null = null;
  if (supportedInstallation) {
    try { updater = (await import("electron-updater")).default.autoUpdater; }
    catch (error) { console.error("Não foi possível iniciar o atualizador:", error); }
  }
  appUpdates = createAppUpdateService({
    updater,
    currentVersion: app.getVersion(),
    canInstall: () => projectSaves.pending() === 0 && !cartridgeWriteInProgress() && canRestartForAppUpdate(BrowserWindow.getAllWindows()
      .filter((window) => windowCloseGuards.has(window))
      .map((window) => windowDocumentStates.get(window))),
    changed: (state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (windowCloseGuards.has(window) && !window.webContents.isLoading()) window.webContents.send(ipcChannels.appUpdateState, state);
      }
    }
  });
  const fromEditor = (event: Electron.IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || !windowCloseGuards.has(window) || event.senderFrame !== event.sender.mainFrame) throw new Error("Janela não autorizada.");
    return appUpdates!;
  };
  ipcMain.handle(ipcChannels.getAppUpdateState, (event) => fromEditor(event).state());
  ipcMain.handle(ipcChannels.checkAppUpdates, (event) => fromEditor(event).check());
  ipcMain.handle(ipcChannels.downloadAppUpdate, (event) => fromEditor(event).download());
  ipcMain.handle(ipcChannels.installAppUpdate, (event) => fromEditor(event).install());
  if (updater) {
    const startupCheck = setTimeout(() => void appUpdates?.check(), 15_000);
    const periodicCheck = setInterval(() => void appUpdates?.check(), 6 * 60 * 60 * 1_000);
    startupCheck.unref(); periodicCheck.unref();
    app.once("will-quit", () => { clearTimeout(startupCheck); clearInterval(periodicCheck); });
  }
  registerDesktopAssetProtocol(desktopAssetProjectRoots);
  registerTranslationModelProtocol();
  registerTranslationPackIpcHandlers();
  registerCartridgeWriterIpc();
  const previewUrl = previewVisualSmokeUrl();
  if (isPreviewVisualSmokeMode() && previewUrl) {
    const previewWindow = new BrowserWindow({
      width: 1280,
      height: 900,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    void previewWindow.loadURL(previewUrl);
    return;
  }

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("before-quit", (event) => {
  if (cartridgeWriteInProgress()) { event.preventDefault(); return; }
  for (const window of BrowserWindow.getAllWindows()) {
    windowCloseGuards.get(window)?.requestAppQuit();
  }
});

app.on("window-all-closed", () => {
  externalAssetWatcher?.dispose();
  externalAssetWatcher = null;
  if (process.platform !== "darwin") {
    app.quit();
  }
});
