import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Eraser, Layers, Move, Paintbrush, Pencil, Plus, Square, X } from "lucide-react";
import type { GBAProjectData } from "../shared/projectFile";
import { createEditableTerrainCopy, type RoomsWorkspaceRoom } from "../shared/roomsWorkspace/core";
import { terrainLibrary, terrainIssue, terrainRooms, terrainUsage, saveTerrain } from "../shared/terrainPaint";
import {
  blobMasks,
  createTerrain,
  missingPieces,
  neighborMask,
  terrainCost,
  terrainPieces,
  type Terrain,
  type TerrainBrush
} from "../shared/terrainShapes";
import { useStudioUiText } from "./studioUiText";

export type TerrainControls = {
  data: GBAProjectData;
  brush: TerrainBrush | null;
  blocked: boolean;
  setBrush: (brush: TerrainBrush | null) => void;
  commit: (data: GBAProjectData) => void;
  openCopy: (id: string, name: string) => void;
};
type Sheet = { url: string; columns: number; rows: number; source: string };
const examples = [
  ["Ilha", ["01110", "11111", "11111", "01110"]],
  ["Lago", ["11111", "10001", "10001", "11111"]],
  ["Corredor", ["00000", "11111", "00000", "00000"]],
  ["Canto em L", ["11000", "11000", "11111", "11111"]]
] as const;

function Piece({ sheet, tile }: { sheet: Sheet; tile: number }) {
  return (
    <span
      className={"terrain-piece" + (!tile ? " missing" : "")}
      style={
        tile
          ? {
              backgroundImage: `url("${sheet.url}")`,
              backgroundSize: `${sheet.columns * 100}% ${sheet.rows * 100}%`,
              backgroundPosition: `${(((tile - 1) % sheet.columns) * 100) / Math.max(1, sheet.columns - 1)}% ${(Math.floor((tile - 1) / sheet.columns) * 100) / Math.max(1, sheet.rows - 1)}%`
            }
          : undefined
      }
    />
  );
}

function Block({ sheet, terrain, mask }: { sheet: Sheet; terrain: Terrain; mask: number }) {
  return (
    <span className="terrain-block">
      {terrainPieces(terrain, mask).map((tile, i) => (
        <Piece key={i} sheet={sheet} tile={tile} />
      ))}
    </span>
  );
}

