/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { appendImportedAssetsToProject } from "../shared/filesWorkspace.js";
import { createBlankProjectData } from "../shared/newProject.js";
import { createAudioItemInProject, deriveAudioWorkspacePresentation } from "../shared/audioWorkspace.js";
import { AudioWorkspace } from "./audioWorkspace.js";

const native = vi.hoisted(() => ({ stop: vi.fn() }));
const notePlayer = vi.hoisted(() => ({
  play: vi.fn(async () => {}), stop: vi.fn(), close: vi.fn(async () => {})
}));
vi.mock("./audioNoteAudition.js", () => ({ createAudioNotePlayer: () => notePlayer }));
vi.mock("./engineAudioPreview.js", () => ({ startEngineAudioPreview: vi.fn(options => {
  void options.prepare("native-ui-test");
  return { id: "native-ui-test", ready: Promise.resolve(true), stop: native.stop };
}) }));
function handlers(overrides: Record<string, unknown> = {}) {
  return { ...Object.fromEntries([
    "onCreateAudio", "onCreateAudioInstrument", "onUpdateAudioInstrument", "onRemoveAudioInstrument", "onUpdateAudioFields", "onUpdateAudioChannelFields",
    "onRenameAudioChannel", "onUpdateAudioChannelType", "onCreateAudioChannel", "onRemoveAudioChannel", "onSetAudioChannelNote", "onApplyAudioPatternPreset",
    "onMoveAudioChannelNote", "onTransposeAudioChannel", "onTransposeAudioChannelNote", "onUpdateAudioChannelNote", "onUpdateAudioPatternOrderSlot", "onCreateAudioPattern",
    "onRenameAudioPattern", "onRemoveAudioPattern", "onSetActivePattern", "onDuplicatePattern", "onClearPatternSequence", "onMovePatternOrderSlot", "onNormalizeAudio",
    "onRenameAudio", "onDuplicateAudio", "onExportAudio", "onImportAudio", "onRemoveAudio", "onUpdatePcmSfx", "onStopEnginePreview"
  ].map(name => [name, vi.fn()])), ...overrides } as Omit<ComponentProps<typeof AudioWorkspace>, "presentation">;
}
const blank = () => createBlankProjectData({ name: "Compositor", includeStarterContent: false });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("visual PCM composer", () => {
  it("auditions an inserted note once and lets the user mute audition without blocking editing", async () => {
    vi.stubGlobal("AudioContext", class {});
    const user = userEvent.setup();
    const data = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    const onSetAudioChannelNote = vi.fn(() => true);
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onSetAudioChannelNote })} />);
    await user.click(screen.getByRole("button", { name: "Adicionar C4 no passo 1 de Faixa 1" }));
    expect(onSetAudioChannelNote).toHaveBeenCalledOnce();
    expect(notePlayer.play).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ voice: expect.objectContaining({ note: "C4" }) }), undefined, undefined);
    await user.click(screen.getByRole("checkbox", { name: "Ouvir ao inserir" }));
    await user.click(screen.getByRole("button", { name: "Adicionar C4 no passo 2 de Faixa 1" }));
    expect(onSetAudioChannelNote).toHaveBeenCalledTimes(2);
    expect(notePlayer.play).toHaveBeenCalledOnce();
    expect(notePlayer.close).toHaveBeenCalledOnce();
  });
  it.each(["imported", "sfx", "song"])("opens sample tools only from the selected %s audio context", kind => {
    let data = blank();
    if (kind === "imported") data.audioItems = [{ id: "fx", kind: "SFX", name: "Bell", sourceAssetID: "wav" }, { id: "other", kind: "SFX", name: "Other", sourceAssetID: "wav" }];
    else {
      data = createAudioItemInProject(data, { id: "pcm", name: "PCM", kind: kind === "sfx" ? "SFX" : "Musica", synthesis: "PCM" });
      const item = (data.audioItems as any[])[0];
      if (kind === "sfx") { item.pcmSfx.source = "sample"; item.pcmSfx.sampleAssetID = "wav"; }
      else item.patterns[0].channels[0].sampleAssetID = "wav";
    }
    data.assets = [{ id: "wav", name: "Bell.wav", kind: "Audio", metadata: { source: "Assets/Bell.wav" } }];
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onUpdateWavEdit: vi.fn() })} />);
    expect(screen.queryByRole("region", { name: "Editor de samples" })).not.toBeInTheDocument();
    const editSample = screen.getByRole("button", { name: "Editar sample" });
    expect(fireEvent.keyDown(editSample, { key: " ", code: "Space" })).toBe(true);
    if (kind === "song") {
      const modes = within(screen.getByRole("group", { name: "Modo do compositor" }));
      expect(modes.queryByRole("button", { name: /sample/ })).not.toBeInTheDocument();
      expect(within(screen.getByRole("group", { name: "Controles da faixa" })).getByRole("button", { name: "Editar sample" })).toBe(editSample);
      fireEvent.click(modes.getByRole("button", { name: "Tracker" }));
    }
    fireEvent.click(editSample);
    expect(screen.getByRole("region", { name: "Editor de samples" })).toBeInTheDocument();
    if (kind === "song") {
      fireEvent.click(screen.getByRole("button", { name: "Voltar ao compositor" }));
      expect(screen.queryByRole("region", { name: "Editor de samples" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Tracker" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(screen.getByRole("button", { name: "Editar sample" }));
      fireEvent.change(screen.getByRole("combobox", { name: "Instrumento do canal" }), { target: { value: "PCM Sine" } });
      expect(screen.queryByRole("region", { name: "Editor de samples" })).not.toBeInTheDocument();
    }
    if (kind === "sfx") {
      expect(screen.getByRole("slider", { name: "Duração do efeito" })).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "Envelope do sample" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Fechar editor de samples" }));
      expect(screen.queryByRole("region", { name: "Editor de samples" })).not.toBeInTheDocument();
    }
    if (kind === "imported") {
      fireEvent.keyDown(screen.getByRole("button", { name: "Recarregar WAV" }), { key: "ArrowRight" });
      expect(screen.getByRole("heading", { name: "Bell" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Voltar ao áudio" }));
      expect(screen.queryByRole("region", { name: "Editor de samples" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Nova música PCM" })).toBeInTheDocument();
    }
  });
  it("starts PCM composition from a recorded WAV without changing the source", () => {
    const data = blank();
    data.audioItems = [{ id: "bell", kind: "SFX", name: "Bell", sourceAssetID: "wav" }];
    data.assets = [{ id: "wav", name: "Bell.wav", kind: "Audio", metadata: { source: "Assets/Bell.wav" } }];
    const before = structuredClone(data), create = vi.fn();
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onCreateAudio: create, onUpdateWavEdit: vi.fn() })} />);
    fireEvent.click(screen.getByRole("button", { name: "Nova música PCM" }));
    expect(create).toHaveBeenCalledExactlyOnceWith("Musica", "PCM");
    expect(data).toEqual(before);
  });
  it.each([
    ["Música PCM", "Musica", "PCM", false],
    ["Efeito PCM", "SFX", "PCM", false],
    ["Música PSG", "Musica", "PSG", true],
    ["Efeito PSG", "SFX", "PSG", true]
  ] as const)("creates %s from the appropriate menu group", async (label, kind, synthesis, secondary) => {
    const user = userEvent.setup();
    const create = vi.fn();
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(blank())} {...handlers({ onCreateAudio: create })} />);
    await user.click(screen.getByRole("button", { name: "Criar música" }));
    const menu = within(screen.getByRole("dialog", { name: "Assistente de criação de áudio" }));
    for (const name of ["Música PCM", "Efeito PCM", "Importar áudio"]) {
      expect(menu.getByRole("button", { name })).toBeVisible();
    }
    expect(menu.getByRole("button", { name: "Música PSG", hidden: true })).not.toBeVisible();
    expect(menu.getByRole("button", { name: "Efeito PSG", hidden: true })).not.toBeVisible();
    if (secondary) await user.click(menu.getByText("Mais opções"));
    await user.click(menu.getByRole("button", { name: label }));
    expect(create).toHaveBeenCalledExactlyOnceWith(kind, synthesis);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Criar música" }));
    expect(screen.getByRole("button", { name: "Música PSG", hidden: true })).not.toBeVisible();
  });
  it("opens audio import from the primary menu and closes the assistant", async () => {
    const onImportAudio = vi.fn();
    const project = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(project)} {...handlers({ onImportAudio })} />);
    await userEvent.click(screen.getByRole("button", { name: "Criar áudio" }));
    const menu = within(screen.getByRole("dialog", { name: "Assistente de criação de áudio" }));
    expect(fireEvent.keyDown(menu.getByText("Mais opções"), { key: " ", code: "Space" })).toBe(true);
    await userEvent.click(menu.getByRole("button", { name: "Importar áudio" }));
    expect(onImportAudio).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("creates a MOD directly from the music menu", async () => {
    const onCreateBlankMod = vi.fn(async () => true);
    const onImportAudio = vi.fn();
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(blank())} {...handlers({ onCreateBlankMod, onImportAudio })} />);
    await userEvent.click(screen.getByRole("button", { name: "Criar música" }));
    await userEvent.click(screen.getByRole("button", { name: "Música MOD" }));
    expect(onCreateBlankMod).toHaveBeenCalledOnce();
    expect(onImportAudio).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Assistente de criação de áudio" })).not.toBeInTheDocument();
  });
  it.each([
    { button: "Criar música", choice: "Música PCM", name: "Primeira música" },
    { button: "Criar SFX", choice: "Efeito PCM", name: "Primeiro efeito" },
    { button: "Importar áudio", choice: null, name: "Faixa externa.wav" }
  ])("renders the first audio item after $button in the same workspace", async ({ button, choice, name }) => {
    const user = userEvent.setup();
    const empty = blank();
    const props = handlers({
      onCreateAudio: (kind: "Musica" | "SFX", synthesis: "PCM" | "PSG") => {
        publish(createAudioItemInProject(empty, { id: "first", name, kind, synthesis }));
      },
      onImportAudio: () => publish(appendImportedAssetsToProject(empty, [{
        id: "track", name, relativePath: `Assets/sfx/${name}`, kind: "SFX", systemImage: "waveform"
      }]))
    });
    const view = render(<AudioWorkspace presentation={null} {...props} />);
    function publish(data: ReturnType<typeof blank>) {
      view.rerender(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...props} />);
    }

    publish(empty);
    await user.click(screen.getByRole("button", { name: button }));
    if (choice) await user.click(screen.getByRole("button", { name: choice }));
    expect(screen.getByRole("heading", { name })).toBeVisible();
    expect(screen.queryByText("A biblioteca de áudio está vazia.")).not.toBeInTheDocument();

    publish(empty);
    expect(screen.getByText("A biblioteca de áudio está vazia.")).toBeVisible();
    expect(screen.getByRole("button", { name: button })).toBeEnabled();
  });

  it("keeps sixteen lanes reachable while editing one full piano at a time", async () => {
    const data = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    const audio = (data.audioItems as any[])[0];
    audio.patterns[0].channels = Array.from({ length: 16 }, (_, i) => ({ id: `v${i}`, name: `Faixa ${i + 1}`, type: "pcm", instrument: "PCM Triangle", notes: ["C4"] }));
    const update = vi.fn();
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onUpdateAudioChannelFields: update })} />);
    expect(screen.getByRole("button", { name: "Adicionar faixa" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Selecionar canal Faixa 16" }));
    expect(screen.getByRole("region", { name: "Faixa Faixa 16" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Faixa Faixa 1" })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Instrumento do canal" }), "PCM Saw");
    expect(update).toHaveBeenCalledWith("song", "v15", { instrumentID: null, instrument: "PCM Saw", sampleAssetID: null });
  });
  it("commits an SFX duration gesture once and offers a WAV source", () => {
    const data = createAudioItemInProject(blank(), { id: "fx", name: "Impacto", kind: "SFX", synthesis: "PCM" });
    data.assets = [...data.assets as any[], { id: "wav", name: "Sino.wav", kind: "Audio", metadata: { source: "Assets/Sino.wav" } }];
    const update = vi.fn();
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onUpdatePcmSfx: update })} />);
    const duration = screen.getByRole("slider", { name: "Duração do efeito" });
    fireEvent.change(duration, { target: { value: "400" } }); fireEvent.change(duration, { target: { value: "500" } });
    expect(update).not.toHaveBeenCalled();
    fireEvent.pointerUp(duration);
    expect(update).toHaveBeenCalledOnce(); expect(update).toHaveBeenCalledWith("fx", expect.objectContaining({ durationMs: 500 }));
    fireEvent.change(screen.getByRole("combobox", { name: "Fonte do efeito" }), { target: { value: "sample" } });
    expect(update).toHaveBeenLastCalledWith("fx", expect.objectContaining({ source: "sample", sampleAssetID: "wav" }));
  });
  it("labels PCM lanes with their shared instrument or WAV sample", () => {
    const data = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    data.assets = [...data.assets as any[], { id: "wav", name: "Sino.wav", kind: "Audio", metadata: { source: "Assets/Sino.wav" } }];
    data.audioInstruments = [{ id: "bell", name: "Sino do farol", sampleAssetID: "wav", sampleRootNote: "C4", sampleLoop: false, envelope: "Soft ADSR" }];
    const rows = (data.audioItems as any[])[0].patterns[0].channels;
    rows[0].instrumentID = "bell"; rows[1].sampleAssetID = "wav";
    const props = handlers();
    const { rerender } = render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...props} />);
    const lane = () => screen.getByRole("button", { name: `Selecionar canal ${rows[0].name}` });
    expect(within(lane()).getByText("Sino do farol")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: `Selecionar canal ${rows[1].name}` })).getByText("Sino.wav")).toBeInTheDocument();
    (data.audioInstruments as any[])[0].name = "Sino renovado";
    rerender(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...props} />);
    expect(within(lane()).getByText("Sino renovado")).toBeInTheDocument();
  });
  it("routes transport to the engine and stops it when the user stops playback", async () => {
    const data = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    const prepare = vi.fn().mockResolvedValue({ ok: true });
    render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} {...handlers({ onPrepareEnginePreview: prepare })} />);
    await userEvent.click(screen.getByRole("button", { name: "Tocar áudio" }));
    await waitFor(() => expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ audioID: "song", requestID: "native-ui-test", scope: "pattern" })));
    await waitFor(() => expect(screen.getByText("Tocando Tema (loop)")).toHaveTextContent("Tocando Tema"));
    await userEvent.click(screen.getByRole("button", { name: "Parar áudio" })); expect(native.stop).toHaveBeenCalled();
  });
  it("keeps playback when a delayed presentation catches up and stops on a new source revision", async () => {
    const data = createAudioItemInProject(blank(), { id: "song", name: "Tema", kind: "Musica", synthesis: "PCM" });
    const revision = structuredClone(data);
    const props = handlers({ onPrepareEnginePreview: vi.fn().mockResolvedValue({ ok: true }) });
    const { rerender } = render(<AudioWorkspace presentation={deriveAudioWorkspacePresentation(data)} previewRevision={revision} {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Tocar áudio" }));
    await waitFor(() => expect(screen.getByText("Tocando Tema (loop)")).toBeInTheDocument());
    native.stop.mockClear();
    const analysis = deriveAudioWorkspacePresentation(revision);
    rerender(<AudioWorkspace presentation={analysis} previewRevision={revision} {...props} />);
    expect(native.stop).not.toHaveBeenCalled();
    expect(screen.getByText("Tocando Tema (loop)")).toBeInTheDocument();
    rerender(<AudioWorkspace presentation={analysis} previewRevision={{ ...revision }} {...props} />);
    expect(native.stop).toHaveBeenCalledOnce();
  });

});
