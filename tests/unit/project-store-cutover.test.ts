import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { captureLegacySources } from '../../src/storage/legacy-import-capture';
import type { OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { inspectOperationalBackupSnapshot, restoreOperationalBackupSnapshot } from '../../src/storage/sqlite-operational-recovery';
import { sha256 } from '../../src/storage/sqlite-runtime';
import { resolveProjectStoreAuthority, PROJECT_STORE_BINDING_PATH, PROJECT_STORE_PATH } from '../../src/services/project-store-authority';
import { cleanupLegacyTracking, executeProjectStoreCutover, inspectProjectStoreAuthority, planProjectStoreCutover, recoverProjectStore, rollbackProjectStore } from '../../src/services/project-store-cutover';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function write(root: string, relative: string, content: string | Buffer): void {
  const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-project-cutover-')); roots.push(root);
  const planning = createInitPlanningResult(root, 'minimal', { storage: 'file' });
  expect(applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash }).ok).toBe(true);
  write(root, 'tasks/T-0001-history/TASK.md', '# Historical task\r\n\r\n## Identity\r\n\r\n| Field | Value |\r\n|---|---|\r\n| Status | Done |\r\n\r\n## Goal\r\n\r\nPreserve exact source.\r\n');
  write(root, 'tasks/T-0001-history/HANDOFF.md', '# Handoff\n\nUnknown historical follow-up.\n');
  write(root, 'tasks/T-0001-history/evidence.jsonl', '{"kind":"validation","result":"failed","summary":"Retained failure"}\nnot-json\n');
  write(root, 'tasks/T-0001-history/PLAN.md', '# Original plan\n');
  write(root, 'tasks/T-0001-history/artifacts/raw.bin', Buffer.from([0, 255, 127, 13, 10]));
  const original = captureLegacySources(root);
  const config = fs.readFileSync(path.join(root, '.hadara/project.json'));
  return { root, original, config };
}
function migrate(root: string) {
  const plan = planProjectStoreCutover(root);
  expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, mode: 'plan', domainWrites: false });
  const result = executeProjectStoreCutover(root, { planHash: plan.planHash!, knownWritersStopped: true });
  expect(result, JSON.stringify(result.issues)).toMatchObject({ ok: true, authority: 'project', activationChanged: true });
  return { plan, result };
}
function createTask(root: string, key: string) {
  const authority = resolveProjectStoreAuthority(root);
  if (authority.backend !== 'sqlite') throw new Error('SQLite authority expected');
  const store = openOperationalSqliteStore(authority.dbPath, { expectedProjectId: authority.projectId, expectedGeneration: authority.identity.generation, readOnly: false });
  const content: OperationalCapsuleContent = { title: key, goalMarkdown: 'Current work', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] };
  try {
    return store.mutate({ kind: 'capsule.create', content }, { projectId: authority.projectId, storeId: authority.identity.storeId,
      storeGeneration: authority.identity.generation, workspaceId: authority.workspaceId, actorId: 'test', operationId: key, requestKey: key });
  } finally { store.close(); }
}
function assertOriginals(root: string, original: ReturnType<typeof captureLegacySources>): void {
  for (const source of original.sources.filter(s => s.owner === 'project' && s.path !== '.hadara/project.json')) {
    expect(fs.readFileSync(path.join(root, source.path)), source.path).toEqual(source.bytes);
  }
}

