import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fitProjectSpriteFrames } from "./lib/sprite-canvas-audit.mjs";

const SCENE = "idioma_inicial";
const PRESENTATION = "apresentacao_exemplo";
const COMPLETE_STEP = "startup-language-handoff";
const LANGUAGES = [
  { id: "portugues", locale: "pt-BR", label: "Português" },
  { id: "english", locale: "en", label: "English" },
  { id: "espanol", locale: "es", label: "Español" }
];
const BACKGROUND = "abertura-idioma-showcase.png";
const CURSOR = "book-cursor-approved-8x8.png";
const CURSOR_ANIMATION = "book-menu-book-cursor";
const LOCALE_IDS = ["pt", "en", "es"];
const ASSET_ROOT = new URL("../default-assets/templates/exemplo-gba/", import.meta.url);
const approvedAssets = JSON.parse(readFileSync(new URL(
  "../fixtures/asset-provenance/startup-language-approved.json", import.meta.url
), "utf8")).assets;

function startupAsset(name, kind, width, height) {
  const isSprite = kind === "Sprite";
  const source = `Assets/${isSprite ? "sprites" : "backgrounds"}/${name}`;
  const sha256 = createHash("sha256").update(readFileSync(new URL(source, ASSET_ROOT))).digest("hex");
  if (!approvedAssets.some(asset => asset.file === source && asset.sha256 === sha256)) {
    throw new Error(`O asset da abertura difere da composição aprovada: ${source}`);
  }
  return {
    id: name.replace(/\.png$/, ""), name, kind,
    metadata: {
      source, width, height, colorMode: "4bpp",
      ...(isSprite ? { frameWidth: width, frameHeight: height, frameCount: 1 } : { backgroundPaletteBankBudget: 1 }),
      reviewStatus: "approved", visualStatus: "approved", license: "MIT",
      author: isSprite ? "GBA Studio project" : "GBA Studio project, with OpenAI ImageGen",
      provenance: "Assets/illustrations/opening/SOURCES.md",
      preparedSha256: sha256
    }
  };
}

