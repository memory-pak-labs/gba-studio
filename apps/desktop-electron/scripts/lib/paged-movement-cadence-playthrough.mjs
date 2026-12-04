import assert from 'node:assert/strict';

const routes = {
  porto_lumen: {
    runtime: 0,
    inputs: [['direita', 16, 100], ['esquerda', 32, 100], ['corrida', 272, 50]],
  },
  mercado_suspenso: {
    runtime: 2,
    inputs: [['direita', 16, 88], ['esquerda', 32, 88], ['diagonal', 80, 80]],
  },
};

const p95 = values => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * 0.95)];

export async function measurePagedMovementCadence(driver, scene) {
  const route = routes[scene];
  assert.ok(route, `No paged movement route for ${scene}`);
  await driver.run(180, 0);
  const windows = [];
  for (const [label, keys, frames] of [['repouso', 0, 90], ...route.inputs]) {
    const before = await driver.telemetry();
    assert.equal(before.runtimeKind, route.runtime);
    const firstFrame = await driver.videoFrame();
    const firstTick = await driver.logicTick();
    const ticks = [];
    for (let i = 0; i < frames; ++i) {
      await driver.run(1, keys);
      const state = await driver.telemetry();
      assert.equal(state.currentRoom, before.currentRoom);
      assert.equal(state.runtimeKind, route.runtime);
      ticks.push(state.timing.cpuWorkTicks);
    }
    const after = await driver.telemetry();
    const videoFrames = (await driver.videoFrame() - firstFrame) >>> 0;
    const logicUpdates = await driver.logicTick() - firstTick;
    assert.ok(videoFrames > 0, 'The emulator video clock advances');
    const moved = before.player.x !== after.player.x || before.player.y !== after.player.y;
    if (keys) assert.ok(moved, `${scene} ${label} must move the player`);
    windows.push({
      label, videoFrames, logicUpdates, cpuP95Ticks: p95(ticks),
      from: before.player, to: after.player,
      dmaDrops: after.frameBudget.dmaDroppedTotal - before.frameBudget.dmaDroppedTotal,
    });
    await driver.capture(`cadence-${label}`);
  }
  return { pagedMovementCadence: { scene, windows } };
}
