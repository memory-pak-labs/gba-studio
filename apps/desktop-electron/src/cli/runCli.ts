import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ZodError } from "zod";
import {
  applyAdventureSceneCopy, applyGameplaySceneCopy, applyPlatformerSceneCopy, applyLockedDoorCopy, agentProjectFailure, AgentProjectError, findAgentAssets,
  inspectAgentScene, listAgentScenes, listGameplayProfiles, planGameplayScene, listPlatformerProfiles, planPlatformerScene, planAdventureScene, planLockedDoor, readAgentProject
} from "../main/agentProjectWorkflow.js";
import { buildAgentRom, doctorAgentEngine } from "../main/agentRomBuild.js";
import {
  adventureScenePlan, adventureSceneRequest, assetSearchInput, lockedDoorPlan,
  gameplayProfilesInput, gameplayScenePlan, gameplaySceneRequest, lockedDoorRequest, platformerScenePlan, platformerSceneRequest, sceneInspectInput, sceneListInput
} from "../shared/agentProjectContract.js";

const help = `GBA Studio CLI
  doctor [--engine-pack PATH]
  scenes --project FILE [--offset N] [--limit N]
  assets --project FILE [--query TEXT] [--kind TYPE] [--offset N] [--limit N]
  inspect-scene --project FILE --scene ID [--offset N] [--limit N]
  plan-adventure-scene --project FILE --request JSON_FILE
  apply-adventure-scene --project FILE --plan JSON_FILE --output-root PATH --name NAME
  platformer-profiles
  plan-platformer-scene --project FILE --request JSON_FILE
  apply-platformer-scene --project FILE --plan JSON_FILE --output-root PATH --name NAME
  gameplay-profiles [--type TYPE]
  plan-gameplay-scene --project FILE --request JSON_FILE
  apply-gameplay-scene --project FILE --plan JSON_FILE --output-root PATH --name NAME
  plan-locked-door --project FILE --request JSON_FILE
  apply-locked-door --project FILE --plan JSON_FILE --output-root PATH --name NAME
  build-rom --project FILE --output-root PATH --name NAME [--engine-pack PATH]

Os resultados são JSON em stdout. Para aplicar, forneça data da resposta do comando de plano correspondente.
`;

const options = {
  project: { type: "string" },
  "engine-pack": { type: "string" },
  "output-root": { type: "string" },
  name: { type: "string" },
  scene: { type: "string" },
  query: { type: "string" },
  kind: { type: "string" },
  type: { type: "string" },
  request: { type: "string" },
  plan: { type: "string" },
  offset: { type: "string" },
  limit: { type: "string" }
} as const;

const commandOptions = {
  doctor: ["engine-pack"],
  scenes: ["project", "offset", "limit"],
  assets: ["project", "query", "kind", "offset", "limit"],
  "inspect-scene": ["project", "scene", "offset", "limit"],
  "plan-adventure-scene": ["project", "request"],
  "apply-adventure-scene": ["project", "plan", "output-root", "name"],
  "platformer-profiles": [],
  "plan-platformer-scene": ["project", "request"],
  "apply-platformer-scene": ["project", "plan", "output-root", "name"],
  "gameplay-profiles": ["type"],
  "plan-gameplay-scene": ["project", "request"],
  "apply-gameplay-scene": ["project", "plan", "output-root", "name"],
  "plan-locked-door": ["project", "request"],
  "apply-locked-door": ["project", "plan", "output-root", "name"],
  "build-rom": ["project", "output-root", "name", "engine-pack"]
} as const;

function isCommand(value: string): value is keyof typeof commandOptions {
  return Object.hasOwn(commandOptions, value);
}

