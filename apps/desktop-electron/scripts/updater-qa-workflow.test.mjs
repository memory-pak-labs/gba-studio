import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stableUpdateRelease } from './prepare-published-updater-qa.mjs';

const require = createRequire(import.meta.url);
const workflow = require('js-yaml').load(readFileSync(new URL('../../../.github/workflows/desktop-packages.yml', import.meta.url), 'utf8'));
const publication = require('js-yaml').load(readFileSync(new URL('../../../.github/workflows/publish-release.yml', import.meta.url), 'utf8'));

describe('installed updater QA workflow', () => {
  it('advertises only stable candidates at the GitHub releases/latest endpoint', () => {
    expect(stableUpdateRelease('1.0.0')).toEqual({ tag_name: 'v1.0.0' });
    expect(stableUpdateRelease('1.0.0-rc.1')).toBeNull();
  });

  it('keeps installer publication steps on the production job and isolates the QA matrix', () => {
    expect(workflow.jobs.desktop.steps.some((step) => step.name === 'Upload validated installer candidates')).toBe(true);
    const qa = workflow.jobs['installed-updater-qa'];
    expect(qa.strategy.matrix.include).toContain('updater_qa_platform');
    expect(qa.strategy.matrix.include).toContain('ubuntu-24.04');
    expect(qa.strategy.matrix.include).toContain('windows-2022');
    expect(workflow.concurrency.group).toContain('github.run_id');
    expect(qa.env.GBA_UPDATER_QA_ROOT).toContain('github.workspace');
    expect(qa.env.GBA_UPDATER_QA_ARTIFACTS).toContain('github.workspace');
    expect(qa.steps.some((step) => step.name === 'Upload validated installer candidates')).toBe(false);
    expect(qa.steps.find((step) => step.name === 'Upload updater evidence').if).toBe('always()');
  });

  it('runs the published updater against the four native platforms in a read-only workflow', () => {
    const qa = workflow.jobs['published-updater-qa'];
    expect(qa.strategy.matrix.include.map(({ runner }) => runner)).toEqual([
      'windows-2022', 'ubuntu-24.04', 'macos-15-intel', 'macos-15'
    ]);
    expect(workflow.permissions.contents).toBe('read');
    expect(workflow.jobs['engine-pack'].if).toContain('!inputs.updater_qa_published');
    expect(qa.env.GBA_UPDATER_QA_ROOT).toContain('github.workspace');
    expect(qa.steps.map(step => step.run).filter(Boolean).join('\n')).toContain('scripts/prepare-published-updater-qa.mjs');
    expect(qa.steps.find(step => step.name === 'Upload updater evidence').with.path).toMatch(/\/evidence\/$/);
  });

  it('only publishes after all native updater checks pass against the draft feed', () => {
    const qa = publication.jobs['verify-updaters'];
    expect(qa.needs).toBe('stage');
    expect(qa.strategy['fail-fast']).toBe(false);
    expect(qa.strategy.matrix.include.map(({ runner, feed }) => [runner, feed])).toEqual([
      ['windows-2022', 'latest.yml'],
      ['ubuntu-24.04', 'latest-linux.yml'],
      ['macos-15', 'latest-mac.yml'],
      ['macos-15-intel', 'latest-mac.yml']
    ]);
    expect(qa.env.GBA_UPDATER_QA_RELEASE_FEED).toContain('release-candidate/');
    expect(qa.steps.find(step => step.name === 'Exercise the installed updater and project persistence'))
      .toMatchObject({ run: expect.stringContaining('scripts/smoke-installed-update.mjs') });
    expect(qa.steps.every(step => !step['continue-on-error'])).toBe(true);
    expect(publication.permissions.contents).toBe('read');
    expect(publication.jobs.publish.needs).toEqual(['stage', 'verify-updaters']);
    expect(publication.jobs.publish.if).toContain("needs.verify-updaters.result == 'success'");
    expect(publication.jobs.publish.if).toContain("github.ref == 'refs/heads/develop'");
    expect(publication.jobs.publish.steps.at(-1).run).toContain('publish_release.py publish');
  });
});

it('keeps the Windows export report smoke opt-in and separate from installer jobs', () => {
  const qa = workflow.jobs['export-diagnostics-qa'];
  expect(workflow.on.workflow_dispatch.inputs.export_qa_url.default).toBe('');
  expect(qa.if).toContain("inputs.export_qa_url != ''");
  expect(qa['runs-on']).toBe('windows-2022');
  expect(qa.steps.at(-1).run).toContain('smoke-export-diagnostics.mjs --send-fixtures');
  for (const job of ['engine-pack', 'installed-updater-qa', 'published-updater-qa']) {
    expect(workflow.jobs[job].if).toContain("inputs.export_qa_url == ''");
  }
  expect(workflow.jobs.desktop.needs).toBe('engine-pack');
  expect(workflow.concurrency.group).toContain('inputs.export_qa_url');
});
