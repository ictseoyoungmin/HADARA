import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { listCommandRegistryEntries } from '../../src/services/capability-registry';
import { createLifecycleGuideReport } from '../../src/services/lifecycle-guide';

const expectedPrimary = ['task.status', 'task.create', 'validation.run', 'task.close'];

describe('primary workflow budget', () => {
  it('freezes the registry-backed lifecycle at four unique primary commands', () => {
    const registryPrimary = listCommandRegistryEntries()
      .filter((entry) => entry.family === 'capsule-lifecycle' && entry.canonical && entry.requiredness === 'primary' && entry.appearsInDefaultHelp)
      .map((entry) => entry.id);
    const guidePrimary = createLifecycleGuideReport().primaryPath.map((step) => step.commandId);

    expect(new Set(registryPrimary)).toEqual(new Set(expectedPrimary));
    expect(guidePrimary).toEqual(expectedPrimary);
  });

  it('documents the six-invocation path and capability freeze', () => {
    const content = fs.readFileSync(path.join(process.cwd(), 'docs', 'archive', 'retired-2026-07-26', 'PRIMARY_WORKFLOW_BUDGET.md'), 'utf8');

    expect(content).toContain('four unique public commands and six CLI invocations');
    expect(content).toContain('The ordinary path budget is `<= 6` invocations after init.');
    expect(content).toContain('## Capability freeze');
    for (const commandId of expectedPrimary) expect(content).toContain(`\`${commandId}\``);
  });

  for (const backend of ['sqlite', 'legacy']) it.skipIf(process.versions.node.split('.')[0] !== '22')(`measures the executed ${backend} lifecycle without hiding authoring or inventing human decisions`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-measurement-owner-test-'));
    try {
      const result = spawnSync(process.execPath, ['scripts/primary-workflow-measurement.mjs', '--project', root, '--backend', backend,
        '--cli', path.join(process.cwd(), 'dist/cli/main.js')], { cwd: process.cwd(), encoding: 'utf8', timeout: 45_000, maxBuffer: 16 * 1024 * 1024 });
      const report = JSON.parse(result.stdout);
      expect(report, JSON.stringify(report.issues)).toMatchObject({ ok: true, finalState: 'closed-valid',
        metrics: { executionCount: 1, manualBookkeepingWrites: backend === 'sqlite' ? 0 : 1, authoredContentWrites: 3,
          recommendationBehavior: { observedHumanDecisions: 0, acceptanceRate: null } } });
      expect(result.status).toBe(0);
      expect(report.metrics.cliCallsToCleanClose).toBe(report.calls.length);
      if (backend === 'sqlite') {
        expect(report.metrics.cliCallsToCleanClose).toBeGreaterThan(report.metrics.primaryInvocations);
        expect(report.calls.find((call: { step: string }) => call.step === 'retry-validation').outcome.ok).toBe(true);
        expect(report.metrics.markdownChurn).toMatchObject({ trackedChangedCount: 0, untrackedMarkdownCreated: [] });
      } else {
        expect(report.metrics.markdownChurn.operationalMarkdownChangedOrCreated).toHaveLength(4);
      }
      expect(report.validationEvidence).toMatch(/^ev:/);
      expect(fs.existsSync(path.join(root, 'tasks'))).toBe(backend === 'legacy');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 50_000);

  it('documents all seven metrics and installed-package completion boundary', () => {
    const content = fs.readFileSync(path.join(process.cwd(), 'docs', 'archive', 'retired-2026-07-26', 'PRIMARY_WORKFLOW_BUDGET.md'), 'utf8');

    for (const phrase of ['installation/available-CLI start to first capsule', 'first correct current-state file', 'manual document edit count', 'stale command/version/current-state references', 'profile dropout stage', 'recommendation accepted/ignored/corrected']) {
      expect(content).toContain(phrase);
    }
    expect(content).toContain('--installation-mode installed-package --installation-duration-ms <ms>');
  });
});
