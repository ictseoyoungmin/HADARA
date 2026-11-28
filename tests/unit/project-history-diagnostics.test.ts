import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createDoctorReport } from '../../src/cli/doctor';
import { resolveHadaraPaths } from '../../src/core/paths';
import { createInitPlanningResult } from '../../src/init/planner';
import { applyInitPlanningResult } from '../../src/init/transaction';
import { PROJECT_STORE_BINDING_PATH, PROJECT_STORE_PATH, resolveProjectStoreAuthority } from '../../src/services/project-store-authority';
import { cleanupLegacyTracking, executeProjectStoreCutover, inspectProjectStoreAuthority, planProjectStoreCutover } from '../../src/services/project-store-cutover';
import type { SqliteImportCapsule } from '../../src/storage/sqlite-import-types';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function write(root: string, relative: string, text: string): void {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, text);
}

function fixture(migrate = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-project-history-diagnostics-'));
  roots.push(root);
  const planning = createInitPlanningResult(root, 'minimal', { storage: 'file' });
  expect(applyInitPlanningResult(root, planning, { planHash: planning.plan.planHash }).ok).toBe(true);
  const capsule = 'tasks/T-0001-history';
  write(root, `${capsule}/TASK.md`, '# Historical task\n\n## Identity\n\n| Field | Value |\n|---|---|\n| Status | Done |\n\n## Goal\n\nPreserve exact historical intent.\n');
  write(root, `${capsule}/HANDOFF.md`, '# Handoff\n\nRetained historical continuation.\n');
  write(root, `${capsule}/EVIDENCE.md`, '# Historical evidence\n');
  write(root, `${capsule}/evidence.jsonl`, JSON.stringify({ schemaVersion: 'hadara.evidence.v1', time: '2020-01-01T00:00:00Z',
    taskId: 'T-0001', kind: 'test-log', summary: 'Retained historical failure.', result: 'failed', visibility: 'public' }) + '\n');
  write(root, '.gitattributes', '* -text\n');
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  const originals = new Map(['TASK.md', 'HANDOFF.md', 'EVIDENCE.md', 'evidence.jsonl'].map((name) => {
    const relative = `${capsule}/${name}`;
    return [relative, fs.readFileSync(path.join(root, relative))];
  }));
  const plan = planProjectStoreCutover(root);
  expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, mode: 'plan' });
  if (migrate) {
    const migrated = executeProjectStoreCutover(root, { planHash: plan.planHash!, knownWritersStopped: true });
    expect(migrated, JSON.stringify(migrated.issues)).toMatchObject({ ok: true, authority: 'project', activationChanged: true });
  }
  return { root, originals, planHash: plan.planHash!, dbPath: path.join(root, PROJECT_STORE_PATH), index: fs.readFileSync(path.join(root, '.git/index')) };
}

