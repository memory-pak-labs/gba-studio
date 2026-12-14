import { useWorkspaceState, useWorkspaceRef, useWorkspaceChangeEffect } from "./workspaceSessionState";
import { PCM_INSTRUMENTS, PCM_PERCUSSION_INSTRUMENTS, type PcmSfxConfig } from "../shared/audioPcm.js";
import { AUDIO_NOTE_LENGTHS } from "../shared/audioContract.js";
import type { PrepareAudioPreviewRequest, EngineAudioPreviewResult } from "../shared/audioPreview.js";
import { startEngineAudioPreview } from "./engineAudioPreview.js";
import { createAudioNotePlayer } from "./audioNoteAudition.js";
import { PcmSfxEditor } from "./PcmSfxEditor.js";
import { WavSampleEditor } from "./WavSampleEditor.js";
import type { WavEdit } from "../shared/wavEditing.js";
import { TrackerModuleComposer } from "./TrackerModuleComposer.js";
import type { TrackerModuleEdit } from "../shared/trackerModuleEditing.js";
import { uiText as ui, useStudioUiText } from "./studioUiText";
import { wavSampleLoop } from "../shared/wavSampleLoop";
import { Play, Square, Plus, Minus, Search, Upload, Music2, AudioLines, ListFilter, AlertTriangle, SlidersHorizontal, X } from "lucide-react";
import { AudioGroovePiano, grooveTrackName, grooveHardwareLabel, grooveTrackTone } from "./AudioGroovePiano";
import type { UpdateAudioInstrumentFields } from "../shared/audioInstruments.js";
import { editedWavPreviewBytes, playPreviewNoise, playPreviewSample, playPreviewTone, resolveAudioPreviewSourceURL, startComposedAudioPreview } from "./audioPreviewPlayback";
import { type CSSProperties, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  deriveAudioChannelMixing,
  deriveAudioExportSummary,
  deriveAudioNoteAudition,
  deriveAudioPreviewPlaybackPlan,
  deriveAudioStepToolbarState,
  deriveAudioWorkspaceFilterChips,
  filterAudioWorkspaceItems,
  type AudioComposerTab,
  type AudioWorkspaceFilterStatus,
  type AudioWorkspaceItem,
  type AudioWorkspaceOriginFilter,
  type AudioWorkspacePreviewRow,
  type AudioWorkspacePresentation,
  type AudioWorkspaceSortOption,
  type UpdateAudioItemFields
} from "../shared/audioWorkspace";
import { InspectorRange } from "./InspectorControls";
import { ProjectReferencePicker, WorkspaceEmptyState } from "./studioUi";
import type { ProjectReferenceOption } from "./studioUi";
import { StudioContextMenu, type StudioContextMenuState } from "./StudioContextMenu";
import { WorkspaceInspectorRail } from "./WorkspaceInspectorRail";
import { audioTempoRange } from "../../../../packages/project-contract/src/index.js";

interface SelectedAudioCell {
  audioID: string;
  channelID: string;
  stepIndex: number;
}

interface AudioContextMenuState extends StudioContextMenuState {
  audioID: string;
  kind: "audio" | "pattern";
  patternID?: string;
}

const composerTabs: { id: AudioComposerTab; label: string }[] = [
  { id: "piano", label: "Piano Roll" },
  { id: "tracker", label: "Tracker" },
  { id: "sequence", label: "Sequência atual" }
];

interface AudioWorkspaceProps {
  onUpdateWavEdit?(assetID: string, edit: WavEdit | null): void;
  onCreateEditableTracker?(audioID: string): void | Promise<void>;
  onUpdateTrackerModule?(audioID: string, edit: TrackerModuleEdit): boolean | void;
  onCreateAudioInstrument?(audioID: string, channelID: string): void;
  onUpdateAudioInstrument?(id: string, fields: UpdateAudioInstrumentFields): void;
  onRemoveAudioInstrument?(id: string): void;
  presentation: AudioWorkspacePresentation | null;
  projectPath?: string;
  previewStopRequest?: number;
  previewRevision?: object;
  sceneOptions?: ProjectReferenceOption[];
  focusedAssetName?: string | null;
  focusRequestID?: number | null;
  onCreateAudio(kind?: "Musica" | "SFX" | "Audio", synthesis?: "PCM" | "PSG"): void;
  onCreateBlankMod?(): Promise<boolean>;
  onUpdatePcmSfx?(audioID: string, config: PcmSfxConfig): void;
  onPrepareEnginePreview?(request: Omit<PrepareAudioPreviewRequest, "data" | "projectPath">): Promise<EngineAudioPreviewResult>;
  onStopEnginePreview?(id: string): unknown;
  onUpdateAudioFields(audioID: string, fields: UpdateAudioItemFields): void;
  onUpdateAudioChannelFields(audioID: string, channelID: string, fields: { name?: string; type?: string; muted?: boolean; solo?: boolean; instrument?: string; envelope?: string; volume?: number; sampleAssetID?: string | null; sampleRootNote?: string; sampleLoop?: boolean; instrumentID?: string | null; pan?: number }): void;
  onRenameAudioChannel(audioID: string, channelID: string, currentName: string): void;
  onUpdateAudioChannelType(audioID: string, channelID: string, currentType: string): void;
  onCreateAudioChannel(audioID: string, patternID: string | null): void;
  onRemoveAudioChannel(audioID: string, channelID: string, currentName: string): void;
  onSetAudioChannelNote(audioID: string, channelID: string, stepIndex: number, note: string, lengthPercent?: number): boolean | void;
  onApplyAudioPatternPreset(audioID: string): void;
  onMoveAudioChannelNote(audioID: string, channelID: string, stepIndex: number, direction: -1 | 1): void;
  onTransposeAudioChannel(audioID: string, channelID: string, deltaSemitones: number): void;
  onTransposeAudioChannelNote(audioID: string, channelID: string, stepIndex: number, deltaSemitones: number): void;
  onUpdateAudioChannelNote(audioID: string, channelID: string, stepIndex: number, currentNote: string | null): Promise<string | null> | void;
  onUpdateAudioPatternOrderSlot(audioID: string, slotIndex: number, patternID: string): void;
  onCreateAudioPattern(audioID: string): void;
  onRenameAudioPattern(audioID: string, patternID: string, currentName: string): void;
  onRemoveAudioPattern(audioID: string, patternID: string, currentName: string): void;
  onSetActivePattern(audioID: string, patternID: string): void;
  onDuplicatePattern(audioID: string, patternID: string, currentName: string): void;
  onClearPatternSequence(audioID: string): void;
  onMovePatternOrderSlot(audioID: string, slotIndex: number, direction: -1 | 1): void;
  onNormalizeAudio(audioID: string): void;
  onRenameAudio(audioID: string, currentName: string): void;
  onDuplicateAudio(audioID: string, currentName: string): void;
  onExportAudio(audioID: string, currentName: string): void;
  onImportAudio(): void;
  onRemoveAudio(audioID: string, currentName: string): void;
}

function statusLabel(item: AudioWorkspaceItem): string {
  if (item.status === "Bloqueado") return "Bloqueado";
  if (item.status === "Atencao") {
    return "Atenção";
  }

  return item.origin;
}

function audioFormatLabel(format: string): string {
  return format === "COMPOSED" ? "Composto" : format;
}

function audioFilterChipLabel(label: string): string {
  return label === "Musica" ? "Música" : label === "Atencao" ? "Atenção" : label;
}

function audioChannelToneClass(type: string, index: number): string {
  const normalizedType = type.toLowerCase();
  if (normalizedType.includes("pulse1")) return "tone-pulse1";
  if (normalizedType.includes("pulse2")) return "tone-pulse2";
  if (normalizedType.includes("wave")) return "tone-wave";
  if (normalizedType.includes("noise") || normalizedType.includes("sfx")) return "tone-noise";
  return index % 2 === 0 ? "tone-pulse1" : "tone-wave";
}

function audioChannelDisplayName(label: string, type: string, index: number): string {
  const normalizedType = type.toLowerCase();
  if (normalizedType.includes("pulse1")) return "PULSE 1";
  if (normalizedType.includes("pulse2")) return "PULSE 2";
  if (normalizedType.includes("wave")) return "WAVE";
  if (normalizedType.includes("noise")) return "NOISE";
  return label.trim().length > 0 ? label.toUpperCase() : `CANAL ${index + 1}`;
}

function audioEditor(
  item: AudioWorkspaceItem,
  sceneOptions: ProjectReferenceOption[],
  onUpdateAudioFields: AudioWorkspaceProps["onUpdateAudioFields"]
): React.ReactElement {
  return (
    <div className="audio-editor" aria-label={ui("Editar {0}", { 0: item.name })}>
      <label><span>{ui("Tipo")}</span><input readOnly value={item.kind === "Musica" ? "Música" : item.kind} /></label>
      <label><span>{ui("Formato")}</span><input readOnly value={item.format} /></label>
      <div className="audio-reference-field">
        <span>{ui("Cena relacionada")}</span>
        <ProjectReferencePicker
          ariaLabel={ui("Cena relacionada")}
          emptyLabel={ui("Sem cena")}
          invalidLabel={ui("Cena não encontrada")}
          onChange={(assignedScene) => onUpdateAudioFields(item.id, { assignedScene })}
          options={[{ value: "Global", label: "Global", detail: "Todo o projeto" }, ...sceneOptions]}
          value={item.assignedScene ?? ""}
        />
      </div>
      <p className="muted">{ui("A cena relacionada organiza a biblioteca. Para tocar, use a música da cena ou um evento.")}</p>
      {item.origin === "Composto" ? <InspectorRange
        defaultValue={80}
        description={ui("Ganho geral aplicado a todas as vozes da composição.")}
        label={ui("Volume geral")}
        max={100} min={0}
        onChange={(volume) => onUpdateAudioFields(item.id, { volume })}
        presets={[{ label: "0", value: 0 }, { label: "50", value: 50 }, { label: "80", value: 80 }, { label: "100", value: 100 }]}
        unit="%" value={item.volume ?? 80}
      /> : <p className="muted">{ui(item.trackerModule ? "Edite notas e andamento no compositor. Ajuste o volume no jogo pelos eventos de áudio." : "Andamento e volume vêm do arquivo importado.")}</p>}
    </div>
  );
}

