import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handlePackageCommand } from '../../tools/dev-surface-handlers';
import { resolveHadaraPaths } from '../../src/core/paths';
import { validateSchema } from '../../src/core/schema';
import { createTaskCapsule } from '../../src/task/task-capsule';
import {
  createPackageRecycleDryRunReport,
  createPackageRecycleExecuteReport,
  PackageRecycleCommandRunner
} from '../../tools/dev-surface/package-recycle';
import {
  deriveTerminalLifecycleAssertions,
  runTerminalLifecycleAcceptance,
  terminalLifecycleAssertionIssues
} from '../../tools/dev-surface/terminal-lifecycle-acceptance';
import { preparePackageCommand } from '../../tools/dev-surface/package-command';

const roots: string[] = [];

function tempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-package-recycle-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'tasks', 'T-0413-installed-package-recycle-script-ux'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tasks', 'T-0413-installed-package-recycle-script-ux', 'TASK.md'), '# T-0413\n', 'utf8');
  return root;
}

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('installed package recycle', () => {
  it('creates a schema-valid dry-run plan without registry or install execution', () => {
    const root = tempProject();
    const report = createPackageRecycleDryRunReport({
      paths: resolveHadaraPaths({ projectRoot: root }),
      packageSpecifier: 'hadara@latest',
      expectedVersion: '0.3.3',
      taskId: 'T-0413',
      attachEvidence: true
    });

    expect(report).toMatchObject({
      schemaVersion: 'hadara.packageRecycle.v1',
      command: 'package.recycle',
      ok: true,
      taskId: 'T-0413',
      mode: 'dry-run',
      readOnly: true,
      package: {
        specifier: 'hadara@latest',
        name: 'hadara',
        expectedVersion: '0.3.3',
        observedVersion: null,
        latestVersion: null
      },
      execution: {
        npmViewExecuted: false,
        npmDistTagExecuted: false,
        packageInstallExecuted: false,
        installedVersionExecuted: false,
        commandSurfaceExecuted: false,
        lifecycleHelpExecuted: false,
        initExecuted: false,
        taskStatusExecuted: false,
        contextSmokeExecuted: false,
        releaseMutationExecuted: false,
        publishExecuted: false
      },
      privacy: {
        rawLogsIncluded: false,
        rawPackageContentsIncluded: false,
        privatePathsIncluded: false,
        environmentSecretsIncluded: false,
        privateStorePathsIncluded: false
      }
    });
    expect(report.steps.map((step) => step.id)).toEqual([
      'plan-workspace',
      'registry-identity',
      'npm-view-version',
      'npm-dist-tags',
      'registry-artifact',
      'install-package',
      'installed-content',
      'installed-version',
      'command-surface',
      'help-lifecycle',
      'init-project',
      'task-create',
      'task-status',
      'status-ingress',
      'task-close',
      'context-slice',
      'cleanup'
    ]);
    expect(report.rootRoles).toMatchObject({
      sourceRoot: { role: 'sourceRoot', fromOption: '--project' },
      evidenceRoot: { role: 'evidenceRoot', fromOption: '--project' },
      smokeProjectRoot: { role: 'smokeProjectRoot', fromOption: 'default-disposable' }
    });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PACKAGE_RECYCLE_PROJECT_ALIAS_ROOTS' }));
    expect(report.steps.map((step) => step.id)).not.toContain('context-graph');
    expect(report.steps.every((step) => step.status === 'planned')).toBe(true);
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
  });

  it('executes the registry consumer path with a fake runner and keeps output reduced', () => {
    const root = tempProject();
    const calls: string[] = [];
    process.env.HADARA_PROJECT_ROOT = root;
    const projectRoots: Array<string | undefined> = [];
    const runner: PackageRecycleCommandRunner = (command, args, options) => {
      calls.push([command, ...args].join(' '));
      if (command !== 'npm') projectRoots.push(options.env?.HADARA_PROJECT_ROOT);
      const joined = args.join(' ');
      const artifact = registryFixtureCommand(args, '0.3.3');
      if (artifact) return artifact;
      if (args[0] === 'dist-tag') return passed('latest: 0.3.3\nnext: 0.3.3-rc.0\n');
      if (joined === 'version --json') return passed(installedVersionJson(command, '0.3.3'));
      if (joined === 'commands --json') return passed(commandsJson(['task.status', 'task.close']));
      if (joined === 'help lifecycle --json') return passed(JSON.stringify({ ok: true, schemaVersion: 'hadara.lifecycleGuide.v1' }));
      if (joined === 'init --json') return passed(JSON.stringify({ ok: true, planHash: 'init-plan-hash' }));
      if (joined === 'init --execute --plan-hash init-plan-hash --json') return passed(JSON.stringify({ ok: true, mode: 'applied' }));
      if (joined === 'task create Installed package recycle smoke --json') return passed(JSON.stringify({ ok: true, task: { id: 'T-0001' } }));
      if (joined === 'task status --task T-0001 --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'task status --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'task close --task T-0001 --dry-run --json') return { status: 6, stdout: JSON.stringify({ schemaVersion: 'hadara.task.close.summary.v1', mode: 'dry-run', ok: false }), stderr: '', elapsedMs: 1 };
      if (joined === 'context slice --path docs/HADARA_WORKFLOW.md --from 1 --to 20 --json') return passed(JSON.stringify({ ok: true }));
      return failed();
    };

    const report = createPackageRecycleExecuteReport({
      paths: resolveHadaraPaths({ projectRoot: root }),
      packageSpecifier: 'hadara@latest',
      expectedVersion: '0.3.3',
      runner
    });
    const encoded = JSON.stringify(report);

    expect(report.ok).toBe(true);
    expect(report.mode).toBe('execute');
    expect(report.package).toMatchObject({
      observedVersion: '0.3.3',
      latestVersion: '0.3.3',
      distTags: {
        latest: '0.3.3',
        next: '0.3.3-rc.0'
      }
    });
    expect(report.execution).toMatchObject({
      npmViewExecuted: true,
      npmDistTagExecuted: true,
      packageInstallExecuted: true,
      installedVersionExecuted: true,
      commandSurfaceExecuted: true,
      lifecycleHelpExecuted: true,
      initExecuted: true,
      taskStatusExecuted: true,
      contextSmokeExecuted: true,
      releaseMutationExecuted: false,
      publishExecuted: false
    });
    expect(report.timeoutPolicy).toMatchObject({
      scope: 'per-step',
      defaultTimeoutSeconds: 300,
      effectiveTimeoutSeconds: 300,
      timeoutStepIds: []
    });
    expect(calls).toContain('npm view hadara@latest version dist --json --registry https://registry.npmjs.org/');
    expect(report.package).toMatchObject({ registryUrl: 'https://registry.npmjs.org/', installedContentVerified: true, installedFileCount: 2 });
    expect(calls.some((call) => call.includes('init --execute --plan-hash init-plan-hash --json'))).toBe(true);
    expect(calls.some((call) => call.includes('commands --json'))).toBe(true);
    expect(calls.some((call) => call.includes('context graph --json'))).toBe(false);
    expect(calls.some((call) => call.includes('task close --task T-0001 --dry-run --json'))).toBe(true);
    expect(calls.some((call) => call.includes('task lifecycle'))).toBe(false);
    expect(projectRoots.every((value) => value === undefined)).toBe(true);
    expect(encoded).not.toContain(root);
    expect(encoded).not.toContain('node_modules');
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
  });

  it('includes context graph only when explicitly requested', () => {
    const root = tempProject();
    const dryRun = createPackageRecycleDryRunReport({
      paths: resolveHadaraPaths({ projectRoot: root }),
      includeGraph: true
    });
    expect(dryRun.steps.map((step) => step.id)).toContain('context-graph');

    const calls: string[] = [];
    const runner: PackageRecycleCommandRunner = (command, args) => {
      calls.push([command, ...args].join(' '));
      const joined = args.join(' ');
      const artifact = registryFixtureCommand(args, '0.3.3');
      if (artifact) return artifact;
      if (args[0] === 'dist-tag') return passed('latest: 0.3.3\nnext: 0.3.3-rc.0\n');
      if (joined === 'version --json') return passed(installedVersionJson(command, '0.3.3'));
      if (joined === 'commands --json') return passed(commandsJson(['task.status']));
      if (joined === 'help lifecycle --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'init --json') return passed(JSON.stringify({ ok: true, planHash: 'init-plan-hash' }));
      if (joined === 'init --execute --plan-hash init-plan-hash --json') return passed(JSON.stringify({ ok: true, mode: 'applied' }));
      if (joined === 'task create Installed package recycle smoke --json') return passed(JSON.stringify({ ok: true, task: { id: 'T-0001' } }));
      if (joined === 'task status --task T-0001 --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'task status --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'task close --task T-0001 --dry-run --json') return { status: 6, stdout: JSON.stringify({ schemaVersion: 'hadara.task.close.v3', mode: 'dry-run', ok: false }), stderr: '', elapsedMs: 1 };
      if (joined === 'context graph --json') return passed(JSON.stringify({ ok: true }));
      if (joined === 'context slice --path docs/HADARA_WORKFLOW.md --from 1 --to 20 --json') return passed(JSON.stringify({ ok: true }));
      return failed();
    };

    const report = createPackageRecycleExecuteReport({
      paths: resolveHadaraPaths({ projectRoot: root }),
      expectedVersion: '0.3.3',
      includeGraph: true,
      runner
    });

    expect(report.ok).toBe(true);
    expect(calls.some((call) => call.includes('context graph --json'))).toBe(true);
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
  });

  it('fails clearly when the observed registry version differs from the expected version', () => {
    const root = tempProject();
    const runner: PackageRecycleCommandRunner = (_command, args) => {
      const artifact = registryFixtureCommand(args, '0.3.2');
      if (artifact) return artifact;
      if (args[0] === 'dist-tag') return passed('latest: 0.3.2\n');
      return passed('');
    };

    const report = createPackageRecycleExecuteReport({
      paths: resolveHadaraPaths({ projectRoot: root }),
      expectedVersion: '0.3.3',
      runner
    });

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(
      expect.objectContaining({
        code: 'PACKAGE_RECYCLE_VERSION_MISMATCH',
        stepId: 'npm-view-version'
      })
    );
    expect(report.steps).toContainEqual(
      expect.objectContaining({
        id: 'install-package',
        status: 'skipped'
      })
    );
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
  });

  it('prints JSON through the package recycle CLI handler', () => {
    const root = tempProject();
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const handled = handlePackageCommand({
      args: ['package', 'recycle', '--package', 'hadara@latest', '--expected-version', '0.3.3', '--json'],
      paths: resolveHadaraPaths({ projectRoot: root }),
      jsonOutput: true
    });

    expect(handled).toBe(true);
    const report = JSON.parse(spy.mock.calls[0]?.[0] ?? '{}');
    expect(report).toMatchObject({
      schemaVersion: 'hadara.packageRecycle.v1',
      command: 'package.recycle',
      mode: 'dry-run',
      readOnly: true
    });
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
  });

  it('proves stale-plan fencing separately from fresh-plan execute idempotency', () => {
    const root = tempProject();
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'TASK_BOARD.md'), '# TASK_BOARD\n\n| ID | Title | Status | Capsule | Notes |\n|---|---|---|---|---|\n', 'utf8');
    const task = createTaskCapsule(root, 'Installed package recycle smoke');
    let initialExecuteCount = 0;
    const runner: PackageRecycleCommandRunner = (_command, args) => {
      const joined = args.join(' ');
      if (_command === 'git') return passed('');
      if (joined.startsWith('validation run ')) { fs.writeFileSync(path.join(root, '.hadara/local/terminal-validation-executions'), 'x'); return passed(JSON.stringify({ ok: true, evidence: { id: `ev:${task.id}:aaaaaaaaaaaaaaaaaaaaaaaa` } })); }
      if (joined === `task close --task ${task.id} --dry-run --json --detail full`) {
        const postClose = initialExecuteCount > 0;
        return passed(closeJson({ mode: 'dry-run', planHash: postClose ? 'sha256:fresh' : 'sha256:initial', closeProofAppended: false, writesExecuted: 0, idempotentNoop: postClose }));
      }
      if (joined === `task close --task ${task.id} --execute --plan-hash sha256:initial --json --detail full`) {
        initialExecuteCount += 1;
        if (initialExecuteCount === 1) return passed(closeJson({ mode: 'execute', planHash: 'sha256:initial', closeProofAppended: true, writesExecuted: 2, idempotentNoop: false }));
        return { status: 6, stdout: JSON.stringify({ ok: false, mode: 'execute-refused', closeState: 'blocked', terminal: false, planHash: 'sha256:initial', writes: { executed: 0, closeProofAppended: false }, issues: [{ code: 'TASK_CLOSE_PLAN_PLAN_HASH_MISMATCH' }] }), stderr: '', elapsedMs: 1 };
      }
      if (joined === `task close --task ${task.id} --execute --plan-hash sha256:fresh --json --detail full`) {
        return passed(closeJson({ mode: 'execute', planHash: 'sha256:fresh', closeProofAppended: false, writesExecuted: 0, idempotentNoop: true }));
      }
      if (joined === `task status --task ${task.id} --detail full --json`) return passed(JSON.stringify({ ok: true, phase: 'closed-valid', readiness: { closeProofValid: true } }));
      if (joined === 'task status --detail full --json') return passed(JSON.stringify({ ok: true, phase: 'idle', recommendations: [] }));
      return failed();
    };

    const report = runTerminalLifecycleAcceptance({
      runner,
      installedBin: 'hadara',
      installPrefix: path.join(root, 'prefix'),
      disposableProject: root,
      taskId: task.id,
      taskCapsule: path.relative(root, task.dir),
      packageVersion: '0.5.0-rc.6',
      timeoutMs: 1000,
      env: process.env
    });

    expect(report.ok).toBe(true);
    expect(fs.readFileSync(path.join(task.dir, 'TASK.md'), 'utf8')).not.toContain('| Not Run |');
    expect(report.assertions).toEqual({
      initialClose: true,
      stalePlanFencing: true,
      freshPlanIdempotency: true,
      finalAudit: true,
      freshRouting: true,
      executedValidation: true
    });
    expect(report.stalePlanProbe).toMatchObject({ expectedRefusal: true, ok: false, writesExecuted: 0 });
    expect(report.freshTerminalExecute).toMatchObject({ ok: true, writesExecuted: 0, closeProofAppended: false, idempotentNoop: true });
    expect(validateSchema('hadara.publicLifecycleAcceptance.v1', report).ok).toBe(true);

    const failedAssertions = deriveTerminalLifecycleAssertions({
      ...report,
      freshTerminalExecute: { ...report.freshTerminalExecute, ok: false }
    });
    expect(failedAssertions.freshPlanIdempotency).toBe(false);
    expect(terminalLifecycleAssertionIssues(failedAssertions)).toEqual([
      expect.objectContaining({ severity: 'error', code: 'PUBLIC_LIFECYCLE_FRESH_PLAN_IDEMPOTENCY_FAILED' })
    ]);
  });

  it('binds retained bytes without registry reads and accepts the native create and close envelopes', () => {
    const root = tempProject();
    const tarball = path.join(root, 'candidate.tgz');
    const fixture = packageFixture('0.6.0-alpha.1');
    fs.writeFileSync(tarball, fixture.bytes);
    const calls: string[][] = [];
    const runner: PackageRecycleCommandRunner = (command, args) => {
      calls.push(args);
      if (args[0] === 'install') {
        expect(fs.readFileSync(args.at(-1)!)).toEqual(fixture.bytes);
        expect(args.at(-1)).not.toBe(tarball);
        installFixture(args, fixture.files);
        return passed('');
      }
      if (args[0] === 'version') return passed(installedVersionJson(command, '0.6.0-alpha.1'));
      if (args[0] === 'commands') return passed(commandsJson(['task.status', 'task.close']));
      if (args[0] === 'task' && args[1] === 'create') return passed(JSON.stringify({ schemaVersion: 'hadara.project.workflow.v1', authority: 'project', ok: true, operation: { receipt: { taskId: 'task:native', alias: 'T-0001' } } }));
      if (args[0] === 'task' && args[1] === 'close') return { ...passed(JSON.stringify({ schemaVersion: 'hadara.project.workflow.v1', ok: false, close: { mode: 'dry-run', closeState: 'blocked' } })), status: 6 };
      return passed(JSON.stringify({ ok: true }));
    };
    const report = createPackageRecycleExecuteReport({ paths: resolveHadaraPaths({ projectRoot: root }), packageSpecifier: tarball, expectedVersion: '0.6.0-alpha.1', runner });
    expect(report.ok).toBe(true);
    expect(report.package).toMatchObject({ source: 'tarball', specifier: '<retained-tarball>', installedOriginVerified: true,
      tarballSha256: `sha256:${crypto.createHash('sha256').update(fixture.bytes).digest('hex')}`, observedVersion: '0.6.0-alpha.1' });
    expect(calls.some(args => args[0] === 'view' || args[0] === 'dist-tag')).toBe(false);
    expect(calls).toContainEqual(['task', 'status', '--task', 'T-0001', '--json']);
    expect(JSON.stringify(report)).not.toContain(root);
    expect(validateSchema('hadara.packageRecycle.v1', report).ok).toBe(true);
    const noVersion = createPackageRecycleDryRunReport({ paths: resolveHadaraPaths({ projectRoot: root }), packageSpecifier: tarball });
    expect(noVersion.issues).toContainEqual(expect.objectContaining({ code: 'PACKAGE_RECYCLE_TARBALL_VERSION_REQUIRED' }));
    fs.writeFileSync(tarball, '');
    const noCommands = vi.fn<PackageRecycleCommandRunner>();
    const empty = createPackageRecycleExecuteReport({ paths: resolveHadaraPaths({ projectRoot: root }), packageSpecifier: tarball, expectedVersion: '0.6.0-alpha.1', runner: noCommands });
    expect(empty.issues).toContainEqual(expect.objectContaining({ code: 'PACKAGE_RECYCLE_TARBALL_UNREADABLE' }));
    expect(noCommands).not.toHaveBeenCalled();
  });

  it.each(['registry-bytes', 'installed-bytes', 'outside-entrypoint'])('rejects changed package identity before consumer work (%s)', failure => {
    const root = tempProject();
    const calls: string[][] = [];
    const runner: PackageRecycleCommandRunner = (command, args) => {
      calls.push(args);
      const result = registryFixtureCommand(args, '0.3.3');
      if (args[0] === 'pack' && failure === 'registry-bytes') fs.appendFileSync(path.join(args[args.indexOf('--pack-destination') + 1], 'hadara-0.3.3.tgz'), 'changed');
      if (args[0] === 'install' && failure === 'installed-bytes') installFixture(args, { 'dist/cli/main.js': 'changed installed code' });
      if (result) return result;
      if (args[0] === 'dist-tag') return passed('latest: 0.3.3\n');
      if (args[0] === 'version') return passed(JSON.stringify({ ok: true, packageVersion: '0.3.3', cliEntry: path.join(root, 'unrelated/dist/cli/main.js') }));
      return failed();
    };
    const report = createPackageRecycleExecuteReport({ paths: resolveHadaraPaths({ projectRoot: root }), expectedVersion: '0.3.3', runner });
    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: failure === 'registry-bytes' ? 'PACKAGE_RECYCLE_REGISTRY_ARTIFACT_MISMATCH'
      : failure === 'installed-bytes' ? 'PACKAGE_RECYCLE_INSTALLED_CONTENT_MISMATCH' : 'PACKAGE_RECYCLE_INSTALLED_ORIGIN_MISMATCH' }));
    expect(calls.some(args => args[0] === 'init')).toBe(false);
  });

  it.each([false, true])('checks native retry receipts structurally and detects duplicated terminal proofs (duplicate=%s)', duplicateProof => {
    const root = tempProject();
    fs.rmSync(path.join(root, 'tasks'), { recursive: true });
    let closed = false;
    let terminalClosed = false;
    let validationCalls = 0;
    const json = (value: unknown) => passed(JSON.stringify(value));
    const receipt = { revision: 5, proofId: 'proof:one', taskId: 'task:one' };
    const validationReceipt = { evidenceId: 'ev:one', revision: 2 };
    const nativeClose = (planHash: string, state: string, writes = false, extra = {}) => ({ schemaVersion: 'hadara.project.workflow.v1', ok: true,
      domainWrites: writes, close: { planHash, closeState: state }, ...(writes ? { operation: { receipt } } : {}), ...extra });
    const runner: PackageRecycleCommandRunner = (command, args) => {
      if (command === 'git') return passed('');
      const action = args[1];
      if (action === 'update' || action === 'handoff') return json({ ok: true });
      if (args[0] === 'validation') {
        validationCalls += 1;
        if (validationCalls === 1) fs.writeFileSync(path.join(root, '.hadara/local/terminal-validation-executions'), 'x');
        return json({ ok: true, operation: { validation: { evidenceId: 'ev:one', commandExecuted: validationCalls === 1 },
          resultReceipt: validationCalls === 1 ? validationReceipt : { revision: 2, evidenceId: 'ev:one' } } });
      }
      if (action === 'close') {
        if (args.includes('--dry-run')) return json(nativeClose(closed ? 'sha256:fresh' : 'sha256:initial', closed ? 'closed-valid' : 'ready'));
        if (args.includes('--request-key')) {
          if (!closed) { closed = true; return json(nativeClose('sha256:initial', 'closed-valid', true)); }
          return json({ ok: true, domainWrites: false, operation: { replayed: true, receipt: { taskId: 'task:one', proofId: 'proof:one', revision: 5 } } });
        }
        if (args.includes('sha256:initial')) return { ...json(nativeClose('sha256:fresh', 'closed-valid', false, { ok: false, issues: [{ code: 'CLOSE_PLAN_STALE' }] })), status: 6 };
        terminalClosed = true;
        return json(nativeClose('sha256:fresh', 'closed-valid', true));
      }
      if (action === 'status') {
        expect(args).toContain('--detail');
        const proofId = terminalClosed && duplicateProof ? 'proof:duplicate' : 'proof:one';
        if (args.includes('--task')) return json({ ok: true, phase: 'closed-valid', readModel: { snapshot: { contentRevision: { revision: 5 }, proof: { id: proofId }, proofApplicability: 'current' }, inspection: { counts: { proofs: terminalClosed && duplicateProof ? 2 : 1 } } } });
        return json({ ok: true, phase: 'select-task', readModel: { inspection: { truncated: false, tasks: [{ identity: { alias: 'T-0001' }, lifecycle: { recordedStatus: 'Done' }, proofId }] } } });
      }
      return failed();
    };
    const report = runTerminalLifecycleAcceptance({ runner, installedBin: 'hadara', installPrefix: path.join(root, 'prefix'), disposableProject: root,
      taskId: 'T-0001', storageBackend: 'sqlite', packageVersion: '0.6.0-alpha.1', timeoutMs: 1000, env: process.env });
    expect(report.ok).toBe(!duplicateProof);
    expect(report.validation).toMatchObject({ executions: 1, retryReceiptMatches: true, retryCommandExecuted: false });
    expect(report.native).toMatchObject({ namedCloseRetryMatches: true, namedCloseRetryWrites: false, noCapsuleFiles: true });
    expect(report.assertions.freshPlanIdempotency).toBe(!duplicateProof);
    expect(report.freshTerminalExecute).toMatchObject({ writesExecuted: 1, writeUnit: 'domain-transaction', closeProofAppended: false, idempotentNoop: false });
    expect(validateSchema('hadara.publicLifecycleAcceptance.v1', report).ok).toBe(true);
  });
});

