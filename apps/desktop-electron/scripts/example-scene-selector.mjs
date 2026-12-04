import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fitProjectSpriteFrames } from "./lib/sprite-canvas-audit.mjs";

export const EXAMPLE_SCENE_SELECTOR = "seletor_testes";

const manifest = JSON.parse(readFileSync(new URL(
  "../fixtures/asset-provenance/scene-selector-approved.json", import.meta.url
), "utf8"));
const assetRoot = new URL("../default-assets/templates/exemplo-gba/", import.meta.url);
const sceneID = `scene-${EXAMPLE_SCENE_SELECTOR}`;
const background = "seletor-testes-240x160.png";
const cursor = "book-cursor-approved-8x8.png";
const eventPrefix = "scene_test_launch_";
const enterEventName = "scene_test_enter";
const pageID = index => index === 0 ? EXAMPLE_SCENE_SELECTOR : `${EXAMPLE_SCENE_SELECTOR}_${index + 1}`;
const replaceByID = (existing, approved) => {
  const ids = new Set(approved.map(entry => entry.id));
  return [...existing.filter(entry => !ids.has(entry.id)), ...approved];
};

function selectorAsset(name, kind, width, height) {
  const sprite = kind === "Sprite";
  const source = `Assets/${sprite ? "sprites" : "backgrounds"}/${name}`;
  const entry = manifest.assets.find(asset => asset.file === source);
  const digest = createHash("sha256").update(readFileSync(new URL(source, assetRoot))).digest("hex");
  if (digest !== entry?.sha256) throw new Error(`A arte do seletor difere da composição aprovada: ${source}`);
  return {
    id: name.replace(/\.png$/, ""), name, kind,
    metadata: {
      source, width, height, colorMode: "4bpp",
      ...(sprite ? { frameWidth: width, frameHeight: height, frameCount: 1 } : { backgroundPaletteBankBudget: 1 }),
      reviewStatus: "approved", visualStatus: "approved", license: "MIT",
      author: sprite ? "GBA Studio project" : "GBA Studio project, with OpenAI ImageGen",
      provenance: "Assets/illustrations/opening/SOURCES.md",
      preparedSha256: digest,
      ...(entry.sourceSha256 ? { sourceSha256: entry.sourceSha256 } : {})
    }
  };
}

function selectorAnimation(id, file) {
  const width = 64, height = 64;
  const animation = {
    id, name: id, spriteSheet: file, frameWidth: width, frameHeight: height, frameCount: 1,
    fps: 6, loops: true, state: "idle", direction: "none", colorMode: "4bpp", sourceColorMode: "4bpp",
    originSpace: "animator", originX: 0, originY: 0, hitboxX: 0, hitboxY: 0, hitboxWidth: width, hitboxHeight: height,
    frames: [{ id: `${id}-frame`, width, height, originX: 0, originY: 0, sourceFrameIndex: 0, tiles: [{
      id: `${id}-tile`, x: 0, y: 0, sliceX: 0, sliceY: 0, sourceSheet: file, tileWidth: width, tileHeight: height,
      flipX: false, flipY: false, objPalette: "OBP0", paletteIndex: 0, priority: false
    }] }]
  };
  return fitProjectSpriteFrames({ animations: [animation] }).animations[0];
}

function selectorActor(id, screen, spriteSheet, animationName, x, y, itemID) {
  return {
    id, name: id, roomName: EXAMPLE_SCENE_SELECTOR, x: Math.floor(x / 8), y: Math.floor(y / 8),
    menuPositionPixels: { x, y }, menuScreenIDs: [screen], spriteSheet, animationName,
    ...(itemID ? { menuActorRole: "option", menuItemID: itemID, menuActorSelectedOnly: true } : { menuActorRole: "decorative" })
  };
}

