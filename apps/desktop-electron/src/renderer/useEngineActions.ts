import { uiText as ui } from "./studioUiText";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  DevelopmentSceneLaunch,
  EnginePackBuildDryRunResult,
  EnginePackBuildResult,
  EnginePackDoctorResult,
  EnginePackStatus
} from "../shared/ipc";
import type { ProjectBudgetAnalysisResult } from "../shared/projectBudget";
import type { InputReplay } from "../shared/inputReplay";
import { deriveGBAKeyboardBindings } from "../shared/gbaControls";
import {
  canGenerateRom,
  canPlayProject,
  generateRomBlockedReason,
  playProjectBlockedReason,
  readProjectEnginePackPath,
  resolveRomExportRoot
} from "../shared/engineRomPipeline";
import type { ProjectSession } from "./projectSession";

/** A matching active-scene mirror is editor navigation, not a compilation input change. */
function budgetContentKey(data: ProjectSession["project"]["data"] | undefined): string | undefined {
  if (!data) return undefined;
  const scene = data.scena;
  if (scene && typeof scene === "object" && Array.isArray(data.scenas)
    && data.scenas.some(candidate => JSON.stringify(candidate) === JSON.stringify(scene))) {
    const { scena: _activeScene, ...content } = data;
    return JSON.stringify(content);
  }
  return JSON.stringify(data);
}

export type StatusTone = "info" | "success" | "error";

interface EngineExportOutcome {
  destination: string;
  warnings: string[];
  romPath?: string;
}

interface RomBuildOutcome {
  romPath: string;
  warnings: string[];
}

interface UseEngineActionsOptions {
  recordingID?: string;
  recordInput?: boolean;
  contractDiagnosticsOK: boolean | null;
  projectHealthExportReady?: boolean | null;
  hasScenes?: boolean;
  publishStatus?(message: string, tone?: StatusTone): void;
  session: ProjectSession | null;
  setStatus: (status: string) => void;
}

