import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertSchema } from '../../src/core/schema';
import { createInitDoctorReport } from '../../src/init/doctor';
import { createInitPlanningResult, createInitUpgradePlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { createInitUpgradeReport } from '../../src/init/upgrade';
import { resolveProjectStoreAuthority } from '../../src/services/project-store-authority';
import { executeProjectStoreCutover, planProjectStoreCutover } from '../../src/services/project-store-cutover';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-init-sqlite-'));
  roots.push(root);
  return root;
}
function write(root: string, relative: string, text: string): void {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}
function initialize(root: string, adopt = false) {
  const planning = createInitPlanningResult(root, 'minimal');
  const report = applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash, adopt });
  expect(report, JSON.stringify(report.issues)).toMatchObject({ ok: true, mode: 'applied' });
  const authority = resolveProjectStoreAuthority(root);
  if (authority.backend !== 'sqlite') throw new Error('Expected the initialized SQLite authority.');
  return { planning, report, authority };
}

describe('Init SQLite default and retained authority', () => {
  it('publishes the reviewed static bytes, verifies a backup, and keeps doctor and re-init on the same identity', () => {
    const root = fixture();
    const initialized = initialize(root);
    const config = initialized.planning.files.find((file) => file.path === '.hadara/project.json')!.content;
    expect(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8')).toBe(config);
    expect(initialized.authority.identity).toMatchObject({ schemaVersion: 4 });
    const manifest = JSON.parse(fs.readFileSync(path.join(root, '.hadara/backups/initial/manifest.json'), 'utf8'));
    expect(manifest.snapshot).toMatchObject({ commitSequence: 0 });
    expect(createInitDoctorReport(root)).toMatchObject({ ok: true });
    expect(createInitPlanningResult(root, 'minimal').report).toMatchObject({ ok: true, mode: 'no-op' });
    expect(createInitUpgradePlanningResult(root).report).toMatchObject({ ok: true, mode: 'no-op' });
    expect(() => createInitUpgradeReport(root, 'basic', 'execute')).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' }));
    expect(resolveProjectStoreAuthority(root)).toEqual(initialized.authority);
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'docs/TASK_BOARD.md'))).toBe(false);
  });

  it('preserves an existing file-mode project through re-init and managed upgrades', () => {
    const root = fixture();
    const planning = createInitPlanningResult(root, 'minimal', { storage: 'file' });
    expect(applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash })).toMatchObject({ ok: true, mode: 'applied' });
    write(root, 'tasks/T-0001-original/TASK.md', '# Original file capsule\n');
    expect(resolveProjectStoreAuthority(root)).toEqual({ backend: 'legacy-files' });
    expect(createInitPlanningResult(root, 'minimal').report).toMatchObject({ ok: true, mode: 'no-op' });
    fs.rmSync(path.join(root, 'docs/HADARA_WORKFLOW.md'));
    const upgrade = createInitUpgradePlanningResult(root);
    expect(applyInitPlanningResult(root, upgrade, { planHash: upgrade.plan.planHash })).toMatchObject({ ok: true, mode: 'applied' });
    expect(resolveProjectStoreAuthority(root)).toEqual({ backend: 'legacy-files' });
    expect(fs.readFileSync(path.join(root, 'tasks/T-0001-original/TASK.md'), 'utf8')).toBe('# Original file capsule\n');
    expect(fs.existsSync(path.join(root, 'docs/TASK_BOARD.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.hadara/store'))).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8')).storage).toBeUndefined();
  });

  it('keeps an explicitly adopted legacy registry usable without imposing a fresh Init document layout', () => {
    const root = fixture();
    fs.mkdirSync(path.join(root, 'tasks'));
    const registry = JSON.stringify({ schemaVersion: 'hadara.docs.registry.v1', registryVersion: 1, projectProfile: 'basic', documents: [], notes: { preserve: 'legacy metadata' } }, null, 3) + '\n';
    write(root, '.hadara/docs-registry.json', registry);
    const plan = planProjectStoreCutover(root, { projectId: 'legacy-static-adoption' });
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, mode: 'plan' });
    const applied = executeProjectStoreCutover(root, { projectId: 'legacy-static-adoption', planHash: plan.planHash!, knownWritersStopped: true });
    expect(applied, JSON.stringify(applied.issues)).toMatchObject({ ok: true, activationChanged: true });
    expect(fs.readFileSync(path.join(root, '.hadara/docs-registry.json'), 'utf8')).toBe(registry);
    expect(createInitDoctorReport(root)).toMatchObject({ ok: true });
    expect(createInitPlanningResult(root, 'minimal').report).toMatchObject({ ok: true, mode: 'no-op' });
    expect(createInitUpgradePlanningResult(root).report).toMatchObject({ ok: true, mode: 'no-op' });
    for (const absent of ['AGENTS.md', '.hadara/documents.json', '.hadara/context/READ_MAP.md', 'docs/HADARA_WORKFLOW.md', 'docs/TASK_BOARD.md']) {
      expect(fs.existsSync(path.join(root, absent)), absent).toBe(false);
    }
  });

  it.each([false, true])('accepts an unrelated user tasks directory (with code: %s) and leaves later code edits usable', (withCode) => {
    const root = fixture();
    fs.mkdirSync(path.join(root, 'tasks'));
    if (withCode) write(root, 'tasks/build.ts', 'export const build = 1;\n');
    const initialized = initialize(root, true);
    write(root, 'tasks/build.ts', 'export const build = 2;\n');
    write(root, 'tasks/deploy.ts', 'export const deploy = true;\n');
    expect(resolveProjectStoreAuthority(root)).toEqual(initialized.authority);
    expect(createInitDoctorReport(root).ok).toBe(true);
    expect(fs.readFileSync(path.join(root, 'tasks/build.ts'), 'utf8')).toBe('export const build = 2;\n');
  });

  it.each(['tasks/T-0001-existing/TASK.md', 'docs/TASK_BOARD.md'])('requires explicit migration before selecting an empty store over %s', (relative) => {
    const root = fixture();
    write(root, relative, '# Existing authority\n');
    const planning = createInitPlanningResult(root, 'minimal');
    expect(planning.plan.actions).toContainEqual(expect.objectContaining({
      path: relative.startsWith('tasks/') ? 'tasks/T-0001-existing' : relative,
      kind: 'conflict'
    }));
    expect(applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash, adopt: true })).toMatchObject({ ok: false, summary: { applied: 0 } });
    expect(fs.readFileSync(path.join(root, relative), 'utf8')).toBe('# Existing authority\n');
    expect(fs.existsSync(path.join(root, '.hadara/project.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/store'))).toBe(false);
  });

  it('reports a missing store without recreating it from init, upgrade or doctor', () => {
    const root = fixture();
    const initialized = initialize(root);
    fs.rmSync(initialized.authority.dbPath);
    for (const report of [createInitPlanningResult(root, 'minimal').report, createInitUpgradePlanningResult(root).report, createInitDoctorReport(root)]) {
      expect(report.ok).toBe(false);
      expect(report.issues).toContainEqual(expect.objectContaining({ code: 'STORE_MISSING' }));
    }
    expect(fs.existsSync(initialized.authority.dbPath)).toBe(false);
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
  });

  it('refuses a newer declared protocol and keeps the original store and binding', () => {
    const root = fixture();
    const initialized = initialize(root);
    const binding = fs.readFileSync(path.join(root, '.hadara/store/binding.json'));
    const config = JSON.parse(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8'));
    config.storage.minWriterProtocol = 2;
    write(root, '.hadara/project.json', JSON.stringify(config));
    for (const report of [createInitPlanningResult(root, 'minimal').report, createInitUpgradePlanningResult(root).report, createInitDoctorReport(root)]) {
      expect(report.ok).toBe(false);
      expect(report.issues).toContainEqual(expect.objectContaining({ code: 'STORE_VERSION_UNSUPPORTED' }));
    }
    expect(fs.readFileSync(path.join(root, '.hadara/store/binding.json'))).toEqual(binding);
    const store = openOperationalSqliteStore(initialized.authority.dbPath, { expectedProjectId: initialized.authority.projectId, readOnly: true });
    try { expect(store.identity).toEqual(initialized.authority.identity); } finally { store.close(); }
  });

  it('retains and resumes the exact prepared store after publication is interrupted', () => {
    const root = fixture();
    const planning = createInitPlanningResult(root, 'minimal');
    const bindingPath = path.join(root, '.hadara/store/binding.json');
    const originalLink = fs.linkSync.bind(fs);
    let injected = false;
    const spy = vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
      if (!injected && String(to) === bindingPath) {
        injected = true;
        throw new Error('injected prepublication interruption');
      }
      return originalLink(from, to);
    });
    const interrupted = applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash });
    spy.mockRestore();
    expect(injected).toBe(true);
    expect(interrupted, JSON.stringify(interrupted.issues)).toMatchObject({ ok: false, mode: 'error', recovery: { required: true }, summary: { created: 6, applied: 6 } });
    expect(interrupted.issues).toContainEqual(expect.objectContaining({ code: 'INIT_STORE_RECOVERY_REQUIRED' }));
    assertSchema('hadara.init.report.v1', interrupted);
    expect(fs.existsSync(bindingPath)).toBe(false);
    expect(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8')).toBe(planning.files.find((file) => file.path === '.hadara/project.json')!.content);
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_TRANSITION_PENDING' }));
    const transition = JSON.parse(fs.readFileSync(path.join(root, '.hadara/store/transition.json'), 'utf8'));
    expect(transition.phase).toBe('configuration-ready');
    const resumed = applyInitPlanningResult(root, createInitPlanningResult(root, 'minimal'), { planHash: planning.plan.planHash });
    expect(resumed, JSON.stringify(resumed.issues)).toMatchObject({ ok: true, mode: 'applied', recovered: true, recovery: { required: false }, summary: { created: 12, applied: 12 } });
    const authority = resolveProjectStoreAuthority(root);
    expect(authority).toMatchObject({ backend: 'sqlite', identity: transition.identity });
    expect(fs.existsSync(path.join(root, '.hadara/local/journals/init.json'))).toBe(false);
  });

  it('returns and recovers the committed Init result after a post-binding journal failure without losing later work', () => {
    const root = fixture();
    const planning = createInitPlanningResult(root, 'minimal');
    const journalPath = path.join(root, '.hadara/local/journals/init.json');
    const originalRename = fs.renameSync.bind(fs);
    let injected = false;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && String(to) === journalPath && JSON.parse(fs.readFileSync(from, 'utf8')).activation?.status === 'committed') {
        injected = true;
        throw new Error('injected post-binding init journal failure');
      }
      return originalRename(from, to);
    });
    const report = applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash });
    spy.mockRestore();
    expect(injected).toBe(true);
    expect(report, JSON.stringify(report.issues)).toMatchObject({ ok: false, mode: 'applied', recovery: { required: true }, summary: { created: 12, applied: 12 } });
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'INIT_COMMITTED_RECOVERY_REQUIRED' }));
    assertSchema('hadara.init.report.v1', report);
    expect(fs.existsSync(journalPath)).toBe(true);
    const authority = resolveProjectStoreAuthority(root);
    if (authority.backend !== 'sqlite') throw new Error('Binding publication must retain SQLite authority.');
    const store = openOperationalSqliteStore(authority.dbPath, { expectedProjectId: authority.projectId, readOnly: false });
    let taskId: string;
    try {
      taskId = store.mutate({ kind: 'capsule.create', content: { title: 'Later retained work', goalMarkdown: 'Keep this task.', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] } },
        { projectId: authority.projectId, storeId: authority.identity.storeId, storeGeneration: authority.identity.generation, actorId: 'test', workspaceId: authority.workspaceId, operationId: 'post-init-task', requestKey: 'post-init-task' }).receipt.taskId;
    } finally { store.close(); }
    const recovered = applyInitPlanningResult(root, createInitPlanningResult(root, 'minimal'), { planHash: planning.plan.planHash });
    expect(recovered, JSON.stringify(recovered.issues)).toMatchObject({ ok: true, mode: 'applied', recovered: true, recovery: { required: false }, summary: { created: 12, applied: 12 } });
    assertSchema('hadara.init.report.v1', recovered);
    expect(fs.existsSync(journalPath)).toBe(false);
    expect(resolveProjectStoreAuthority(root)).toEqual(authority);
    const retained = openOperationalSqliteStore(authority.dbPath, { expectedProjectId: authority.projectId, readOnly: true });
    try { expect(retained.readSnapshot({ kind: 'task', taskId }).snapshot?.content.title).toBe('Later retained work'); }
    finally { retained.close(); }
  });
});