describe('installed candidate qualification report', () => {
  it('rejects a tampered non-entrypoint file before executing the installed CLI', () => {
    const root = tempProject();
    const marker = path.join(root, 'unexpected-cli-execution');
    const fixture = installedQualificationFixture(root, {
      'dist/cli/main.js': `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\n`,
      'dist/services/unexercised.js': 'module.exports = 1;\n'
    });
    fs.writeFileSync(path.join(fixture.packageRoot, 'dist/services/unexercised.js'), 'module.exports = 2;\n');

    const { result, report } = runInstalledQualification(fixture);

    expect(result.status).toBe(1);
    expect(report).toMatchObject({ ok: false, installedOriginVerified: false, installedContentVerified: false,
      cliInvocations: 0, completedStages: ['manifest', 'artifact'], scenarios: [],
      issues: [{ code: 'S7_INSTALLED_QUALIFICATION_FAILED', stage: 'installed-content' }] });
    expect(fs.existsSync(marker)).toBe(false);
    expect(JSON.parse(result.stdout)).toEqual(report);
  });

  it.each(['manifest', 'artifact', 'installed-identity'])('retains a bounded report when %s verification fails early', stage => {
    const root = tempProject();
    const fixture = installedQualificationFixture(root);
    if (stage === 'manifest') fs.writeFileSync(path.join(fixture.artifact, 'candidate-manifest.json'), '{not-json');
    if (stage === 'artifact') fs.appendFileSync(path.join(fixture.artifact, 'candidate.tgz'), 'changed');
    // The intact synthetic CLI exits successfully without a version response.
    // This exercises failure after bytes verify but before any scenario starts.
    const { result, report } = runInstalledQualification(fixture);

    expect(result.status).toBe(1);
    expect(report).toMatchObject({ schemaVersion: 'hadara.s7.installed-qualification.v1', ok: false,
      installedOriginVerified: false, installedContentVerified: stage === 'installed-identity', scenarios: [],
      issues: [{ code: 'S7_INSTALLED_QUALIFICATION_FAILED', stage }] });
    expect(report.cliInvocations).toBe(stage === 'installed-identity' ? 1 : 0);
    expect(JSON.parse(result.stdout)).toEqual(report);
    expect(JSON.stringify(report)).not.toContain(root);
    expect(result.stderr).not.toContain(root);
  });
});