describe('reviewed project SQLite cutover and recovery', () => {
  it('plans without writes and rejects missing stopped-writer acknowledgement and a stale source plan', () => {
    const f = fixture(); const plan = planProjectStoreCutover(f.root);
    expect(plan.ok).toBe(true); expect(plan.counts).toMatchObject({ tasks: 1 });
    expect(fs.existsSync(path.join(f.root, '.hadara/store'))).toBe(false);
    expect(captureLegacySources(f.root).inventoryDigest).toBe(f.original.inventoryDigest);
    expect(executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: false }).issues[0].code).toBe('LEGACY_WRITERS_STOP_CONFIRMATION_REQUIRED');
    write(f.root, 'tasks/T-0001-history/PLAN.md', '# Concurrent source change\n');
    expect(executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: true }).issues[0].code).toBe('CUTOVER_PLAN_STALE');
    expect(fs.existsSync(path.join(f.root, '.hadara/store'))).toBe(false);
  });

  it('retains raw originals and unresolved history, verifies full restore, and replays one committed authority', () => {
    const f = fixture(); const { plan, result } = migrate(f.root);
    assertOriginals(f.root, f.original);
    expect(result.resolutionState).toBe('needs-resolution');
    const binding = JSON.parse(fs.readFileSync(path.join(f.root, PROJECT_STORE_BINDING_PATH), 'utf8'));
    const archive = JSON.parse(fs.readFileSync(path.join(f.root, binding.recovery.originalsPath, 'manifest.json'), 'utf8'));
    for (const original of f.original.sources) {
      const entry = archive.files.find((file: { sourceKey: string }) => file.sourceKey === original.sourceKey);
      expect(fs.readFileSync(path.join(f.root, binding.recovery.originalsPath, entry.object))).toEqual(original.bytes);
    }
    const authority = resolveProjectStoreAuthority(f.root);
    expect(authority.backend).toBe('sqlite');
    const db = openOperationalSqliteStore(path.join(f.root, PROJECT_STORE_PATH), { expectedProjectId: result.projectId!, readOnly: true });
    try { expect(db.readSnapshot({ kind: 'task', taskId: 'T-0001' }).historical).toMatchObject({ importedHistory: { historicalProof: 'not-reverified' } }); } finally { db.close(); }
    const backup = inspectOperationalBackupSnapshot(path.join(f.root, binding.recovery.backupPath), { expectedProjectId: result.projectId! });
    expect(backup.manifestDigest).toBe(binding.recovery.backupDigest);
    const replay = executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: true });
    expect(replay).toMatchObject({ ok: true, store: result.store });
    expect(resolveProjectStoreAuthority(f.root)).toEqual(authority);
  });

  it('checks every unique archive object in bounded batches for a large original inventory', () => {
    const f = fixture();
    for (let index = 0; index < 120; index++) write(f.root, `tasks/T-0001-history/artifacts/item-${index}.txt`, `Distinct original object ${index}\n`);
    const before = captureLegacySources(f.root);
    const { result } = migrate(f.root);
    expect(result.counts!.sourceFiles).toBeGreaterThan(120);
    assertOriginals(f.root, before);
  });

  it.each(['prepared', 'originals-ready', 'database-ready', 'backup-ready', 'configuration-ready'] as const)('preserves and explicitly resumes an interruption after %s', (phase) => {
    const f = fixture(); const plan = planProjectStoreCutover(f.root);
    const result = executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: true }, {
      afterPhase(current) { if (current === phase) throw new Error(`Injected interruption after ${phase}`); }
    });
    expect(result.ok).toBe(false); expect(result.activationChanged).toBe(false);
    expect(() => resolveProjectStoreAuthority(f.root)).toThrow(expect.objectContaining({ code: 'STORE_TRANSITION_PENDING' }));
    const journal = JSON.parse(fs.readFileSync(path.join(f.root, '.hadara/store/transition.json'), 'utf8'));
    const review = recoverProjectStore(f.root, {});
    expect(review).toMatchObject({ ok: true, planHash: plan.planHash });
    const recovered = recoverProjectStore(f.root, { execute: true, planHash: review.planHash!, knownWritersStopped: true });
    expect(recovered, JSON.stringify(recovered.issues)).toMatchObject({ ok: true, authority: 'project' });
    if (journal.identity) expect(recovered.store).toEqual(journal.identity);
    assertOriginals(f.root, f.original);
  });

  it('reports the committed binding after a later error and preserves it during explicit retry', () => {
    const f = fixture(); const plan = planProjectStoreCutover(f.root);
    const result = executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: true }, {
      afterPhase(phase) { if (phase === 'committed') throw new Error('Failure after publication'); }
    });
    expect(result).toMatchObject({ ok: false, activationChanged: true, authority: 'project', recovery: { required: true } });
    const before = resolveProjectStoreAuthority(f.root); createTask(f.root, 'post-commit-work');
    expect(recoverProjectStore(f.root, { execute: true, planHash: plan.planHash!, knownWritersStopped: true })).toMatchObject({ ok: true, store: result.store });
    expect(resolveProjectStoreAuthority(f.root)).toEqual(before);
  });

  it('rejects a shadow write at the final publication boundary and never imports the changed files', () => {
    const f = fixture(); const plan = planProjectStoreCutover(f.root);
    const result = executeProjectStoreCutover(f.root, { planHash: plan.planHash!, knownWritersStopped: true }, {
      afterPhase(phase) { if (phase === 'configuration-ready') write(f.root, 'tasks/T-0001-history/PLAN.md', '# Old writer changed this\n'); }
    });
    expect(result).toMatchObject({ ok: false, activationChanged: false });
    expect(result.issues[0].code).toBe('CUTOVER_SOURCE_CHANGED');
    expect(fs.existsSync(path.join(f.root, PROJECT_STORE_BINDING_PATH))).toBe(false);
    expect(recoverProjectStore(f.root, { execute: true, planHash: plan.planHash!, knownWritersStopped: true }).ok).toBe(false);
    expect(fs.readFileSync(path.join(f.root, 'tasks/T-0001-history/PLAN.md'), 'utf8')).toContain('Old writer');
  });

  it('fails closed on missing authority and restores only an explicitly selected snapshot into a new generation', () => {
    const f = fixture(); const { result } = migrate(f.root); createTask(f.root, 'newer-before-loss');
    const binding = JSON.parse(fs.readFileSync(path.join(f.root, PROJECT_STORE_BINDING_PATH), 'utf8'));
    fs.renameSync(path.join(f.root, PROJECT_STORE_PATH), path.join(f.root, '.hadara/store/retained-missing-source.sqlite3'));
    expect(inspectProjectStoreAuthority(f.root)).toMatchObject({ ok: false, authority: 'unavailable' });
    expect(fs.existsSync(path.join(f.root, PROJECT_STORE_PATH))).toBe(false);
    const plan = recoverProjectStore(f.root, { backup: binding.recovery.backupPath });
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true });
    const restored = recoverProjectStore(f.root, { backup: binding.recovery.backupPath, execute: true, planHash: plan.planHash!, knownWritersStopped: true });
    expect(restored, JSON.stringify(restored.issues)).toMatchObject({ ok: true, store: { storeId: result.store!.storeId } });
    expect(restored.store!.generation).not.toBe(result.store!.generation);
    expect(restored.dbPath).not.toBe(PROJECT_STORE_PATH);
    expect(fs.existsSync(path.join(f.root, '.hadara/store/retained-missing-source.sqlite3'))).toBe(true);
  });

  it('keeps the latest native database in a verified backup before restoring the pre-cutover file recovery point', () => {
    const f = fixture(); migrate(f.root); const created = createTask(f.root, 'native-change');
    const plan = rollbackProjectStore(f.root, {});
    expect(plan).toMatchObject({ ok: true });
    expect(rollbackProjectStore(f.root, { execute: true, planHash: plan.planHash, knownWritersStopped: true }).issues[0].code).toBe('ROLLBACK_RECOVERY_POINT_REQUIRED');
    const result = rollbackProjectStore(f.root, { execute: true, planHash: plan.planHash, knownWritersStopped: true, recoveryPoint: 'pre-cutover' });
    expect(result, JSON.stringify(result.issues)).toMatchObject({ ok: true, authority: 'legacy-files' });
    expect(resolveProjectStoreAuthority(f.root)).toEqual({ backend: 'legacy-files' });
    expect(fs.readFileSync(path.join(f.root, '.hadara/project.json'))).toEqual(f.config);
    expect(fs.existsSync(path.join(f.root, PROJECT_STORE_PATH))).toBe(true);
    assertOriginals(f.root, f.original);
    const filename = path.join(f.root, 'restored-rollback.sqlite3');
    const restored = restoreOperationalBackupSnapshot(path.join(f.root, result.preservedBackup!.path), filename, { expectedProjectId: result.projectId!, actorId: 'test', workspaceId: 'rollback-review' });
    const db = openOperationalSqliteStore(filename, { expectedProjectId: result.projectId!, expectedGeneration: restored.store.generation, readOnly: true });
    try { expect(db.readSnapshot({ kind: 'task', taskId: created.receipt.taskId }).snapshot!.content.title).toBe('native-change'); } finally { db.close(); }
  });

  it('invalidates a reviewed rollback when newer native work commits', () => {
    const f = fixture(); migrate(f.root); const plan = rollbackProjectStore(f.root, {}); createTask(f.root, 'later-work');
    const result = rollbackProjectStore(f.root, { execute: true, planHash: plan.planHash, knownWritersStopped: true, recoveryPoint: 'pre-cutover' });
    expect(result.ok).toBe(false); expect(resolveProjectStoreAuthority(f.root).backend).toBe('sqlite');
  });

  it.skipIf(process.platform === 'win32').each(['prepared', 'published-database', 'configuration-ready', 'committed'])('recovers real process death after %s with both exact inactive owner digests', (phase) => {
    const f = fixture(); const plan = planProjectStoreCutover(f.root);
    const script = `
      const fs = require('node:fs');
      const phase = process.argv[4];
      if (phase === 'published-database') {
        const link = fs.linkSync;
        fs.linkSync = function(from, to) {
          const result = link.apply(this, arguments);
          if (String(to).endsWith('/.hadara/store/project.sqlite3')) process.kill(process.pid, 'SIGKILL');
          return result;
        };
      }
      const { executeProjectStoreCutover } = require(process.argv[1]);
      const result = executeProjectStoreCutover(process.argv[2], { planHash: process.argv[3], knownWritersStopped: true }, {
        afterPhase(current) { if (current === phase) process.kill(process.pid, 'SIGKILL'); }
      });
      process.stderr.write(JSON.stringify(result));
      process.exit(9);
    `;
    const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script,
      path.resolve('src/services/project-store-cutover.ts'), f.root, plan.planHash!, phase], { cwd: path.resolve('.'), encoding: 'utf8', timeout: 20_000 });
    expect(child.signal, child.stderr).toBe('SIGKILL');
    const inspected = inspectProjectStoreAuthority(f.root);
    expect(inspected.lock).toMatchObject({ active: false, sameEnvironment: true });
    expect(inspected.gateLock).toMatchObject({ active: false, sameEnvironment: true, recoverable: true });
    const journal = JSON.parse(fs.readFileSync(path.join(f.root, '.hadara/store/transition.json'), 'utf8'));
    const blocked = recoverProjectStore(f.root, { execute: true, planHash: plan.planHash!, knownWritersStopped: true });
    expect(blocked).toMatchObject({ ok: false });
    const review = recoverProjectStore(f.root, {});
    const resumed = recoverProjectStore(f.root, { execute: true, planHash: review.planHash!, knownWritersStopped: true,
      lockDigest: review.lock!.digest, gateLockDigest: review.gateLock!.digest });
    expect(resumed, JSON.stringify(resumed.issues)).toMatchObject({ ok: true, authority: 'project' });
    if (journal.identity) expect(resumed.store).toEqual(journal.identity);
    expect(inspectProjectStoreAuthority(f.root).gateLock).toBeUndefined();
    assertOriginals(f.root, f.original);
  }, 30_000);

  it('requires an exact Git cleanup plan, removes only reviewed index entries, and retains every source byte', () => {
    const f = fixture(); execFileSync('git', ['init', '--quiet'], { cwd: f.root });
    write(f.root, '.gitattributes', '* -text\n');
    execFileSync('git', ['add', '.'], { cwd: f.root });
    migrate(f.root);
    const before = execFileSync('git', ['ls-files', '-z'], { cwd: f.root });
    const plan = cleanupLegacyTracking(f.root, {});
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, cleanup: { mode: 'git-index-only', originalBytesPreserved: true } });
    expect(execFileSync('git', ['ls-files', '-z'], { cwd: f.root })).toEqual(before);
    expect(cleanupLegacyTracking(f.root, { execute: true, planHash: sha256('wrong') }).ok).toBe(false);
    const result = cleanupLegacyTracking(f.root, { execute: true, planHash: plan.planHash });
    expect(result, JSON.stringify(result.issues)).toMatchObject({ ok: true });
    assertOriginals(f.root, f.original);
    const after = execFileSync('git', ['ls-files', '-z'], { cwd: f.root }).toString().split('\0');
    expect(after.some(file => file.startsWith('tasks/') || file === 'docs/TASK_BOARD.md')).toBe(false);
    expect(after).toContain('.hadara/project.json');
  });

  it('refuses Git cleanup when line-ending normalization leaves different index bytes', () => {
    const f = fixture(); execFileSync('git', ['init', '--quiet'], { cwd: f.root });
    execFileSync('git', ['config', 'core.autocrlf', 'true'], { cwd: f.root });
    write(f.root, '.gitattributes', '* text=auto\n');
    execFileSync('git', ['add', '.'], { cwd: f.root });
    const task = 'tasks/T-0001-history/TASK.md';
    const raw = fs.readFileSync(path.join(f.root, task));
    const indexed = execFileSync('git', ['show', `:${task}`], { cwd: f.root });
    expect(raw.toString()).toContain('\r\n');
    expect(indexed).toEqual(Buffer.from(raw.toString().replace(/\r\n/g, '\n')));
    expect(indexed).not.toEqual(raw);
    migrate(f.root);
    const before = fs.readFileSync(path.join(f.root, '.git/index'));
    for (const options of [{}, { execute: true, planHash: sha256('unreviewable') }]) {
      const result = cleanupLegacyTracking(f.root, options);
      expect(result).toMatchObject({ ok: false, writes: [], issues: [{ code: 'CLEANUP_INDEX_CHANGED' }] });
      expect(fs.readFileSync(path.join(f.root, '.git/index'))).toEqual(before);
      assertOriginals(f.root, f.original);
    }
  });

  it('refuses Git cleanup after an index-only staged edit and preserves the staged bytes', () => {
    const f = fixture(); execFileSync('git', ['init', '--quiet'], { cwd: f.root });
    write(f.root, '.gitattributes', '* -text\n');
    execFileSync('git', ['add', '.'], { cwd: f.root });
    migrate(f.root);
    const plan = cleanupLegacyTracking(f.root, {});
    expect(plan.ok).toBe(true);
    const target = 'tasks/T-0001-history/PLAN.md';
    const original = fs.readFileSync(path.join(f.root, target));
    const staged = Buffer.from('# Separate staged edit\n');
    write(f.root, target, staged);
    execFileSync('git', ['add', '--', target], { cwd: f.root });
    write(f.root, target, original);
    const before = fs.readFileSync(path.join(f.root, '.git/index'));
    const result = cleanupLegacyTracking(f.root, { execute: true, planHash: plan.planHash });
    expect(result).toMatchObject({ ok: false, writes: [], issues: [{ code: 'CLEANUP_INDEX_CHANGED' }] });
    expect(fs.readFileSync(path.join(f.root, '.git/index'))).toEqual(before);
    expect(execFileSync('git', ['show', `:${target}`], { cwd: f.root })).toEqual(staged);
    assertOriginals(f.root, f.original);
  });
});
