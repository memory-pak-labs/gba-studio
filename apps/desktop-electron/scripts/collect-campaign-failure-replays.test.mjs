import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { expect, it } from 'vitest';
import { collectCampaignFailureReplays } from './collect-campaign-failure-replays.mjs';

async function withCampaign(test) {
  const dir = await mkdtemp(join(tmpdir(), 'gbs-campaign-artifacts-'));
  try {
    const campaign = join(dir, 'campaign');
    await mkdir(campaign);
    const put = async (file, value = 'generated evidence') => {
      const target = join(campaign, file);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, typeof value === 'string' ? value : JSON.stringify(value));
    };
    await test(campaign, join(dir, 'failure-replays'), put);
  } finally {
    await rm(dir, { recursive: true });
  }
}

const result = (id, status) => ({ id, status, replay: id });
const compact = { compact: true, reproduced: true };

it('creates no campaign artifact for passing or inconclusive suites', async () => {
  await withCampaign(async (campaign, output, put) => {
    await put('opening/replay.json', { compact: true, passed: true });
    await put('warehouse/summary.json', { cases: [result('to-observatory', 'passed'), result('timed-out', 'inconclusive')] });
    await put('warehouse/to-observatory/report.json', compact);
    await put('warehouse/timed-out/report.json', { ...compact, reproduced: false });
    expect(await collectCampaignFailureReplays(campaign, output)).toEqual([]);
    await expect(readdir(output)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

it('collects failing route, checkpoint, epilogue and cold save payloads only', async () => {
  await withCampaign(async (campaign, output, put) => {
    const battery = 'a'.repeat(64) + '.save';
    await put('checkpoints/replay.json', { compact: true, passed: false,
      segments: [{ batterySha256: null }, { batterySha256: 'a'.repeat(64) }, { batterySha256: 'a'.repeat(64) }] });
    await put('checkpoints/batteries/' + battery);
    await put('checkpoints/batteries/unused.save');
    await put('checkpoints/failure.png');
    await put('checkpoints/result.json');
    await put('penedos/summary.json', { cases: [result('to-warehouse', 'failed'), result('no-repro', 'failed'), result('full-trace', 'failed')] });
    await put('epilogue/routes/summary.json', { cases: [result('to-title', 'failed')] });
    for (const route of ['penedos/to-warehouse', 'epilogue/routes/to-title']) {
      await put(route + '/replay.json', { inputs: [0, 1] });
      await put(route + '/report.json', compact);
      await put(route + '/initial.state');
      await put(route + '/initial.save');
      await put(route + '/arrival/initial.state');
    }
    await put('penedos/no-repro/report.json', { ...compact, reproduced: false });
    await put('penedos/full-trace/report.json', { ...compact, compact: false });
    await put('epilogue/summary.json', { saves: [result('completed-save', 'failed'), result('skip-save', 'passed')] });
    await put('epilogue/completed-save/replay.json', { inputs: [[1, 12]] });
    await put('epilogue/completed-save/report.json', compact);
    await put('epilogue/completed-save/initial.save');
    await put('epilogue/skip-save/report.json', compact);
    await put('export/build/exemplo.gba');
    const files = ['checkpoints/batteries/' + battery, 'checkpoints/replay.json',
      'penedos/to-warehouse/initial.save', 'penedos/to-warehouse/initial.state', 'penedos/to-warehouse/replay.json',
      'epilogue/routes/to-title/initial.save', 'epilogue/routes/to-title/initial.state', 'epilogue/routes/to-title/replay.json',
      'epilogue/completed-save/initial.save', 'epilogue/completed-save/replay.json', 'epilogue/completed-save/report.json'];
    expect(await collectCampaignFailureReplays(campaign, output)).toEqual([
      'checkpoints', 'epilogue/completed-save', 'epilogue/routes/to-title', 'penedos/to-warehouse'
    ]);
    expect((await readdir(output, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile())
      .map(entry => relative(output, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()).toEqual(files.sort());
  });
});