function audioPatternSequence(
  item: AudioWorkspaceItem,
  onSetActivePattern: (patternID: string) => void,
  onUpdateAudioPatternOrderSlot: AudioWorkspaceProps["onUpdateAudioPatternOrderSlot"],
  onDuplicatePattern: AudioWorkspaceProps["onDuplicatePattern"],
  onClearPatternSequence: AudioWorkspaceProps["onClearPatternSequence"],
  onMovePatternOrderSlot: AudioWorkspaceProps["onMovePatternOrderSlot"],
  onCreateAudioPattern: AudioWorkspaceProps["onCreateAudioPattern"],
  onRenameAudioPattern: AudioWorkspaceProps["onRenameAudioPattern"],
  onRemoveAudioPattern: AudioWorkspaceProps["onRemoveAudioPattern"],
  onOpenPatternContextMenu: (event: React.MouseEvent<HTMLElement>, patternID: string, patternName: string) => void
): React.ReactElement {
  const activePatternID = item.activePatternID ?? item.patterns[0]?.id ?? null;

  return (
    <div className="audio-pattern-sequence" aria-label={ui("Sequência de padrões de {0}", { 0: item.name })}>
      <div className="audio-sequence-toolbar" role="toolbar" aria-label={ui("Ferramentas de sequencia")}>
        <button onClick={() => onCreateAudioPattern(item.id)} type="button">{ui("+ Adicionar")}</button>
        <button
          disabled={!activePatternID}
          onClick={() => activePatternID && onDuplicatePattern(item.id, activePatternID, item.activePatternName ?? "Pattern")}
          type="button"
        >
          {ui("Duplicar")}</button>
        <button
          disabled={!activePatternID}
          onClick={() => activePatternID && onRemoveAudioPattern(item.id, activePatternID, item.activePatternName ?? "Pattern")}
          type="button"
        >
          {ui("Remover")}</button>
        <button disabled={item.patternSequence.length === 0} onClick={() => onClearPatternSequence(item.id)} type="button">
          {ui("Limpar")}</button>
      </div>
      <div className="audio-sequence-active-pattern">
        <span>{ui("Pattern ativo")}</span>
        <strong>{item.activePatternName ?? ui("Sem pattern")}</strong>
        <em>{item.stepCount} {ui(" passos")}</em>
      </div>
      <div className="audio-sequence-order" aria-label={ui("Ordem de reprodução")}>
        <h5>{ui("Ordem de reprodução")}</h5>
        {item.patternSequence.length === 0 ? (
          <p className="muted">{ui("Nenhum pattern na sequência.")}</p>
        ) : (
          item.patternSequence.map((slot) => (
            <div className={slot.isMissing ? "audio-sequence-order-row missing" : "audio-sequence-order-row"} key={`${item.id}-order-${slot.index}`}>
              <span>{slot.index + 1}.</span>
              <strong>{slot.label}</strong>
              <div className="audio-sequence-order-actions">
                <button
                  aria-label={ui("Mover {0} para cima", { 0: slot.label })}
                  disabled={slot.index === 0}
                  onClick={() => onMovePatternOrderSlot(item.id, slot.index, -1)}
                  type="button"
                >
                  ↑
                </button>
                <button
                  aria-label={ui("Mover {0} para baixo", { 0: slot.label })}
                  disabled={slot.index >= item.patternSequence.length - 1}
                  onClick={() => onMovePatternOrderSlot(item.id, slot.index, 1)}
                  type="button"
                >
                  ↓
                </button>
                <button
                  aria-label={ui("Remover {0} da sequencia", { 0: slot.label })}
                  onClick={() => onUpdateAudioPatternOrderSlot(item.id, slot.index, "")}
                  type="button"
                >
                  ×
                </button>
              </div>
            </div>
          ))
        )}
      </div>
      <div className="audio-pattern-chip-list" aria-label={ui("Padrões de {0}", { 0: item.name })}>
        <h5>{ui("Padrões")}</h5>
        <div>
          {item.patterns.map((pattern) => (
            <button
              aria-pressed={pattern.id === activePatternID}
              className={pattern.id === activePatternID ? "active" : ""}
              key={pattern.id}
              onClick={() => onSetActivePattern(pattern.id)}
              onContextMenu={(event) => onOpenPatternContextMenu(event, pattern.id, pattern.name)}
              type="button"
            >
              {pattern.name}
            </button>
          ))}
        </div>
        {activePatternID ? (
          <div className="audio-pattern-chip-actions">
            <button onClick={() => onRenameAudioPattern(item.id, activePatternID, item.activePatternName ?? "Pattern")} type="button">
              {ui("Renomear")}</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function audioStepTracker(
  item: AudioWorkspaceItem,
  selectedCell: SelectedAudioCell | null,
  onSelectCell: (cell: SelectedAudioCell) => void,
  onApplyAudioPatternPreset: AudioWorkspaceProps["onApplyAudioPatternPreset"],
  onMoveAudioChannelNote: AudioWorkspaceProps["onMoveAudioChannelNote"],
  onSetAudioChannelNote: AudioWorkspaceProps["onSetAudioChannelNote"],
  playbackStepIndex: number | null
): React.ReactElement {
  const visibleCells = item.previewRows[0]?.cells ?? [];
  const stepCount = visibleCells.length;
  const toolbarState = deriveAudioStepToolbarState(item, selectedCell);
  const trackerGridStyle = {
    gridTemplateColumns: `52px repeat(${Math.max(item.previewRows.length, 1)}, minmax(110px, 1fr))`
  };

  return (
    <div className="audio-step-tracker" aria-label={ui("Tracker por passos de {0}", { 0: item.name })}>
      <div className="audio-step-tracker-header">
        <div>
          <strong>{ui("Tracker por passos")}</strong>
          <span>{ui("Edite cada passo como uma tabela musical, sem sair do compositor visual.")}</span>
        </div>
        <div className="audio-step-badges">
          <span>{stepCount} {ui(" passos")}</span>
          <span>{item.previewRows.length} {ui(" canal(is)")}</span>
          <span>{item.noteCount} {ui(" notas")}</span>
        </div>
      </div>
      <div className="audio-step-toolbar" role="toolbar" aria-label={ui("Ações do tracker por passos")}>
        <button type="button" onClick={() => onApplyAudioPatternPreset(item.id)}>{ui("Preset do pattern")}</button>
        <button
          disabled={!toolbarState.canMoveLeft || !selectedCell}
          onClick={() => {
            if (selectedCell && toolbarState.canMoveLeft) {
              onMoveAudioChannelNote(item.id, selectedCell.channelID, selectedCell.stepIndex, -1);
              onSelectCell({ ...selectedCell, stepIndex: selectedCell.stepIndex - 1 });
            }
          }}
          type="button"
        >
          {ui("Mover esquerda")}</button>
        <button
          disabled={!toolbarState.canMoveRight || !selectedCell}
          onClick={() => {
            if (selectedCell && toolbarState.canMoveRight) {
              onMoveAudioChannelNote(item.id, selectedCell.channelID, selectedCell.stepIndex, 1);
              onSelectCell({ ...selectedCell, stepIndex: selectedCell.stepIndex + 1 });
            }
          }}
          type="button"
        >
          {ui("Mover direita")}</button>
        <button
          disabled={!toolbarState.canClearStep || !selectedCell}
          onClick={() => {
            if (selectedCell && toolbarState.canClearStep) {
              onSetAudioChannelNote(item.id, selectedCell.channelID, selectedCell.stepIndex, "");
            }
          }}
          type="button"
        >
          {ui("Limpar passo")}</button>
        <span className="audio-step-toolbar-status">
          {toolbarState.hasSelection
            ? `${toolbarState.selectedChannelLabel}: ${toolbarState.selectedNote ?? "vazio"}`
            : ui("Nenhum passo selecionado")}
        </span>
      </div>
      {item.previewRows.length === 0 ? (
        <p className="muted">{ui("Nenhum canal cadastrado para este áudio.")}</p>
      ) : (
        <div className="audio-step-table" role="table" aria-label={ui("Notas por passo")}>
          <div className="audio-step-row header" role="row" style={trackerGridStyle}>
            <span role="columnheader">#</span>
            {item.previewRows.map((row, rowIndex) => (
              <span key={row.id} role="columnheader">{audioChannelDisplayName(row.label, row.type, rowIndex)}</span>
            ))}
          </div>
          {Array.from({ length: stepCount }, (_, stepIndex) => (
            <div
              className={[
                "audio-step-row",
                stepIndex % 2 === 0 ? "even" : "odd",
                playbackStepIndex === stepIndex ? "playing" : ""
              ].filter(Boolean).join(" ")}
              key={`step-${stepIndex}`}
              role="row"
              style={trackerGridStyle}
            >
              <span role="cell">{String(stepIndex + 1).padStart(2, "0")}</span>
              {item.previewRows.map((row) => {
                const cell = row.cells[stepIndex];
                const isSelected = selectedCell?.audioID === item.id
                  && selectedCell.channelID === row.id
                  && selectedCell.stepIndex === stepIndex;
                const isPlaying = playbackStepIndex === stepIndex;
                return (
                  <button
                    aria-label={cell?.note ? ui("{0} no passo {1}", { 0: cell.note, 1: stepIndex + 1 }) : ui("Passo vazio {0}", { 0: stepIndex + 1 })}
                    className={[
                      cell?.isActive ? "active" : "",
                      cell?.isPercussion ? "percussion" : "",
                      isSelected ? "selected" : "",
                      isPlaying ? "playing" : ""
                    ].filter(Boolean).join(" ")}
                    key={`${row.id}-${stepIndex}`}
                    onClick={() => onSelectCell({ audioID: item.id, channelID: row.id, stepIndex })}
                    role="cell"
                    type="button"
                  >
                    {cell?.note ?? "---"}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AudioWorkspace({
  onUpdateWavEdit,
  onCreateEditableTracker, onUpdateTrackerModule,
  onCreateAudioInstrument, onUpdateAudioInstrument, onRemoveAudioInstrument,
  presentation,
  projectPath,
  previewStopRequest = 0,
  previewRevision,
  sceneOptions = [],
  focusedAssetName,
  focusRequestID,
  onCreateAudio, onCreateBlankMod, onUpdatePcmSfx, onPrepareEnginePreview, onStopEnginePreview,
  onUpdateAudioFields,
  onUpdateAudioChannelFields,
  onRenameAudioChannel,
  onUpdateAudioChannelType,
  onCreateAudioChannel,
  onRemoveAudioChannel,
  onSetAudioChannelNote,
  onApplyAudioPatternPreset,
  onMoveAudioChannelNote,
  onTransposeAudioChannel,
  onTransposeAudioChannelNote,
  onUpdateAudioChannelNote,
  onUpdateAudioPatternOrderSlot,
  onCreateAudioPattern,
  onRenameAudioPattern,
  onRemoveAudioPattern,
  onSetActivePattern,
  onDuplicatePattern,
  onClearPatternSequence,
  onMovePatternOrderSlot,
  onNormalizeAudio,
  onRenameAudio,
  onDuplicateAudio,
  onExportAudio,
  onImportAudio,
  onRemoveAudio
}: AudioWorkspaceProps): React.ReactElement {
  const ui = useStudioUiText();
  const [selectedCell, setSelectedCell] = useWorkspaceState<SelectedAudioCell | null>("audio.selectedCell", null);
  const [selectedAudioID, setSelectedAudioID] = useWorkspaceState<string | null>("audio.selectedAudioID", null);
  const [sampleEditorTarget, setSampleEditorTarget] = useWorkspaceState<string | null>("audio.sampleEditorTarget", null);
  useWorkspaceChangeEffect(() => setSampleEditorTarget(null), [selectedAudioID]);
  const [contextMenu, setContextMenu] = useState<AudioContextMenuState | null>(null);
  const [searchQuery, setSearchQuery] = useWorkspaceState("audio.searchQuery", "");
  const [selectedKind, setSelectedKind] = useWorkspaceState("audio.selectedKind", "");
  const [selectedFormat, setSelectedFormat] = useWorkspaceState("audio.selectedFormat", "");
  const [selectedOrigin, setSelectedOrigin] = useWorkspaceState<AudioWorkspaceOriginFilter>("audio.selectedOrigin", "");
  const [sortOption, setSortOption] = useWorkspaceState<AudioWorkspaceSortOption>("audio.sortOption", "name-asc");
  const [filterStatus, setFilterStatus] = useWorkspaceState<AudioWorkspaceFilterStatus>("audio.filterStatus", "");
  const [filtersOpen, setFiltersOpen] = useWorkspaceState("audio.filtersOpen", false);
  const [composerTab, setComposerTab] = useWorkspaceState<AudioComposerTab>("audio.composerTab", "piano");
  const [tempoDraft, setTempoDraft] = useState<{ audioID: string; value: string } | null>(null);
  const [playbackStatus, setPlaybackStatus] = useState("Parado");
  const [playbackStepIndex, setPlaybackStepIndex] = useState<number | null>(null);
  const [auditionAudioID, setAuditionAudioID] = useState<string | null>(null);
  const [creationAssistantOpen, setCreationAssistantOpen] = useState(false);
  const [creatingMod, setCreatingMod] = useState(false);
  const creationAnchorRef = useRef<HTMLButtonElement | null>(null);
  const creationPanelRef = useRef<HTMLElement | null>(null);
  const creationPanelID = useId();
  const [creationPosition, setCreationPosition] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!creationAssistantOpen) return;
    const anchor = creationAnchorRef.current, panel = creationPanelRef.current;
    if (!anchor || !panel) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect(), margin = 12, gap = 8;
      const width = Math.min(360, Math.max(0, window.innerWidth - margin * 2));
      const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
      const above = Math.max(0, rect.top - gap - margin);
      const placeAbove = below < 240 && above > below;
      const maxHeight = Math.min(680, placeAbove ? above : below);
      const height = Math.min(panel.scrollHeight || panel.getBoundingClientRect().height || 240, maxHeight);
      const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
      const top = Math.max(margin, placeAbove ? rect.top - gap - height : rect.bottom + gap);
      setCreationPosition(previous => previous?.left === left && previous.top === top && previous.maxHeight === maxHeight
        ? previous : { left, top, maxHeight });
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) setCreationAssistantOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation(); setCreationAssistantOpen(false); anchor.focus();
    };
    position();
    panel.querySelector<HTMLButtonElement>("button")?.focus();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(position);
    observer?.observe(panel); observer?.observe(anchor);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [creationAssistantOpen]);
  const [preparingModule, setPreparingModule] = useState(false);
  const [detailsOpen, setDetailsOpen] = useWorkspaceState("audio.detailsOpen", false);
  const detailsID = useId();
  const sampleEditorPanelID = useId();
  const songTitleRef = useRef<HTMLHeadingElement>(null);
  const pendingEditingAudioID = useRef<string | null>(null);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const detailsCloseRef = useRef<HTMLButtonElement>(null);
  const [previewScope, setPreviewScope] = useWorkspaceState<"pattern" | "sequence">("audio.previewScope", "pattern");
  const [auditionNotes, setAuditionNotes] = useWorkspaceState("audio.auditionNotes", true);
  const notePlayer = useRef<ReturnType<typeof createAudioNotePlayer> | null>(null);
  useEffect(() => () => {
    const current = notePlayer.current;
    notePlayer.current = null;
    if (current) void current.close().catch(() => undefined);
  }, [projectPath, selectedAudioID, auditionNotes, previewStopRequest]);
  const playbackRef = useRef<{ context: AudioContext; stop(): void } | null>(null);
  const playbackRequest = useRef(0);
  const nativeRef = useRef<ReturnType<typeof startEngineAudioPreview> | null>(null);
  const [nativeMeter, setNativeMeter] = useState({ peak: 0, underruns: 0 });
  useEffect(() => {
    if (detailsOpen) detailsCloseRef.current?.focus();
  }, [detailsOpen]);

  function closeDetails(): void {
    setDetailsOpen(false);
    detailsButtonRef.current?.focus();
  }

  // Desktop authoring data changes before its worker presentation arrives.
  // Invalidate on that source revision so a late analysis cannot cancel a
  // preview that already compiled the newest unsaved data.
  const playbackRevision = previewRevision ?? presentation;
  useEffect(() => {
    setPlaybackStepIndex(null); setAuditionAudioID(null); setPlaybackStatus("Parado"); setNativeMeter({ peak: 0, underruns: 0 });
    return () => {
      playbackRequest.current += 1;
      nativeRef.current?.stop(); nativeRef.current = null;
      const current = playbackRef.current;
      playbackRef.current = null;
      if (current) { current.stop(); void current.context.close(); }
    };
  }, [playbackRevision, selectedAudioID, previewScope, previewStopRequest]);
  const focusedAudioID = useMemo(() => {
    if (!presentation || !focusedAssetName) return null;
    return presentation.items.find((candidate) => (
      candidate.id === focusedAssetName ||
      candidate.name === focusedAssetName ||
      candidate.exportID === focusedAssetName
    ))?.id ?? null;
  }, [focusedAssetName, presentation]);
  const visibleItems = useMemo(
    () => filterAudioWorkspaceItems(presentation?.items ?? [], {
      query: searchQuery,
      kind: selectedKind,
      format: selectedFormat,
      origin: selectedOrigin,
      status: filterStatus,
      sort: sortOption
    }),
    [filterStatus, presentation?.items, searchQuery, selectedFormat, selectedKind, selectedOrigin, sortOption]
  );
  const activeItem = visibleItems.find((item) => item.id === selectedAudioID)
    ?? presentation?.items.find((item) => item.id === selectedAudioID)
    ?? visibleItems[0]
    ?? presentation?.items[0]
    ?? null;
  const activeTrackerID = activeItem?.trackerModule ? activeItem.id : null;
  useEffect(() => {
    if (activeTrackerID && pendingEditingAudioID.current === activeTrackerID) {
      songTitleRef.current?.focus();
      pendingEditingAudioID.current = null;
    }
  }, [activeTrackerID]);

  const filterChips = useMemo(
    () => presentation ? deriveAudioWorkspaceFilterChips(presentation, {
      kind: selectedKind,
      format: selectedFormat,
      origin: selectedOrigin,
      status: filterStatus
    }) : null,
    [filterStatus, presentation, selectedFormat, selectedKind, selectedOrigin]
  );
  const activeFilterCount = [
    selectedKind,
    selectedFormat,
    selectedOrigin,
    filterStatus,
    sortOption !== "name-asc" ? sortOption : ""
  ].filter(Boolean).length;
  const activeExportDiagnostics = useMemo(
    () => {
      if (!presentation) return [];
      const activeItem = presentation.items.find((item) => item.id === selectedAudioID)
        ?? presentation.items[0]
        ?? null;
      return activeItem
        ? presentation.exportDiagnostics.filter((entry) => entry.audioID === activeItem.id)
        : [];
    },
    [presentation, selectedAudioID]
  );

  const appliedAudioFocus = useWorkspaceRef("audio.appliedFocus", "");
  useEffect(() => {
    if (!focusedAudioID) return;
    const request = `${focusRequestID ?? 0}:${focusedAudioID}`;
    if (appliedAudioFocus.current === request) return;
    appliedAudioFocus.current = request;

    setSearchQuery("");
    setSelectedKind("");
    setSelectedFormat("");
    setSelectedOrigin("");
    setSortOption("name-asc");
    setFilterStatus("");
    setFiltersOpen(false);
    setSelectedAudioID(focusedAudioID);
  }, [focusRequestID, focusedAudioID]);

  useEffect(() => {
    if (!presentation || presentation.items.length === 0 || selectedAudioID) return;
    setSelectedAudioID(presentation.items[0]?.id ?? null);
  }, [presentation, selectedAudioID]);

  useEffect(() => {
    if (!presentation || !selectedCell) return;
    const cell = selectedCell;
    const selectedItem = presentation.items.find((item) => item.id === cell.audioID);
    const selectedRow = selectedItem?.previewRows.find((row) => row.id === cell.channelID);
    const selectedNote = selectedRow?.cells.find((candidate) => candidate.index === cell.stepIndex)?.note;
    if (!selectedNote) return;

    function handlePianoRollDelete(event: KeyboardEvent): void {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target;
      if (target instanceof Element && target.closest(".wav-sample-editor")) return;
      if (target instanceof HTMLElement && (
        target.isContentEditable
        || target.closest(".audio-groove-details")
        || target.tagName === "INPUT"
        || target.tagName === "TEXTAREA"
        || target.tagName === "SELECT"
      )) return;

      event.preventDefault();
      if (selectedItem?.trackerModule) {
        const patternID = selectedItem.activePatternID;
        if (patternID) onUpdateTrackerModule?.(cell.audioID, { type: "cell", patternID, channelID: cell.channelID, row: cell.stepIndex, fields: { note: "" } });
        return;
      }
      onSetAudioChannelNote(
        cell.audioID,
        cell.channelID,
        cell.stepIndex,
        ""
      );
    }

    window.addEventListener("keydown", handlePianoRollDelete);
    return () => window.removeEventListener("keydown", handlePianoRollDelete);
  }, [onSetAudioChannelNote, onUpdateTrackerModule, presentation, selectedCell]);

  function createFromAssistant(kind: "Musica" | "SFX", synthesis?: "PCM" | "PSG"): void {
    if (synthesis) onCreateAudio(kind, synthesis); else onCreateAudio(kind);
    setCreationAssistantOpen(false);
  }

  function openCreationAssistant(event: React.MouseEvent<HTMLButtonElement>): void {
    creationAnchorRef.current = event.currentTarget;
    setCreationPosition(null);
    setCreationAssistantOpen(!creationAssistantOpen);
  }

  function audioCreationAssistant(): React.ReactElement | null {
    if (!creationAssistantOpen) return null;
    return (
      <section aria-label={ui("Assistente de criação de áudio")} className="audio-creation-assistant" id={creationPanelID} ref={creationPanelRef} role="dialog" style={creationPosition ?? { visibility: "hidden" }}>
        <div>
          <strong>{ui("Novo áudio")}</strong>
          <button aria-label={ui("Fechar assistente")} onClick={() => { setCreationAssistantOpen(false); creationAnchorRef.current?.focus(); }} type="button">×</button>
        </div>
        <p>{ui("Escolha um ponto de partida. Você poderá ajustar tudo depois.")}</p>
        <button aria-label={ui("Música PCM")} onClick={() => createFromAssistant("Musica", "PCM")} type="button"><strong>{ui("Música PCM")}</strong><span>{ui("Até 16 faixas com instrumentos e samples WAV.")}</span></button>
        {onCreateBlankMod ? (
          <button aria-label={ui("Música MOD")} disabled={creatingMod} type="button" onClick={async () => {
            setCreationAssistantOpen(false);
            setCreatingMod(true);
            try {
              if (await onCreateBlankMod()) setComposerTab("piano");
            } finally {
              setCreatingMod(false);
            }
          }}>
            <strong>{ui("Música MOD")}</strong>
            <span>{ui("Padrão em branco com quatro canais e um sample inicial.")}</span>
          </button>
        ) : null}
        <button aria-label={ui("Efeito PCM")} onClick={() => createFromAssistant("SFX", "PCM")} type="button"><strong>{ui("Efeito PCM")}</strong><span>{ui("Desenhe efeitos com síntese, samples e envelope.")}</span></button>
        <button aria-label={ui("Importar áudio")} onClick={() => { onImportAudio(); setCreationAssistantOpen(false); }} type="button">
          <strong>{ui("Importar áudio")}</strong>
          <span>{ui("Use um MOD, WAV ou SoundFont SF2 como fonte.")}</span>
        </button>
        <details className="audio-creation-more">
          <summary>{ui("Mais opções")}</summary>
          <div>
            <button aria-label={ui("Música PSG")} onClick={() => createFromAssistant("Musica", "PSG")} type="button">
              <strong>{ui("Música PSG")}</strong>
              <span>{ui("4 canais de síntese do GBA, com notas de exemplo.")}</span>
            </button>
            <button aria-label={ui("Efeito PSG")} onClick={() => createFromAssistant("SFX", "PSG")} type="button">
              <strong>{ui("Efeito PSG")}</strong>
              <span>{ui("Crie efeitos com os canais de síntese do GBA.")}</span>
            </button>
          </div>
        </details>
      </section>
    );
  }

  if (!presentation) {
    return (
      <WorkspaceEmptyState
        title={ui("Áudio")}
        description={ui("Abra um projeto para visualizar músicas, SFX, usos e dados do compositor.")}
      />
    );
  }

  const isEmptyLibrary = presentation.items.length === 0;

  if (isEmptyLibrary) {
    return (
      <section className="audio-workspace" aria-label={ui("Workspace Áudio")}>
        <h3 className="studio-visually-hidden">{ui("Compositor de Áudio")}</h3>

        <div className="audio-layout audio-layout-empty">
          <aside className="audio-rail audio-rail-empty-state" aria-label={ui("Biblioteca de áudio")}>
            <div className="audio-rail-header">
              <h4>{ui("Biblioteca")}</h4>
            </div>
            <section className="audio-rail-empty">
              <strong>{ui("A biblioteca de áudio está vazia.")}</strong>
              <p>{ui("Crie uma música ou SFX para começar a compor.")}</p>
              {presentation.instruments?.length ? <p>{ui("Banco do projeto: {0} instrumentos disponíveis ao criar uma música.", { 0: presentation.instruments.length })}</p> : null}
              <div>
                <button onClick={openCreationAssistant} type="button">{ui("Criar música")}</button>
                <button onClick={openCreationAssistant} type="button">{ui("Criar SFX")}</button>
                <button onClick={onImportAudio} type="button">{ui("Importar áudio")}</button>
              </div>
              {audioCreationAssistant()}
            </section>
          </aside>

          <section data-workspace-scroll="audio-composer-stage" className="audio-composer-stage audio-composer-empty-state" aria-label={ui("Compositor de áudio")}>
            <div className="audio-empty-composer">
              <span>{ui("Compositor de áudio")}</span>
              <p>{ui("Crie ou importe um áudio para começar a compor.")}</p>
            </div>
          </section>

          <WorkspaceInspectorRail
            ariaLabel={ui("Resumo de áudio")}
            className="audio-side-panel"
            workspaceId="audio"
          >
            <p className="muted">{ui("Nenhum áudio selecionado.")}</p>
          </WorkspaceInspectorRail>
        </div>
      </section>
    );
  }

  function openAudioContextMenu(event: React.MouseEvent<HTMLElement>, item: AudioWorkspaceItem): void {
    event.preventDefault();
    event.stopPropagation();
    setSelectedAudioID(item.id);
    setContextMenu({ audioID: item.id, kind: "audio", label: item.name, x: event.clientX, y: event.clientY });
  }

  function openPatternContextMenu(event: React.MouseEvent<HTMLElement>, patternID: string, patternName: string): void {
    event.preventDefault();
    event.stopPropagation();
    if (!activeItem) return;
    setContextMenu({ audioID: activeItem.id, kind: "pattern", label: patternName, patternID, x: event.clientX, y: event.clientY });
  }
  const selectedRow = activeItem?.previewRows.find(row => selectedCell?.audioID === activeItem.id && row.id === selectedCell.channelID) ?? activeItem?.previewRows[0];
  const selectedNote = selectedCell && selectedCell.audioID === activeItem?.id && selectedCell.channelID === selectedRow?.id
    ? selectedRow?.cells[selectedCell.stepIndex] : undefined;
  const channelMixing = deriveAudioChannelMixing(activeItem, selectedRow?.id ?? null);
  const usesPcmKit = activeItem?.synthesis === "PCM" && !channelMixing.sampleAssetID &&
    PCM_PERCUSSION_INSTRUMENTS.has(channelMixing.instrument);
  const wavAssetID = activeItem?.pcmSfx?.source === "sample" ? activeItem.pcmSfx.sampleAssetID : activeItem?.format === "WAV" ? activeItem.sourceAssetID : channelMixing.sampleAssetID;
  const wavSource = presentation.sampleInstruments?.find(source => source.id === wavAssetID);
  const wavEditor = wavSource && onUpdateWavEdit ? <WavSampleEditor key={wavSource.id} source={wavSource} projectPath={projectPath} onChange={onUpdateWavEdit} onEditing={() => stopAudioPreview()} /> : null;
  const sampleContextKey = `${activeItem?.id}:${selectedRow?.id ?? ""}:${wavAssetID ?? ""}`;
  const showWav = sampleEditorTarget === sampleContextKey && Boolean(wavEditor);
  const sampleEditorView = wavEditor ? <div className="audio-sample-context" id={sampleEditorPanelID}>
    <div className="audio-sample-context-header">
      <span>{activeItem?.origin === "Composto" && selectedRow ? ui("Sample · {0}", { 0: grooveTrackName(selectedRow.label, selectedRow.type) }) : ui("Sample do áudio selecionado")}</span>
      <button type="button" onClick={() => setSampleEditorTarget(null)}>{ui(activeItem?.origin === "Composto" ? "Voltar ao compositor" : "Voltar ao áudio")}</button>
    </div>
    {wavEditor}
  </div> : null;
  const canEditTempo = activeItem?.origin === "Composto" || Boolean(activeItem?.trackerModule);
  const moduleTempoLocked = activeItem?.trackerModule?.format === "MOD";
  const { min: minTempo, max: maxTempo } = audioTempoRange(Boolean(activeItem?.trackerModule));
  const tempoValue = tempoDraft && tempoDraft.audioID === activeItem?.id ? tempoDraft.value : activeItem?.bpm ?? 120;
  function updateInstrumentControls(fields: { envelope?: string; sampleRootNote?: string; sampleLoop?: boolean }): void {
    if (!activeItem || !selectedRow) return;
    if (selectedRow.instrumentID) onUpdateAudioInstrument?.(selectedRow.instrumentID, fields);
    else onUpdateAudioChannelFields(activeItem.id, selectedRow.id, fields);
  }
  const exportSummary = deriveAudioExportSummary(activeItem);
  const playingItem = presentation.items.find(item => item.id === auditionAudioID) ?? activeItem;
  const previewPlan = playingItem ? deriveAudioPreviewPlaybackPlan(playingItem, { scope: previewScope }) : null;

  function auditionNote(item: AudioWorkspaceItem, channelID: string, step: number, note: string): void {
    if (!auditionNotes || !window.AudioContext) return;
    try {
      const audition = deriveAudioNoteAudition(item, channelID, step, note);
      if (!audition) return;
      const edit = presentation?.sampleInstruments?.find(sample => sample.source === audition.voice.sample?.source)?.edit;
      const player = notePlayer.current ??= createAudioNotePlayer(new AudioContext());
      void player.play(audition, projectPath, edit).catch(() => undefined);
    } catch {
      // Authoring remains available when the host cannot open audio.
    }
  }

  function stopAudioPreview(nextStatus = "Parado"): void {
    notePlayer.current?.stop();
    playbackRequest.current += 1;
    nativeRef.current?.stop(); nativeRef.current = null;
    const current = playbackRef.current;
    if (current) {
      current.stop();
      void current.context.close();
      playbackRef.current = null;
    }
    setPlaybackStepIndex(null);
    setAuditionAudioID(null);
    setPlaybackStatus(nextStatus);
  }

  async function playAudioPreview(item: AudioWorkspaceItem): Promise<void> {
    stopAudioPreview(`Preparando ${item.name}`);
    if (item.errors.length && !onPrepareEnginePreview) { setPlaybackStatus(item.errors[0]); return; }
    if (onPrepareEnginePreview) {
      const request = playbackRequest.current;
      setNativeMeter({ peak: 0, underruns: 0 });
      try {
        const native = startEngineAudioPreview({
          prepare: requestID => onPrepareEnginePreview({ requestID, audioID: item.id, scope: previewScope }),
          release: id => onStopEnginePreview?.(id),
          onStep: step => { if (request === playbackRequest.current) setPlaybackStepIndex(step); },
          onMeter: (peak, underruns) => { if (request === playbackRequest.current) setNativeMeter(previous => ({ peak: Math.max(previous.peak, peak), underruns })); },
          onEnded: () => { if (request === playbackRequest.current) stopAudioPreview(); },
          onError: error => { if (request === playbackRequest.current) stopAudioPreview(error); }
        });
        nativeRef.current = native;
        if (await native.ready && request === playbackRequest.current) {
          setAuditionAudioID(item.id); setPlaybackStatus(`Tocando ${item.name}${item.loops ? " (loop)" : ""}`);
        }
      } catch (error) { if (request === playbackRequest.current) stopAudioPreview(error instanceof Error ? error.message : "Falha na prévia."); }
      return;
    }
    if (item.synthesis === "PCM") { setPlaybackStatus("Abra o projeto no aplicativo desktop para ouvir a engine."); return; }
    if (item.origin === "Importado" && item.format !== "WAV") {
      setPlaybackStatus("Ouça este formato no Play do jogo."); return;
    }
    const Constructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) { setPlaybackStatus("Prévia indisponível"); return; }
    const context = new Constructor();
    const request = playbackRequest.current;
    const abort = new AbortController();
    playbackRef.current = { context, stop: () => abort.abort() };
    const ended = () => { if (playbackRef.current?.context === context) stopAudioPreview(); };
    try {
      await context.resume();
      if (request !== playbackRequest.current) return;
      if (item.origin === "Importado") {
        const url = resolveAudioPreviewSourceURL(projectPath, item.source);
        if (!url) throw new Error("Salve o projeto para ouvir o arquivo importado.");
        const response = await fetch(url, { signal: abort.signal });
        if (!response.ok) throw new Error("Não foi possível abrir o arquivo de áudio.");
        const bytes = await editedWavPreviewBytes(await response.arrayBuffer(), presentation?.sampleInstruments?.find(sample => sample.id === item.sourceAssetID)?.edit);
        const loop = wavSampleLoop(bytes);
        const buffer = await context.decodeAudioData(bytes);
        if (request !== playbackRequest.current) return;
        const source = context.createBufferSource(); source.buffer = buffer; source.loop = item.loops;
        if (loop) { source.loopStart = loop.start; source.loopEnd = loop.end; }
        source.connect(context.destination); source.onended = ended;
        playbackRef.current = { context, stop: () => { abort.abort(); source.onended = null; source.stop(); } };
        source.start();
      } else {
        const plan = deriveAudioPreviewPlaybackPlan(item, { scope: previewScope });
        if (plan.steps.every(step => step.notes.length === 0)) { stopAudioPreview("Sem notas audíveis nesta seleção."); return; }
        const sampleBuffers = new Map<string, AudioBuffer>();
        const sampleLoops = new Map<string, { start: number; end: number }>();
        for (const source of new Set(plan.steps.flatMap(step => step.notes.flatMap(note => note.sample ? [note.sample.source] : [])))) {
          const url = resolveAudioPreviewSourceURL(projectPath, source);
          if (!url) throw new Error("Salve o projeto para ouvir o sample.");
          const response = await fetch(url, { signal: abort.signal });
          if (!response.ok) throw new Error("Não foi possível abrir o sample WAV.");
          const bytes = await editedWavPreviewBytes(await response.arrayBuffer(), presentation?.sampleInstruments?.find(sample => sample.source === source)?.edit);
          const loop = wavSampleLoop(bytes);
          if (loop) sampleLoops.set(source, loop);
          sampleBuffers.set(source, await context.decodeAudioData(bytes));
        }
        if (request !== playbackRequest.current) return;
        const stop = startComposedAudioPreview(context, plan, {
          onStep: setPlaybackStepIndex, onEnded: ended,
          playNote: (note, when, duration) => {
            if (note.sample) {
              playPreviewSample(context, sampleBuffers.get(note.sample.source)!, note, when, duration, sampleLoops.get(note.sample.source));
            } else if (note.isNoise) playPreviewNoise(context, when, duration, note);
            else playPreviewTone(context, note.frequency ?? 440, when, duration, note);
          }
        });
        playbackRef.current = { context, stop };
      }
      setAuditionAudioID(item.id);
      setPlaybackStatus(item.loops && item.kind !== "SFX" || item.origin === "Importado" && item.loops ? `Tocando ${item.name} (loop)` : `Tocando ${item.name}`);
    } catch (error) {
      if (request === playbackRequest.current) stopAudioPreview(error instanceof Error ? error.message : "Falha na prévia.");
    }
  }

  function selectRelativeAudio(direction: -1 | 1): void {
    if (visibleItems.length === 0) return;
    stopAudioPreview();
    const activeIndex = activeItem ? visibleItems.findIndex((item) => item.id === activeItem.id) : -1;
    const fallbackIndex = direction > 0 ? 0 : visibleItems.length - 1;
    const nextIndex = activeIndex >= 0
      ? (activeIndex + direction + visibleItems.length) % visibleItems.length
      : fallbackIndex;
    setSelectedAudioID(visibleItems[nextIndex]?.id ?? null);
    setSelectedCell(null);
  }

  return (
    <section
      className="audio-workspace"
      aria-label={ui("Workspace Áudio")}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest(".wav-sample-editor, .audio-creation-assistant")) return;
        if (target.matches("input, textarea, select") || target.isContentEditable || target.closest(".audio-groove-details")) return;
        if (event.key === " ") {
          if (target.closest("button, summary")) return;
          event.preventDefault();
          if (playbackStatus === "Parado" || playbackStatus === "Preview indisponivel") {
            if (activeItem) playAudioPreview(activeItem);
          } else {
            stopAudioPreview();
          }
        } else if (event.key === "Escape") {
          stopAudioPreview();
        } else if (event.key === "ArrowLeft") {
          selectRelativeAudio(-1);
        } else if (event.key === "ArrowRight") {
          selectRelativeAudio(1);
        }
      }}
      tabIndex={-1}
    >
      {contextMenu ? (
        <StudioContextMenu
          actions={contextMenu.kind === "audio"
            ? [
                {
                  label: "Renomear",
                  onSelect: () => onRenameAudio(contextMenu.audioID, contextMenu.label)
                },
                {
                  label: "Duplicar",
                  onSelect: () => onDuplicateAudio(contextMenu.audioID, contextMenu.label)
                },
                {
                  danger: true,
                  label: "Excluir",
                  onSelect: () => onRemoveAudio(contextMenu.audioID, contextMenu.label)
                }
              ]
            : [
                {
                  label: "Renomear",
                  onSelect: () => contextMenu.patternID && onRenameAudioPattern(contextMenu.audioID, contextMenu.patternID, contextMenu.label)
                },
                {
                  label: "Duplicar",
                  onSelect: () => contextMenu.patternID && onDuplicatePattern(contextMenu.audioID, contextMenu.patternID, contextMenu.label)
                },
                {
                  danger: true,
                  label: "Excluir",
                  onSelect: () => contextMenu.patternID && onRemoveAudioPattern(contextMenu.audioID, contextMenu.patternID, contextMenu.label)
                }
              ]}
          onClose={() => setContextMenu(null)}
          state={contextMenu}
        />
      ) : null}
      <h3 className="studio-visually-hidden">{ui("Compositor de Áudio")}</h3>

      {audioCreationAssistant()}

      <div className="audio-layout audio-groove-layout">
        <aside className="audio-rail audio-groove-library" aria-label={ui("Biblioteca de áudio")}>
          <div className="audio-rail-header"><h4>{ui("Biblioteca")}</h4><div className="audio-groove-library-actions">
            <button aria-label={ui("Criar áudio")} title={ui("Criar áudio")} aria-controls={creationPanelID} aria-expanded={creationAssistantOpen} aria-haspopup="dialog" onClick={openCreationAssistant} type="button"><Plus size={18} /></button>
            <button aria-label={ui("Importar áudio")} title={ui("Importar áudio")} onClick={onImportAudio} type="button"><Upload size={16} /></button>
          </div></div>
          <label className="audio-groove-search"><span className="studio-visually-hidden">{ui("Buscar áudio")}</span><Search size={15} /><input type="search" aria-label={ui("Buscar áudio")} placeholder={ui("Buscar…")} value={searchQuery} onChange={event => setSearchQuery(event.currentTarget.value)} /></label>
          <button className="audio-groove-filter-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)} type="button"><ListFilter size={14} />{ui("Filtros")}{activeFilterCount ? ` (${activeFilterCount})` : ""}</button>
          {filtersOpen ? <div className="audio-groove-filters">
            <label>{ui("Tipo")}<select value={selectedKind} onChange={event => setSelectedKind(event.currentTarget.value)}><option value="">{ui("Todos")}</option>{filterChips?.kind.map(chip => <option key={chip.id} value={chip.value}>{audioFilterChipLabel(chip.label)}</option>)}</select></label>
            <label>{ui("Formato")}<select value={selectedFormat} onChange={event => setSelectedFormat(event.currentTarget.value)}><option value="">{ui("Todos")}</option>{filterChips?.format.map(chip => <option key={chip.id} value={chip.value}>{audioFormatLabel(chip.label)}</option>)}</select></label>
            <label>{ui("Origem")}<select value={selectedOrigin} onChange={event => setSelectedOrigin(event.currentTarget.value as AudioWorkspaceOriginFilter)}><option value="">{ui("Todas")}</option><option value="Composto">{ui("Composto")}</option><option value="Importado">{ui("Importado")}</option><option value="Sem fonte">{ui("Sem fonte")}</option></select></label>
            <label>{ui("Status")}<select value={filterStatus} onChange={event => setFilterStatus(event.currentTarget.value as AudioWorkspaceFilterStatus)}><option value="">{ui("Todos")}</option><option value="OK">{ui("OK")}</option><option value="Atencao">{ui("Atenção")}</option><option value="Bloqueado">{ui("Bloqueado")}</option></select></label>
            <label>{ui("Ordenar")}<select value={sortOption} onChange={event => setSortOption(event.currentTarget.value as AudioWorkspaceSortOption)}><option value="name-asc">{ui("Nome A–Z")}</option><option value="name-desc">{ui("Nome Z–A")}</option><option value="bpm-desc">{ui("BPM")}</option><option value="usage-desc">{ui("Uso no jogo")}</option></select></label>
          </div> : null}
          <div data-workspace-scroll="audio-groove-library-list" className="audio-groove-library-list" role="list" aria-label={ui("Lista de áudio")}>
            {[{ kind: "Musica", label: "Músicas" }, { kind: "SFX", label: "Efeitos sonoros" }, { kind: "Audio", label: "Áudio" }].map(group => {
              const items = visibleItems.filter(item => item.kind === group.kind || group.kind === "Audio" && !["Musica", "SFX"].includes(item.kind));
              return items.length ? <div key={group.kind} className="audio-groove-library-group"><span>{group.kind === "Musica" ? <Music2 size={16} /> : <AudioLines size={16} />}{ui(group.label)}</span>
                {items.map(item => <article key={item.id} role="listitem" aria-label={ui("Selecionar áudio {0}", { 0: item.name })} onContextMenu={event => openAudioContextMenu(event, item)}>
                  <button type="button" aria-label={ui("Selecionar áudio {0}", { 0: item.name })} aria-pressed={activeItem?.id === item.id} className={activeItem?.id === item.id ? "selected" : ""}
                    onClick={() => { stopAudioPreview(); setSelectedAudioID(item.id); setSelectedCell(null); }}>
                    {item.kind === "Musica" ? <Music2 size={17} /> : <AudioLines size={17} />}<span title={item.name}>{item.name}</span>{item.status !== "OK" ? <AlertTriangle size={14} aria-label={statusLabel(item)} /> : null}
                  </button>
                  <button className="audio-groove-audition" type="button" aria-label={ui("Ouvir {0}", { 0: item.name })} title={ui("Ouvir {0}", { 0: item.name })} onClick={() => playAudioPreview(item)}><Play size={13} /></button>
                </article>)}
              </div> : null;
            })}
            {!visibleItems.length ? <p className="muted">{ui("Nenhum áudio encontrado.")}</p> : null}
          </div>
          <small className="muted">{visibleItems.length} {ui(" de ")}{presentation.items.length} {ui(" visíveis")}</small>
          {activeFilterCount ? <button type="button" onClick={() => { setSearchQuery(""); setSelectedKind(""); setSelectedFormat(""); setSelectedOrigin(""); setFilterStatus(""); }}>{ui("Limpar filtros")}</button> : null}
        </aside>
        <section data-workspace-scroll="audio-composer-stage" className="audio-composer-stage audio-groove-composer" aria-label={ui("Compositor de áudio")}>
          <div className="audio-groove-transport" role="toolbar" aria-label={ui("Transporte de áudio")}>
            <div className="audio-groove-song-title"><h3 ref={songTitleRef} tabIndex={-1}>{activeItem?.name ?? ui("Sem áudio")}</h3><span>{activeItem?.kind === "Musica" ? ui("Música") : activeItem?.kind === "SFX" ? ui("Efeito sonoro") : ui("Áudio")}</span></div>
            <button aria-label={ui("Tocar áudio")} className="audio-transport-play" disabled={!activeItem} onClick={() => activeItem && playAudioPreview(activeItem)} title={ui("Tocar áudio")} type="button"><Play size={22} fill="currentColor" /></button>
            <button aria-label={ui("Parar áudio")} disabled={!auditionAudioID && !playbackStatus.startsWith("Preparando")} onClick={() => stopAudioPreview()} title={ui("Parar áudio")} type="button"><Square size={18} fill="currentColor" /></button>
            {!activeItem?.pcmSfx ? <div className="audio-groove-tempo"><label><span className="studio-visually-hidden">{ui("BPM")}</span><input type="number" aria-label={ui("BPM")} min={minTempo} max={maxTempo} value={tempoValue} disabled={!activeItem || !canEditTempo || moduleTempoLocked}
              onChange={event => {
                if (!activeItem) return;
                const { value, valueAsNumber } = event.currentTarget;
                setTempoDraft({ audioID: activeItem.id, value });
                if (valueAsNumber >= minTempo && valueAsNumber <= maxTempo) {
                  onUpdateAudioFields(activeItem.id, { bpm: Math.round(valueAsNumber) });
                }
              }}
              onBlur={event => {
                const bpm = event.currentTarget.valueAsNumber;
                if (activeItem && Number.isFinite(bpm)) {
                  const next = Math.min(maxTempo, Math.max(minTempo, Math.round(bpm)));
                  if (next !== activeItem.bpm) onUpdateAudioFields(activeItem.id, { bpm: next });
                }
                setTempoDraft(null);
              }}
              onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} /><span>{ui("BPM")}</span></label>
              <button type="button" aria-label={ui("Diminuir BPM")} disabled={!activeItem || !canEditTempo || moduleTempoLocked || (activeItem.bpm ?? 120) <= minTempo} onClick={() => activeItem && onUpdateAudioFields(activeItem.id, { bpm: (activeItem.bpm ?? 120) - 1 })}><Minus size={14} /></button>
              <button type="button" aria-label={ui("Aumentar BPM")} disabled={!activeItem || !canEditTempo || moduleTempoLocked || (activeItem.bpm ?? 120) >= maxTempo} onClick={() => activeItem && onUpdateAudioFields(activeItem.id, { bpm: (activeItem.bpm ?? 120) + 1 })}><Plus size={14} /></button>
            </div> : null}
            <label className="audio-groove-switch"><input type="checkbox" aria-label={ui("Loop")} checked={activeItem?.loops ?? false} disabled={!activeItem || activeItem.kind === "SFX" && activeItem.origin === "Composto" && !activeItem.pcmSfx} onChange={event => activeItem && onUpdateAudioFields(activeItem.id, { loops: event.currentTarget.checked })} /><span>{ui("Repetir")}</span></label>
            {activeItem && !activeItem.pcmSfx && (activeItem.trackerModule?.format === "MOD" || !activeItem.trackerModule && activeItem.origin === "Composto") ? (
              <label className="audio-groove-switch">
                <input type="checkbox" checked={auditionNotes} onChange={event => setAuditionNotes(event.currentTarget.checked)} />
                <span>{ui("Ouvir ao inserir")}</span>
              </label>
            ) : null}
            {activeItem && (activeItem.origin === "Composto" || activeItem.trackerModule) && !activeItem.pcmSfx ? <div className="audio-groove-preview-scope" aria-label={ui("Trecho da prévia")}><span>{ui("Prévia")}</span><button type="button" aria-pressed={previewScope === "pattern"} onClick={() => setPreviewScope("pattern")}>{ui("Padrão")}</button><button type="button" aria-pressed={previewScope === "sequence"} onClick={() => setPreviewScope("sequence")}>{ui("Música")}</button></div> : null}
          </div>
          {activeItem?.pcmSfx ? <>
            <PcmSfxEditor key={activeItem.id} config={activeItem.pcmSfx} samples={presentation.sampleInstruments ?? []} sampleEditor={wavEditor} onChange={config => onUpdatePcmSfx?.(activeItem.id, config)} onEditing={() => { if (nativeRef.current) stopAudioPreview(); }} />
            <div className="audio-groove-dock"><label className="audio-groove-slider"><span>{ui("Volume geral")} <output>{activeItem.volume ?? 80}%</output></span><input aria-label={ui("Volume geral")} type="range" min={0} max={100} value={activeItem.volume ?? 80} onChange={event => onUpdateAudioFields(activeItem.id, { volume: event.currentTarget.valueAsNumber })} /></label><button ref={detailsButtonRef} type="button" aria-controls={detailsID} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>{ui("Detalhes")}</button></div>
          </> : activeItem?.trackerModule ? <TrackerModuleComposer item={activeItem} mode={composerTab} onMode={setComposerTab}
            selectedCell={selectedCell} onSelect={setSelectedCell} onEdit={edit => {
              if (!onUpdateTrackerModule || onUpdateTrackerModule(activeItem.id, edit) === false) return;
              if (edit.type === "cell" && typeof edit.fields.note === "string") auditionNote(activeItem, edit.channelID, edit.row, edit.fields.note);
            }} onDetails={() => setDetailsOpen(!detailsOpen)} />
          : activeItem?.origin === "Composto" ? <>
            <div className="audio-groove-patterns" aria-label={ui("Padrões de {0}", { 0: activeItem.name })}>
              {activeItem.patterns.map(pattern => <button type="button" key={pattern.id} aria-pressed={activeItem.activePatternID === pattern.id} className={activeItem.activePatternID === pattern.id ? "active" : ""} onClick={() => { setSelectedCell(null); onSetActivePattern(activeItem.id, pattern.id); }} onContextMenu={event => openPatternContextMenu(event, pattern.id, pattern.name)}>{pattern.name}</button>)}
              <button aria-label={ui("Criar padrão")} title={ui("Criar padrão")} onClick={() => onCreateAudioPattern(activeItem.id)} type="button"><Plus size={16} /></button>
              <div className="audio-groove-view-modes" role="group" aria-label={ui("Modo do compositor")}>{composerTabs.map(tab => <button key={tab.id} type="button" aria-pressed={!showWav && composerTab === tab.id} onClick={() => { setSampleEditorTarget(null); setComposerTab(tab.id); }}>{ui(tab.label)}</button>)}</div>
            </div>
            {showWav ? sampleEditorView : null}
            {!showWav && composerTab === "piano" ? <AudioGroovePiano item={activeItem} instruments={presentation.instruments} samples={presentation.sampleInstruments} selectedCell={selectedCell} selectedChannelID={channelMixing.channelID} playbackStep={previewScope === "pattern" && auditionAudioID === activeItem.id ? playbackStepIndex : null}
              onCreateChannel={() => onCreateAudioChannel(activeItem.id, activeItem.activePatternID)} onSelectCell={setSelectedCell} onSetNote={(channelID, step, note) => {
                if (onSetAudioChannelNote(activeItem.id, channelID, step, note) !== false) auditionNote(activeItem, channelID, step, note);
              }} onUpdateChannel={(channelID, fields) => onUpdateAudioChannelFields(activeItem.id, channelID, fields)} /> : null}
            {!showWav && composerTab === "tracker" ? audioStepTracker(activeItem, selectedCell, setSelectedCell, onApplyAudioPatternPreset, onMoveAudioChannelNote, onSetAudioChannelNote, previewScope === "pattern" && auditionAudioID === activeItem.id ? playbackStepIndex : null) : null}
            {!showWav && composerTab === "sequence" ? audioPatternSequence(activeItem, patternID => onSetActivePattern(activeItem.id, patternID), onUpdateAudioPatternOrderSlot, onDuplicatePattern, onClearPatternSequence, onMovePatternOrderSlot, onCreateAudioPattern, onRenameAudioPattern, onRemoveAudioPattern, openPatternContextMenu) : null}
            <div className={`audio-groove-dock groove-${grooveTrackTone(selectedRow?.type ?? "pulse1")}`} role="group" aria-label={ui("Controles da faixa")}>
              <div className="audio-groove-dock-track"><span className="audio-groove-track-dot" aria-hidden="true" /><div><strong>{selectedRow ? grooveTrackName(selectedRow.label, selectedRow.type) : ui("Canal")}</strong><small>{selectedRow ? grooveHardwareLabel(selectedRow.type) : ""}</small></div></div>
              <label className="audio-groove-instrument"><span>{ui("Instrumento")}</span><select aria-label={ui("Instrumento do canal")} disabled={!channelMixing.channelID} value={selectedRow?.instrumentID ? `bank:${selectedRow.instrumentID}` : channelMixing.sampleAssetID ? `sample:${channelMixing.sampleAssetID}` : channelMixing.instrument} onChange={event => {
                if (!channelMixing.channelID) return; setSampleEditorTarget(null); const value = event.currentTarget.value;
                onUpdateAudioChannelFields(activeItem.id, channelMixing.channelID, value.startsWith("bank:") ? { instrumentID: value.slice(5), sampleAssetID: null } : value.startsWith("sample:") ? { instrumentID: null, sampleAssetID: value.slice(7), sampleRootNote: "C4", sampleLoop: false } : { instrumentID: null, instrument: value, sampleAssetID: null });
              }}>
                <optgroup label={ui(activeItem.synthesis === "PCM" ? "Timbres PCM" : "Timbres PSG")}>{Array.from(new Set([...(usesPcmKit ? [] : [channelMixing.instrument]), ...(activeItem.synthesis === "PCM" ? PCM_INSTRUMENTS : []), ...(activeItem.synthesis === "PCM" ? [] : selectedRow?.type.includes("wave") ? ["Wave Bass", "Wave Organ", "Wave Saw"] : selectedRow?.type.includes("noise") ? ["Noise Kit", "Noise Short"] : ["Pulse Lead", "Pulse Warm", "Pulse Bright"])] )).map(instrument => <option key={instrument} value={instrument}>{instrument}</option>)}</optgroup>
                {activeItem.synthesis === "PCM" ? <optgroup label={ui("Percussão PCM")}>
                  {Array.from(PCM_PERCUSSION_INSTRUMENTS, ([id, instrument]) => <option key={id} value={id}>{ui(instrument.label)}</option>)}
                </optgroup> : null}
                {activeItem.kind === "Musica" && !/noise|sfx/i.test(selectedRow?.type ?? "") ? <>
                  <optgroup label={ui("Banco do projeto")}>{presentation.instruments?.map(instrument => <option key={instrument.id} value={`bank:${instrument.id}`}>{instrument.name}</option>)}</optgroup>
                  <optgroup label={ui("Samples da biblioteca")}>{presentation.sampleInstruments?.map(sample => <option key={sample.id} value={`sample:${sample.id}`}>{sample.name}</option>)}</optgroup>
                </> : null}
              </select></label>
              {wavEditor ? <button type="button" aria-controls={sampleEditorPanelID} aria-expanded={showWav} onClick={() => { stopAudioPreview(); setSampleEditorTarget(showWav ? null : sampleContextKey); }}>{ui("Editar sample")}</button> : null}
              <label className="audio-groove-slider"><span>{ui("Volume ")}<output>{channelMixing.volume}%</output></span><input aria-label={ui("Volume da faixa")} type="range" min={0} max={100} value={channelMixing.volume} onChange={event => channelMixing.channelID && onUpdateAudioChannelFields(activeItem.id, channelMixing.channelID, { volume: event.currentTarget.valueAsNumber })} /></label>
              <label className="audio-groove-slider"><span>{ui("Panorama ")}<output>{(selectedRow?.pan ?? 0) === 0 ? ui("Centro") : (selectedRow?.pan ?? 0) < 0 ? ui("Esquerda") : ui("Direita")}</output></span><input aria-label={ui("Panorama da faixa")} type="range" min={-127} max={127} value={selectedRow?.pan ?? 0} onChange={event => channelMixing.channelID && onUpdateAudioChannelFields(activeItem.id, channelMixing.channelID, { pan: event.currentTarget.valueAsNumber })} /></label>
              {activeItem.kind === "Musica" && activeItem.origin === "Composto" && !activeItem.trackerModule && composerTab !== "sequence" ? (
                <label className="audio-groove-envelope">
                  <span>{ui("Duração da nota")}</span>
                  <select aria-label={ui("Duração da nota")} value={selectedNote?.lengthPercent ?? 100} disabled={!selectedNote?.note}
                    onChange={event => {
                      if (selectedCell && selectedNote?.note) {
                        onSetAudioChannelNote(activeItem.id, selectedCell.channelID, selectedCell.stepIndex, selectedNote.note, Number(event.currentTarget.value));
                      }
                    }}>
                    {AUDIO_NOTE_LENGTHS.map(percent => <option key={percent} value={percent}>{percent}%</option>)}
                  </select>
                </label>
              ) : null}
              {!usesPcmKit ? <label className="audio-groove-envelope"><span>{ui("Envelope")}</span><select aria-label={ui("Envelope")} value={channelMixing.envelope} onChange={event => updateInstrumentControls({ envelope: event.currentTarget.value })}><option value="Soft ADSR">{ui("Suave")}</option><option value="Short Decay">{ui("Curto")}</option></select></label> : null}
              {channelMixing.sampleAssetID ? <label className="audio-groove-switch"><input aria-label={ui("Repetir sample")} type="checkbox" checked={channelMixing.sampleLoop} onChange={event => updateInstrumentControls({ sampleLoop: event.currentTarget.checked })} /><span>{ui("Repetir sample")}</span></label> : null}
              <button ref={detailsButtonRef} className="audio-groove-details-button" type="button" aria-controls={detailsID} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}><SlidersHorizontal size={16} />{ui("Detalhes")}</button>
            </div>
          </> : activeItem?.format === "WAV" && showWav ? sampleEditorView : <div className="audio-empty-composer"><strong>{ui(activeItem?.format === "WAV" ? "Sample WAV" : "Áudio importado")}</strong><p>{onPrepareEnginePreview ? ui("Tocar reproduz o áudio pela engine da ROM.") : activeItem?.format === "WAV" ? ui("Tocar reproduz o arquivo WAV original.") : ui("A prévia deste formato está disponível no Play do jogo.")}</p>
            {activeItem?.format === "WAV" ? <>
              <p>{ui("Este arquivo contém áudio gravado. Para compor com notas e instrumentos, crie uma Música PCM.")}</p>
              <div className="audio-actions">
                <button type="button" onClick={() => onCreateAudio("Musica", "PCM")}>{ui("Nova música PCM")}</button>
                {wavEditor ? <button type="button" aria-controls={sampleEditorPanelID} aria-expanded={false} onClick={() => { stopAudioPreview(); setSampleEditorTarget(sampleContextKey); }}>{ui("Editar sample")}</button> : null}
              </div>
            </> : null}
            {activeItem?.kind === "Musica" && ["MOD", "S3M", "XM", "IT"].includes(activeItem.format) ? <>
              <button type="button" disabled={preparingModule || !projectPath || !onCreateEditableTracker} onClick={async () => { stopAudioPreview(); pendingEditingAudioID.current = activeItem.id; setPreparingModule(true); try { await onCreateEditableTracker?.(activeItem.id); } finally { setPreparingModule(false); } }}>{ui(preparingModule ? "Preparando edição…" : "Editar música")}</button>
              <p>{ui("As alterações são salvas no projeto e atualizam os usos desta música. O arquivo importado é preservado.")}</p>
            </> : null}
            <button ref={detailsButtonRef} type="button" aria-controls={detailsID} aria-expanded={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>{ui("Detalhes")}</button></div>}
          <div className="audio-groove-status" role="status"><span>{ui(playbackStatus)}{playbackStepIndex !== null ? ` · ${playbackStepIndex + 1}/${previewPlan?.stepCount ?? activeItem?.stepCount}` : ""}{activeItem?.errors.length ? ui(" · Áudio bloqueado — consulte Detalhes") : ""}</span><span>{onPrepareEnginePreview ? `${ui("Prévia da engine")} · ${ui("Pico")} ${Math.round(nativeMeter.peak * 100)}%${nativeMeter.underruns ? ` · ${ui("Interrupções")} ${nativeMeter.underruns}` : ""}` : ui("Espaço: tocar / parar · Delete: apagar nota")}</span></div>
        </section>
          {activeItem && detailsOpen ? <aside id={detailsID} className="audio-groove-details" aria-label={ui("Dados de {0}", { 0: activeItem.name })} onKeyDown={event => {
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeDetails(); }
          }}>
            <header className="audio-groove-details-header"><h4>{ui("Detalhes da composição")}</h4><button ref={detailsCloseRef} type="button" aria-label={ui("Fechar detalhes")} onClick={closeDetails}><X size={18} /></button></header>
            <div className="audio-groove-details-body">
            <div className="audio-actions"><button type="button" onClick={() => onRenameAudio(activeItem.id, activeItem.name)}>{ui("Renomear")}</button><button type="button" onClick={() => onDuplicateAudio(activeItem.id, activeItem.name)}>{ui("Duplicar")}</button>{!activeItem.trackerModule ? <button type="button" onClick={() => onNormalizeAudio(activeItem.id)}>{ui("Corrigir parâmetros")}</button> : null}<button type="button" onClick={() => onExportAudio(activeItem.id, activeItem.name)}>{ui("Exportar JSON")}</button><button type="button" className="danger-button" onClick={() => onRemoveAudio(activeItem.id, activeItem.name)}>{ui("Remover")}</button></div>
            {activeItem.origin === "Composto" && !activeItem.pcmSfx && !activeItem.trackerModule ? <>
              <div className="audio-groove-note-tools" role="toolbar" aria-label={ui("Ferramentas do piano roll")}>
                <button type="button" onClick={() => onApplyAudioPatternPreset(activeItem.id)}>{ui("Preset do pattern")}</button><button type="button" disabled={activeItem.previewRows.length >= (activeItem.synthesis === "PCM" ? 16 : activeItem.kind === "SFX" ? 1 : 4)} onClick={() => onCreateAudioChannel(activeItem.id, activeItem.activePatternID)}>{ui("Novo canal")}</button>
                <button type="button" disabled={!selectedCell} onClick={async () => {
                  if (!selectedCell) return;
                  const { channelID, stepIndex } = selectedCell;
                  const note = await onUpdateAudioChannelNote(activeItem.id, channelID, stepIndex, selectedRow?.cells[stepIndex]?.note ?? null);
                  if (typeof note === "string") auditionNote(activeItem, channelID, stepIndex, note);
                }}>{ui("Editar nota")}</button>
                <button type="button" disabled={!selectedCell} onClick={() => selectedCell && onSetAudioChannelNote(activeItem.id, selectedCell.channelID, selectedCell.stepIndex, "")}>{ui("Limpar nota")}</button>
                {[-1, 1].map(delta => <button type="button" key={delta} disabled={!selectedCell} onClick={() => selectedCell && onTransposeAudioChannelNote(activeItem.id, selectedCell.channelID, selectedCell.stepIndex, delta)}>{ui("Nota ")}{delta > 0 ? "+1" : "-1"}</button>)}
              </div>
              {channelMixing.sampleAssetID ? <div className="audio-groove-sample-details"><label>{ui("Nota original do WAV")}<select aria-label={ui("Nota original do WAV")} value={channelMixing.sampleRootNote} onChange={event => updateInstrumentControls({ sampleRootNote: event.currentTarget.value })}>{Array.from({ length: 6 }, (_, octave) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].map(note => `${note}${octave + 2}`)).flat().map(note => <option key={note}>{note}</option>)}</select></label>
                <button type="button" disabled={!onCreateAudioInstrument || !channelMixing.channelID} onClick={() => channelMixing.channelID && onCreateAudioInstrument?.(activeItem.id, channelMixing.channelID)}>{ui("Salvar instrumento no banco")}</button>
                {selectedRow?.instrumentID ? <p>{ui("Instrumento compartilhado: afinação, envelope e repetição atualizam todas as faixas que o usam. Volume e panorama pertencem a esta faixa.")}</p> : <p>{ui("Afine pela nota gravada no sample. C4 é o padrão.")}</p>}
              </div> : null}
              <details><summary>{ui("Gerenciar canais")}</summary>{activeItem.previewRows.map(row => <div className="audio-actions" key={row.id}><strong>{row.label}</strong><button type="button" onClick={() => onRenameAudioChannel(activeItem.id, row.id, row.label)}>{ui("Renomear canal")}</button>{activeItem.synthesis !== "PCM" ? <button type="button" onClick={() => onUpdateAudioChannelType(activeItem.id, row.id, row.type)}>{ui("Tipo")}</button> : null}<button type="button" onClick={() => onTransposeAudioChannel(activeItem.id, row.id, -12)}>{ui("−8va")}</button><button type="button" onClick={() => onTransposeAudioChannel(activeItem.id, row.id, 12)}>{ui("+8va")}</button><button className="danger-button" type="button" onClick={() => onRemoveAudioChannel(activeItem.id, row.id, row.label)}>{ui("Remover canal")}</button></div>)}</details>
            </> : null}
            <details><summary>{ui("Banco de instrumentos (")}{presentation.instruments?.length ?? 0})</summary>{presentation.instruments?.length ? presentation.instruments.map(instrument => <div className="audio-groove-bank-row" key={instrument.id}><label>{ui("Nome")}<input aria-label={ui("Nome do instrumento {0}", { 0: instrument.name })} value={instrument.name} onChange={event => onUpdateAudioInstrument?.(instrument.id, { name: event.currentTarget.value })} /></label><span>{instrument.usageCount} {ui(" faixa(s)")}</span><button className="danger-button" type="button" disabled={instrument.usageCount > 0 || !onRemoveAudioInstrument} onClick={() => onRemoveAudioInstrument?.(instrument.id)}>{ui("Remover instrumento")}</button></div>) : <p>{ui("Escolha um WAV e salve o instrumento para reutilizá-lo em outras músicas.")}</p>}</details>
            <details><summary>{ui("Dados técnicos")}</summary>{audioEditor(activeItem, sceneOptions, onUpdateAudioFields)}</details>
            <details open={activeItem.errors.length > 0}><summary>{ui("Validação GBA · ")}{activeItem.status === "Atencao" ? ui("Atenção") : activeItem.status}</summary>{[...activeItem.errors, ...activeItem.warnings].length ? <ul>{[...activeItem.errors, ...activeItem.warnings].map(message => <li key={message}>{ui(message)}</li>)}</ul> : <p>{ui("Sem bloqueios detectados. A ROM será validada ao compilar.")}</p>}</details>
            {exportSummary ? <details><summary>{ui("Exportação")}</summary><p>{exportSummary.fileName} · {exportSummary.exportID}</p><p>{exportSummary.playbackBadge} · {exportSummary.playbackLabel}</p>{activeExportDiagnostics.length ? <ul>{activeExportDiagnostics.map(entry => <li key={entry.message}>{ui(entry.message)}</li>)}</ul> : null}</details> : null}
            </div>
          </aside> : null}
      </div>
    </section>
  );
}