function startupDescriptionAnimation(id, file) {
  const width = 64, height = 32;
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

function startupOption(item, id, spriteSheet, animationName, x, y) {
  return {
    id, name: id, roomName: SCENE, x: Math.floor(x / 8), y: Math.floor(y / 8), menuPositionPixels: { x, y },
    spriteSheet, animationName, menuActorRole: "option", menuItemID: item.id, menuActorSelectedOnly: true
  };
}

function replaceStartupEntries(existing = [], entries) {
  const ids = new Set(entries.map(entry => entry.id));
  return [...existing.filter(entry => !ids.has(entry.id)), ...entries];
}

export function startupLanguageLogoSteps(source) {
  const steps = source.filter(step => step.id !== COMPLETE_STEP).map(step => ({ ...step }));
  const lastStep = steps.at(-1);
  lastStep.targetSceneIndex = -1;
  return [...steps, {
    id: COMPLETE_STEP, eventName: "logo_concluir",
    backgroundAssetName: lastStep.backgroundAssetName,
    durationFrames: 0, autoAdvance: false, skippable: false, targetSceneIndex: -1
  }];
}

function initialEvent(name, detail, commands) {
  return {
    id: `event-${name}`,
    name,
    roomName: SCENE,
    category: "Cena",
    detail,
    command: "noop",
    steps: commands.map((command, index) => ({
      id: `event-${name}-${index + 1}`, command, isEnabled: true
    }))
  };
}

export function addStartupLanguageSelection(project) {
  const next = structuredClone(project);
  const logo = next.rooms.find(room => room.name === "logo");
  const opening = next.rooms.find(room => room.name === "abertura");
  const complete = next.events.find(event => event.name === "logo_concluir");
  if (!logo || !opening || !complete) throw new Error("A seleção de idioma requer as cenas canônicas da abertura.");

  const items = LANGUAGES.map(({ id, label }, index) => ({
    id, label, action: "select", eventName: `idioma_inicial_${id}`,
    clickBox: { x: 19, y: 71 + index * 18, width: 78, height: 13 }
  }));
  const room = {
    id: `scene-${SCENE}`, name: SCENE, displayName: "Abertura · Idioma e apresentação",
    width: 30, height: 20, sceneType: "menu",
    backgroundAssetName: BACKGROUND, backgroundRenderMode: "tilemap", music: "",
    gbStudioUseBackgroundLayout: true, cameraMode: "fixed_center",
    cameraBounds: { x: 0, y: 0, width: 30, height: 20 }, cameraZoom: 100,
    collisions: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    collisionTypes: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    tilemap: structuredClone(opening.tilemap),
    eventBindings: { onInit: "idioma_inicial_ao_entrar" },
    runtime: { type: "menu", config: {
      menuProfile: "initial", screenType: "menu", title: "Idioma / Language",
      allowSkip: false, autoAdvanceFrames: 0, items, hudMode: "none",
      actionSounds: { navigate: "menu-navegar-v1.wav", confirm: "menu-confirmar-v1.wav" }
    } },
    showcase: { id: "o-ultimo-farol", lane: "support", access: "boot", playable: true, retained: true },
    authoringNotes: "O direcional muda o idioma e o texto de apresentação. A confirma a escolha e segue para a abertura."
  };
  const assets = [startupAsset(BACKGROUND, "Background", 240, 160)];
  const animations = [];
  const actors = items.flatMap((item, index) => {
    const locale = LOCALE_IDS[index];
    const cursor = startupOption(item, `startup-cursor-${locale}`, CURSOR, CURSOR_ANIMATION, 20, 73 + index * 18);
    const parts = [0, 1].map(part => {
      const id = `startup-description-${locale}-${part + 1}`;
      const file = `${id}.png`;
      assets.push(startupAsset(file, "Sprite", 64, 32));
      animations.push(startupDescriptionAnimation(id, file));
      return startupOption(item, id, file, id, 112 + part * 64, 71);
    });
    return [cursor, ...parts];
  });
  next.assets = replaceStartupEntries(next.assets, assets);
  next.animations = replaceStartupEntries(next.animations, animations);
  next.actors = replaceStartupEntries(next.actors, actors);

  for (const key of ["rooms", "scenas"]) {
    next[key] = next[key].filter(value => value.name !== SCENE && value.name !== PRESENTATION);
    next[key].push(structuredClone(room));
    const logoConfig = next[key].find(value => value.name === "logo").runtime.config;
    logoConfig.steps = startupLanguageLogoSteps(logoConfig.steps);
    logoConfig.nextSceneIndex = -1;
  }
  if ([SCENE, PRESENTATION].includes(next.scena?.name)) next.scena = structuredClone(room);
  if (next.scena?.name === "logo") next.scena = structuredClone(next.rooms.find(value => value.name === "logo"));

  complete.detail = "Ao concluir ou pular a logo, abre a seleção de idioma.";
  complete.steps[0].command = `change_scene ${SCENE} 0 0 down`;
  const events = [
    initialEvent("idioma_inicial_ao_entrar", "Mantém a seleção sem música de fundo.", ["stop_music"]),
    ...LANGUAGES.map(({ id, locale, label }, index) => initialEvent(
      `idioma_inicial_${id}`, `Aplica ${label} e avança para a abertura.`,
      [`set_variable var_language ${index}`, `set_language ${locale}`, "change_scene abertura 0 0 down"]
    ))
  ];
  const ownedEvents = new Set(events.map(event => event.name));
  next.events = [...next.events.filter(event => event.roomName !== PRESENTATION && !ownedEvents.has(event.name)), ...events];
  next.dialogues = next.dialogues.filter(line => line.key !== PRESENTATION);

  const connections = next.editorState.scenaConnections;
  const logoLink = connections.find(link => link.from === "logo" && (link.to === "abertura" || link.to === SCENE));
  if (logoLink) Object.assign(logoLink, { to: SCENE, eventName: "logo_concluir" });
  next.editorState.scenaConnections = [
    ...connections.filter(link => link.from !== SCENE && link.from !== PRESENTATION),
    ...items.map(({ eventName }) => ({
      from: SCENE, to: "abertura", eventName,
      exit: { x: 0, y: 0, width: 0, height: 0 },
      entry: { x: 0, y: 0, width: 1, height: 1 },
      transition: { style: "cut", durationFrames: 0, fadeOut: true, fadeIn: true }
    }))
  ];

  const positions = next.editorState.sceneMapPositions;
  if (positions?.abertura && !positions[SCENE]) {
    const at = { ...positions.abertura };
    for (const position of Object.values(positions)) {
      if (position.y === at.y && position.x >= at.x) position.x += 288;
    }
    positions[SCENE] = at;
  }
  if (positions?.[PRESENTATION]) delete positions[PRESENTATION];
  const group = next.editorState.sceneExplorer?.groups.find(value => value.sceneIDs.includes(logo.id));
  if (group) {
    group.sceneIDs = group.sceneIDs.filter(id => id !== `scene-${PRESENTATION}`);
    if (!group.sceneIDs.includes(room.id)) group.sceneIDs.splice(group.sceneIDs.indexOf(logo.id) + 1, 0, room.id);
  }
  return next;
}