describe('package helper command preparation', () => {
  const node = 'C:\\Program Files\\nodejs\\node.exe';

  it('keeps POSIX and Windows native executables as literal argument arrays', () => {
    const args = ['task', 'create', 'literal & %PATH% $(value)'];
    expect(preparePackageCommand('/prefix/bin/hadara', args, { platform: 'linux' })).toEqual({ command: '/prefix/bin/hadara', args });
    expect(preparePackageCommand('git.exe', args, { platform: 'win32' })).toEqual({ command: 'git.exe', args });
  });

  it('selects the PATH npm shim JavaScript entry without a command interpreter', () => {
    const npm = 'C:\\tools with spaces\\npm.cmd';
    const entry = 'C:\\tools with spaces\\node_modules\\npm\\bin\\npm-cli.js';
    const args = ['install', 'C:\\artifact & literal %NAME%\\candidate.tgz'];
    const files = new Set([npm, entry]);
    expect(preparePackageCommand('npm.cmd', args, { platform: 'win32', nodeExecutable: node, env: { Path: 'C:\\missing;C:\\tools with spaces' }, isFile: file => files.has(file) }))
      .toEqual({ command: node, args: [entry, ...args] });
  });

  it('runs only the selected installed HADARA entrypoint and preserves metacharacters', () => {
    const command = 'C:\\prefix & spaced\\hadara.cmd';
    const entry = 'C:\\prefix & spaced\\node_modules\\hadara\\dist\\cli\\main.js';
    const args = ['task', 'create', 'literal "quotes" & %PATH%'];
    expect(preparePackageCommand(command, args, { platform: 'win32', nodeExecutable: node, isFile: file => file === entry }))
      .toEqual({ command: node, args: [entry, ...args] });
    expect(() => preparePackageCommand('hadara.cmd', args, { platform: 'win32', nodeExecutable: node, isFile: () => true })).toThrow('absolute isolated prefix');
  });

  it('refuses a broken selected shim instead of selecting another npm or enabling a shell', () => {
    const files = new Set(['C:\\first\\npm.cmd', 'C:\\second\\npm.cmd', 'C:\\second\\node_modules\\npm\\bin\\npm-cli.js']);
    expect(() => preparePackageCommand('npm.cmd', ['--version'], { platform: 'win32', nodeExecutable: node, env: { PATH: 'C:\\first;C:\\second' }, isFile: file => files.has(file) }))
      .toThrow('no corresponding JavaScript entrypoint');
  });

  it('supports a known npm CLI path when no batch shim is present', () => {
    const entry = 'C:\\npm install\\node_modules\\npm\\bin\\npm-cli.js';
    expect(preparePackageCommand('npm.cmd', ['pack'], { platform: 'win32', nodeExecutable: node, env: { npm_execpath: entry }, isFile: file => file === entry }))
      .toEqual({ command: node, args: [entry, 'pack'] });
  });
});

