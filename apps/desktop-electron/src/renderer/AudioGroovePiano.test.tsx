/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AudioGroovePiano } from "./AudioGroovePiano.js";
import { makeXmFixture } from "../shared/extendedTrackerFixtures.js";
import { parseTrackerModule } from "../shared/trackerModule.js";
import { deriveAudioWorkspacePresentation } from "../shared/audioWorkspace.js";
import { buildAssetcAudioPackGeneration } from "../shared/engineProjectExport.js";
afterEach(cleanup);
it("opens the Piano Roll at the selected native row and keeps manual page navigation available", () => {
  const song = parseTrackerModule(makeXmFixture(2, 96), "XM", "0".repeat(64));
  const item = deriveAudioWorkspacePresentation({ audioItems: [{ ...song, id: "song", name: "Tema", kind: "Musica" }] }).items[0];
  const channel = item.previewRows[0].id;
  const props = { item, selectedCell: { audioID: item.id, channelID: channel, stepIndex: 80 }, selectedChannelID: channel, playbackStep: null, onSelectCell: vi.fn(), onUpdateChannel: vi.fn(), onSetNote: vi.fn() };
  const view = render(<AudioGroovePiano {...props} />);
  expect(screen.getByRole("button", { name: "Selecionar passo 81" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Passos anteriores" }));
  expect(screen.getByRole("button", { name: "Selecionar passo 65" })).toBeInTheDocument();
  view.rerender(<AudioGroovePiano {...props} selectedCell={{ ...props.selectedCell, stepIndex: 17 }} />);
  expect(screen.getByRole("button", { name: "Selecionar passo 18" })).toBeInTheDocument();
});

it("zooms each axis around the visible step without editing notes or timing", () => {
  const notes = Array.from({ length: 64 }, (_, index) => index === 19 ? "C4" : "---");
  const data = { audioItems: [{ id: "song", name: "Tema", kind: "Musica", format: "COMPOSED", synthesis: "PCM",
    bpm: 120, patterns: [{ id: "pat", steps: 64, channels: [{ id: "lead", name: "Faixa 1", type: "pcm", notes }] }] }] };
  const before = structuredClone(data);
  const beforeExport = buildAssetcAudioPackGeneration(data)?.document;
  const [item] = deriveAudioWorkspacePresentation(data).items;
  const onSetNote = vi.fn();
  const onSelectCell = vi.fn();
  const { container } = render(<AudioGroovePiano item={item} selectedCell={{ audioID: item.id, channelID: "lead", stepIndex: 19 }}
    selectedChannelID="lead" playbackStep={null} onSetNote={onSetNote} onSelectCell={onSelectCell} onUpdateChannel={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Próximos passos" }));
  expect(screen.getByRole("button", { name: "Selecionar C4 no passo 20 de Faixa 1" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Aumentar largura das notas" }));
  fireEvent.click(screen.getByRole("button", { name: "Aumentar altura das notas" }));
  expect(container.querySelector(".pcm-piano")).toHaveStyle({ "--groove-steps": "12", "--groove-pitch-scale": "1.25" });
  expect(screen.getByRole("button", { name: "Selecionar C4 no passo 20 de Faixa 1" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Reduzir largura das notas" }));
  fireEvent.click(screen.getByRole("button", { name: "Reduzir altura das notas" }));
  expect(screen.getByRole("button", { name: "Selecionar C4 no passo 20 de Faixa 1" })).toHaveAttribute("aria-pressed", "true");
  expect(onSetNote).not.toHaveBeenCalled();
  expect(onSelectCell).not.toHaveBeenCalled();
  expect(data).toEqual(before);
  expect(buildAssetcAudioPackGeneration(data)?.document).toEqual(beforeExport);
});