function TerrainPreview({ sheet, terrain }: { sheet: Sheet; terrain: Terrain }) {
  const ui = useStudioUiText();
  return (
    <div className="terrain-examples">
      {examples.map(([label, grid]) => (
        <figure key={label}>
          <div>
            {grid.flatMap((row, y) =>
              [...row].map((v, x) =>
                v === "1" ? (
                  <Block
                    key={y * 5 + x}
                    sheet={sheet}
                    terrain={terrain}
                    mask={neighborMask(x, y, (a, b) => grid[b]?.[a] === "1")}
                  />
                ) : (
                  <span key={y * 5 + x} />
                )
              )
            )}
          </div>
          <figcaption>{ui(label)}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function ShapeGuide({ mask }: { mask: number }) {
  const bits = [16, 1, 32, 8, 0, 2, 64, 4, 128];
  return (
    <span className="terrain-shape" aria-hidden="true">
      {bits.map((bit) => (
        <i key={bit} className={!bit || bit & mask ? "on" : ""} />
      ))}
    </span>
  );
}

function TerrainEditor({
  initial,
  sheet,
  controls,
  room,
  onClose
}: {
  initial: Terrain;
  sheet: Sheet;
  controls: TerrainControls;
  room: RoomsWorkspaceRoom;
  onClose: () => void;
}) {
  const ui = useStudioUiText();
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, change] = useState(initial);
  const layouts = useRef<Partial<Record<Terrain["layout"], number[]>>>({});
  const [slot, select] = useState(0);
  const [zoom, setZoom] = useState(sheet.columns <= 5 && sheet.rows <= 6 ? 6 : 3);
  const [error, setError] = useState("");
  const used = useMemo(() => terrainUsage(controls.data, initial.id), [controls.data, initial.id]);
  const hasCurrent = used.some((r) => (r.id ? r.id === room.id : r.name === room.name));
  const [local, setLocal] = useState(false);
  const full = draft.layout === "full";
  const missing = missingPieces(draft);
  const count = terrainCost(draft);
  const step = full ? 2 : 1;
  const tile = draft.pieces[slot];
  const rows = ["Canto externo", "Horizontal", "Vertical", "Canto interno", "Miolo"];
  const corners = ["Superior esquerdo", "Superior direito", "Inferior esquerdo", "Inferior direito"];
  const current = full
    ? ui("Forma {0}", { 0: slot + 1 })
    : ui(rows[Math.floor(slot / 4)]) + " · " + ui(corners[slot % 4]);
  const size = zoom * 8;
  useEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  function assign(id: number) {
    if (
      id > 0 &&
      (((id - 1) % sheet.columns) + step > sheet.columns ||
        Math.floor((id - 1) / sheet.columns) + step > sheet.rows)
    ) {
      setError(ui("Selecione um bloco inteiro dentro da imagem."));
      return;
    }
    change({ ...draft, pieces: draft.pieces.map((v, i) => (i === slot ? id : v)) });
    setError("");
    if (id && slot < draft.pieces.length - 1) select(slot + 1);
  }
  function save() {
    const t = {
      ...draft,
      name:
        local && draft.name.trim() === initial.name ? ui("{0} (cópia)", { 0: initial.name }) : draft.name.trim(),
      id: local ? crypto.randomUUID() : draft.id
    };
    const next = saveTerrain(
      controls.data,
      t,
      local && hasCurrent ? { roomID: room.id, previousID: initial.id } : undefined
    );
    if (next === controls.data) {
      setError(ui("Confira a grade, as peças e os bloqueios nas cenas que usam este terreno."));
      return;
    }
    controls.commit(next);
    controls.setBrush({ id: t.id, tool: "brush", replace: false });
    onClose();
  }
  return createPortal(
    <dialog
      ref={ref}
      className="terrain-dialog"
      aria-label={ui("Editor de terrenos")}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <Layers size={20} />
        <h2>{ui("Editor de terrenos")}</h2>
        <button aria-label={ui("Fechar")} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <section className="terrain-fields">
        <label>
          {ui("Nome do terreno")}
          <input value={draft.name} onChange={(e) => change({ ...draft, name: e.target.value })} />
        </label>
        <label>
          {ui("Montagem")}
          <select
            value={draft.layout}
            onChange={(e) => {
              const layout = e.target.value as Terrain["layout"];
              layouts.current[draft.layout] = draft.pieces;
              const next = createTerrain(draft.id, draft.name, sheet.source, sheet.columns, sheet.rows, layout);
              change({ ...next, pieces: layouts.current[layout] ?? next.pieces });
              select(0);
              setError("");
            }}
          >
            <option value="quarters">{ui("20 peças de 8 × 8")}</option>
            <option value="full">{ui("47 blocos de 16 × 16")}</option>
          </select>
        </label>
        <div>
          <strong>{ui("{0} tiles · {1} B", { 0: count, 1: count * 32 })}</strong>
          <small>{ui("Estimativa gráfica em 4 bpp, sem mapa e paletas")}</small>
        </div>
      </section>
      <main>
        <section>
          <div className="terrain-heading">
            <strong>{ui("Peças")}</strong>
            <span>
              {draft.pieces.length - missing.length}/{draft.pieces.length}
            </span>
          </div>
          <p>{ui("Escolha uma posição e clique na imagem.")}</p>
          <div className={"terrain-slots" + (full ? " full" : "")}>
            {draft.pieces.map((v, i) => (
              <button
                key={i}
                className={missing.includes(i) ? "incomplete" : ""}
                aria-label={ui("Peça {0}", { 0: i + 1 })}
                aria-pressed={i === slot}
                title={
                  full ? ui("Forma {0}", { 0: i + 1 }) : ui(rows[Math.floor(i / 4)]) + " · " + ui(corners[i % 4])
                }
                onClick={() => select(i)}
              >
                {full ? (
                  <>
                    <Block sheet={sheet} terrain={draft} mask={blobMasks[i]} />
                    <ShapeGuide mask={blobMasks[i]} />
                  </>
                ) : (
                  <Piece sheet={sheet} tile={v} />
                )}
              </button>
            ))}
          </div>
          <p>{current}</p>
          <button onClick={() => assign(0)}>{ui("Limpar peça")}</button>
        </section>
        <section>
          <div className="terrain-heading">
            <strong title={sheet.source}>{sheet.source}</strong>
            <select aria-label={ui("Zoom do tileset")} value={zoom} onChange={(e) => setZoom(+e.target.value)}>
              {[1, 2, 3, 4, 6, 8].map((z) => (
                <option key={z} value={z}>
                  {z * 100}%
                </option>
              ))}
            </select>
          </div>
          <div className="terrain-atlas">
            <div
              style={
                {
                  width: size * sheet.columns,
                  height: size * sheet.rows,
                  "--piece-size": size + "px"
                } as React.CSSProperties
              }
            >
              <img
                alt={ui("Selecionar peça na imagem")}
                src={sheet.url}
                draggable={false}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const x = Math.floor(((e.clientX - r.left) / r.width) * sheet.columns);
                  const y = Math.floor(((e.clientY - r.top) / r.height) * sheet.rows);
                  assign(y * sheet.columns + x + 1);
                }}
              />
              {tile > 0 && (
                <span
                  style={{
                    left: ((tile - 1) % sheet.columns) * size,
                    top: Math.floor((tile - 1) / sheet.columns) * size,
                    width: step * size,
                    height: step * size
                  }}
                />
              )}
            </div>
          </div>
          <label className="terrain-index">
            {ui("Tile da imagem")}
            <input
              key={slot + "-" + tile}
              type="number"
              min={1}
              max={sheet.columns * sheet.rows}
              defaultValue={tile || ""}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.currentTarget.validity.valid && e.currentTarget.value)
                  assign(Number(e.currentTarget.value));
              }}
            />
          </label>
          <small>{ui("Clique para atribuir ou digite o número e pressione Enter.")}</small>
        </section>
        <section>
          <div className="terrain-heading">
            <strong>{ui("Prévia")}</strong>
            <span>16 × 16</span>
          </div>
          <TerrainPreview sheet={sheet} terrain={draft} />
          {used.length > 0 && (
            <p>
              {ui("Cenas que usam este terreno")} · {used.map((r) => String(r.name)).join(", ")}
            </p>
          )}
          {terrainLibrary(controls.data).some((t) => t.id === initial.id) && (
            <label className="terrain-check">
              <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} />
              {ui(hasCurrent ? "Duplicar só para esta cena" : "Salvar como novo terreno")}
            </label>
          )}
        </section>
      </main>
      <footer>
        <span role="status">
          {error ||
            (missing.length === 1
              ? ui("Falta uma peça em {0}.", { 0: sheet.source })
              : missing.length
                ? ui("Faltam {0} peças em {1}.", { 0: missing.length, 1: sheet.source })
                : ui("47 formas disponíveis"))}
        </span>
        <button onClick={onClose}>{ui("Cancelar")}</button>
        <button
          className="primary"
          disabled={!draft.name.trim() || (missing.length > 0 && used.length > 0)}
          onClick={save}
        >
          {ui(missing.length ? "Salvar rascunho" : local ? "Salvar cópia" : "Salvar terreno")}
        </button>
      </footer>
    </dialog>,
    document.body
  );
}