function passed(stdout: string) {
  return {
    status: 0,
    stdout,
    stderr: '',
    elapsedMs: 1
  };
}

function failed() {
  return {
    status: 1,
    stdout: '',
    stderr: 'failed',
    elapsedMs: 1
  };
}

function commandsJson(ids: string[]) {
  return JSON.stringify({
    ok: true,
    commands: ids.map((id) => ({
      id,
      command: `hadara ${id.replace('.', ' ')} [--json]`
    }))
  });
}

function closeJson(input: { mode: string; planHash: string; writesExecuted: number; closeProofAppended: boolean; idempotentNoop: boolean }) {
  return JSON.stringify({
    schemaVersion: 'hadara.task.close.summary.v1',
    ok: true,
    mode: input.mode,
    closeState: 'closed-valid',
    terminal: true,
    planHash: input.planHash,
    writes: { executed: input.writesExecuted, closeProofAppended: input.closeProofAppended },
    writeSummary: { executedWrites: input.writesExecuted, closeProofAppended: input.closeProofAppended, idempotentNoop: input.idempotentNoop },
    issues: []
  });
}

function installedVersionJson(command: string, version: string) {
  const prefix = process.platform === 'win32' ? path.dirname(command) : path.dirname(path.dirname(command));
  return JSON.stringify({ ok: true, packageVersion: version, cliEntry: path.join(prefix, 'lib/node_modules/hadara/dist/cli/main.js') });
}