async function execute(command: keyof typeof commandOptions, args: string[], appPath?: string) {
  const allowed: readonly string[] = commandOptions[command];
  const { values } = parseArgs({
    args, options: Object.fromEntries(Object.entries(options).filter(([name]) => allowed.includes(name)))
  });
  const requireOption = (name: keyof typeof options) => {
    const value = values[name];
    if (typeof value === "string" && value.trim()) return value;
    throw new AgentProjectError("INVALID_ARGUMENT", `Informe --${name}.`);
  };
  const enginePackPath = typeof values["engine-pack"] === "string" ? values["engine-pack"] : undefined;
  if (command === "doctor") return doctorAgentEngine(enginePackPath);

  if (command === "platformer-profiles") return listPlatformerProfiles();

  if (command === "gameplay-profiles") return listGameplayProfiles(gameplayProfilesInput.parse({ sceneType: values.type }).sceneType);

  const snapshot = await readAgentProject(requireOption("project"));
  const pagination = {
    offset: values.offset === undefined || values.offset === "" ? undefined : Number(values.offset),
    limit: values.limit === undefined || values.limit === "" ? undefined : Number(values.limit)
  };
  switch (command) {
    case "scenes":
      return listAgentScenes(snapshot, sceneListInput.parse(pagination));
    case "assets":
      return findAgentAssets(snapshot, assetSearchInput.parse({ ...pagination, query: values.query, kind: values.kind }));
    case "inspect-scene": {
      const { sceneId, ...page } = sceneInspectInput.parse({ ...pagination, sceneId: requireOption("scene") });
      return inspectAgentScene(snapshot, sceneId, page);
    }
    case "plan-adventure-scene": {
      const request = adventureSceneRequest.parse(JSON.parse(await readFile(requireOption("request"), "utf8")));
      return planAdventureScene(snapshot, request);
    }
    case "apply-adventure-scene": {
      const plan = adventureScenePlan.parse(JSON.parse(await readFile(requireOption("plan"), "utf8")));
      return applyAdventureSceneCopy(snapshot, plan, requireOption("output-root"), requireOption("name"), appPath);
    }
    case "plan-platformer-scene": {
      const request = platformerSceneRequest.parse(JSON.parse(await readFile(requireOption("request"), "utf8")));
      return planPlatformerScene(snapshot, request);
    }
    case "apply-platformer-scene": {
      const plan = platformerScenePlan.parse(JSON.parse(await readFile(requireOption("plan"), "utf8")));
      return applyPlatformerSceneCopy(snapshot, plan, requireOption("output-root"), requireOption("name"), appPath);
    }
    case "plan-gameplay-scene": {
      const request = gameplaySceneRequest.parse(JSON.parse(await readFile(requireOption("request"), "utf8")));
      return planGameplayScene(snapshot, request);
    }
    case "apply-gameplay-scene": {
      const plan = gameplayScenePlan.parse(JSON.parse(await readFile(requireOption("plan"), "utf8")));
      return applyGameplaySceneCopy(snapshot, plan, requireOption("output-root"), requireOption("name"), appPath);
    }
    case "plan-locked-door": {
      const request = lockedDoorRequest.parse(JSON.parse(await readFile(requireOption("request"), "utf8")));
      return planLockedDoor(snapshot, request);
    }
    case "apply-locked-door": {
      const plan = lockedDoorPlan.parse(JSON.parse(await readFile(requireOption("plan"), "utf8")));
      return applyLockedDoorCopy(snapshot, plan, requireOption("output-root"), requireOption("name"), appPath);
    }
    case "build-rom":
      return buildAgentRom(snapshot, requireOption("output-root"), requireOption("name"), enginePackPath);
  }
}

function writeStdout(value: string): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(value, error => error ? reject(error) : resolve());
  });
}

export async function runCli(args: string[], appPath?: string): Promise<number> {
  const [command, ...options] = args;
  if (!command || args.includes("--help") || command === "-h") {
    await writeStdout(help);
    return 0;
  }
  let data;
  try {
    if (!isCommand(command)) throw new AgentProjectError("INVALID_ARGUMENT", `Comando desconhecido: ${command}. Use --help.`);
    data = await execute(command, options, appPath);
  } catch (error) {
    const failure = agentProjectFailure(error);
    const parserCode = (error as NodeJS.ErrnoException)?.code;
    if (error instanceof ZodError || error instanceof SyntaxError || parserCode?.startsWith("ERR_PARSE_ARGS_")) {
      failure.code = "INVALID_ARGUMENT";
    }
    await writeStdout(`${JSON.stringify(failure)}\n`);
    return 1;
  }
  await writeStdout(`${JSON.stringify({ ok: true, data })}\n`);
  return 0;
}
