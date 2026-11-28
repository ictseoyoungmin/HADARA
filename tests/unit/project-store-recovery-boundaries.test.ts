import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { canonicalOperationalJson, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { sha256 } from '../../src/storage/sqlite-runtime';
import * as sqliteRuntime from '../../src/storage/sqlite-runtime';
import { PROJECT_STORE_BINDING_PATH, PROJECT_STORE_PATH, PROJECT_STORE_TRANSITION_PATH, resolveProjectStoreAuthority } from '../../src/services/project-store-authority';
import { executeProjectStoreCutover, planProjectStoreCutover, recoverProjectStore, rollbackProjectStore } from '../../src/services/project-store-cutover';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function write(root: string, name: string, bytes: string | Buffer): void {
  const filename = path.join(root, name); fs.mkdirSync(path.dirname(filename), { recursive: true }); fs.writeFileSync(filename, bytes);
}
function json(root: string, name: string): any { return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')); }
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-recovery-boundary-')); roots.push(root);
  const planned = createInitPlanningResult(root, 'minimal', { storage: 'file' });
  expect(applyInitPlanningResult(root, planned, { planHash: planned.plan.planHash }).ok).toBe(true);
  write(root, 'tasks/T-0001-history/TASK.md', '# Historical intent\n\n## Identity\n\n| Field | Value |\n|---|---|\n| Status | Done |\n');
  write(root, 'tasks/T-0001-history/HANDOFF.md', '# Handoff\n\nOriginal unresolved narrative.\n');
  write(root, 'tasks/T-0001-history/EVIDENCE.md', '# Evidence\n');
  write(root, 'tasks/T-0001-history/evidence.jsonl', 'not-json\n');
  return root;
}
function migrated(root: string) {
  const plan = planProjectStoreCutover(root); expect(plan.ok, JSON.stringify(plan.issues)).toBe(true);
  const result = executeProjectStoreCutover(root, { planHash: plan.planHash!, knownWritersStopped: true });
  expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  return { plan, result };
}
function nativeWork(root: string): void {
  const authority = resolveProjectStoreAuthority(root); if (authority.backend !== 'sqlite') throw new Error('SQLite required.');
  const store = openOperationalSqliteStore(authority.dbPath, { expectedProjectId: authority.projectId, readOnly: false });
  const content: OperationalCapsuleContent = { title: 'New native work', goalMarkdown: 'Retain this recovery subject.', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [], handoff: [] };
  try { store.mutate({ kind: 'capsule.create', content }, { projectId: authority.projectId, storeId: authority.identity.storeId, storeGeneration: authority.identity.generation,
    workspaceId: authority.workspaceId, actorId: 'boundary-test', operationId: 'native-work', requestKey: 'native-work' }); } finally { store.close(); }
}
function corruptDatabase(root: string, kind: 'history' | 'native'): void {
  const db = new DatabaseSync(path.join(root, PROJECT_STORE_PATH));
  const table = kind === 'history' ? 'legacy_sources' : 'capsule_revisions';
  try {
    const trigger = String(db.prepare('SELECT sql FROM sqlite_master WHERE type=? AND name=?').get('trigger', `${table}_no_update`)!.sql);
    db.exec(`DROP TRIGGER ${table}_no_update`);
    if (kind === 'history') db.exec("UPDATE legacy_sources SET bytes_base64='AA==' WHERE source_key=(SELECT source_key FROM legacy_sources LIMIT 1)");
    else db.exec("UPDATE capsule_revisions SET title='Corrupted authored title' WHERE revision=1");
    db.exec(trigger);
  } finally { db.close(); }
}

describe('project recovery integrity boundaries', () => {
  it('retains the exact accepted UTF-8 BOM in an original static configuration through rollback', () => {
    const root = fixture();
    const before = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), fs.readFileSync(path.join(root, '.hadara/project.json'))]);
    write(root, '.hadara/project.json', before);
    migrated(root);
    const plan = rollbackProjectStore(root, {}); expect(plan.ok, JSON.stringify(plan.issues)).toBe(true);
    const result = rollbackProjectStore(root, { execute: true, planHash: plan.planHash, recoveryPoint: 'pre-cutover', knownWritersStopped: true });
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
    expect(fs.readFileSync(path.join(root, '.hadara/project.json'))).toEqual(before);
    expect(resolveProjectStoreAuthority(root).backend).toBe('legacy-files');
  });

  it('refuses a different valid same-project backup when resuming a pending latest-state rollback', () => {
    const root = fixture(); migrated(root); nativeWork(root);
    const binding = json(root, PROJECT_STORE_BINDING_PATH);
    const plan = rollbackProjectStore(root, {}); expect(plan.ok).toBe(true);
    const configBefore = fs.readFileSync(path.join(root, '.hadara/project.json'));
    const bindingBefore = fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH));
    const rename = fs.renameSync;
    const injected = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) === path.join(root, '.hadara/project.json')) throw new Error('Interrupted before metadata rollback.');
      return rename(from, to);
    });
    const stopped = rollbackProjectStore(root, { execute: true, planHash: plan.planHash, recoveryPoint: 'pre-cutover', knownWritersStopped: true });
    injected.mockRestore();
    expect(stopped.ok).toBe(false);
    const journal = json(root, PROJECT_STORE_TRANSITION_PATH); expect(journal.phase).toBe('rollback-pending');
    expect(journal.preservedBackup.commitSequence).toBe(1);
    const retained = path.join(root, journal.preservedBackup.path);
    fs.rmSync(retained, { recursive: true });
    fs.cpSync(path.join(root, binding.recovery.backupPath), retained, { recursive: true });
    const resumed = recoverProjectStore(root, { execute: true, planHash: journal.planHash, knownWritersStopped: true });
    expect(resumed.issues).toContainEqual(expect.objectContaining({ code: 'ROLLBACK_BACKUP_CHANGED' }));
    expect(fs.readFileSync(path.join(root, '.hadara/project.json'))).toEqual(configBefore);
    expect(fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH))).toEqual(bindingBefore);
    expect(fs.existsSync(path.join(root, PROJECT_STORE_PATH))).toBe(true);
  });

  it.each(['replacement', 'removal'] as const)('retains an observed rollback config %s when its publication flush fails', (kind) => {
    const root = fixture(); const configPath = path.join(root, '.hadara/project.json');
    const projectId = json(root, '.hadara/project.json').projectId;
    const before = kind === 'replacement' ? fs.readFileSync(configPath) : null;
    if (before === null) {
      fs.unlinkSync(configPath);
      write(root, '.hadara/docs-registry.json', JSON.stringify({ schemaVersion: 'hadara.docs.registry.v1', registryVersion: 1, projectProfile: 'basic', documents: [] }));
    }
    const migration = planProjectStoreCutover(root, { projectId });
    expect(migration.ok, JSON.stringify(migration.issues)).toBe(true);
    const migrated = executeProjectStoreCutover(root, { projectId, planHash: migration.planHash!, knownWritersStopped: true });
    expect(migrated.ok, JSON.stringify(migrated.issues)).toBe(true);
    nativeWork(root);
    const plan = rollbackProjectStore(root, {}); expect(plan.ok, JSON.stringify(plan.issues)).toBe(true);
    const bindingBefore = fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH));
    const synchronize = sqliteRuntime.syncOperationalDirectory; let injected = false;
    const failure = vi.spyOn(sqliteRuntime, 'syncOperationalDirectory').mockImplementation((directory) => {
      const restored = before === null ? !fs.existsSync(configPath)
        : fs.existsSync(configPath) && fs.readFileSync(configPath).equals(before);
      if (!injected && directory === path.join(root, '.hadara') && restored) {
        injected = true; throw new Error('Injected flush failure after rollback configuration publication.');
      }
      return synchronize(directory);
    });
    const stopped = rollbackProjectStore(root, { execute: true, planHash: plan.planHash, recoveryPoint: 'pre-cutover', knownWritersStopped: true });
    failure.mockRestore();
    expect(injected).toBe(true);
    if (before === null) expect(fs.existsSync(configPath)).toBe(false);
    else expect(fs.readFileSync(configPath)).toEqual(before);
    expect(fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH))).toEqual(bindingBefore);
    const journal = json(root, PROJECT_STORE_TRANSITION_PATH); expect(journal.phase).toBe('rollback-pending');
    expect(stopped).toMatchObject({ ok: false, activationChanged: true, authority: 'unavailable', recovery: { required: true },
      issues: [{ code: 'STORE_ROLLBACK_RECOVERY_REQUIRED' }], preservedBackup: journal.preservedBackup });
    expect(journal.preservedBackup.commitSequence).toBe(1);
    expect(() => resolveProjectStoreAuthority(root)).toThrow(expect.objectContaining({ code: 'STORE_TRANSITION_PENDING' }));
    const resumed = recoverProjectStore(root, { execute: true, planHash: journal.planHash, knownWritersStopped: true });
    expect(resumed, JSON.stringify(resumed.issues)).toMatchObject({ ok: true, authority: 'legacy-files', preservedBackup: journal.preservedBackup });
    expect(resolveProjectStoreAuthority(root).backend).toBe('legacy-files');
    if (before === null) expect(fs.existsSync(configPath)).toBe(false);
    else expect(fs.readFileSync(configPath)).toEqual(before);
  });

  it.each(['history', 'native'] as const)('recovers from a verified snapshot while preserving an existing %s-corrupt database', (kind) => {
    const root = fixture(); const { result } = migrated(root); nativeWork(root);
    const binding = json(root, PROJECT_STORE_BINDING_PATH);
    corruptDatabase(root, kind);
    const corruptBytes = fs.readFileSync(path.join(root, PROJECT_STORE_PATH));
    const plan = recoverProjectStore(root, { backup: binding.recovery.backupPath });
    expect(plan.ok, JSON.stringify(plan.issues)).toBe(true);
    const recovered = recoverProjectStore(root, { backup: binding.recovery.backupPath, execute: true, planHash: plan.planHash, knownWritersStopped: true });
    expect(recovered.ok, JSON.stringify(recovered.issues)).toBe(true);
    expect(recovered.store!.generation).not.toBe(result.store!.generation);
    expect(recovered.dbPath).not.toBe(PROJECT_STORE_PATH);
    expect(fs.readFileSync(path.join(root, PROJECT_STORE_PATH))).toEqual(corruptBytes);
    expect(resolveProjectStoreAuthority(root).backend).toBe('sqlite');
  });

  it('preserves invalid UTF-8 binding bytes while explicitly recovering the selected backup', () => {
    const root = fixture(); migrated(root);
    const binding = json(root, PROJECT_STORE_BINDING_PATH);
    const opaque = Buffer.from([0xff, 0x00, 0x80, 0x7b, 0x0a]);
    write(root, PROJECT_STORE_BINDING_PATH, opaque);
    const plan = recoverProjectStore(root, { backup: binding.recovery.backupPath });
    expect(plan.ok, JSON.stringify(plan.issues)).toBe(true);
    const recovered = recoverProjectStore(root, { backup: binding.recovery.backupPath, execute: true, planHash: plan.planHash, knownWritersStopped: true });
    expect(recovered.ok, JSON.stringify(recovered.issues)).toBe(true);
    expect(fs.readFileSync(path.join(root, `.hadara/store/retired-binding-${plan.planHash!.slice(7, 27)}.json`))).toEqual(opaque);
    expect(resolveProjectStoreAuthority(root).backend).toBe('sqlite');
  });

  it.each(['shadow', 'binding'] as const)('reports committed replay as unavailable when its %s has changed', (kind) => {
    const root = fixture(); const { plan } = migrated(root);
    if (kind === 'shadow') fs.appendFileSync(path.join(root, 'tasks/T-0001-history/TASK.md'), '\nA legacy writer changed this.\n');
    else { const binding = json(root, PROJECT_STORE_BINDING_PATH); binding.workspaceId = 'workspace:changed'; write(root, PROJECT_STORE_BINDING_PATH, canonicalOperationalJson(binding) + '\n'); }
    const before = fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH));
    const replay = executeProjectStoreCutover(root, { planHash: plan.planHash!, knownWritersStopped: true });
    expect(replay).toMatchObject({ ok: false, authority: 'unavailable', activationChanged: false, domainWrites: false, replayed: true, writes: [], recovery: { required: true } });
    expect(replay.issues).toContainEqual(expect.objectContaining({ code: kind === 'shadow' ? 'LEGACY_SHADOW_WRITE_DETECTED' : 'STORE_TRANSITION_CONFLICT' }));
    expect(fs.readFileSync(path.join(root, PROJECT_STORE_BINDING_PATH))).toEqual(before);
  });

  it('rejects malformed retained recovery instructions before modifying authority or publishing a database', () => {
    const root = fixture(); const plan = planProjectStoreCutover(root);
    const stopped = executeProjectStoreCutover(root, { planHash: plan.planHash!, knownWritersStopped: true }, { afterPhase(phase) { if (phase === 'prepared') throw new Error('Retain prepared journal.'); } });
    expect(stopped.ok).toBe(false);
    const original = json(root, PROJECT_STORE_TRANSITION_PATH);
    const before = fs.readFileSync(path.join(root, '.hadara/project.json'));
    const corruptions: Array<(value: any) => void> = [
      value => { value.beforeConfig.text = '{}\n'; },
      value => { value.beforeConfig.text += ' '; value.beforeConfig.sha256 = sha256(value.beforeConfig.text); },
      value => { value.guideText += '\nUnreviewed guidance.\n'; },
      value => { value.beforeGuide = { text: 'lost original', sha256: 'sha256:' + '0'.repeat(64), mode: 0o644 }; },
      value => { value.beforeConfig.mode = -1; },
      value => { value.targetPath = '.hadara/store/unrecognized-file'; },
      value => { value.originalsPath = '../external-originals'; },
      value => { value.originalManifest += ' '; },
      value => { value.shadow.files[0].sha256 = 'sha256:' + '0'.repeat(64); },
      value => { value.phase = 'committed'; },
      value => { value.previousBinding = { base64: 'not base64!', sha256: 'sha256:' + '0'.repeat(64), mode: 0o600 }; },
      value => { value.qualification.extraExecutable = '/unexpected'; }
    ];
    for (const corrupt of corruptions) {
      const changed = structuredClone(original); corrupt(changed);
      write(root, PROJECT_STORE_TRANSITION_PATH, canonicalOperationalJson(changed) + '\n');
      const result = recoverProjectStore(root, { execute: true, planHash: plan.planHash, knownWritersStopped: true });
      expect(result.issues, JSON.stringify(changed)).toContainEqual(expect.objectContaining({ code: 'STORE_TRANSITION_INVALID' }));
      expect(fs.readFileSync(path.join(root, '.hadara/project.json'))).toEqual(before);
      expect(fs.existsSync(path.join(root, PROJECT_STORE_PATH))).toBe(false);
      expect(fs.existsSync(path.join(root, PROJECT_STORE_BINDING_PATH))).toBe(false);
    }
  });
});