export function addExampleSceneSelector(project) {
  const destinations = manifest.pages.flat();
  const roomNames = new Set(project.rooms.map(room => room.name));
  // The approved artwork contains the labels and page numbers at fixed positions.
  if (destinations.some(([name]) => !roomNames.has(name))) return project;

  const screens = manifest.pages.map((page, index) => ({
    id: pageID(index), screenType: "menu", title: "", hudListRows: 5,
    pageNavigation: {
      previousScreenID: index > 0 ? pageID(index - 1) : "",
      nextScreenID: index + 1 < manifest.pages.length ? pageID(index + 1) : ""
    },
    items: page.map(([id, label], row) => ({
      id, label, action: "select", eventName: eventPrefix + id,
      clickBox: { x: 19, y: 61 + row * 11, width: 111, height: 11 }
    })),
    actionSounds: { navigate: "menu-navegar-v1.wav", confirm: "menu-confirmar-v1.wav", back: "menu-voltar-v1.wav" },
    hudMode: "none"
  }));
  const assets = [selectorAsset(background, "Background", 240, 160)];
  const animations = [];
  const actors = [];
  const addSprite = (id, screen, x, y, itemID) => {
    const file = `${id}.png`;
    assets.push(selectorAsset(file, "Sprite", 64, 64));
    animations.push(selectorAnimation(id, file));
    actors.push(selectorActor(id, screen, file, id, x, y, itemID));
  };
  for (const [page, screen] of screens.entries()) {
    for (const [row, item] of screen.items.entries()) {
      actors.push(selectorActor(`${screen.id}-cursor-${item.id}`, screen.id, cursor, "book-menu-book-cursor", 20, 62 + row * 11, item.id));
      addSprite(`seletor-previa-${item.id.replaceAll("_", "-")}`, screen.id, 150, 61, item.id);
    }
    for (const part of [0, 1]) {
      addSprite(`seletor-testes-lista-${page + 1}-${part + 1}`, screen.id, 31 + part * 64, 59);
    }
  }

  const room = {
    id: sceneID, name: EXAMPLE_SCENE_SELECTOR, displayName: "Seletor de cenas · Testes",
    sceneType: "menu", width: 30, height: 20,
    backgroundAssetName: background, backgroundRenderMode: "tilemap", gbStudioUseBackgroundLayout: true,
    music: "", eventBindings: { onInit: enterEventName },
    cameraMode: "fixed_center", cameraBounds: { x: 0, y: 0, width: 30, height: 20 },
    collisions: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    collisionTypes: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    runtime: { type: "menu", config: { role: "menu", screenType: "menu", menuProfile: "initial", screens, hudMode: "none" } },
    authoringNotes: "Segure Select e aperte A no título ou na pausa. Use o direcional, L/R para trocar a lista e B para voltar.",
    showcase: { id: "o-ultimo-farol", lane: "support", access: "shortcut", playable: true, retained: true }
  };
  const events = destinations.map(([name, label]) => ({
    id: eventPrefix + name, name: eventPrefix + name, roomName: EXAMPLE_SCENE_SELECTOR,
    category: "Cena", detail: `Abre ${label} na entrada autorada da cena.`, command: "noop",
    steps: ["scene_stack_clear", `change_scene ${name}`].map((command, index) => ({
      id: `${eventPrefix}${name}-${index + 1}`, command, isEnabled: true
    }))
  }));
  events.unshift({
    id: enterEventName, name: enterEventName, roomName: EXAMPLE_SCENE_SELECTOR,
    category: "Cena", detail: "Abre o seletor sem iniciar música de fundo.", command: "noop",
    steps: [{ id: `${enterEventName}-1`, command: "noop", isEnabled: true }]
  });
  const group = { id: "scene-group-example-tests", name: "Testes", sceneIDs: [sceneID] };
  const editor = project.editorState;
  const positions = editor.sceneMapPositions;
  const bottom = Math.max(0, ...Object.values(positions).map(position => position.y));
  return {
    ...project,
    rooms: replaceByID(project.rooms, [structuredClone(room)]),
    scenas: replaceByID(project.scenas, [structuredClone(room)]),
    assets: replaceByID(project.assets, assets),
    animations: replaceByID(project.animations, animations),
    actors: replaceByID(project.actors, actors),
    events: replaceByID(project.events, events),
    settings: { ...project.settings, debug: { ...project.settings.debug, sceneTestMenu: EXAMPLE_SCENE_SELECTOR } },
    editorState: {
      ...editor,
      sceneExplorer: { ...editor.sceneExplorer, groups: replaceByID(editor.sceneExplorer.groups, [group]) },
      sceneMapPositions: { ...positions, [EXAMPLE_SCENE_SELECTOR]: positions[EXAMPLE_SCENE_SELECTOR]
        ?? { x: positions.menu_start?.x ?? 0, y: bottom + 320 } }
    }
  };
}