function packageFixture(version: string, extraFiles: Record<string, string> = {}) {
  const files: Record<string, string> = { 'package.json': JSON.stringify({ name: 'hadara', version }), 'dist/cli/main.js': '// installed fixture\n', ...extraFiles };
  const blocks: Buffer[] = [];
  for (const [name, value] of Object.entries(files)) {
    const data = Buffer.from(value);
    const header = Buffer.alloc(512);
    header.write(`package/${name}`);
    header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    header.fill(32, 148, 156);
    header[156] = 48;
    header.write('ustar\0', 257);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  return { files, bytes: gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)])) };
}

function installedQualificationFixture(root: string, extraFiles: Record<string, string> = {}) {
  const artifact = path.join(root, 'artifact');
  const prefix = path.join(root, 'installed');
  const packageRoot = path.join(prefix, 'node_modules/hadara');
  const output = path.join(root, 'results');
  const fixture = packageFixture('0.6.0-alpha.1', extraFiles);
  fs.mkdirSync(artifact, { recursive: true });
  fs.writeFileSync(path.join(artifact, 'candidate.tgz'), fixture.bytes);
  const digest = (value: string | Buffer) => `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
  fs.writeFileSync(path.join(artifact, 'candidate-manifest.json'), JSON.stringify({
    schemaVersion: 'hadara.s7.installed-candidate.v1', packageName: 'hadara', packageVersion: '0.6.0-alpha.1',
    artifact: { name: 'candidate.tgz', sha256: digest(fixture.bytes), byteLength: fixture.bytes.length },
    cliSha256: digest(fixture.files['dist/cli/main.js'])
  }));
  for (const [name, content] of Object.entries(fixture.files)) {
    fs.mkdirSync(path.dirname(path.join(packageRoot, name)), { recursive: true });
    fs.writeFileSync(path.join(packageRoot, name), content);
  }
  return { artifact, prefix, packageRoot, output };
}

function runInstalledQualification(fixture: ReturnType<typeof installedQualificationFixture>) {
  const result = spawnSync(process.execPath, [path.resolve('scripts/verify-s7-installed.mjs'), 'verify', fixture.artifact, fixture.prefix, fixture.output],
    { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
  const report = JSON.parse(fs.readFileSync(path.join(fixture.output, 'qualification.json'), 'utf8'));
  return { result, report };
}

function installFixture(args: string[], files: Record<string, string>) {
  const prefix = args[args.indexOf('--prefix') + 1];
  const installed = path.join(prefix, process.platform === 'win32' ? 'node_modules/hadara' : 'lib/node_modules/hadara');
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(installed, name)), { recursive: true });
    fs.writeFileSync(path.join(installed, name), content);
  }
}

function registryFixtureCommand(args: string[], version: string) {
  const fixture = packageFixture(version);
  if (args[0] === 'config') return passed('https://registry.npmjs.org/\n');
  if (args[0] === 'view') return passed(JSON.stringify({ version, dist: {
    tarball: `https://registry.npmjs.org/hadara/-/hadara-${version}.tgz`,
    integrity: `sha512-${crypto.createHash('sha512').update(fixture.bytes).digest('base64')}`,
    shasum: crypto.createHash('sha1').update(fixture.bytes).digest('hex')
  } }));
  if (args[0] === 'pack') {
    const filename = `hadara-${version}.tgz`;
    fs.writeFileSync(path.join(args[args.indexOf('--pack-destination') + 1], filename), fixture.bytes);
    return passed(JSON.stringify([{ name: 'hadara', version, filename }]));
  }
  if (args[0] === 'install') { installFixture(args, fixture.files); return passed(''); }
  return undefined;
}