export function useEngineActions({ contractDiagnosticsOK, projectHealthExportReady = null, hasScenes, publishStatus, session, setStatus, recordInput = false, recordingID }: UseEngineActionsOptions) {
  const sessionRef = useRef<ProjectSession | null>(session);
  const [engineStatus, setEngineStatus] = useState<EnginePackStatus | null>(null);
  const [doctorResult, setDoctorResult] = useState<EnginePackDoctorResult | null>(null);
  const [doctorRunning, setDoctorRunning] = useState(false);
  const [buildDryRunResult, setBuildDryRunResult] = useState<EnginePackBuildDryRunResult | null>(null);
  const [buildDryRunRunning, setBuildDryRunRunning] = useState(false);
  const [buildResult, setBuildResult] = useState<EnginePackBuildResult | null>(null);
  const [buildRunning, setBuildRunning] = useState(false);
  const [exportRunning, setExportRunning] = useState(false);
  const [audioPreviewStopRequest, setAudioPreviewStopRequest] = useState(0);
  const [lastEngineExportPath, setLastEngineExportPath] = useState<string | null>(null);
  const [lastEngineExportSource, setLastEngineExportSource] = useState<{
    path: string | undefined;
    data: ProjectSession["project"]["data"];
  } | null>(null);
  const [budgetAnalysisState, setProjectBudgetAnalysis] = useState<{
    result: ProjectBudgetAnalysisResult;
    source: { path: string | undefined; key: string | undefined };
  } | null>(null);
  const budgetContent = useMemo(() => budgetContentKey(session?.project.data), [session?.project.data]);
  const budgetContentRef = useRef(budgetContent);
  budgetContentRef.current = budgetContent;
  const budgetRequestID = useRef(0);
  const [projectBudgetAnalysisRunning, setProjectBudgetAnalysisRunning] = useState(false);
  const projectBudgetAnalysis = budgetAnalysisState && budgetAnalysisState.source.path === session?.path
    && budgetAnalysisState.source.key === budgetContent ? budgetAnalysisState.result : null;
  const budgetExportReady = projectHealthExportReady === false
    || projectBudgetAnalysis?.report?.production_summary?.ready_for_large_project === false ? false : projectHealthExportReady;

  const hasEngineAssetc = Boolean(engineStatus?.selected?.hasAssetc);
  const hasEngineBuild = Boolean(engineStatus?.selected?.hasGbsbuild);
  const hasCurrentEngineExport = Boolean(lastEngineExportPath && session
    && lastEngineExportSource?.path === session.path
    && lastEngineExportSource?.data === session.project.data);
  const configuredEnginePackPath = session ? readProjectEnginePackPath(session.project.data) : "";
  const engineExportDisabled = !session || exportRunning || contractDiagnosticsOK === false || budgetExportReady === false || !hasEngineAssetc;
  const romPipelineState = {
    hasSession: Boolean(session),
    hasProjectPath: Boolean(session?.path),
    hasScenes,
    contractDiagnosticsOK,
    projectHealthExportReady: budgetExportReady,
    hasEngineAssetc,
    hasEngineBuild,
    buildRunning,
    exportRunning,
    platform: window.gbaStudio.platform
  };
  const generateRomDisabled = !canGenerateRom(romPipelineState);
  const playProjectBlockedReasonText = playProjectBlockedReason(romPipelineState);
  const playProjectDisabled = !canPlayProject(romPipelineState);
  const playRunning = buildRunning || exportRunning;

  sessionRef.current = session;

  function reportStatus(message: string, tone: StatusTone = "info"): void {
    if (publishStatus) {
      publishStatus(message, tone);
      return;
    }
    setStatus(message);
  }

  useEffect(() => {
    void refreshEnginePack();
  }, [configuredEnginePackPath, session?.path]);

  useEffect(() => {
    budgetRequestID.current += 1;
    setProjectBudgetAnalysis(null);
    setProjectBudgetAnalysisRunning(false);
    setBuildDryRunResult(null);
  }, [session?.path, budgetContent]);

  useEffect(() => window.gbaStudio.onExternalAssetChange?.(change => {
    if (change.projectPath !== sessionRef.current?.path) return;
    budgetRequestID.current += 1;
    setProjectBudgetAnalysis(null);
    setProjectBudgetAnalysisRunning(false);
  }), []);

  useEffect(() => window.gbaStudio.onExternalAssetChange?.(change => {
    if (change.projectPath !== sessionRef.current?.path) return;
    budgetRequestID.current += 1;
    setProjectBudgetAnalysis(null);
    setProjectBudgetAnalysisRunning(false);
  }), []);

  function projectEnginePackPath(): string | undefined {
    const currentSession = sessionRef.current;
    if (!currentSession) return undefined;
    const configured = readProjectEnginePackPath(currentSession.project.data);
    return configured || undefined;
  }

  async function refreshEnginePack(): Promise<void> {
    const nextEngineStatus = await window.gbaStudio.inspectEnginePack(projectEnginePackPath());
    setEngineStatus(nextEngineStatus);
    if (nextEngineStatus.selected) {
      await runDoctor();
    }
  }

  async function runDoctor(projectDir?: string): Promise<void> {
    setDoctorRunning(true);
    try {
      const result = await window.gbaStudio.runEnginePackDoctor({
        projectDir,
        enginePackPath: projectEnginePackPath()
      });
      setDoctorResult(result);
    } finally {
      setDoctorRunning(false);
    }
  }

  async function runBuildDryRun(): Promise<void> {
    const currentSession = sessionRef.current;
    const projectDir = hasCurrentEngineExport ? lastEngineExportPath : null;
    if (!projectDir || !currentSession) {
      setStatus(ui("Exporte o projeto atual antes de rodar gbsbuild dry-run."));
      return;
    }

    setBuildDryRunRunning(true);
    try {
      const result = await window.gbaStudio.runEnginePackBuildDryRun(projectDir, projectEnginePackPath());
      setBuildDryRunResult(result);
      reportStatus(
        result.summary ? `gbsbuild dry-run pronto para target ${result.summary.target ?? "game"}.` : result.error ?? "gbsbuild dry-run concluido.",
        result.summary && !result.error ? "success" : result.error ? "error" : "info"
      );
    } finally {
      setBuildDryRunRunning(false);
    }
  }

  async function analyzeProjectBudget(): Promise<void> {
    const currentSession = sessionRef.current;
    if (!currentSession) return;
    const requestID = ++budgetRequestID.current;
    const source = { path: currentSession.path, key: budgetContentRef.current };
    setProjectBudgetAnalysisRunning(true);
    try {
      const result = await window.gbaStudio.analyzeProjectBudget({
        project: currentSession.project,
        projectPath: currentSession.path
      });
      if (budgetRequestID.current !== requestID || sessionRef.current?.path !== source.path
        || budgetContentRef.current !== source.key) return;
      setProjectBudgetAnalysis({ result, source });
      reportStatus(
        result.ok
          ? "Orçamento GBA atualizado pelo compilador."
          : result.error ?? "Falha ao analisar o orçamento GBA.",
        result.ok ? "success" : "error"
      );
    } finally {
      if (budgetRequestID.current === requestID) setProjectBudgetAnalysisRunning(false);
    }
  }

  async function runBuildRom(projectDir?: string): Promise<void> {
    const currentSession = sessionRef.current;
    const budgetEpoch = budgetRequestID.current;
    const resolvedProjectDir = projectDir ?? (hasCurrentEngineExport ? lastEngineExportPath : null);
    if (!resolvedProjectDir) {
      setStatus(ui("Exporte, salve ou abra um projeto antes de gerar a ROM."));
      return;
    }

    setBuildRunning(true);
    setStatus(ui("Compilando ROM..."));
    try {
      const result = await window.gbaStudio.runEnginePackBuild(
        resolvedProjectDir,
        projectEnginePackPath(),
        currentSession?.path
      );
      setBuildResult(result);
      publishBuiltVideoBudget(result, currentSession, budgetEpoch);
      reportStatus(
        result.summary && !result.error ? `ROM gerada: ${result.summary.romPath}` : result.error ?? "Build de ROM concluido.",
        result.summary && !result.error ? "success" : "error"
      );
    } finally {
      setBuildRunning(false);
    }
  }

  async function exportEngineProject(options?: {
    destinationRoot?: string;
    developmentStartScene?: DevelopmentSceneLaunch;
    interactive?: boolean;
    projectData?: ProjectSession["project"]["data"];
    skipPostExportChecks?: boolean;
    reusePlayRom?: boolean;
  }): Promise<EngineExportOutcome | null> {
    const currentSession = sessionRef.current;
    if (!currentSession) return null;

    setExportRunning(true);
    if (options?.interactive !== false) setStatus(ui("Exportando projeto Engine Pack..."));
    try {
      const result = await window.gbaStudio.exportEngineProject({
        project: options?.projectData
          ? { ...currentSession.project, data: options.projectData }
          : currentSession.project,
        projectPath: currentSession.path,
        destinationRoot: options?.destinationRoot,
        developmentStartScene: options?.developmentStartScene,
        ...(options?.reusePlayRom ? { reusePlayRom: true } : {})
      });
      if (result.canceled) {
        if (options?.interactive !== false) {
          setStatus(ui("Exportacao Engine Pack cancelada."));
        }
        return null;
      }
      if (result.error || !result.destination) {
        const message = result.error ?? "Falha ao exportar projeto Engine Pack.";
        if (result.assetcCause || result.exportCause) reportStatus(message, "error");
        else setStatus(message);
        return null;
      }
      if (result.playBuildResult) setBuildResult(result.playBuildResult);
      if (result.playDoctorResult) setDoctorResult(result.playDoctorResult);

      setLastEngineExportPath(result.destination);
      setLastEngineExportSource({ path: currentSession.path, data: options?.projectData ?? currentSession.project.data });
      const warnings = result.warnings ?? [];
      if (options?.interactive !== false) {
        reportStatus(
          `Projeto Engine Pack exportado: ${result.destination}${warnings.length ? ` Aviso: ${warnings.join(" ")}` : ""}`,
          "success"
        );
      }
      if (!options?.skipPostExportChecks) {
        const doctor = await window.gbaStudio.runEnginePackDoctor({
          projectDir: result.destination,
          enginePackPath: projectEnginePackPath()
        });
        setDoctorResult(doctor);
        if (hasEngineBuild) {
          setBuildDryRunRunning(true);
          try {
            const dryRun = await window.gbaStudio.runEnginePackBuildDryRun(result.destination, projectEnginePackPath());
            setBuildDryRunResult(dryRun);
          } finally {
            setBuildDryRunRunning(false);
          }
        }
      }
      return { destination: result.destination, warnings, romPath: result.romPath };
    } finally {
      setExportRunning(false);
    }
  }

  async function buildProjectRomArtifact(
    projectData?: ProjectSession["project"]["data"],
    developmentStartScene?: DevelopmentSceneLaunch,
    reusePlayRom = false
  ): Promise<RomBuildOutcome | null> {
    const currentSession = sessionRef.current;
    const budgetEpoch = budgetRequestID.current;
    if (!currentSession?.path) return null;

    const enginePackPath = readProjectEnginePackPath(projectData ?? currentSession.project.data);
    const destinationRoot = resolveRomExportRoot(currentSession.path, currentSession.project.data);
    setStatus(ui("Exportando projeto para {0}...", { 0: destinationRoot }));
    const exported = await exportEngineProject({
      destinationRoot,
      developmentStartScene,
      interactive: false,
      projectData,
      reusePlayRom,
      skipPostExportChecks: true
    });
    if (!exported) return null;
    if (exported.romPath) return { romPath: exported.romPath, warnings: exported.warnings };
    const exportPath = exported.destination;

    const doctor = await window.gbaStudio.runEnginePackDoctor({
      projectDir: exportPath,
      preparingRom: true,
      enginePackPath
    });
    setDoctorResult(doctor);
    if (doctor.error || (doctor.exitCode !== null && doctor.exitCode !== 0)) {
      setStatus(doctor.error ?? `gbsdoctor falhou com codigo ${doctor.exitCode ?? "desconhecido"}. Corrija o contrato antes de gerar a ROM.`);
      return null;
    }

    setStatus(ui("Compilando ROM..."));
    const result = await window.gbaStudio.runEnginePackBuild(
      exportPath,
      enginePackPath,
      currentSession.path
    );
    setBuildResult(result);
    if (!developmentStartScene && (!projectData || projectData === currentSession.project.data)) {
      publishBuiltVideoBudget(result, currentSession, budgetEpoch);
    }
    if (result.error || !result.summary?.romPath) {
      reportStatus(result.error ?? "Falha ao gerar ROM.", "error");
      return null;
    }

    return { romPath: result.summary.romPath, warnings: exported.warnings };
  }

  async function generateRom(): Promise<void> {
    const blockedReason = generateRomBlockedReason(romPipelineState);
    if (blockedReason) {
      setStatus(blockedReason);
      return;
    }
    setBuildRunning(true);
    try {
      const built = await buildProjectRomArtifact();
      if (!built) return;
      reportStatus(
        `ROM gerada: ${built.romPath}${built.warnings.length ? ` Aviso: ${built.warnings.join(" ")}` : ""}`,
        "success"
      );
      await window.gbaStudio.revealPath(built.romPath);
    } finally {
      setBuildRunning(false);
    }
  }

  async function playProject(target?: {
    roomID?: string;
    roomName?: string;
    startX?: number;
    startY?: number;
    startDirection?: string;
    replay?: InputReplay;
  }): Promise<void> {
    const currentSession = sessionRef.current;
    const blockedReason = playProjectBlockedReason(romPipelineState);
    if (blockedReason) {
      setStatus(blockedReason);
      return;
    }
    if (!currentSession) return;
    const sourceSnapshot = JSON.stringify(currentSession.project.data);

    setAudioPreviewStopRequest(request => request + 1);
    setBuildRunning(true);
    try {
      const developmentStartScene = target && (target.roomID || target.roomName)
        ? {
            id: target.roomID,
            name: target.roomName,
            x: target.startX,
            y: target.startY,
            direction: target.startDirection
          }
        : undefined;
      const built = await buildProjectRomArtifact(
        JSON.parse(sourceSnapshot),
        developmentStartScene,
        true
      );
      if (!built) return;
      if (sessionRef.current?.path !== currentSession.path
        || JSON.stringify(sessionRef.current?.project.data) !== sourceSnapshot) {
        setStatus(ui("O projeto mudou durante o build. Execute Play novamente para usar a versão atual."));
        return;
      }

      setStatus(ui("Abrindo ROM no Play Window..."));
      const launch = await window.gbaStudio.openRomPlayerWindow({
        romPath: built.romPath,
        title: currentSession?.project.summary.name ?? "GBA Studio",
        saveScope: target?.roomID ? `id:${target.roomID}` : target?.roomName ? `name:${target.roomName}` : undefined,
        replay: target?.replay,
        recordInput: recordInput && !target?.replay,
        recordingID: recordInput && !target?.replay ? recordingID : undefined,
        recordingLaunch: developmentStartScene ? {
          roomID: target?.roomID, roomName: target?.roomName,
          startX: target?.startX, startY: target?.startY, startDirection: target?.startDirection
        } : undefined,
        keyboardBindings: deriveGBAKeyboardBindings(currentSession.project.data)
      });
      if (!launch.ok) {
        reportStatus(launch.error ?? "Falha ao abrir a ROM no Play Window.", "error");
        return;
      }

      reportStatus(
        `Play Window aberto: ${built.romPath}${built.warnings.length ? ` Aviso: ${built.warnings.join(" ")}` : ""}`,
        "success"
      );
    } finally {
      setBuildRunning(false);
    }
  }

  async function exportWebProject(): Promise<void> {
    const currentSession = sessionRef.current;
    if (!currentSession) return;

    setExportRunning(true);
    setStatus(ui("Exportando pacote Web / itch.io..."));
    try {
      const result = await window.gbaStudio.exportWebProject({ project: currentSession.project, projectPath: currentSession.path });
      if (result.canceled) {
        setStatus(ui("Exportacao Web / itch.io cancelada."));
        return;
      }
      if (result.error || !result.destination) {
        const message = result.error ?? "Falha ao exportar Web / itch.io.";
        if (result.assetcCause || result.exportCause) reportStatus(message, "error");
        else setStatus(message);
        return;
      }

      reportStatus(
        result.romWarning
          ? `Pacote Web exportado com aviso: ${result.romWarning}`
          : result.romResolved
            ? `Pacote Web / itch.io exportado com ROM${result.romSource === "built" ? " compilada" : ""}: ${result.destination}`
            : `Pacote Web / itch.io exportado: ${result.destination}`,
        result.error ? "error" : "success"
      );
    } finally {
      setExportRunning(false);
    }
  }

  function publishBuiltVideoBudget(result: EnginePackBuildResult, sourceSession: ProjectSession | null, epoch: number): void {
    const videoBudget = result.summary?.videoBudget;
    if (!sourceSession || result.error || result.exitCode !== 0 || !videoBudget || videoBudget.blocked ||
      budgetRequestID.current !== epoch || sessionRef.current?.path !== sourceSession.path ||
      budgetContentRef.current !== budgetContentKey(sourceSession.project.data)) return;
    const source = { path: sourceSession.path, key: budgetContentKey(sourceSession.project.data) };
    setProjectBudgetAnalysis(current => ({ source, result: {
      ...(current && current.source.path === source.path && current.source.key === source.key ? current.result : {}),
      ok: true, error: undefined, generatedAt: new Date().toISOString(), videoBudget
    } }));
  }

  function clearEngineSessionState(): void {
    budgetRequestID.current += 1;
    setProjectBudgetAnalysisRunning(false);
    setDoctorResult(null);
    setBuildDryRunResult(null);
    setBuildResult(null);
    setLastEngineExportPath(null);
    setLastEngineExportSource(null);
    setProjectBudgetAnalysis(null);
  }

  return {
    analyzeProjectBudget,
    audioPreviewStopRequest,
    buildDryRunResult,
    buildDryRunRunning,
    buildResult,
    buildRunning,
    clearEngineSessionState,
    doctorResult,
    doctorRunning,
    engineExportDisabled,
    engineStatus,
    exportEngineProject,
    exportRunning,
    exportWebProject,
    generateRom,
    generateRomDisabled,
    hasEngineAssetc,
    hasEngineBuild,
    hasCurrentEngineExport,
    lastEngineExportPath,
    playProject,
    playProjectBlockedReasonText,
    playProjectDisabled,
    playRunning,
    projectBudgetAnalysis,
    projectBudgetAnalysisRunning,
    runBuildDryRun,
    runBuildRom,
    runDoctor
  };
}
