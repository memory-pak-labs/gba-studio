import { uiText as ui, useStudioUiText } from "./studioUiText";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { PCM_PERCUSSION_INSTRUMENTS } from "../shared/audioPcm.js";
import { PSG_PERCUSSION } from "../shared/audioPercussion.js";
import { deriveAudioPianoPitchRows, type AudioWorkspaceItem } from "../shared/audioWorkspace.js";
import { useWorkspaceState } from "./workspaceSessionState.js";

export interface GrooveCell { audioID: string; channelID: string; stepIndex: number }
export const grooveTrackName = (label: string, type: string): string => {
  if (!/^(pulse\s?[12]|wave|noise)$/i.test(label)) return label;
  return /pulse2/i.test(type) ? "Harmonia" : /wave/i.test(type) ? "Baixo" : /noise/i.test(type) ? "Ritmo" : "Melodia";
};
export const grooveTrackTone = (type: string): string => /noise|sfx/i.test(type) ? "noise" : /wave/i.test(type) ? "wave" : /pulse2/i.test(type) ? "pulse2" : "pulse1";
export const grooveHardwareLabel = (type: string): string => type === "pcm" ? "PCM" : /noise|sfx/i.test(type) ? "Noise" : /wave/i.test(type) ? "Wave" : /pulse2/i.test(type) ? "Pulse 2" : "Pulse 1";
const percussionLabel = (pitch: string): string => ui(PSG_PERCUSSION.get(pitch)?.label ?? pitch);

const pitchNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const stepsAtZoom = [32, 24, 16, 12, 8];
const heightsAtZoom = [60, 80, 100, 125, 160, 200];
const midiPitch = (note: string): number | null => {
  const match = /^([A-G]#?)([0-9])$/.exec(note);
  return match ? (Number(match[2]) + 1) * 12 + pitchNames.indexOf(match[1]) : null;
};
export function groovePitchRows(type: string, notes: Array<string | null>, nativeModule = false): string[] {
  if (/noise|sfx/i.test(type)) return deriveAudioPianoPitchRows(type, notes);
  const values = notes.flatMap(note => { const value = midiPitch(note ?? ""); return value === null ? [] : [value]; });
  if (!values.length) return deriveAudioPianoPitchRows(type);
  const lowest = Math.min(...values), highest = Math.max(...values);
  const low = nativeModule ? Math.max(12, lowest - 6) : Math.max(36, Math.min(lowest - 1, highest - 12));
  const high = Math.min(nativeModule ? 131 : 107, Math.max(low + 12, highest + (nativeModule ? 6 : 1)));
  return Array.from({ length: high - low + 1 }, (_, index) => {
    const value = high - index; return `${pitchNames[value % 12]}${Math.floor(value / 12) - 1}`;
  });
}

interface Props {
  item: AudioWorkspaceItem;
  instruments?: Array<{ id: string; name: string }>;
  samples?: Array<{ id: string; name: string }>;
  selectedCell: GrooveCell | null;
  selectedChannelID: string | null;
  playbackStep: number | null;
  onSelectCell(cell: GrooveCell): void;
  onUpdateChannel(channelID: string, fields: { muted?: boolean; solo?: boolean }): void;
  onCreateChannel?(): void;
  onSetNote(channelID: string, stepIndex: number, note: string): void;
}
export function AudioGroovePiano({ item, instruments, samples, selectedCell, selectedChannelID, playbackStep, onSelectCell, onUpdateChannel, onSetNote, onCreateChannel }: Props): React.ReactElement {
  const ui = useStudioUiText();
  const [pageAnchor, setPageAnchor] = useState(0);
  const [widthZoom, setWidthZoom] = useWorkspaceState("audio.piano.widthZoom", 2);
  const [heightZoom, setHeightZoom] = useWorkspaceState("audio.piano.heightZoom", 2);
  const viewport = useRef<HTMLDivElement>(null);
  const keepSelectionVisible = useRef(false);
  useEffect(() => setPageAnchor(0), [item.id, item.activePatternID]);
  useEffect(() => {
    if (item.trackerModule && selectedCell?.audioID === item.id && selectedCell.stepIndex < item.stepCount) setPageAnchor(selectedCell.stepIndex);
  }, [item.id, item.activePatternID, item.stepCount, selectedCell?.audioID, selectedCell?.stepIndex]);
  useLayoutEffect(() => {
    if (!keepSelectionVisible.current) return;
    keepSelectionVisible.current = false;
    const container = viewport.current;
    const note = container?.querySelector(".selected-note");
    if (!container || !note) return;
    const visible = container.getBoundingClientRect();
    const selected = note.getBoundingClientRect();
    if (selected.top < visible.top) container.scrollTop -= visible.top - selected.top + 2;
    else if (selected.bottom > visible.bottom) container.scrollTop += selected.bottom - visible.bottom + 2;
  }, [heightZoom, widthZoom]);
  const pageSize = stepsAtZoom[widthZoom];
  const pitchScale = heightsAtZoom[heightZoom];
  const pages = Math.max(1, Math.ceil(item.stepCount / pageSize));
  const currentPage = Math.min(Math.floor(pageAnchor / pageSize), pages - 1);
  const firstStep = currentPage * pageSize;
  const count = Math.max(1, Math.min(pageSize, item.stepCount - firstStep));
  const steps = Array.from({ length: count }, (_, i) => firstStep + i);
  const selectedStep = selectedCell?.audioID === item.id ? selectedCell.stepIndex : null;
  function changeWidth(next: number) {
    keepSelectionVisible.current = true;
    setPageAnchor(selectedStep !== null && selectedStep >= firstStep && selectedStep < firstStep + count ? selectedStep : firstStep);
    setWidthZoom(next);
  }
  function changeHeight(next: number) {
    keepSelectionVisible.current = true;
    setHeightZoom(next);
  }
  const pcm = item.synthesis === "PCM";
  const rows = pcm ? [item.previewRows.find(row => row.id === selectedChannelID) ?? item.previewRows[0]].filter(Boolean) : item.previewRows;
  const timelineStyle = { "--groove-steps": pageSize, "--groove-lanes": Math.max(1, rows.length), "--groove-pitch-scale": pitchScale / 100 } as CSSProperties;
  const zoomControls = [
    { label: ui("Largura"), less: ui("Reduzir largura das notas"), more: ui("Aumentar largura das notas"),
      level: widthZoom, levels: stepsAtZoom.length, value: Math.round(1600 / pageSize), change: changeWidth },
    { label: ui("Altura"), less: ui("Reduzir altura das notas"), more: ui("Aumentar altura das notas"),
      level: heightZoom, levels: heightsAtZoom.length, value: pitchScale, change: changeHeight }
  ];
  return <div className={pcm ? "pcm-composer" : "audio-legacy-piano"}>
    {pcm ? <aside className="pcm-track-list" aria-label={ui("Faixas PCM")}>
      <header><strong>{item.previewRows.length}/16 {ui("faixas")}</strong><button type="button" aria-label={ui("Adicionar faixa")} title={ui("Adicionar faixa")} disabled={item.previewRows.length >= 16} onClick={onCreateChannel}><Plus size={16} /></button></header>
      <div>{item.previewRows.map((row, index) => <div key={row.id} className={row.id === selectedChannelID ? "pcm-track selected" : "pcm-track"}>
        <button type="button" aria-label={ui("Selecionar canal {0}", { 0: row.label })} aria-pressed={row.id === selectedChannelID} onClick={() => onSelectCell({ audioID: item.id, channelID: row.id, stepIndex: selectedStep ?? firstStep })}>
          <span>{index + 1}</span><strong>{row.label}</strong><small>{item.trackerModule ? ui("Samples do módulo") : instruments?.find(instrument => instrument.id === row.instrumentID)?.name
            ?? samples?.find(sample => sample.id === row.sampleAssetID)?.name
            ?? ui(PCM_PERCUSSION_INSTRUMENTS.get(row.instrument ?? "")?.label ?? row.instrument ?? "PCM")}</small>
        </button>
        {!item.trackerModule ? <div><button type="button" aria-label={ui("Silenciar {0}", { 0: row.label })} aria-pressed={row.isMuted} onClick={() => onUpdateChannel(row.id, { muted: !row.isMuted })}>M</button>
          <button type="button" aria-label={ui("Solo de {0}", { 0: row.label })} title={ui("Solo afeta apenas a prévia")} aria-pressed={row.isSolo} onClick={() => onUpdateChannel(row.id, { solo: !row.isSolo })}>S</button></div> : null}
      </div>)}</div>
    </aside> : null}
    <div className={pcm ? "audio-groove-piano pcm-piano" : "audio-groove-piano"} aria-label={ui("Piano roll de {0}", { 0: item.name })} style={timelineStyle}>
    <div className="audio-groove-zoom" role="group" aria-label={ui("Zoom do Piano Roll")}>
      {zoomControls.map(control => (
        <div key={control.label} role="group" aria-label={control.label}>
          <span>{control.label}</span>
          <button type="button" aria-label={control.less} title={control.less} disabled={control.level === 0}
            onClick={() => control.change(control.level - 1)}><Minus size={14} /></button>
          <output>{control.value}%</output>
          <button type="button" aria-label={control.more} title={control.more} disabled={control.level + 1 >= control.levels}
            onClick={() => control.change(control.level + 1)}><Plus size={14} /></button>
        </div>
      ))}
    </div>
    <div className="audio-groove-ruler">
      <div className="audio-groove-page-controls">
        <button aria-label={ui("Passos anteriores")} title={ui("Passos anteriores")} disabled={currentPage === 0} onClick={() => setPageAnchor(firstStep - pageSize)} type="button"><ChevronLeft size={16} /></button>
        <span>{firstStep + 1}–{firstStep + count}</span>
        <button aria-label={ui("Próximos passos")} title={ui("Próximos passos")} disabled={currentPage === pages - 1} onClick={() => setPageAnchor(firstStep + pageSize)} type="button"><ChevronRight size={16} /></button>
      </div>
      <div className="audio-groove-step-pads" role="toolbar" aria-label={ui("Passos do piano roll")}>
        {steps.map(step => <button key={step} aria-label={ui("Selecionar passo {0}", { 0: step + 1 })} aria-pressed={selectedStep === step}
          className={[selectedStep === step ? "active" : "", playbackStep === step ? "playing" : ""].join(" ")}
          onClick={() => selectedChannelID && onSelectCell({ audioID: item.id, channelID: selectedChannelID, stepIndex: step })} type="button">{step + 1}</button>)}
      </div>
    </div>
    <div className="audio-groove-lanes-viewport" ref={viewport}>
    <div className="audio-groove-lanes">
      {rows.map(row => {
        const pitches = groovePitchRows(row.type, row.cells.map(cell => cell.note), Boolean(item.trackerModule));
        const cells = row.cells.slice(firstStep, firstStep + count);
        const selected = selectedChannelID === row.id;
        const style = { "--groove-pitches": pitches.length } as CSSProperties;
        const name = grooveTrackName(row.label, row.type);
        return <section key={row.id} style={style} aria-label={ui("Faixa {0}", { 0: name })}
          className={`audio-groove-lane groove-${grooveTrackTone(row.type)} ${selected ? "selected" : ""} ${row.isMuted ? "muted" : ""}`}>
          {!pcm ? <div className="audio-groove-track">
            <button className="audio-groove-track-select" aria-label={ui("Selecionar canal {0}", { 0: row.label })} aria-pressed={selected}
              onClick={() => onSelectCell({ audioID: item.id, channelID: row.id, stepIndex: selectedStep ?? firstStep })} type="button">
              <span className="audio-groove-track-dot" aria-hidden="true" /><span><strong>{name}</strong><small>{grooveHardwareLabel(row.type)}</small></span>
            </button>
            <div className="audio-groove-track-switches">
              <button aria-label={ui("Silenciar {0}", { 0: row.label })} title={ui("Silenciar {0}", { 0: row.label })} aria-pressed={row.isMuted} onClick={() => onUpdateChannel(row.id, { muted: !row.isMuted })} type="button">M</button>
              <button aria-label={ui("Solo de {0}", { 0: row.label })} title={ui("Solo afeta apenas a prévia")} aria-pressed={row.isSolo} onClick={() => onUpdateChannel(row.id, { solo: !row.isSolo })} type="button">S</button>
            </div>
          </div> : null}
          <div className="audio-groove-keys" aria-hidden="true">
            {pitches.map(pitch => <span key={pitch} className={pitch.includes("#") ? "black" : "white"}>{/noise|sfx/i.test(row.type) ? percussionLabel(pitch) : pitch.startsWith("C") && !pitch.includes("#") ? pitch : ""}</span>)}
          </div>
          <div className="audio-groove-grid" aria-label={ui("{0} notas em {1}", { 0: row.activeNoteCount, 1: row.label })}>
            {pitches.flatMap((pitch, pitchIndex) => cells.map(cell => {
              const note = cell.note === pitch;
              const pitchLabel = percussionLabel(pitch);
              const isSelected = note && selectedCell?.audioID === item.id && selectedCell.channelID === row.id && selectedCell.stepIndex === cell.index;
              return <button key={`${pitch}-${cell.index}`} type="button"
                aria-label={ui("{0} no passo {1} de {2}", { 0: note ? ui("Selecionar {0}", { 0: pitchLabel }) : cell.isActive ? ui("Substituir {0} por {1}", { 0: percussionLabel(cell.note ?? ""), 1: pitchLabel }) : ui("Adicionar {0}", { 0: pitchLabel }), 1: cell.index + 1, 2: row.label })}
                aria-pressed={isSelected}
                className={`audio-groove-cell ${note ? "has-note" : ""} ${isSelected ? "selected-note" : ""} ${playbackStep === cell.index ? "playing" : ""} ${cell.index % 4 === 0 ? "beat" : ""}`}
                style={{ gridColumn: cell.index - firstStep + 1, gridRow: pitchIndex + 1 }}
                onClick={() => { onSelectCell({ audioID: item.id, channelID: row.id, stepIndex: cell.index }); if (!note) onSetNote(row.id, cell.index, pitch); }}
                title={ui("{0} · passo {1}", { 0: pitchLabel, 1: cell.index + 1 })}>
                {note ? <span aria-hidden="true" style={cell.lengthPercent ? { width: `calc(${cell.lengthPercent}% - 3px)`, minWidth: 3 } : undefined} /> : null}
              </button>;
            }))}
          </div>
        </section>;
      })}
    </div></div>
    {pages > 1 ? <span className="audio-groove-page-hint">{ui("Página ")}{currentPage + 1} {ui(" de ")}{pages} · {item.stepCount} {ui(" passos")}</span> : null}
  </div></div>;
}
