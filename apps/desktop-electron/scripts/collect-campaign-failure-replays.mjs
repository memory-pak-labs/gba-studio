import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const caseId = /^[a-z0-9][a-z0-9-]*$/;
const sha256 = /^[a-f0-9]{64}$/;
const failedReplay = test => test.status === 'failed' && typeof test.id === 'string'
  && caseId.test(test.id) && test.replay === test.id;

async function readReport(directory, file) {
  try {
    return JSON.parse(await readFile(join(directory, file), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function collectCampaignFailureReplays(campaign, output) {
  const collected = [];
  async function retain(directory, files) {
    const name = relative(campaign, directory);
    const destination = join(output, name);
    for (const file of files) {
      const source = join(directory, file);
      if (!(await lstat(source)).isFile()) throw Error('Expected a replay file: ' + source);
    }
    for (const file of files) {
      const target = join(destination, file);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await copyFile(join(directory, file), target, constants.COPYFILE_EXCL);
    }
    collected.push(name.split(sep).join('/'));
  }

  async function collectGameplay(stage) {
    const summary = await readReport(stage, 'summary.json');
    for (const test of summary?.cases ?? []) {
      if (!failedReplay(test)) continue;
      const directory = join(stage, test.id);
      const report = await readReport(directory, 'report.json');
      if (report?.compact === true && report.reproduced === true) {
        await retain(directory, ['replay.json', 'initial.state', 'initial.save']);
      }
    }
  }

  for (const entry of await readdir(campaign, { withFileTypes: true })) {
    if (!entry.isDirectory() || !caseId.test(entry.name)) continue;
    const stage = join(campaign, entry.name);
    if (entry.name === 'opening' || entry.name === 'checkpoints') {
      const replay = await readReport(stage, 'replay.json');
      if (replay?.compact !== true || replay.passed !== false) continue;
      const batteries = [...new Set(replay.segments.map(segment => segment.batterySha256).filter(hash => hash !== null))];
      if (!batteries.every(hash => sha256.test(hash))) throw Error('Invalid cold-boot battery reference');
      await retain(stage, ['replay.json', ...batteries.map(hash => join('batteries', hash + '.save'))]);
    } else if (entry.name === 'epilogue') {
      await collectGameplay(join(stage, 'routes'));
      const summary = await readReport(stage, 'summary.json');
      for (const save of summary?.saves ?? []) {
        if (!failedReplay(save)) continue;
        const directory = join(stage, save.id);
        const report = await readReport(directory, 'report.json');
        if (report?.compact === true && report.reproduced === true) {
          await retain(directory, ['replay.json', 'initial.save', 'report.json']);
        }
      }
    } else {
      await collectGameplay(stage);
    }
  }
  return collected.sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [campaign, output] = process.argv.slice(2);
  if (!campaign || !output) throw Error('Usage: node scripts/collect-campaign-failure-replays.mjs CAMPAIGN_OUTPUT FAILURE_OUTPUT');
  const failures = await collectCampaignFailureReplays(resolve(campaign), resolve(output));
  console.log('Compact failure replays: ' + (failures.join(', ') || 'none'));
}
