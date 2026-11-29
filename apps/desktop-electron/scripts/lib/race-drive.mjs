const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function validRaceDrive(drive, maxFrames) {
  return drive && integer(drive.frames, 1, maxFrames) && integer(drive.countdown, 0, drive.frames - 1)
    && integer(drive.laps, 1, 10) && integer(drive.gatesPerLap, 1, 16)
    && typeof drive.finishAtZero === 'boolean' && integer(drive.boostUses, 0, 16)
    && integer(drive.normalSpeed, 1, 32 * 256) && integer(drive.finishers, 1, 9)
    && Array.isArray(drive.path) && integer(drive.path.length, 2, 128)
    && drive.path.every(point => integer(point?.x, 0, 4096) && integer(point?.y, 0, 4096));
}

// Uses the same steering, lookahead and braking as the controller-only campaign smoke.
export function createRaceDriver(drive) {
  let target, boosts = 0, lastMask = 0, triedEmpty = false;
  return (state, frame) => {
    const r = state?.racing;
    if (frame < drive.countdown || !r || r.result !== 0) return 0;
    const { path } = drive;
    const distance = point => Math.hypot(point.x - r.x / 256, point.y - r.y / 256);
    if (target === undefined) {
      const nearest = path.reduce((best, point, index) => distance(point) < distance(path[best]) ? index : best, 0);
      target = (nearest + 1) % path.length;
    }
    if (distance(path[target]) < 18) target = (target + 1) % path.length;
    const point = path[target];
    const desired = (Math.round(Math.atan2(point.x - r.x / 256, r.y / 256 - point.y) * 8 / Math.PI) + 16) % 16;
    const difference = (desired - r.heading + 24) % 16 - 8;
    const steering = difference < 0 ? 32 : difference > 0 ? 16 : 0;
    const brake = Math.abs(difference) > 1 && r.speed > 1.8 * 256;
    const boost = boosts < drive.boostUses && !(lastMask & 512) && r.boostCharges > 0
      && r.boostFrames === 0 && difference === 0 && r.speed >= 3.2 * 256;
    const emptyAttempt = drive.boostUses > 0 && boosts === 1 && !triedEmpty && !(lastMask & 512)
      && r.boostCharges === 0 && r.boostFrames === 0;
    if (emptyAttempt) triedEmpty = true;
    if (boost) boosts++;
    lastMask = (brake ? 2 : 1) | steering | (boost || emptyAttempt ? 512 : 0);
    return lastMask;
  };
}

export function auditRaceDrive(drive, trace, inputs) {
  const samples = trace.flatMap((state, frame) => state?.racing ? [{ ...state.racing, frame }] : []);
  const ids = ['starting-grid', 'ordered-checkpoints', 'boost-charge-accounting', 'boost-speed', 'race-victory', 'result-board'];
  if (samples.length < 2) return ids.map(id => ({ id, status: 'inconclusive' }));
  const [initial] = samples, last = samples.at(-1);
  const crossed = [], activated = [];
  const pressed = (mask, index) => Boolean(mask & 512) && !(inputs[index - 1] & 512);
  const emptyPresses = inputs.flatMap((mask, index) => {
    const before = trace[index]?.racing;
    return pressed(mask, index) && before?.boostCharges === 0 && before.boostFrames === 0 ? [index + 1] : [];
  });
  let gateError, boostError, peak = 0, boostedPeak = 0;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1], now = samples[i];
    const gates = now.checkpoints - before.checkpoints;
    const startBoost = now.boostFrames > before.boostFrames;
    peak = Math.max(peak, now.speed);
    if (now.boostFrames > 0) boostedPeak = Math.max(boostedPeak, now.speed);
    if (gates !== 0) {
      const expected = (before.checkpoints + Number(drive.finishAtZero)) % drive.gatesPerLap;
      crossed.push({ frame: now.frame, checkpoint: now.lastCheckpoint, lap: now.laps, charges: now.boostCharges });
      if (gates !== 1 || now.lastCheckpoint !== expected) gateError ??= now.frame;
    }
    if (now.laps !== Math.floor(now.checkpoints / drive.gatesPerLap)) gateError ??= now.frame;
    if (startBoost) {
      // A video sample can see the same native update twice. Match the activation to a real L press.
      const press = inputs.slice(Math.max(0, before.frame - 2), now.frame)
        .some((mask, index) => pressed(mask, Math.max(0, before.frame - 2) + index));
      activated.push({ frame: now.frame, charges: now.boostCharges, duration: now.boostFrames });
      if (!press || before.boostCharges === 0 || before.boostFrames !== 0) boostError ??= now.frame;
    }
    const expectedCharges = Math.min(3, before.boostCharges - Number(startBoost) + Math.max(0, gates));
    if (now.boostCharges !== expectedCharges || now.boostCharges < 0) boostError ??= now.frame;
  }
  const total = drive.laps * drive.gatesPerLap;
  const board = trace.at(-1)?.racingResults;
  const time = value => typeof value === 'string' && /^\d\d:[0-5]\d\.\d\d$/.test(value) && value !== '00:00.00';
  const check = (id, pass, observed, frame = last.frame) =>
    ({ id, status: pass ? 'passed' : 'failed', observed, ...(!pass && { frame }) });
  return [
    check('starting-grid', initial.checkpoints === 0 && initial.laps === 0 && initial.boostCharges === 1
      && initial.boostFrames === 0, { charges: initial.boostCharges, checkpoints: initial.checkpoints, laps: initial.laps }, initial.frame),
    check('ordered-checkpoints', gateError === undefined && crossed.length === total, crossed, gateError),
    check('boost-charge-accounting', boostError === undefined && activated.length === drive.boostUses
      && emptyPresses.length === Number(drive.boostUses > 0),
      { activated, emptyPresses, finalCharges: last.boostCharges }, boostError),
    check('boost-speed', drive.boostUses ? boostedPeak > drive.normalSpeed : peak <= drive.normalSpeed,
      { peak: peak / 256, boostedPeak: boostedPeak / 256, normalLimit: drive.normalSpeed / 256 }),
    check('race-victory', last.result === 1 && last.checkpoints === total && last.laps === drive.laps,
      { result: last.result, laps: last.laps, checkpoints: last.checkpoints }),
    check('result-board', board?.result === 1 && time(board.time) && time(board.best) && board.best <= board.time
      && board.place === '1/' + drive.finishers && ['OURO', 'GOLD', 'ORO'].includes(board.medal), board ?? null, trace.length - 1)
  ];
}
