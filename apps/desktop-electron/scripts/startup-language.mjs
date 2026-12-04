const SCENE = "idioma_inicial";
const PRESENTATION = "apresentacao_exemplo";
const DIALOGUE = "apresentacao_exemplo";
const COMPLETE_STEP = "startup-language-handoff";
const LANGUAGES = [
  { id: "portugues", locale: "pt-BR", label: "Português" },
  { id: "english", locale: "en", label: "English" },
  { id: "espanol", locale: "es", label: "Español" }
];
const introduction = {
  "pt-BR": "Este jogo demonstra os\nrecursos do GBA Studio.",
  en: "This game showcases the\nfeatures of GBA Studio.",
  es: "Este juego demuestra las\nfunciones de GBA Studio."
};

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
  const background = next.rooms.find(room => room.name === "prologo")?.runtime.config.steps[1]?.backgroundAssetName;
  if (!logo || !opening || !complete || !background) throw new Error("A seleção de idioma requer as cenas canônicas da abertura.");

  const items = LANGUAGES.map(({ id, label }, index) => ({
    id, label, action: "select", eventName: `idioma_inicial_${id}`,
    clickBox: { x: 32, y: 55 + index * 18, width: 176, height: 18 }
  }));
  const room = {
    id: `scene-${SCENE}`, name: SCENE, displayName: "Abertura · Seleção de idioma",
    width: 30, height: 20, sceneType: "menu",
    backgroundAssetName: background, backgroundRenderMode: "tilemap",
    gbStudioUseBackgroundLayout: true, cameraMode: "fixed_center",
    cameraBounds: { x: 0, y: 0, width: 30, height: 20 }, cameraZoom: 100,
    collisions: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    collisionTypes: { encoding: "rle-v1", length: 600, runs: [["free", 600]] },
    tilemap: structuredClone(opening.tilemap),
    eventBindings: { onInit: "idioma_inicial_ao_entrar" },
    runtime: { type: "menu", config: {
      menuProfile: "initial", screenType: "menu", title: "Idioma / Language",
      allowSkip: false, autoAdvanceFrames: 0, items,
      actionSounds: { navigate: "menu-navegar-v1.wav", confirm: "menu-confirmar-v1.wav" }
    } },
    showcase: { id: "o-ultimo-farol", lane: "support", access: "boot", playable: true, retained: true },
    authoringNotes: "O direcional escolhe o idioma e A confirma. A seleção é aplicada antes de abrir a apresentação."
  };
  const presentation = {
    ...structuredClone(room),
    id: `scene-${PRESENTATION}`, name: PRESENTATION, displayName: "Abertura · Sobre o jogo-exemplo",
    sceneType: "cutscene",
    eventBindings: { onInit: "apresentacao_exemplo_ao_entrar" },
    runtime: { type: "cutscene", config: {
      autoAdvance: false,
      nextSceneIndex: next.rooms.filter(value => value.sceneType === "cutscene").indexOf(opening),
      steps: [
        { id: "showcase-intro-text", autoAdvance: false, skippable: false, waitForDialogue: false },
        { id: "showcase-intro-continue", eventName: "apresentacao_exemplo_continuar", autoAdvance: false, skippable: false }
      ]
    } },
    authoringNotes: "Leia a apresentação no idioma escolhido e pressione A para seguir à abertura."
  };

  for (const key of ["rooms", "scenas"]) {
    next[key] = next[key].filter(value => value.name !== SCENE && value.name !== PRESENTATION);
    next[key].push(structuredClone(room), structuredClone(presentation));
    const logoConfig = next[key].find(value => value.name === "logo").runtime.config;
    logoConfig.steps = startupLanguageLogoSteps(logoConfig.steps);
    logoConfig.nextSceneIndex = -1;
  }
  if (next.scena?.name === SCENE) next.scena = structuredClone(room);
  if (next.scena?.name === PRESENTATION) next.scena = structuredClone(presentation);
  if (next.scena?.name === "logo") next.scena = structuredClone(next.rooms.find(value => value.name === "logo"));

  complete.detail = "Ao concluir ou pular a logo, abre a seleção de idioma.";
  complete.steps[0].command = `change_scene ${SCENE} 0 0 down`;
  const events = [
    initialEvent("idioma_inicial_ao_entrar", "Mantém a seleção sem música de fundo.", ["stop_music"]),
    ...LANGUAGES.map(({ id, locale, label }, index) => initialEvent(
      `idioma_inicial_${id}`, `Seleciona ${label} e mostra a apresentação antes da abertura.`,
      [`set_variable var_language ${index}`, `set_language ${locale}`, `change_scene ${PRESENTATION} 0 0 down`]
    )),
    { ...initialEvent("apresentacao_exemplo_ao_entrar", "Apresentação inicial no idioma escolhido.", [`show_dialogue ${DIALOGUE}`]), roomName: PRESENTATION },
    { ...initialEvent("apresentacao_exemplo_continuar", "Abre a vinheta do jogo.", ["change_scene abertura 0 0 down"]), roomName: PRESENTATION }
  ];
  const ownedEvents = new Set(events.map(event => event.name));
  next.events = [...next.events.filter(event => !ownedEvents.has(event.name)), ...events];
  next.dialogues = [...next.dialogues.filter(line => line.key !== DIALOGUE), {
    key: DIALOGUE, character: "", portrait: "", emote: "", text: introduction.en,
    translations: { ...introduction }, choices: [], choiceTranslations: {},
    textSound: "farol_sfx_texto", confirmSound: "farol_sfx_dialogo"
  }];

  const connections = next.editorState.scenaConnections;
  const logoLink = connections.find(link => link.from === "logo" && (link.to === "abertura" || link.to === SCENE));
  if (logoLink) Object.assign(logoLink, { to: SCENE, eventName: "logo_concluir" });
  next.editorState.scenaConnections = [
    ...connections.filter(link => link.from !== SCENE && link.from !== PRESENTATION),
    ...[
      ...items.map(({ eventName }) => ({ from: SCENE, to: PRESENTATION, eventName })),
      { from: PRESENTATION, to: "abertura", eventName: "apresentacao_exemplo_continuar" }
    ].map(link => ({
      ...link,
      exit: { x: 0, y: 0, width: 0, height: 0 },
      entry: { x: 0, y: 0, width: 1, height: 1 },
      transition: { style: "cut", durationFrames: 0, fadeOut: true, fadeIn: true }
    }))
  ];

  const positions = next.editorState.sceneMapPositions;
  if (positions?.abertura && !positions[SCENE]) {
    const at = { ...positions.abertura };
    for (const position of Object.values(positions)) {
      if (position.y === at.y && position.x >= at.x) position.x += 576;
    }
    positions[SCENE] = at;
    positions[PRESENTATION] = { ...at, x: at.x + 288 };
  } else if (positions?.[SCENE] && !positions[PRESENTATION]) {
    const at = positions[SCENE];
    for (const position of Object.values(positions)) {
      if (position.y === at.y && position.x > at.x) position.x += 288;
    }
    positions[PRESENTATION] = { ...at, x: at.x + 288 };
  }
  const group = next.editorState.sceneExplorer?.groups.find(value => value.sceneIDs.includes(logo.id));
  if (group && !group.sceneIDs.includes(room.id)) group.sceneIDs.splice(group.sceneIDs.indexOf(logo.id) + 1, 0, room.id);
  if (group && !group.sceneIDs.includes(presentation.id)) group.sceneIDs.splice(group.sceneIDs.indexOf(room.id) + 1, 0, presentation.id);
  return next;
}
