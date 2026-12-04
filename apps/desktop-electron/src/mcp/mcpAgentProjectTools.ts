import type { McpServer } from "@modelcontextprotocol/server";
import { realpath } from "node:fs/promises";
import { z } from "zod";
import {
  AgentProjectError, agentProjectFailure, applyAdventureSceneCopy, applyGameplaySceneCopy, applyPlatformerSceneCopy, applyLockedDoorCopy, findAgentAssets, inspectAgentScene,
  listAgentScenes, listGameplayProfiles, planGameplayScene, listPlatformerProfiles, planAdventureScene, planPlatformerScene, planLockedDoor, readAgentProject, resolveAgentOutputRoot,
  type AgentProjectSnapshot
} from "../main/agentProjectWorkflow.js";
import { buildAgentRom } from "../main/agentRomBuild.js";
import {
  adventureScenePlan, adventureSceneRequest, agentProjectCopyResult, agentRomResult, assetSearchInput,
  gameplayProfilesInput, gameplayProfilesResult, gameplayScenePlan, gameplaySceneRequest,
  assetSearchResult, lockedDoorPlan, lockedDoorRequest, platformerProfilesResult, platformerScenePlan, platformerSceneRequest,
  projectOutputName, sceneInspectInput, sceneInspectResult, sceneListInput, sceneListResult
} from "../shared/agentProjectContract.js";
import { isMcpEnabled } from "../shared/mcpSettings.js";
import type { McpServerConfiguration } from "./mcpServerArguments.js";

function successSchema<S extends z.ZodType>(data: S) {
  return z.object({ ok: z.literal(true), data });
}

async function agentResult<T extends Record<string, unknown>>(operation: () => Promise<T>) {
  try {
    const result = { ok: true as const, data: await operation() };
    return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }] };
  } catch (error) {
    const result = agentProjectFailure(error);
    return { structuredContent: result, content: [{ type: "text" as const, text: JSON.stringify(result) }], isError: true as const };
  }
}

