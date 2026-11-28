import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { assertLegacyProjectAuthority, resolveProjectStoreAuthority } from '../../src/services/project-store-authority';
import * as authorityOwner from '../../src/services/project-store-authority';
import { executeProjectStoreCutover, planProjectStoreCutover, recoverProjectStore, rollbackProjectStore } from '../../src/services/project-store-cutover';
import { canonicalOperationalJson } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { inspectOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-authority-boundary-'));
  roots.push(root);
  return root;
}
function write(root: string, relative: string, content: string): void {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}
function initialize(root: string, adopt = false) {
  const planning = createInitPlanningResult(root, 'minimal');
  const report = applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash, adopt });
  expect(report, JSON.stringify(report.issues)).toMatchObject({ ok: true, mode: 'applied' });
  const authority = resolveProjectStoreAuthority(root);
  if (authority.backend !== 'sqlite') throw new Error('Expected an active project store.');
  return authority;
}
function legacyFixture(): string {
  const root = fixture();
  fs.mkdirSync(path.join(root, 'tasks'));
  write(root, '.hadara/docs-registry.json', JSON.stringify({ schemaVersion: 'hadara.docs.registry.v1', registryVersion: 1, projectProfile: 'basic', documents: [] }));
  return root;
}

describe('project store authority boundaries', () => {
  it('preserves the capsule-only shadow scope across explicit backup recovery', () => {
    const root = fixture();
    write(root, 'tasks/build.ts', 'export const version = 1;\n');
    const original = initialize(root, true);
    const plan = recoverProjectStore(root, { backup: '.hadara/backups/initial' });
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, mode: 'plan' });
    const restored = recoverProjectStore(root, { backup: '.hadara/backups/initial', execute: true, planHash: plan.planHash, knownWritersStopped: true });
    expect(restored, JSON.stringify(restored.issues)).toMatchObject({ ok: true, authority: 'project', activationChanged: true });
    expect(restored.store?.storeId).toBe(original.identity.storeId);
    expect(restored.store?.generation).not.toBe(original.identity.generation);
    write(root, 'tasks/build.ts', 'export const version = 2;\n');
    expect(resolveProjectStoreAuthority(root)).toMatchObject({ backend: 'sqlite', identity: restored.store });
    const binding = JSON.parse(fs.readFileSync(path.join(root, '.hadara/store/binding.json'), 'utf8'));
    expect(binding.shadow.scope).toBe('capsule-paths');
  });

  it('refuses recovery over changed retained capsule paths instead of accepting a new shadow baseline', () => {
    const root = fixture();
    initialize(root);
    write(root, 'tasks/T-0001-shadow/TASK.md', '# Written by an old writer\n');
    const report = recoverProjectStore(root, { backup: '.hadara/backups/initial' });
    expect(report).toMatchObject({ ok: false, activationChanged: false, issues: [expect.objectContaining({ code: 'LEGACY_SHADOW_WRITE_DETECTED' })] });
    expect(fs.readFileSync(path.join(root, 'tasks/T-0001-shadow/TASK.md'), 'utf8')).toBe('# Written by an old writer\n');
  });

  it('rejects a selected registry symlink before treating its target as authority', () => {
    const root = fixture();
    initialize(root);
    const other = fixture();
    const registry = fs.readFileSync(path.join(root, '.hadara/documents.json'), 'utf8');
    write(other, 'documents.json', registry);
    fs.rmSync(path.join(root, '.hadara/documents.json'));
    fs.symlinkSync(path.join(other, 'documents.json'), path.join(root, '.hadara/documents.json'));
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_PROJECT_CONFIG_INVALID' }));
    expect(fs.readFileSync(path.join(other, 'documents.json'), 'utf8')).toBe(registry);
  });

  it('allows unrelated static capability and document edits without changing the durable store identity', () => {
    const root = fixture();
    const authority = initialize(root);
    const config = JSON.parse(fs.readFileSync(path.join(root, '.hadara/project.json'), 'utf8'));
    config.features.push('project-documentation');
    config.documentPacks.push('project');
    write(root, '.hadara/project.json', JSON.stringify(config, null, 3) + '\n');
    const registry = JSON.parse(fs.readFileSync(path.join(root, '.hadara/documents.json'), 'utf8'));
    registry.documents.push({ id: 'project-design', path: 'docs/DESIGN.md', management: 'user-authored', status: 'draft', readPolicy: 'explicit-only' });
    write(root, '.hadara/documents.json', JSON.stringify(registry));
    expect(resolveProjectStoreAuthority(root)).toEqual(authority);
  });

  it('rejects a copied binding in another checkout and never adopts its database implicitly', () => {
    const root = fixture();
    initialize(root);
    const copied = fixture();
    fs.cpSync(root, copied, { recursive: true });
    const before = fs.readFileSync(path.join(copied, '.hadara/store/binding.json'));
    expect(() => resolveProjectStoreAuthority(copied)).toThrow(expect.objectContaining({ code: 'STORE_WORKSPACE_MISMATCH' }));
    expect(fs.readFileSync(path.join(copied, '.hadara/store/binding.json'))).toEqual(before);
  });

  it('does not fall back to file authority after the tracked SQLite declaration is removed', () => {
    const root = fixture();
    initialize(root);
    fs.rmSync(path.join(root, '.hadara/project.json'));
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_BINDING_CONFLICT' }));
    expect(() => assertLegacyProjectAuthority(root)).toThrow(expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' }));
    expect(fs.existsSync(path.join(root, 'tasks'))).toBe(false);
  });

  it('rejects a canonical binding whose generation differs from the database', () => {
    const root = fixture();
    initialize(root);
    const binding = JSON.parse(fs.readFileSync(path.join(root, '.hadara/store/binding.json'), 'utf8'));
    binding.store.generation = 'another-generation';
    const text = canonicalOperationalJson(binding) + '\n';
    write(root, '.hadara/store/binding.json', text);
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_BINDING_CONFLICT' }));
    expect(fs.readFileSync(path.join(root, '.hadara/store/binding.json'), 'utf8')).toBe(text);
    // Even a self-consistent changed journal cannot override the actual DB identity.
    const journalPath = path.join(root, '.hadara/store/transition.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    journal.binding = binding;
    journal.identity = binding.store;
    fs.writeFileSync(journalPath, canonicalOperationalJson(journal) + '\n');
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_GENERATION_MISMATCH' }));
  });

  it('reports an applied rollback after final-journal failure and resumes it with newer DB work preserved', () => {
    const root = legacyFixture();
    const migration = planProjectStoreCutover(root, { projectId: 'rollback-journal-project' });
    expect(migration, JSON.stringify(migration.issues)).toMatchObject({ ok: true });
    expect(executeProjectStoreCutover(root, { projectId: 'rollback-journal-project', planHash: migration.planHash!, knownWritersStopped: true })).toMatchObject({ ok: true });
    const authority = resolveProjectStoreAuthority(root);
    if (authority.backend !== 'sqlite') throw new Error('Expected active migration.');
    const store = openOperationalSqliteStore(authority.dbPath, { expectedProjectId: authority.projectId, readOnly: false });
    let taskId: string;
    try {
      taskId = store.mutate({ kind: 'capsule.create', content: { title: 'Newer database work', goalMarkdown: 'Retain through rollback.', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] } },
        { projectId: authority.projectId, storeId: authority.identity.storeId, storeGeneration: authority.identity.generation, actorId: 'test', workspaceId: authority.workspaceId, operationId: 'newer-work', requestKey: 'newer-work' }).receipt.taskId;
    } finally { store.close(); }
    const plan = rollbackProjectStore(root, {});
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true });
    const transitionPath = path.join(root, '.hadara/store/transition.json');
    const originalRename = fs.renameSync.bind(fs);
    let injected = false;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && String(to) === transitionPath && JSON.parse(fs.readFileSync(from, 'utf8')).phase === 'rolled-back') {
        injected = true;
        throw new Error('injected final rollback journal failure');
      }
      return originalRename(from, to);
    });
    const interrupted = rollbackProjectStore(root, { execute: true, planHash: plan.planHash, recoveryPoint: 'pre-cutover', knownWritersStopped: true });
    spy.mockRestore();
    expect(injected).toBe(true);
    expect(interrupted, JSON.stringify(interrupted.issues)).toMatchObject({ ok: false, activationChanged: true, authority: 'unavailable', recovery: { required: true } });
    expect(interrupted.preservedBackup).toBeDefined();
    expect(fs.existsSync(path.join(root, '.hadara/project.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/store/binding.json'))).toBe(false);
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_TRANSITION_PENDING' }));
    const retained = inspectOperationalBackupSnapshot(path.join(root, interrupted.preservedBackup!.path), { expectedProjectId: authority.projectId });
    expect(retained.snapshot.tables.capsule_revisions).toContainEqual(expect.objectContaining({ task_id: taskId, title: 'Newer database work' }));
    const pending = recoverProjectStore(root, {});
    const completed = recoverProjectStore(root, { execute: true, planHash: pending.planHash, knownWritersStopped: true });
    expect(completed, JSON.stringify(completed.issues)).toMatchObject({ ok: true, authority: 'legacy-files', activationChanged: true });
    expect(resolveProjectStoreAuthority(root)).toEqual({ backend: 'legacy-files' });
    expect(fs.existsSync(authority.dbPath)).toBe(true);
  });

  it('refuses a reserved Board directory during the zero-write migration plan', () => {
    const root = legacyFixture();
    fs.mkdirSync(path.join(root, 'docs/TASK_BOARD.md'), { recursive: true });
    const report = planProjectStoreCutover(root, { projectId: 'invalid-board-path' });
    expect(report).toMatchObject({ ok: false, activationChanged: false, domainWrites: false, writes: [], issues: [expect.objectContaining({ code: 'STORE_SHADOW_PATH_UNSAFE' })] });
    expect(fs.existsSync(path.join(root, '.hadara/project.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.hadara/store'))).toBe(false);
  });

  it('requires a newly reviewed writer qualification before resuming an unfinished publication', () => {
    const root = legacyFixture();
    const options = { projectId: 'reviewed-resume-writer' };
    const plan = planProjectStoreCutover(root, options);
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true });
    const interrupted = executeProjectStoreCutover(root, { ...options, planHash: plan.planHash!, knownWritersStopped: true }, {
      afterPhase(phase) { if (phase === 'configuration-ready') throw new Error('interrupted before binding publication'); }
    });
    expect(interrupted).toMatchObject({ ok: false, activationChanged: false });
    const transitionPath = path.join(root, '.hadara/store/transition.json');
    const prepared = JSON.parse(fs.readFileSync(transitionPath, 'utf8'));
    expect(fs.existsSync(path.join(root, '.hadara/store/binding.json'))).toBe(false);
    const originalRead = authorityOwner.readStableProjectStoreFile;
    const writerRead = vi.spyOn(authorityOwner, 'readStableProjectStoreFile').mockImplementation((filename, limit) => {
      const bytes = originalRead(filename, limit);
      return /[/\\]cli[/\\]main\.(?:ts|js)$/.test(filename) ? Buffer.concat([bytes, Buffer.from('\n// simulated changed executing writer\n')]) : bytes;
    });
    const unreviewed = executeProjectStoreCutover(root, { ...options, planHash: plan.planHash!, knownWritersStopped: true });
    expect(unreviewed).toMatchObject({ ok: false, activationChanged: false, issues: [expect.objectContaining({ code: 'STORE_WRITER_CHANGED' })] });
    expect(fs.existsSync(path.join(root, '.hadara/store/binding.json'))).toBe(false);
    const review = recoverProjectStore(root, {});
    expect(review, JSON.stringify(review.issues)).toMatchObject({ ok: true });
    expect(review.planHash).not.toBe(plan.planHash);
    expect(review.writer?.entryDigest).not.toBe(prepared.qualification.entryDigest);
    expect(recoverProjectStore(root, { execute: true, planHash: plan.planHash, knownWritersStopped: true })).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: 'CUTOVER_PLAN_STALE' })] });
    const resumed = recoverProjectStore(root, { execute: true, planHash: review.planHash, knownWritersStopped: true });
    expect(resumed, JSON.stringify(resumed.issues)).toMatchObject({ ok: true, authority: 'project', store: prepared.identity, writer: review.writer });
    const completed = JSON.parse(fs.readFileSync(transitionPath, 'utf8'));
    expect(completed.planHash).toBe(prepared.planHash);
    expect(completed.operationId).toBe(prepared.operationId);
    expect(completed.resumeQualification).toEqual(review.writer);
    writerRead.mockRestore();
    const replayed = executeProjectStoreCutover(root, { ...options, planHash: plan.planHash!, knownWritersStopped: true });
    expect(replayed, JSON.stringify(replayed.issues)).toMatchObject({ ok: true, store: prepared.identity });
  });
});