type Corruption = 'raw source' | 'capsule projection';
function corruptHistory(f: ReturnType<typeof fixture>, corruption: Corruption): void {
  const db = new DatabaseSync(f.dbPath);
  try {
    if (corruption === 'raw source') {
      const row = db.prepare('SELECT source_key, bytes_base64 FROM legacy_sources WHERE source_key=?')
        .get('project:tasks/T-0001-history/evidence.jsonl')!;
      db.exec('DROP TRIGGER legacy_sources_no_update');
      db.prepare('UPDATE legacy_sources SET bytes_base64=? WHERE source_key=?')
        .run(Buffer.concat([Buffer.from(String(row.bytes_base64), 'base64'), Buffer.from('changed\n')]).toString('base64'), row.source_key!);
    } else {
      const row = db.prepare('SELECT task_id, record_json FROM legacy_capsules WHERE alias=?').get('T-0001')!;
      const record = JSON.parse(String(row.record_json)) as SqliteImportCapsule;
      record.snapshot.title = 'Forged historical title';
      db.exec('DROP TRIGGER legacy_capsules_no_update');
      db.prepare('UPDATE legacy_capsules SET record_json=? WHERE task_id=?').run(JSON.stringify(record), row.task_id!);
    }
    expect(Object.values(db.prepare('PRAGMA quick_check').get()!)).toEqual(['ok']);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally { db.close(); }
  // Identity-only routing can select this DB; diagnostic/action owners must
  // explicitly validate the imported data they certify before reporting success.
  expect(resolveProjectStoreAuthority(f.root).backend).toBe('sqlite');
}

function expectOriginalsPreserved(f: ReturnType<typeof fixture>): void {
  expect(fs.readFileSync(path.join(f.root, '.git/index'))).toEqual(f.index);
  for (const [relative, bytes] of f.originals) expect(fs.readFileSync(path.join(f.root, relative)), relative).toEqual(bytes);
}

describe('project diagnostics and cleanup verify imported history', () => {
  it.each(['raw source', 'capsule projection'] as const)('doctor rejects %s corruption without changing originals or Git tracking', (corruption) => {
    const f = fixture();
    const paths = resolveHadaraPaths({ projectRoot: f.root });
    const healthy = createDoctorReport(paths);
    expect(healthy.ok).toBe(true);
    expect(healthy.checks).toContainEqual(expect.objectContaining({ id: 'project-store', status: 'ok' }));
    corruptHistory(f, corruption);
    const report = createDoctorReport(paths);
    expect(report.ok).toBe(false);
    expect(report.checks).toContainEqual(expect.objectContaining({ id: 'project-store', status: 'drift',
      detail: expect.stringContaining('STORE_LEGACY_HISTORY_INVALID') }));
    expectOriginalsPreserved(f);
  });

  it.each(['raw source', 'capsule projection'] as const)('public store authority rejects %s corruption', (corruption) => {
    const f = fixture();
    expect(inspectProjectStoreAuthority(f.root)).toMatchObject({ ok: true, authority: 'project', writes: [] });
    corruptHistory(f, corruption);
    const report = inspectProjectStoreAuthority(f.root);
    expect(report).toMatchObject({ ok: false, activationChanged: false, domainWrites: false, writes: [],
      issues: [expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' })] });
    expectOriginalsPreserved(f);
  });

  it.each([
    { corruption: 'raw source', execute: false },
    { corruption: 'capsule projection', execute: false },
    { corruption: 'raw source', execute: true },
    { corruption: 'capsule projection', execute: true }
  ] as const)('cleanup rejects $corruption corruption with execute=$execute', ({ corruption, execute }) => {
    const f = fixture();
    const plan = cleanupLegacyTracking(f.root, {});
    expect(plan, JSON.stringify(plan.issues)).toMatchObject({ ok: true, cleanup: { mode: 'git-index-only', originalBytesPreserved: true } });
    expect(plan.cleanup!.paths).toContain('tasks/T-0001-history/TASK.md');
    expectOriginalsPreserved(f);
    corruptHistory(f, corruption);
    const report = cleanupLegacyTracking(f.root, execute ? { execute: true, planHash: plan.planHash } : {});
    expect(report).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'STORE_LEGACY_HISTORY_INVALID' })] });
    expectOriginalsPreserved(f);
  });

  it.each(['raw source', 'capsule projection'] as const)('preserves committed outcome but reports unavailable authority after %s corruption', (corruption) => {
    const f = fixture(false);
    let observedCommit = false;
    const report = executeProjectStoreCutover(f.root, { planHash: f.planHash, knownWritersStopped: true }, {
      afterPhase(phase) {
        if (phase !== 'committed') return;
        observedCommit = true;
        corruptHistory(f, corruption);
        throw new Error('Injected failure after binding commit.');
      }
    });
    expect(observedCommit).toBe(true);
    expect(report).toMatchObject({ ok: false, authority: 'unavailable', activationChanged: true, domainWrites: true,
      transition: { phase: 'committed' }, recovery: { required: true },
      issues: [expect.objectContaining({ code: 'STORE_COMMITTED_RECOVERY_REQUIRED' })] });
    expect(fs.existsSync(f.dbPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(f.root, PROJECT_STORE_BINDING_PATH), 'utf8')).store).toEqual(report.store);
    expect(resolveProjectStoreAuthority(f.root).backend).toBe('sqlite');
    expectOriginalsPreserved(f);
  });
});