export async function registerMcpAgentProjectTools(server: McpServer, options: McpServerConfiguration) {
  const sourcePath = (await readAgentProject(options.projectPath)).path;
  const outputRoot = options.outputRoot ? await resolveAgentOutputRoot(options.outputRoot) : undefined;
  const enginePackPath = outputRoot && options.enginePackPath ? await realpath(options.enginePackPath) : undefined;
  const copies = new Map<string, z.infer<typeof agentProjectCopyResult>>();

  async function openAuthorizedProject(copyId?: string): Promise<AgentProjectSnapshot> {
    const original = await readAgentProject(sourcePath);
    if (original.path !== sourcePath || !isMcpEnabled(original.project.data)) {
      throw new AgentProjectError("MCP_DISABLED", "Ative o MCP local no projeto configurado antes de continuar.");
    }
    if (!copyId) return original;
    const copy = copies.get(copyId);
    if (!copy) throw new AgentProjectError("COPY_NOT_FOUND", "Informe o ID de uma cópia criada nesta sessão MCP.");
    const current = await readAgentProject(copy.projectPath);
    if (current.path !== copy.projectPath || current.revision !== copy.revision) {
      throw new AgentProjectError("STALE_REVISION", "A cópia foi alterada depois de criada. Gere uma nova cópia para continuar pelo MCP.");
    }
    return current;
  }

  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const writesCopy = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  const copyId = projectOutputName.optional();

  server.registerTool("gbs_list_scenes", {
    description: "Lista cenas por páginas com seus IDs, dimensões e contagem de atores e gatilhos. Use o ID na inspeção ou no plano da porta.",
    inputSchema: sceneListInput.extend({ copyId }),
    outputSchema: successSchema(sceneListResult),
    annotations: readOnly
  }, ({ copyId, ...page }) => agentResult(async () => listAgentScenes(await openAuthorizedProject(copyId), page)));

  server.registerTool("gbs_find_assets", {
    description: "Busca IDs e nomes de assets por tipo e texto, com paginação. Use o nome de um asset sprite na placement.spriteSheet do plano.",
    inputSchema: assetSearchInput.extend({ copyId }),
    outputSchema: successSchema(assetSearchResult),
    annotations: readOnly
  }, ({ copyId, ...search }) => agentResult(async () => findAgentAssets(await openAuthorizedProject(copyId), search)));

  server.registerTool("gbs_inspect_scene", {
    description: "Inspeciona uma cena por ID. Inclui atores e gatilhos paginados, coordenadas em tiles, eventos vinculados e o perfil de assets da cena quando escolhido.",
    inputSchema: sceneInspectInput.extend({ copyId }),
    outputSchema: successSchema(sceneInspectResult),
    annotations: readOnly
  }, ({ sceneId, copyId, ...page }) => agentResult(async () => inspectAgentScene(await openAuthorizedProject(copyId), sceneId, page)));

  server.registerTool("gbs_plan_adventure_scene", {
    description: "Planeja uma cena de Aventura com fundo regular e mostra os padrões do editor. Escolha um ID único em minúsculas. Use copyId para planejar sobre uma cópia da sessão.",
    inputSchema: adventureSceneRequest.extend({ copyId }),
    outputSchema: successSchema(adventureScenePlan),
    annotations: readOnly
  }, ({ copyId, ...request }) => agentResult(async () => planAdventureScene(await openAuthorizedProject(copyId), request)));

  server.registerTool("gbs_list_platformer_profiles", {
    description: "Lista as opções de escala e a direção de arte para cenas de Plataforma. Apresente as opções ao autor antes de planejar a cena ou gerar os assets.",
    inputSchema: z.strictObject({}),
    outputSchema: successSchema(platformerProfilesResult),
    annotations: readOnly
  }, () => agentResult(async () => {
    await openAuthorizedProject();
    return listPlatformerProfiles();
  }));

  server.registerTool("gbs_plan_platformer_scene", {
    description: "Planeja uma cena de Plataforma e retorna a referência para gerar sua arte a 1×. Informe o scaleProfileId escolhido pelo autor em gbs_list_platformer_profiles e um ID único em minúsculas. Use copyId para planejar sobre uma cópia da sessão.",
    inputSchema: platformerSceneRequest.extend({ copyId }),
    outputSchema: successSchema(platformerScenePlan),
    annotations: readOnly
  }, ({ copyId, ...request }) => agentResult(async () => planPlatformerScene(await openAuthorizedProject(copyId), request)));

  server.registerTool("gbs_list_gameplay_profiles", {
    description: "Lista perfis de escala para Corrida, Luta, Batalha RPG, Dungeon Crawler, Shoot ’em Up e as duas cenas isométricas. Apresente as opções ao autor para orientar a arte em tamanho nativo.",
    inputSchema: gameplayProfilesInput,
    outputSchema: successSchema(gameplayProfilesResult),
    annotations: readOnly
  }, ({ sceneType }) => agentResult(async () => {
    await openAuthorizedProject();
    return listGameplayProfiles(sceneType);
  }));

  server.registerTool("gbs_plan_gameplay_scene", {
    description: "Planeja a cena usando o tipo e o scaleProfileId escolhidos pelo autor em gbs_list_gameplay_profiles. Devolve a referência em pixels para a arte a 1×.",
    inputSchema: gameplaySceneRequest.extend({ copyId }),
    outputSchema: successSchema(gameplayScenePlan),
    annotations: readOnly
  }, ({ copyId, ...request }) => agentResult(async () => planGameplayScene(await openAuthorizedProject(copyId), request)));

  server.registerTool("gbs_plan_locked_door", {
    description: "Valida o prefab de porta com chave entre duas cenas de Aventura e retorna uma prévia. Todos os pontos da placement são coordenadas em tiles. Use copyId para planejar sobre uma cópia da sessão.",
    inputSchema: lockedDoorRequest.extend({ copyId }),
    outputSchema: successSchema(lockedDoorPlan),
    annotations: readOnly
  }, ({ copyId, ...request }) => agentResult(async () => planLockedDoor(await openAuthorizedProject(copyId), request)));

  if (!outputRoot) return;
  const configuredOutputRoot = outputRoot;
  async function authorizedOutputRoot() {
    if (await resolveAgentOutputRoot(configuredOutputRoot) !== configuredOutputRoot) {
      throw new AgentProjectError("INVALID_OUTPUT", "A pasta de saída mudou desde a abertura da sessão.");
    }
    return configuredOutputRoot;
  }
  async function applyToNewCopy(
    create: (source: AgentProjectSnapshot, root: string) => Promise<z.infer<typeof agentProjectCopyResult>>,
    sourceCopyId?: string
  ) {
    const copy = await create(await openAuthorizedProject(sourceCopyId), await authorizedOutputRoot());
    copies.set(copy.copyId, copy);
    return copy;
  }

  server.registerTool("gbs_apply_adventure_scene", {
    description: "Cria a cena planejada em uma nova cópia. Informe o campo data de gbs_plan_adventure_scene, um nome de saída disponível e o mesmo copyId de origem, se houver.",
    inputSchema: z.strictObject({ plan: adventureScenePlan, name: projectOutputName, copyId }),
    outputSchema: successSchema(agentProjectCopyResult),
    annotations: writesCopy
  }, ({ plan, name, copyId }) => agentResult(async () =>
    applyToNewCopy((source, root) => applyAdventureSceneCopy(source, plan, root, name), copyId)));

  server.registerTool("gbs_apply_platformer_scene", {
    description: "Cria a cena de Plataforma e grava seu perfil numa nova cópia. Informe o campo data de gbs_plan_platformer_scene, um nome de saída disponível e o mesmo copyId de origem, se houver.",
    inputSchema: z.strictObject({ plan: platformerScenePlan, name: projectOutputName, copyId }),
    outputSchema: successSchema(agentProjectCopyResult),
    annotations: writesCopy
  }, ({ plan, name, copyId }) => agentResult(async () =>
    applyToNewCopy((source, root) => applyPlatformerSceneCopy(source, plan, root, name), copyId)));

  server.registerTool("gbs_apply_gameplay_scene", {
    description: "Grava a cena e o perfil numa nova cópia. Informe o campo data de gbs_plan_gameplay_scene, um nome disponível e o mesmo copyId de origem, se houver.",
    inputSchema: z.strictObject({ plan: gameplayScenePlan, name: projectOutputName, copyId }),
    outputSchema: successSchema(agentProjectCopyResult),
    annotations: writesCopy
  }, ({ plan, name, copyId }) => agentResult(async () =>
    applyToNewCopy((source, root) => applyGameplaySceneCopy(source, plan, root, name), copyId)));

  server.registerTool("gbs_apply_locked_door", {
    description: "Aplica o plano aprovado a uma nova cópia. Informe o campo data de gbs_plan_locked_door, um nome de saída disponível e o mesmo copyId de origem, se houver.",
    inputSchema: z.strictObject({ plan: lockedDoorPlan, name: projectOutputName, copyId }),
    outputSchema: successSchema(agentProjectCopyResult),
    annotations: writesCopy
  }, ({ plan, name, copyId }) => agentResult(async () =>
    applyToNewCopy((source, root) => applyLockedDoorCopy(source, plan, root, name), copyId)));

  if (!enginePackPath) return;
  server.registerTool("gbs_build_rom", {
    description: "Gera a ROM de uma cópia criada nesta sessão. Usa o Engine Pack autorizado na inicialização e coloca os artefatos em uma nova pasta de saída.",
    inputSchema: z.strictObject({ copyId: projectOutputName, name: projectOutputName }),
    outputSchema: successSchema(agentRomResult),
    annotations: writesCopy
  }, ({ copyId, name }) => agentResult(async () =>
    buildAgentRom(await openAuthorizedProject(copyId), await authorizedOutputRoot(), name, enginePackPath)));
}
