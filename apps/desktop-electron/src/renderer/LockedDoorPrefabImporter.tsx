import { useRef, useState } from "react";
import {
  importLockedDoorPrefab, lockedDoorPrefabExample, lockedDoorPrefabFileLimit,
  parseLockedDoorPrefab, type LockedDoorPrefab
} from "../shared/lockedDoorPrefab";
import type { GBAProjectData } from "../shared/projectFile";
import type { ProjectPrefabPlacement } from "../shared/projectPrefabs";
import type { RoomsWorkspaceOption, RoomsWorkspaceRoom } from "../shared/roomsWorkspace";
import { useStudioUiText } from "./studioUiText";

function lockedDoorPrefabDownload(prefab: LockedDoorPrefab): string {
  return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(prefab, null, 2))}`;
}

export function LockedDoorPrefabExport({ recipe }: { recipe: unknown }) {
  const ui = useStudioUiText();
  if (!recipe || typeof recipe !== "object") return null;
  let prefab: LockedDoorPrefab;
  try {
    prefab = parseLockedDoorPrefab(JSON.stringify(recipe));
  } catch {
    return null;
  }
  return <a href={lockedDoorPrefabDownload(prefab)} download="porta-com-chave.gba-prefab.json">{ui("Exportar prefab da porta")}</a>;
}

export function LockedDoorPrefabImporter({ data, placement, rooms, sprites, onApply }: {
  data: GBAProjectData;
  placement: ProjectPrefabPlacement | null;
  rooms: readonly RoomsWorkspaceRoom[];
  sprites: readonly RoomsWorkspaceOption[];
  onApply(data: GBAProjectData): void;
}) {
  const ui = useStudioUiText();
  const readSequence = useRef(0);
  const [prefab, setPrefab] = useState<LockedDoorPrefab | null>(null);
  const [destination, setDestination] = useState("");
  const [sprite, setSprite] = useState("");
  const [arrivalX, setArrivalX] = useState("1");
  const [arrivalY, setArrivalY] = useState("1");
  const [pickupX, setPickupX] = useState<string | null>(null);
  const [pickupY, setPickupY] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);
  const adventureRooms = rooms.filter(room => room.sceneType === "topdown");
  const source = adventureRooms.find(room => room.id === placement?.roomID);
  const destinations = adventureRooms.filter(room => room !== source);
  const target = destinations.find(room => room.id === destination);
  const defaultPickupX = placement?.x ? placement.x - 1 : source && source.width > 1 ? 1 : 0;
  const defaultPickupY = source?.width === 1 ? (placement?.y ? placement.y - 1 : 1) : placement?.y ?? 0;
  const pickupTileX = pickupX ?? String(defaultPickupX);
  const pickupTileY = pickupY ?? String(defaultPickupY);

  async function readFile(file: File | undefined) {
    const sequence = ++readSequence.current;
    setPrefab(null);
    setNotice("");
    setFailed(false);
    if (!file) return;
    try {
      if (file.size > lockedDoorPrefabFileLimit) throw new Error("O arquivo do prefab é grande demais.");
      const parsed = parseLockedDoorPrefab(await file.text());
      if (sequence === readSequence.current) setPrefab(parsed);
    } catch (error) {
      if (sequence !== readSequence.current) return;
      setFailed(true);
      setNotice(error instanceof Error ? error.message : "Falha ao carregar o prefab.");
    }
  }

  return <details className="editor-prefab-editor">
    <summary>{ui("Importar prefab")}</summary>
    <div className="editor-prefab-fields">
      <label>
        <span>{ui("Arquivo de prefab")}</span>
        <input type="file" accept=".json" onChange={event => void readFile(event.currentTarget.files?.[0])} />
      </label>
      <a href={lockedDoorPrefabDownload(lockedDoorPrefabExample)} download="porta-com-chave.gba-prefab.json">{ui("Baixar modelo de porta com chave")}</a>
      {prefab && <>
        <strong>{prefab.name}</strong>
        <p>{source && placement
          ? ui("Porta em {0}, tile {1}, {2}.", { 0: source.name, 1: placement.x, 2: placement.y })
          : ui("Selecione a cena de Aventura onde a porta será instalada.")}</p>
        <label>
          <span>{ui("Cena de destino")}</span>
          <select value={target?.id ?? ""} onChange={event => setDestination(event.currentTarget.value)}>
            <option value="">{ui("Selecionar")}</option>
            {destinations.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}
          </select>
        </label>
        <label>
          <span>{ui("Sprite da porta")}</span>
          <select value={sprite} onChange={event => setSprite(event.currentTarget.value)}>
            <option value="">{ui("Sem sprite")}</option>
            {sprites.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {[
          { label: "Chegada X", value: arrivalX, set: setArrivalX, max: target?.width },
          { label: "Chegada Y", value: arrivalY, set: setArrivalY, max: target?.height },
          { label: "Chave X", value: pickupTileX, set: setPickupX, max: source?.width },
          { label: "Chave Y", value: pickupTileY, set: setPickupY, max: source?.height }
        ].map(({ label, value, set, max }) => <label key={label}>
          <span>{ui(label)}</span>
          <input type="number" value={value} min={0} max={max === undefined ? undefined : max - 1} step={1}
            onChange={event => set(event.currentTarget.value)} />
        </label>)}
        <button type="button" disabled={!placement || !source || !target} onClick={() => {
          if (!placement || !target) return;
          try {
            onApply(importLockedDoorPrefab(data, prefab, {
              ...placement, destinationRoomID: target.id,
              arrivalX: Number.parseFloat(arrivalX), arrivalY: Number.parseFloat(arrivalY),
              pickupX: Number.parseFloat(pickupTileX), pickupY: Number.parseFloat(pickupTileY),
              spriteSheet: sprites.find(option => option.value === sprite)?.value
            }));
            setFailed(false);
            setNotice("Porta e gatilho da chave adicionados à cena.");
          } catch (error) {
            setFailed(true);
            setNotice(error instanceof Error ? error.message : "Falha ao importar o prefab.");
          }
        }}>{ui("Adicionar porta e chave")}</button>
      </>}
      {notice && <p role={failed ? "alert" : "status"}>{ui(notice)}</p>}
    </div>
  </details>;
}
