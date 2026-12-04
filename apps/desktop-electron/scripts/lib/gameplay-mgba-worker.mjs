import { parentPort, workerData } from 'node:worker_threads';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import createMGBA from '../../static/WebPlayer/player/mgba-core.mjs';
import { readRuntimeTelemetry, restoreModuleSavedata } from '../../static/WebPlayer/player/mgba-direct-player.mjs';
import { validatePlan, plannedFrameCount, runExploration, replayInputs, auditTrace, confirmFindings } from './gameplay-exploration.mjs';
import { createGameplayDecisionProvider } from './gameplay-decision-provider.mjs';
import { gameplayIdentity, readGameplaySnapshot, sha256, snapshotHashes, snapshotMGBA, writeGameplayArrival, writeGameplaySnapshot } from './gameplay-mgba-snapshot.mjs';
const {romPath,out,replayDirectory,plan:rawPlan,initialDirectory,compact,useJev}=workerData;
let core;
let recording = false, currentMask = 0;
try {
  const rom=await readFile(romPath),wasm=await readFile(new URL('../../static/WebPlayer/player/mgba-core.wasm',import.meta.url));
  const identity=await gameplayIdentity(rom,wasm);
  const replay = replayDirectory ? JSON.parse(await readFile(join(replayDirectory, 'replay.json'), 'utf8')) : null;
  const plan = validatePlan(replayDirectory ? replay?.plan : rawPlan);
  if (plan.eventVariables && plan.eventVariables.romSha256 !== identity.romSha256) throw Error('event-variable-rom-identity');
  const extendedIndexes = [...new Set((plan.stateChecks ?? [])
    .filter(check => check.source === 'variable' && check.index >= 16)
    .map(check => check.index))];
  core=await createMGBA({print:()=>{},printErr:()=>{},instantiateWasm(imports,receive){const instance=new WebAssembly.Instance(new WebAssembly.Module(wasm),imports);receive(instance);return instance.exports;}});
  if(core._gba_init()!==1)throw Error('core-init');
  const ptr=core._malloc(rom.length);
  try{core.HEAPU8.set(rom,ptr);if(core._gba_load_rom(ptr,rom.length)!==1)throw Error('rom-load');}finally{core._free(ptr);}
  const motion = plan.eventVariables?.platformerMotion;
  const menu = plan.scope.runtimeKind === 3 ? plan.eventVariables?.menu : undefined;
  const pointClick = plan.eventVariables?.pointClick;
  const iso = plan.eventVariables?.isometric;
  const dungeon = plan.eventVariables?.dungeon;
  const novel = plan.eventVariables?.visualNovel;
  const shmup = plan.eventVariables?.shmup;
  const battle = plan.eventVariables?.battleRpg;
  const luta = plan.eventVariables?.luta;
  const racing = plan.eventVariables?.racing;
  const dialogueProbe = plan.scope.runtimeKind === 3 ? menu
    : plan.scope.runtimeKind === 2 ? iso : plan.scope.runtimeKind === 9 ? novel
    : plan.scope.runtimeKind === 4 ? shmup : plan.scope.runtimeKind === 11 ? battle
      : plan.scope.runtimeKind === 12 ? luta : pointClick;
  const inventoryIndexes = [...new Set((plan.stateChecks ?? [])
    .filter(check => check.source === 'inventory').map(check => check.index))];
  const readByte = address => (core._gba_audio_register(address & ~1) >> ((address & 1) * 8)) & 255;
  const readWord = address => core._gba_audio_register(address) | core._gba_audio_register(address + 2) << 16;
  const checksDialogueKey = plan.stateChecks?.some(check => check.source === 'dialogueKey');
  function readDialogueKey(address) {
    const pointer = readWord(address) >>> 0;
    // The core supplies the live pointer. Authored keys are immutable ASCII in the matching cartridge.
    const offset = pointer - 0x08000000;
    if (offset < 0 || offset >= rom.length) return undefined;
    const bytes = rom.subarray(offset, offset + 65);
    const end = bytes.indexOf(0);
    return end < 0 ? undefined : bytes.toString('ascii', 0, end);
  }
  function readState() {
    const telemetry = readRuntimeTelemetry(core);
    if (racing && telemetry?.runtimeKind === 3 && telemetry.currentRoom === plan.destination?.currentRoom) {
      const readText = address => {
        const bytes = Uint8Array.from({ length: 9 }, (_, index) => readByte(address + index));
        return Buffer.from(bytes).toString('ascii').split('\0')[0];
      };
      return { ...telemetry, racingResults: { result: readByte(racing.board.result),
        time: readText(racing.board.time), best: readText(racing.board.best),
        place: readText(racing.board.place), medal: readText(racing.board.medal) } };
    }
    if (!telemetry || (!extendedIndexes.length && !motion && !menu && !pointClick && !iso && !dungeon && !novel && !shmup && !battle && !luta && !racing)
      || telemetry.runtimeKind !== plan.scope.runtimeKind || telemetry.currentRoom !== plan.scope.currentRoom) return telemetry;
    const extendedVariables = Object.fromEntries(extendedIndexes.map(index =>
      [index, readWord(plan.eventVariables.address + index * 4)]));
    const platformerMotion = motion && { onLadder: readByte(motion.onLadder), gliding: readByte(motion.gliding) };
    const activeDialogue = dungeon?.dialogues.find(field => readByte(field.dialogueVisible) === 1);
    const dialogueVisible = dungeon ? Number(Boolean(activeDialogue)) : dialogueProbe && readByte(dialogueProbe.dialogueVisible);
    const dialogue = {
      dialogueVisible,
      ...(checksDialogueKey && { dialogueKey: dialogueVisible === 1
        ? readDialogueKey((activeDialogue ?? dialogueProbe).dialogueKey) : '' })
    };
    const inventoryProbe = pointClick ?? dungeon ?? novel ?? battle;
    const inventory = inventoryProbe && Object.fromEntries(inventoryIndexes.map(index =>
      [index, readWord(inventoryProbe.inventory + index * 4)]));
    return { ...telemetry, ...(extendedIndexes.length && { extendedVariables }),
      ...(motion && { platformerMotion }), ...(pointClick && { pointClick: { ...dialogue, inventory } }),
      ...(menu && { menu: { ...dialogue, pageComplete: readByte(menu.pageComplete) } }),
      ...(iso && { isometric: { ...dialogue, height: readWord(iso.height),
        actorX: readWord(iso.actorX), actorY: readWord(iso.actorY) } }),
      ...(battle && { battleRpg: { ...dialogue, inventory, page: readByte(battle.page),
        partyHp: Array.from({ length: 4 }, (_, index) => readWord(battle.partyHp + 4 * index)),
        defending: Array.from({ length: 4 }, (_, index) => readByte(battle.partyDefending + index)),
        selectedAlly: readWord(battle.selectedAlly), pending: readByte(battle.pending), outcome: readByte(battle.outcome) } }),
      ...(racing && { racing: {
        x: readWord(racing.x), y: readWord(racing.y), speed: readWord(racing.speed), heading: readByte(racing.heading),
        laps: readWord(racing.laps), checkpoints: readWord(racing.checkpoints), result: readByte(racing.result),
        lastCheckpoint: (readByte(racing.lastCheckpoint) << 24) >> 24,
        boostCharges: readByte(racing.boostCharges), boostFrames: core._gba_audio_register(racing.boostFrames)
      } }),
      ...(luta && { luta: { ...dialogue, guarding: readByte(luta.guarding),
        guardPower: core._gba_audio_register(luta.guardPower), hitstun: core._gba_audio_register(luta.hitstun) } }),
      ...(shmup && { shmup: { ...dialogue, score: core._gba_audio_register(shmup.score), lives: readByte(shmup.lives) } }),
      ...(dungeon && { dungeon: { ...dialogue, inventory } }),
      ...(novel && { visualNovel: { ...dialogue, inventory,
        pageComplete: readByte(novel.pageComplete), choiceCount: readWord(novel.choiceCount),
        selectedChoice: readWord(novel.selectedChoice) } }) };
  }
  const adapter={
    snapshot:()=>snapshotMGBA(core),
    restore(initial) {
      recording = false;
      // Clear the bridge's telemetry address cache before loading another runtime's state.
      core._gba_reset();
      const pointer = core._malloc(initial.state.length);
      try {
        core.HEAPU8.set(initial.state, pointer);
        if (core._gba_load_state(pointer, initial.state.length) !== 1) throw Error('restore-state');
      } finally {
        core._free(pointer);
      }
      if (initial.savedata.length && !restoreModuleSavedata(core, initial.savedata)) throw Error('restore-save');
      core._gba_set_keys(0);
    },
    read:readState,keys:mask=>{currentMask=mask;core._gba_set_keys(mask);},step:()=>{
      if(recording)parentPort.postMessage({type:'progress',mask:currentMask,before:readRuntimeTelemetry(core)});
      core._gba_run_frame();
    }
  };
  let initial,result;
  if(replayDirectory){
    if(!Array.isArray(replay.inputs)||replay.inputs.length>plannedFrameCount(plan)||replay.inputs.some(k=>!Number.isInteger(k)||k<0||k>1023))throw Error('replay-inputs');
    initial=await readGameplaySnapshot(replayDirectory,replay,identity,'replay');
    adapter.restore(initial);
    const observed=adapter.read();
    if(observed?.currentRoom!==plan.scope.currentRoom||observed?.runtimeKind!==plan.scope.runtimeKind)throw Error('initial-scope-mismatch');
    const trace=await replayInputs(adapter,initial,replay.inputs),replayTrace=await replayInputs(adapter,initial,replay.inputs);
    const reproduced=JSON.stringify(trace)===JSON.stringify(replayTrace)&&sha256(JSON.stringify(trace))===replay.traceSha256;
    const audit=auditTrace(plan,trace,replay.inputs);
    result = {
      ...audit, inputs: replay.inputs, trace, replayTrace, decisions: [], reproduced,
      findings: confirmFindings(audit, auditTrace(plan, replayTrace, replay.inputs), reproduced)
    };
  }else{
    if(initialDirectory){
      const manifest=JSON.parse(await readFile(join(initialDirectory,'initial.json'),'utf8'));
      initial=await readGameplaySnapshot(initialDirectory,manifest,identity,'start');
      adapter.restore(initial);
    }else{
      core._gba_set_keys(0);
      for(let frame=0;frame<plan.bootFrames;frame++)adapter.step();
      initial=adapter.snapshot();
    }
    await writeGameplaySnapshot(out,initial);
    parentPort.postMessage({type:'initial',plan,identity,initialTelemetry:adapter.read()});
    recording=true;
    result=await runExploration(plan,adapter,createGameplayDecisionProvider({enabled:useJev&&process.env.GBA_STUDIO_JEV_ENABLED==='1',apiKey:process.env.TYPESAFE_API_KEY,model:process.env.GBA_STUDIO_JEV_MODEL??'jev-1.13.0'}));
    recording=false;
  }
  const recordedReplay={schema:1,plan,identity,...snapshotHashes(initial),traceSha256:sha256(JSON.stringify(result.trace)),inputs:result.inputs,
    rng:'Captured in mGBA state; no independent engine seed injection',initialSave:'Captured SRAM; original ROM and user save files are never written'};
  if(replayDirectory) await writeGameplaySnapshot(out,initial);
  await writeFile(join(out,'replay.json'),JSON.stringify(recordedReplay,null,2),{flag:'wx',mode:0o600});
  const { trace, replayTrace, ...summary } = result;
  const report={schema:1,scene:plan.scene,identity,initialTelemetry:trace[0],
    ...(compact ? { ...summary, compact: true, finalTelemetry: trace.at(-1) } : result),
    apiCalls:result.decisions.reduce((n,d)=>n+(d.calls??0),0),releaseApproval:false,
    reproduction:'node scripts/explore-gameplay.mjs --rom SAME_ROM --replay THIS_DIRECTORY --out NEW_DIRECTORY',
    limitations:['Configured invariants require human validation of coordinate/flag semantics.','No visual, hardware, or release approval.','Missing objective/collision contracts are untested, not passed.']};
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
  if (plan.destination && result.reproduced && result.stateChecks?.at(-1)?.status === 'passed'
    && [...(result.movementChecks ?? []), ...result.stateChecks].every(check => check.status === 'passed')
    && !result.findings.some(finding => finding.status === 'confirmed-invariant')) {
    // The last controller replay leaves the core at the first accepted destination frame.
    await writeGameplayArrival(join(out, 'arrival'), adapter.snapshot(), identity, result.replayTrace.at(-1));
  }
  parentPort.postMessage({ok:true,reproduced:result.reproduced,frames:result.inputs.length,findings:result.findings,movementChecks:result.movementChecks,stateChecks:result.stateChecks,apiCalls:report.apiCalls});
}catch(error){
  // Do not persist provider errors or arbitrary exception text that may carry credentials.
  const allowed=['initial-scope-mismatch','invalid-plan','invalid-bounds','invalid-objective','invalid-movement-checks','invalid-state-checks','invalid-destination','invalid-event-variables','event-variable-rom-identity','invalid-collision-mask','core-init','rom-load','snapshot','restore-state','restore-save','replay-identity','replay-inputs','replay-initial-hash','start-identity','start-initial-hash'];
  parentPort.postMessage({ok:false,code:allowed.includes(error?.message)?error.message:'runner-exception',status:'inconclusive'});
}finally{core?._gba_destroy();}