const tools = [
  ["brush", "Pincel", Paintbrush],
  ["rectangle", "Retângulo", Square],
  ["eraser", "Borracha", Eraser],
  ["copy", "Copiar", Copy],
  ["move", "Mover", Move]
] as const;
export function terrainToolLabel(tool: TerrainBrush["tool"]) {
  return tools.find((t) => t[0] === tool)![1];
}

export function TerrainPanel({
  room,
  url,
  size,
  controls
}: {
  room: RoomsWorkspaceRoom;
  url: string | null | undefined;
  size: { width: number; height: number } | null;
  controls: TerrainControls;
}) {
  const ui = useStudioUiText();
  const { data, brush, setBrush } = controls;
  const [editing, setEditing] = useState<Terrain | null>(null);
  const roomData = terrainRooms(data).find((r, i) => (r.id ?? `room-${i + 1}`) === room.id);
  if (!brush || !roomData) return null;
  if (room.activeTileLayerMapping !== "BG2" && room.activeTileLayerMapping !== "BG1")
    return <p role="status">{ui("Selecione BG2 ou BG1 para pintar terrenos.")}</p>;
  if (!room.background || !url || !size)
    return <p role="status">{ui("Selecione ou importe um tileset PNG acima.")}</p>;
  if (size.width % 8 || size.height % 8)
    return <p role="status">{ui("Use uma imagem com dimensões múltiplas de 8.")}</p>;
  const sheet = { url, columns: size.width / 8, rows: size.height / 8, source: room.background };
  const list = terrainLibrary(data);
  const selected = list.find((t) => t.id === brush.id);
  const issue = controls.blocked
    ? "Desbloqueie e mostre a camada antes de pintar."
    : selected && terrainIssue(data, roomData, selected);
  const sameSize = room.width === sheet.columns && room.height === sheet.rows;
  if (room.gbStudioUseBackgroundLayout)
    return (
      <div className="terrain-panel">
        <p>{ui("Esta cena exibe a imagem inteira. A cena original será preservada.")}</p>
        {sameSize ? (
          <img className="terrain-source" src={url} alt={ui("Prévia da cópia editável")} />
        ) : (
          <p>{ui("A imagem tem outro tamanho. A cópia terá BG2 vazio.")}</p>
        )}
        <button
          type="button"
          onClick={() => {
            const next = createEditableTerrainCopy(data, room.id, sheet.columns, sheet.rows);
            if (next === data) return;
            const copy = next.scena as { id: string; name: string };
            controls.commit(next);
            controls.openCopy(copy.id, copy.name);
          }}
        >
          {ui("Criar cópia editável")}
        </button>
      </div>
    );
  return (
    <div className="terrain-panel">
      <div className="terrain-heading">
        <strong>{ui("Terrenos")} · {room.activeTileLayerMapping}</strong>
        <button
          type="button"
          onClick={() =>
            setEditing(
              createTerrain(
                crypto.randomUUID(),
                ui("Terreno") + " " + (list.length + 1),
                sheet.source,
                sheet.columns,
                sheet.rows,
                "quarters"
              )
            )
          }
        >
          <Plus size={14} />
          {ui("Novo terreno")}
        </button>
      </div>
      {list.length > 0 && !list.some((t) => t.source === room.background) && (
        <p>{ui("Os terrenos abaixo usam outro tileset. Crie um terreno para a imagem atual.")}</p>
      )}
      {!list.length && (
        <p>{ui("Monte um terreno com peças do tileset para pintar bordas e cantos automáticos.")}</p>
      )}
      {list.map((t) => (
        <div className="terrain-item" key={t.id}>
          <button
            type="button"
            aria-pressed={brush.id === t.id}
            disabled={t.source !== room.background}
            onClick={() => setBrush({ id: t.id, tool: "brush", replace: false })}
          >
            {t.source === room.background && <Block sheet={sheet} terrain={t} mask={255} />}
            <span>
              <strong>{t.name}</strong>
              <small>{t.source} · 16 × 16</small>
            </span>
          </button>
          {t.source === room.background && (
            <button
              type="button"
              title={ui("Editar terreno")}
              aria-label={ui("Editar terreno {0}", { 0: t.name })}
              onClick={() => setEditing(t)}
            >
              <Pencil size={15} />
            </button>
          )}
        </div>
      ))}
      {issue && <p role="alert">{ui(issue)}</p>}
      {selected && !issue && (
        <>
          <div className="terrain-tools" role="group" aria-label={ui("Pincel inteligente")}>
            {tools.map(([tool, label, Icon]) => (
              <button
                type="button"
                key={tool}
                aria-label={ui(label)}
                title={ui(label)}
                aria-pressed={tool === brush.tool}
                onClick={() => setBrush({ ...brush, tool })}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
          <strong>
            {ui(brush.tool === "brush" ? "Pincel inteligente" : terrainToolLabel(brush.tool))} · 16 × 16
          </strong>
          {brush.tool === "move" || brush.tool === "copy" ? (
            <p>{ui("Arraste para selecionar e clique no destino. Os tiles do destino serão substituídos.")}</p>
          ) : (
            <>
              <label className="terrain-check">
                <input
                  type="checkbox"
                  checked={brush.replace}
                  onChange={(e) => setBrush({ ...brush, replace: e.target.checked })}
                />
                {ui("Substituir tiles manuais")}
              </label>
              <small>{ui("Botão direito apaga o terreno. Esc cancela o traço.")}</small>
            </>
          )}
        </>
      )}
      {editing && (
        <TerrainEditor
          initial={editing}
          room={room}
          sheet={sheet}
          controls={controls}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
