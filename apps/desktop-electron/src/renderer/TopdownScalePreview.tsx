import { useEffect, useState, type ReactNode } from "react";
import { GBA_VIEWPORT_PIXELS } from "../shared/focusSceneViewport";
import { gbaTileSizePx } from "../shared/gbaRendering";
import { compileRgbaToRgb555, remapRgbaToRgb555Palette } from "../shared/rgb555";
import {
  findSpriteAlphaBounds,
  normalizeRoomScaleProfile,
  roomScalePreviewDimensions,
  ROOM_SCALE_PROFILES,
  type RoomScaleProfileID
} from "../shared/roomScaleProfiles";
import type { RoomsWorkspaceEntity } from "../shared/roomsWorkspace";
import { isDesktopAssetURL } from "../shared/spriteAssetURL";
import { useStudioLocale } from "./i18n";
import { useStudioUiText } from "./studioUiText";

interface Point { x: number; y: number }

interface ScaleSprite {
  url: string;
  width: number;
  height: number;
  feet: Point;
}

export function TopdownScalePreview({
  camera, onProfileChange, palette, player, profileID, renderScene, spriteURL, world
}: {
  camera: { left: number; top: number };
  onProfileChange(profile: RoomScaleProfileID): void;
  palette?: readonly number[];
  player?: RoomsWorkspaceEntity;
  profileID: RoomScaleProfileID | null;
  renderScene(hidePlayer: boolean, camera: { left: number; top: number }): ReactNode;
  spriteURL: string | null;
  world: { width: number; height: number };
}) {
  const ui = useStudioUiText();
  const locale = useStudioLocale();
  const frame = player?.spriteFrame;
  const { frameWidth, frameHeight, sourceX, sourceY, originX = 0, originY = 0, scaleX = 1, scaleY = 1 } = frame ?? {};
  const paletteKey = palette?.join(",") ?? "";
  const spriteKey = JSON.stringify([spriteURL, frameWidth, frameHeight, sourceX, sourceY, paletteKey]);
  const [loaded, setLoaded] = useState<{
    key: string;
    image: Omit<ScaleSprite, "feet"> & { x: number; y: number } | null;
  } | null>(null);
  const [reference, setReference] = useState<Point | null>(null);
  const [compare, setCompare] = useState(false);

  useEffect(() => {
    if (!spriteURL || !frameWidth || !frameHeight || sourceX === undefined || sourceY === undefined) return;
    const image = new Image();
    if (isDesktopAssetURL(spriteURL)) image.crossOrigin = "anonymous";
    function unavailable() {
      setLoaded({ key: spriteKey, image: null });
    }
    image.onerror = unavailable;
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = frameWidth;
        canvas.height = frameHeight;
        const context = canvas.getContext("2d");
        if (!context) return unavailable();
        // The editor shows a frame-sized slice of this sheet at its authored source offset.
        context.drawImage(image, -sourceX, -sourceY);
        const pixels = context.getImageData(0, 0, frameWidth, frameHeight);
        const colors = paletteKey ? paletteKey.split(",").map(Number) : [];
        pixels.data.set(colors.length > 0 ? remapRgbaToRgb555Palette(pixels.data, colors) : compileRgbaToRgb555(pixels.data));
        const bounds = findSpriteAlphaBounds(pixels.data, frameWidth, frameHeight);
        if (!bounds) return unavailable();
        canvas.width = bounds.width;
        canvas.height = bounds.height;
        context.putImageData(pixels, -bounds.x, -bounds.y);
        setLoaded({ key: spriteKey, image: { ...bounds, url: canvas.toDataURL() } });
      } catch {
        unavailable();
      }
    };
    image.src = spriteURL;
    return () => { image.onload = null; image.onerror = null; };
  }, [spriteKey, spriteURL, frameWidth, frameHeight, sourceX, sourceY, paletteKey]);

  const image = loaded?.key === spriteKey ? loaded.image : null;
  const sprite: ScaleSprite | null = player && image ? {
    url: image.url,
    width: Math.max(1, Math.round(image.width * Math.abs(scaleX))),
    height: Math.max(1, Math.round(image.height * Math.abs(scaleY))),
    feet: {
      x: Math.round(player.x * gbaTileSizePx + (image.x + image.width / 2 - originX) * scaleX),
      y: Math.round(player.y * gbaTileSizePx + Math.max((image.y - originY) * scaleY, (image.y + image.height - originY) * scaleY))
    }
  } : null;
  const profile = ROOM_SCALE_PROFILES.find(candidate => candidate.id === profileID) ?? ROOM_SCALE_PROFILES[1];
  const viewport = { left: Math.round(camera.left), top: Math.round(camera.top) };
  const visible = GBA_VIEWPORT_PIXELS;
  const feet = reference ?? sprite?.feet;
  const placed = sprite && (compare || reference !== null);
  const dimensions = sprite && roomScalePreviewDimensions(sprite.width, sprite.height, compare ? profile.height : undefined);
  const placementLabel = ui("Posicionar player na prévia");
  const placementHelp = ui("Clique na prévia ou use as setas para posicionar os pés.");
  const percentage = (height: number) => (height / visible.height * 100).toLocaleString(locale, { maximumFractionDigits: 1 });

  function place(point: Point) {
    setReference({
      x: Math.max(0, Math.min(Math.round(point.x), world.width - 1, viewport.left + visible.width - 1)),
      y: Math.max(0, Math.min(Math.round(point.y), world.height - 1, viewport.top + visible.height - 1))
    });
  }

  return <div className="room-scale-preview">
    <div className="room-scale-preview-stage">
      {renderScene(Boolean(placed), viewport)}
      {placed && feet && dimensions ? <img
        alt=""
        className="room-scale-reference-sprite"
        src={sprite.url}
        style={{
          left: Math.round(feet.x - viewport.left - dimensions.width / 2),
          top: feet.y - viewport.top - dimensions.height,
          width: dimensions.width,
          height: dimensions.height,
          transform: `scale(${Math.sign(scaleX)}, ${Math.sign(scaleY)})`
        }}
      /> : null}
      {sprite ? <button
        aria-label={placementLabel}
        className="room-scale-placement"
        onClick={event => {
          if (event.detail === 0) {
            setReference(null);
            return;
          }
          const bounds = event.currentTarget.getBoundingClientRect();
          place({
            x: viewport.left + (event.clientX - bounds.left) / bounds.width * visible.width,
            y: viewport.top + (event.clientY - bounds.top) / bounds.height * visible.height
          });
        }}
        onKeyDown={event => {
          const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
          if (!delta) return;
          event.preventDefault();
          event.stopPropagation();
          const x = Math.max(viewport.left, Math.min(feet?.x ?? viewport.left, viewport.left + visible.width - 1));
          const y = Math.max(viewport.top, Math.min(feet?.y ?? viewport.top, viewport.top + visible.height - 1));
          const step = event.shiftKey ? gbaTileSizePx : 1;
          place({ x: Math.max(viewport.left, x + delta[0] * step), y: Math.max(viewport.top, y + delta[1] * step) });
        }}
        title={placementHelp}
        type="button"
      /> : null}
    </div>
    <label className="room-scale-profile-select">
      <span>{ui("Perfil de escala")}</span>
      <select value={profile.id} onChange={event => {
        const next = normalizeRoomScaleProfile(event.currentTarget.value);
        if (!next) return;
        onProfileChange(next);
        setCompare(true);
      }}>
        {ROOM_SCALE_PROFILES.map(item => <option key={item.id} value={item.id}>{ui(item.label)} · {item.height} px</option>)}
      </select>
    </label>
    <label className="room-scale-preview-toggle">
      <input type="checkbox" checked={compare} disabled={!sprite} onChange={event => setCompare(event.currentTarget.checked)} />
      {ui("Simular altura do perfil")}
    </label>
    <div aria-live="polite" className="room-scale-preview-metrics">
      {sprite
        ? ui("Player {0} px ({1}%) · Meta {2} px ({3}%)", {
          0: sprite.height, 1: percentage(sprite.height), 2: profile.height, 3: percentage(profile.height)
        })
        : !spriteURL || !frame || loaded?.key === spriteKey
          ? ui("Vincule um sprite visível ao player da cena.")
          : ui("Carregando sprite do player…")}
    </div>
  </div>;
}
