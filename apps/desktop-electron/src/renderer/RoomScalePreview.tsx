import { useEffect, useMemo, useState, type ReactNode } from "react";
import { GBA_VIEWPORT_PIXELS } from "../shared/focusSceneViewport";
import { gbaTileSizePx } from "../shared/gbaRendering";
import { compileRgbaToRgb555, remapRgbaToRgb555Palette } from "../shared/rgb555";
import {
  findSpriteAlphaBounds,
  normalizeRoomScaleProfile,
  roomScalePreviewDimensions,
  scaleProfilesForSceneType,
  type RoomScaleProfileID
} from "../shared/roomScaleProfiles";
import type { RoomsWorkspaceEntity, RoomsWorkspaceSpriteFrame } from "../shared/roomsWorkspace";
import { createPlatformerPreviewBody, type PlatformerPreviewMap } from "../shared/platformerPreview";
import { previewPlatformerJump, type PlatformerScalePhase } from "../shared/platformerScalePreview";
import type { PlatformerSceneConfig } from "../shared/sceneTypeProfiles";
import { isDesktopAssetURL } from "../shared/spriteAssetURL";
import { useStudioLocale } from "./i18n";
import { useStudioUiText } from "./studioUiText";

interface Point { x: number; y: number }

interface ScaleSprite {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PlatformerPreview {
  config: PlatformerSceneConfig;
  map: PlatformerPreviewMap;
  resolveFrame(phase: PlatformerScalePhase | "rest"): RoomsWorkspaceSpriteFrame | null;
}

const platformerPhases = [
  { id: "rest", label: "Em repouso" },
  { id: "takeoff", label: "Decolagem" },
  { id: "double", label: "Salto duplo" },
  { id: "landing", label: "Pouso" }
] as const;

function useScaleSprite(
  frame: RoomsWorkspaceSpriteFrame | null | undefined,
  spriteURL: string | null,
  paletteKey: string
): ScaleSprite | null | undefined {
  const { frameWidth, frameHeight, sourceX, sourceY } = frame ?? {};
  const spriteKey = JSON.stringify([spriteURL, frameWidth, frameHeight, sourceX, sourceY, paletteKey]);
  const [loaded, setLoaded] = useState<{ key: string; image: ScaleSprite | null } | null>(null);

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

  if (!spriteURL || !frame) return null;
  return loaded?.key === spriteKey ? loaded.image : undefined;
}

export function RoomScalePreview({
  camera, onProfileChange, palette, platformer, player, profileID, renderScene, sceneType, spriteURL, world
}: {
  camera: { left: number; top: number };
  onProfileChange(profile: RoomScaleProfileID): void;
  palette?: readonly number[];
  platformer?: PlatformerPreview;
  player?: RoomsWorkspaceEntity;
  profileID: RoomScaleProfileID | null;
  renderScene(hidePlayer: boolean, camera: { left: number; top: number }): ReactNode;
  sceneType: string;
  spriteURL: string | null;
  world: { width: number; height: number };
}) {
  const ui = useStudioUiText();
  const locale = useStudioLocale();
  const [reference, setReference] = useState<Point | null>(null);
  const [compare, setCompare] = useState(false);
  const [phase, setPhase] = useState<typeof platformerPhases[number]["id"]>("rest");
  const restFrame = platformer?.resolveFrame("rest") ?? player?.spriteFrame;
  const paletteKey = palette?.join(",") ?? "";
  const restImage = useScaleSprite(restFrame, spriteURL, paletteKey);
  const probes = useMemo(() => {
    if (!platformer || !player) return null;
    const bounds = player.collisionBounds ?? { x: 0, y: 0, width: gbaTileSizePx, height: gbaTileSizePx };
    const x = reference ? reference.x - Math.floor(bounds.width / 2) : player.x * gbaTileSizePx + bounds.x;
    const y = reference ? reference.y - bounds.height : player.y * gbaTileSizePx + bounds.y;
    const body = createPlatformerPreviewBody(Math.round(x), Math.round(y), bounds.width, bounds.height);
    return {
      start: body,
      ...previewPlatformerJump(body, platformer.config, platformer.map)
    };
  }, [platformer, player, reference]);
  const activePhase = phase !== "rest" && probes?.[phase] ? phase : "rest";
  const pose = activePhase === "rest" ? probes?.start : probes?.[activePhase];
  const motionFrame = activePhase === "rest" ? null : platformer?.resolveFrame(activePhase);
  const motionImage = useScaleSprite(motionFrame, spriteURL, paletteKey);

  const image = motionFrame ? motionImage : restImage;
  const { originX = 0, originY = 0, scaleX = 1, scaleY = 1 } = motionFrame ?? restFrame ?? {};
  const viewport = { left: Math.round(camera.left), top: Math.round(camera.top) };
  const visible = GBA_VIEWPORT_PIXELS;
  const restHeight = restImage && Math.max(1, Math.round(restImage.height * Math.abs(restFrame?.scaleY ?? 1)));
  const height = image && Math.max(1, Math.round(image.height * Math.abs(scaleY)));
  const isPlatformer = sceneType === "platformer";
  const profiles = scaleProfilesForSceneType(sceneType);
  const profile = profiles.find(candidate => candidate.id === profileID) ?? (isPlatformer ? undefined : profiles[1]);
  const feet = pose ? { x: Math.floor(pose.x + pose.width / 2), y: Math.round(pose.y + pose.height) }
    : reference ?? (player && image ? {
      x: Math.round(player.x * gbaTileSizePx + (image.x + image.width / 2 - originX) * scaleX),
      y: Math.round(player.y * gbaTileSizePx + Math.max((image.y - originY) * scaleY, (image.y + image.height - originY) * scaleY))
    } : null);
  const compareHeight = !isPlatformer && compare;
  const targetHeight = compareHeight ? profile?.height : undefined;
  const dimensions = image && height ? roomScalePreviewDimensions(
    Math.max(1, Math.round(image.width * Math.abs(scaleX))), height, targetHeight
  ) : null;
  const placement = dimensions && feet ? {
    left: Math.round(feet.x - viewport.left - dimensions.width / 2),
    top: feet.y - viewport.top - dimensions.height,
    ...dimensions
  } : null;
  const offscreen = placement && (placement.left >= visible.width || placement.top >= visible.height
    || placement.left + placement.width <= 0 || placement.top + placement.height <= 0);
  const clipped = placement && (placement.left < 0 || placement.top < 0
    || placement.left + placement.width > visible.width || placement.top + placement.height > visible.height);
  const frameStatus = offscreen ? "Pose de {0} px · Fora do quadro"
    : clipped ? "Pose de {0} px · Cortada pelo quadro" : "Pose de {0} px · Inteira no quadro";
  const placed = !!placement && (activePhase !== "rest" || compareHeight || reference !== null);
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
    {isPlatformer ? <strong>{ui("Enquadramento da câmera")}</strong> : null}
    <div className="room-scale-preview-stage">
      {renderScene(placed || activePhase !== "rest", viewport)}
      {placed && placement && image ? <img
        alt=""
        className="room-scale-reference-sprite"
        src={image.url}
        style={{ ...placement, transform: `scale(${Math.sign(scaleX)}, ${Math.sign(scaleY)})` }}
      /> : null}
      {restImage && activePhase === "rest" ? <button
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
      <select value={profile?.id ?? ""} onChange={event => {
        const next = normalizeRoomScaleProfile(event.currentTarget.value);
        if (!next) return;
        onProfileChange(next);
        if (!isPlatformer) setCompare(true);
      }}>
        {isPlatformer ? <option value="" disabled>{ui("Escolha um perfil")}</option> : null}
        {profiles.map(item => <option key={item.id} value={item.id}>{ui(item.label)} · {item.height} px</option>)}
      </select>
    </label>
    {!isPlatformer ? <label className="room-scale-preview-toggle">
      <input type="checkbox" checked={compare} disabled={!restHeight} onChange={event => setCompare(event.currentTarget.checked)} />
      {ui("Simular altura do perfil")}
    </label> : null}
    {platformer ? <label className="room-scale-profile-select">
      <span>{ui("Quadro do salto")}</span>
      <select value={activePhase} onChange={event => {
        const next = platformerPhases.find(option => option.id === event.currentTarget.value);
        if (next) setPhase(next.id);
      }}>
        {platformerPhases.map(option => <option
          key={option.id} value={option.id} disabled={option.id !== "rest" && !probes?.[option.id]}
        >{ui(option.label)}</option>)}
      </select>
    </label> : null}
    <div aria-live="polite" className="room-scale-preview-metrics">
      {restHeight
        ? profile
          ? ui(isPlatformer ? "Repouso {0} px · Referência {1} px" : "Player {0} px ({1}%) · Meta {2} px ({3}%)",
            isPlatformer ? { 0: restHeight, 1: profile.height }
              : { 0: restHeight, 1: percentage(restHeight), 2: profile.height, 3: percentage(profile.height) })
          : ui("Repouso {0} px", { 0: restHeight })
        : restImage === undefined ? ui("Carregando sprite do player…") : ui("Vincule um sprite visível ao player da cena.")}
      {platformer && activePhase !== "rest" && placement
        ? <div>{ui(frameStatus, { 0: placement.height })}</div>
        : null}
    </div>
  </div>;
}
