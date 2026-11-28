import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitProjectConfig } from '../../src/init/model';
import { privateEvidenceArtifactRef, privateEvidenceBindingPaths, writePrivateEvidenceManifest } from '../../src/evidence/private-manifest';
import { parseEvidenceIndexText } from '../../src/services/evidence-list';
import { createLegacyFileReader } from '../../src/storage/legacy-file-reader';
import { captureLegacySources, digest, LEGACY_IMPORT_LIMITS } from '../../src/storage/legacy-import-capture';
import { projectLegacyImport } from '../../src/storage/legacy-import-project';
import { executeLegacyImport, planLegacyImport } from '../../src/storage/legacy-import';
import { openSqliteCapsuleReader } from '../../src/storage/sqlite-reader';
import { sqliteDriver } from '../../src/storage/sqlite-runtime';
import * as sqliteStore from '../../src/storage/sqlite-store';

const roots: string[] = [];
const dbPath = '.hadara/store/staging/legacy.sqlite3';
const projectId = 'legacy-import-test';

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-legacy-import-'));
  roots.push(root);
  capsule(root);
  write(root, 'docs/TASK_BOARD.md', '# Board\n\n| ID | Title | Status | Capsule | Notes | Extra |\n|---|---|---|---|---|---|\n| T-0001 | Fixture | Done | tasks/T-0001-fixture | Original note | Keep extra |\n');
  return root;
}

function capsule(root: string, name = 'T-0001-fixture'): string {
  const relative = `tasks/${name}`;
  write(root, `${relative}/TASK.md`, `# ${name.slice(0, 6)} Fixture\n\n## Identity\n\n| Field | Value |\n|---|---|\n| Status | Done |\n\n## Goal\n\nRetain original intent.\n\n## Acceptance\n\n| ID | Criterion | State | Evidence |\n|---|---|---|---|\n| AC-inline | Inline criterion. | Pending | |\n`);
  write(root, `${relative}/HANDOFF.md`, '# Handoff\n\n## Post-Close Continuation\n\n| Step | Disposition | Create Task | Reason | Required Reading |\n|---|---|---|---|---|\n| Review existing delivery. | actionable | no | Operator work. | docs/ROADMAP.md |\n');
  write(root, `${relative}/EVIDENCE.md`, '# Historical projection\n');
  write(root, `${relative}/evidence.jsonl`, '');
  return relative;
}

function write(root: string, relative: string, data: string | Buffer): void {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

function v1(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { schemaVersion: 'hadara.evidence.v1', time: '2025-01-01T00:00:00Z', taskId: 'T-0001', kind: 'test-log', summary: 'A historical failure.', result: 'failed', visibility: 'public', ...overrides };
}

function v2(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { schemaVersion: 'hadara.evidence.v2', id: 'ev:T-0001:0123456789abcdef01234567', fingerprint: digest('record'), idSource: 'persisted', idStability: 'durable', time: '2025-01-02T00:00:00Z', taskId: 'T-0001', category: 'validation', outcome: 'passed', summary: 'Recorded pass.', visibility: 'public', artifacts: [], tags: [], legacy: { kind: 'test-log', result: 'passed' }, ...overrides };
}

function plan(root: string) { return planLegacyImport(root, { projectId, dbPath }); }
function execute(root: string, planHash = plan(root).planHash!) { return executeLegacyImport(root, { projectId, dbPath, planHash }); }
function input(root: string) { return projectLegacyImport(captureLegacySources(root), projectId); }

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('lossless staged legacy import', () => {
  it('preserves sidecar precedence, unknown bytes, Board extra cells, and authored semantics without changing the source', () => {
    const root = fixture();
    const acceptance = '# Acceptance\n\n| ID | Criterion | State | Required | Deferrable | Evidence | Reference |\n|---|---|---|---|---|---|---|\n| AC-7 | Explicit exception. | Deferred | Yes | Yes | | D-7 |\n';
    write(root, 'tasks/T-0001-fixture/ACCEPTANCE.md', acceptance);
    write(root, 'tasks/T-0001-fixture/PLAN.md', '# Exact sidecar plan\r\n\r\nUnknown content.\r\n');
    write(root, 'tasks/T-0001-fixture/RISKS.md', '# Risks\n\nKeep the raw wording.\n');
    write(root, 'tasks/T-0001-fixture/TESTS.md', '| Check | Required? | Latest Result | Evidence | Custom |\n|---|---|---|---|---|\n| Linux | Yes | Failed | | preserve |\n');
    const unknown = Buffer.from([0, 0xff, 13, 10, 42]);
    write(root, 'tasks/T-0001-fixture/extension/custom.bin', unknown);
    fs.mkdirSync(path.join(root, 'tasks/T-0001-fixture/retained-empty-directory'));
    const before = captureLegacySources(root);
    const observed = createLegacyFileReader(root).readSnapshot({ kind: 'task', taskId: 'T-0001', includePrivate: true }).snapshot!;
    const planned = plan(root);
    expect(planned).toMatchObject({ ok: true, writes: [], counts: { tasks: 1, evidence: 0 }, stagedOnly: true, restoreQualified: false });
    expect(fs.existsSync(path.join(root, '.hadara'))).toBe(false);
    const staged = execute(root, planned.planHash);
    expect(staged).toMatchObject({ ok: true, writes: [dbPath], reused: false });
    expect(captureLegacySources(root).inventoryDigest).toBe(before.inventoryDigest);
    const reader = openSqliteCapsuleReader(path.join(root, dbPath));
    try {
      const read = reader.readSnapshot({ kind: 'task', taskId: 'T-0001' }).snapshot!;
      expect(read.authored).toEqual(observed.authored);
      expect(read.lifecycle).toEqual(observed.lifecycle);
      expect(read.authored.handoff[0].normalized).toEqual({ disposition: 'actionable', createTaskAllowed: false });
      expect(read.contentRevision.persisted).toBe(true);
    } finally { reader.close(); }
    const { DatabaseSync } = sqliteDriver();
    const db = new DatabaseSync(path.join(root, dbPath), { readOnly: true });
    try {
      const blob = db.prepare('SELECT bytes, visibility FROM import_sources WHERE relative_path=?').get('tasks/T-0001-fixture/extension/custom.bin')!;
      expect(Buffer.from(blob.bytes as Uint8Array)).toEqual(unknown);
      expect(blob.visibility).toBe('private-raw');
      const rows = JSON.parse(String(db.prepare('SELECT board_rows_json FROM capsule_revisions').get()!.board_rows_json));
      expect(rows[0].cells.slice(4)).toEqual(['Original note', 'Keep extra']);
      const inventory = String(db.prepare('SELECT private_inventory_manifest FROM import_runs').get()!.private_inventory_manifest);
      expect(digest(inventory)).toBe(staged.inventoryDigest);
      expect(JSON.parse(inventory).directories).toContain('project:tasks/T-0001-fixture/retained-empty-directory');
    } finally { db.close(); }
  });

  it('keeps physical lines separate from compatibility IDs, preserving invalid rows and duplicate evidence', () => {
    const root = fixture();
    const raw = `\n\n  ${JSON.stringify(v1({ extra: { unknown: true } }))}\r\nnot-json\r\n${JSON.stringify(v2())}\r\n${JSON.stringify(v2({ summary: 'Conflicting repeated ID.' }))}\r\n`;
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', raw);
    const projected = input(root);
    expect(projected.evidence).toHaveLength(4);
    expect(projected.evidence[0]).toMatchObject({ physicalLine: 3, parserLine: 1, legacyId: parseEvidenceIndexText(raw, 'T-0001').records[0].id });
    expect(projected.evidence[0].rawJson.startsWith('  ')).toBe(true);
    expect(projected.evidence[1].projection).toBeNull();
    expect(projected.unresolved.map((ref) => ref.reason)).toContain('EVIDENCE_ROW_INVALID');
    expect(projected.unresolved.filter((ref) => ref.reason === 'DUPLICATE_EVIDENCE_ID')).toHaveLength(2);
    expect(execute(root).ok).toBe(true);
  });

  it('characterizes historical timestamp-only v1 rows without silently inventing their observation time', () => {
    const root = fixture();
    // The real T-0043..T-0055 history contains 37 rows with timestamp instead of
    // the v1 contract's time. The existing public parser rejects them too.
    const historical = v1({ timestamp: '2025-01-01T00:00:00Z' });
    delete historical.time;
    const raw = `${JSON.stringify(historical)}\n`;
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', raw);
    expect(parseEvidenceIndexText(raw, 'T-0001')).toMatchObject({ records: [], issues: [expect.objectContaining({ code: 'EVIDENCE_RECORD_INVALID' })] });
    const projected = input(root);
    expect(projected.evidence).toHaveLength(1);
    expect(projected.evidence[0]).toMatchObject({ projection: null, physicalLine: 1, rawJson: JSON.stringify(historical) });
    expect(projected.unresolved).toContainEqual(expect.objectContaining({ reason: 'EVIDENCE_ROW_INVALID' }));
    expect(execute(root)).toMatchObject({ ok: true, resolutionState: 'needs-resolution', counts: { evidence: 1, validEvidence: 0, invalidEvidence: 1 } });
  });

  it('retains capsules without TASK.md and all four historical missing-index cases as unresolved', () => {
    const root = fixture();
    for (const alias of ['T-0003', 'T-0006', 'T-0007']) capsule(root, `${alias}-incomplete`);
    for (const entry of fs.readdirSync(path.join(root, 'tasks'))) fs.unlinkSync(path.join(root, 'tasks', entry, 'evidence.jsonl'));
    fs.unlinkSync(path.join(root, 'tasks/T-0007-incomplete/TASK.md'));
    const planned = plan(root);
    expect(planned).toMatchObject({ ok: true, resolutionState: 'needs-resolution', counts: { tasks: 4 } });
    expect(planned.issues).toContainEqual(expect.objectContaining({ code: 'MISSING_EVIDENCE_INDEX', count: 4 }));
    expect(planned.issues).toContainEqual(expect.objectContaining({ code: 'MISSING_CAPSULE_DOCUMENT', count: 1 }));
    expect(execute(root).ok).toBe(true);
  });

  it('refuses alias collisions instead of selecting the first directory', () => {
    const root = fixture();
    capsule(root, 'T-0001-conflict');
    expect(plan(root)).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'IMPORT_ALIAS_COLLISION' })] });
    expect(fs.existsSync(path.join(root, '.hadara/store'))).toBe(false);
  });

  it('retains unknown lifecycle text as an unresolved migration condition without changing its meaning', () => {
    const root = fixture();
    const taskPath = path.join(root, 'tasks/T-0001-fixture/TASK.md');
    fs.writeFileSync(taskPath, fs.readFileSync(taskPath, 'utf8').replace('| Status | Done |', '| Status | Operator-custom-status |'));
    const projected = input(root);
    expect(projected.capsules[0].snapshot.lifecycle).toMatchObject({ recordedStatus: null, rawStatus: 'Operator-custom-status' });
    expect(plan(root)).toMatchObject({ ok: true, resolutionState: 'needs-resolution', issues: [expect.objectContaining({ code: 'CAPSULE_LIFECYCLE_UNRESOLVED' })] });
    expect(execute(root).ok).toBe(true);
  });

  it('rejects stale plans and verifies exact retries without overwriting a changed target', () => {
    const root = fixture();
    const original = plan(root);
    write(root, 'tasks/T-0001-fixture/new-source.txt', 'New inventory source.');
    expect(execute(root, original.planHash)).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'IMPORT_PLAN_STALE' })] });
    const first = execute(root);
    expect(first.ok).toBe(true);
    const database = fs.readFileSync(path.join(root, dbPath));
    const repeated = execute(root, first.planHash);
    expect(repeated).toMatchObject({ ok: true, writes: [], reused: true, receipt: first.receipt });
    expect(fs.readFileSync(path.join(root, dbPath))).toEqual(database);
    capsule(root, 'T-0002-later');
    expect(plan(root)).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'IMPORT_TARGET_CONFLICT' })] });
    expect(fs.readFileSync(path.join(root, dbPath))).toEqual(database);
    const next = planLegacyImport(root, { projectId, dbPath: '.hadara/store/staging/later.sqlite3' });
    expect(next.counts?.tasks).toBe(2);
  });

  it('classifies artifact binding, missing material, and traversal without reading outside the capsule', () => {
    const root = fixture();
    write(root, 'tasks/T-0001-fixture/artifacts/result.txt', 'Expected bytes.');
    write(root, 'outside.txt', 'Must not be treated as an artifact.');
    const artifacts = [
      { path: 'artifacts/result.txt', sha256: digest('Expected bytes.'), byteLength: 15 },
      { path: 'artifacts/result.txt', sha256: digest('different'), byteLength: 9 },
      { path: 'artifacts/missing.txt' },
      { path: '../../outside.txt' },
      { path: 'artifacts/result.txt' }
    ].map((ref) => ({ ...ref, visibility: 'public', artifactType: 'test-log' }));
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(v2({ artifacts }))}\n`);
    const projected = input(root);
    expect(projected.artifactRefs.map((ref) => ref.availability)).toEqual(['verified', 'corrupt', 'missing', 'missing', 'present-unverified']);
    expect(projected.sources.some((source) => source.path === 'outside.txt')).toBe(false);
    expect(projected.unresolved.map((ref) => ref.reason)).toEqual(expect.arrayContaining(['ARTIFACT_BINDING_MISMATCH', 'ARTIFACT_MISSING', 'ARTIFACT_PATH_UNSAFE']));
    expect(execute(root).ok).toBe(true);
  });

  it('records missing and ambiguous structured, fingerprint, and relation references without manufacturing evidence', () => {
    const root = fixture();
    const missing = 'ev:T-9999:0123456789abcdef01234567';
    write(root, 'tasks/T-0001-fixture/ACCEPTANCE.md', `| ID | Criterion | State | Evidence |\n|---|---|---|---|\n| AC-1 | Missing historical proof. | Met | ${missing} |\n`);
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(v2({ tags: [`resolves:${missing}`], closeEvidenceSnapshot: { evidenceRefsUsedForReadiness: [missing] } }))}\n`);
    const projected = input(root);
    expect(projected.evidence).toHaveLength(1);
    expect(projected.unresolved.filter((ref) => ref.reference === missing)).toHaveLength(3);
    const staged = execute(root);
    expect(staged).toMatchObject({ ok: true, resolutionState: 'needs-resolution' });
    const reader = openSqliteCapsuleReader(path.join(root, dbPath));
    try { expect(reader.inspect().tasks[0]).toMatchObject({ migrationState: 'needs-resolution', unresolvedReferenceCount: 3 }); }
    finally { reader.close(); }
  });

  it('persists unique evidence relationships by internal identity while preserving legacy markers', () => {
    const root = fixture();
    const failed = v2({ outcome: 'failed', legacy: { kind: 'test-log', result: 'failed' } });
    const repaired = v2({ id: 'ev:T-0001:abcdef0123456789abcdef01', tags: [`resolves:${failed.id}`, `supersedes:${failed.id}`] });
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(failed)}\n${JSON.stringify(repaired)}\n`);
    const projected = input(root);
    expect(projected.relations).toEqual([
      { sourceRecordId: projected.evidence[1].recordId, targetRecordId: projected.evidence[0].recordId, kind: 'resolves', rawReference: failed.id },
      { sourceRecordId: projected.evidence[1].recordId, targetRecordId: projected.evidence[0].recordId, kind: 'supersedes', rawReference: failed.id }
    ]);
    expect(execute(root).counts?.evidenceRelations).toBe(2);
    const { DatabaseSync } = sqliteDriver();
    const db = new DatabaseSync(path.join(root, dbPath), { readOnly: true });
    try { expect(db.prepare('SELECT COUNT(*) AS total FROM evidence_relations').get()?.total).toBe(2); }
    finally { db.close(); }
  });

  it('does not sweep unlinked private stores and never exposes private raw text in public reports', () => {
    const root = fixture();
    const portable = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-unrelated-private-'));
    roots.push(portable);
    vi.stubEnv('HADARA_HOME', portable);
    write(portable, 'data/private-evidence/T-0001/manifest.jsonl', 'Unrelated project secret bytes.');
    write(portable, 'data/private-evidence/T-0001/private.bin', Buffer.from([0xff, 1, 2]));
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(v1({ visibility: 'private', summary: 'A private observation.', evidencePath: '/outside/operator-private.log', secret: 'raw private field' }))}\n`);
    const captured = captureLegacySources(root);
    expect(captured.sources.every((source) => source.owner === 'project')).toBe(true);
    const planned = plan(root);
    expect(planned.counts).toMatchObject({ privateEvidence: 1, privateSourcesUnresolved: 1 });
    expect(JSON.stringify(planned)).not.toMatch(/private observation|operator-private|raw private|Unrelated project/);
    const staged = execute(root);
    expect(staged.ok).toBe(true);
    const reader = openSqliteCapsuleReader(path.join(root, dbPath));
    try { expect(reader.readSnapshot({ kind: 'task', taskId: 'T-0001' }).snapshot?.evidence).toEqual([]); }
    finally { reader.close(); }
  });

  it('imports only explicitly bound private manifest/blob pairs with two-way identity and byte verification', () => {
    const root = fixture();
    const privateBytes = Buffer.from([0, 0xff, 23, 10]);
    write(root, 'private-input.bin', privateBytes);
    const evidenceId = String(v2().id);
    const manifest = writePrivateEvidenceManifest({ projectRoot: root, taskId: 'T-0001', evidenceId, kind: 'note', summary: 'Private raw bytes.', result: 'passed', sourcePath: 'private-input.bin', time: '2025-01-02T00:00:00Z' })!;
    const reference = privateEvidenceArtifactRef(manifest);
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(v2({ visibility: 'private', privateArtifact: reference }))}\n`);
    write(root, '.hadara/local/portable/data/private-evidence/T-0001/unrelated.bin', 'Unrelated private content.');
    const projected = input(root);
    expect(projected.sources.filter((source) => source.owner === 'private-store')).toHaveLength(2);
    expect(projected.sources.some((source) => source.path.endsWith('manifest.jsonl') || source.path.endsWith('unrelated.bin'))).toBe(false);
    expect(projected.artifactRefs).toEqual([expect.objectContaining({ visibility: 'private', availability: 'verified', observedSha256: digest(privateBytes), observedByteLength: privateBytes.length })]);
    expect(projected.unresolved).toEqual([]);
    const result = execute(root);
    expect(result).toMatchObject({ ok: true, counts: { privateEvidence: 1, privateSourcesUnresolved: 0 } });
    expect(JSON.stringify(result)).not.toContain(reference.manifestId);
    const reader = openSqliteCapsuleReader(path.join(root, dbPath));
    try {
      expect(reader.readSnapshot({ kind: 'task', taskId: 'T-0001' }).snapshot?.evidence).toEqual([]);
      const privateRead = reader.readSnapshot({ kind: 'task', taskId: 'T-0001', includePrivate: true });
      expect(privateRead.snapshot?.evidence[0].artifacts[0]).toMatchObject({ visibility: 'private', availability: 'verified' });
      expect(JSON.stringify(privateRead)).not.toContain(reference.manifestId);
    } finally { reader.close(); }
  });

  it.each(['foreign-manifest', 'missing-blob', 'changed-blob'] as const)('retains explicit unresolved private evidence for %s', (failure) => {
    const root = fixture();
    write(root, 'private-input.bin', Buffer.from([0xff, 11]));
    const manifest = writePrivateEvidenceManifest({ projectRoot: root, taskId: 'T-0001', evidenceId: String(v2().id), kind: 'note', summary: 'Private bytes.', result: 'passed', sourcePath: 'private-input.bin', time: '2025-01-02T00:00:00Z' })!;
    const reference = privateEvidenceArtifactRef(manifest);
    write(root, 'tasks/T-0001-fixture/evidence.jsonl', `${JSON.stringify(v2({ visibility: 'private', privateArtifact: reference }))}\n`);
    const binding = privateEvidenceBindingPaths('T-0001', reference.manifestId);
    const portable = path.join(root, '.hadara/local/portable');
    if (failure === 'foreign-manifest') write(portable, binding.manifestPath, JSON.stringify({ ...manifest, evidenceId: 'ev:T-0001:ffffffffffffffffffffffff' }));
    if (failure === 'missing-blob') fs.unlinkSync(path.join(portable, binding.artifactPath));
    if (failure === 'changed-blob') write(portable, binding.artifactPath, 'Tampered bytes.');
    const projected = input(root);
    expect(projected.unresolved).toHaveLength(1);
    expect(projected.unresolved[0].reason).toBe(failure === 'foreign-manifest' ? 'PRIVATE_MANIFEST_BINDING_INVALID' : failure === 'missing-blob' ? 'PRIVATE_ARTIFACT_MISSING' : 'PRIVATE_ARTIFACT_BINDING_MISMATCH');
    if (failure === 'foreign-manifest') expect(projected.sources.some((source) => source.owner === 'private-store' && source.path.endsWith('.bin'))).toBe(false);
    expect(execute(root)).toMatchObject({ ok: true, resolutionState: 'needs-resolution' });
  });

  it('refuses symlinks and unsafe destinations without following or changing their targets', () => {
    const root = fixture();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-import-outside-'));
    roots.push(outside);
    write(outside, 'keep.txt', 'Keep outside bytes.');
    fs.symlinkSync(path.join(outside, 'keep.txt'), path.join(root, 'tasks/T-0001-fixture/link.txt'));
    expect(plan(root).issues[0].code).toBe('IMPORT_SYMLINK_REJECTED');
    fs.unlinkSync(path.join(root, 'tasks/T-0001-fixture/link.txt'));
    expect(planLegacyImport(root, { projectId, dbPath: 'tasks/overwrite.sqlite3' }).issues[0].code).toBe('IMPORT_TARGET_INVALID');
    expect(planLegacyImport(root, { projectId, dbPath: '.hadara/store/staging/../escape.sqlite3' }).issues[0].code).toBe('IMPORT_TARGET_INVALID');
    fs.mkdirSync(path.join(root, '.hadara'));
    fs.symlinkSync(outside, path.join(root, '.hadara/store'));
    expect(plan(root).issues[0].code).toBe('IMPORT_SYMLINK_REJECTED');
    expect(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8')).toBe('Keep outside bytes.');
  });

  it('validates existing Init v1 identity and rejects malformed or secret-bearing identity inputs', () => {
    const root = fixture();
    write(root, '.hadara/project.json', JSON.stringify(createInitProjectConfig('another-project', 'minimal')));
    expect(plan(root).issues[0].code).toBe('IMPORT_PROJECT_ID_MISMATCH');
    write(root, '.hadara/project.json', '{malformed');
    expect(plan(root).issues[0].code).toBe('IMPORT_PROJECT_CONFIG_INVALID');
    const secret = `sk-proj-${'Z'.repeat(30)}`;
    const report = planLegacyImport(root, { projectId: secret, dbPath });
    expect(report.issues[0].code).toBe('IMPORT_INPUT_SECRET_REJECTED');
    expect(JSON.stringify(report)).not.toContain(secret);
  });

  it('checks the final inventory at publication and removes only its unpublished staging file on drift', () => {
    const root = fixture();
    const planned = plan(root);
    const actual = sqliteStore.writeStagedLegacyImport;
    vi.spyOn(sqliteStore, 'writeStagedLegacyImport').mockImplementation((target, data, options) => actual(target, data, {
      ...options,
      beforePublish: () => {
        write(root, 'tasks/T-0001-fixture/concurrent.txt', 'Changed during import.');
        options?.beforePublish?.();
      }
    }));
    const result = execute(root, planned.planHash);
    expect(result).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'IMPORT_SOURCE_CHANGED' })] });
    expect(fs.existsSync(path.join(root, dbPath))).toBe(false);
    expect(fs.readdirSync(path.join(root, '.hadara/store/staging'))).toEqual([]);
    expect(fs.readFileSync(path.join(root, 'tasks/T-0001-fixture/concurrent.txt'), 'utf8')).toBe('Changed during import.');
  });

  it('reports a preserved published store when a post-publication completion step fails', () => {
    const root = fixture();
    const actual = sqliteStore.writeStagedLegacyImport;
    const spy = vi.spyOn(sqliteStore, 'writeStagedLegacyImport').mockImplementation((target, data, options) => actual(target, data, {
      ...options,
      onPublished: () => { options?.onPublished?.(); throw new Error('Completion failure with a private locator.'); }
    }));
    const result = execute(root);
    expect(result).toMatchObject({ ok: false, writes: [dbPath], reused: false, receipt: expect.objectContaining({ projectId }), issues: [expect.objectContaining({ code: 'STORE_PUBLISHED_WITH_WARNING', severity: 'warning' })] });
    expect(JSON.stringify(result)).not.toContain('private locator');
    expect(fs.existsSync(path.join(root, dbPath))).toBe(true);
    spy.mockRestore();
    expect(execute(root)).toMatchObject({ ok: true, writes: [], reused: true, receipt: result.receipt });
  });

  it('retains undecodable authored bytes and blocks oversized source reads before allocation', () => {
    const root = fixture();
    const invalid = Buffer.from([0xff, 0xfe, 65]);
    write(root, 'tasks/T-0001-fixture/CUSTOM.md', invalid);
    expect(plan(root).issues).toContainEqual(expect.objectContaining({ code: 'SOURCE_UTF8_INVALID' }));
    expect(input(root).sources.find((source) => source.path.endsWith('/CUSTOM.md'))?.bytes).toEqual(invalid);
    const oversized = path.join(root, 'tasks/T-0001-fixture/oversized.bin');
    const fd = fs.openSync(oversized, 'w');
    try { fs.ftruncateSync(fd, LEGACY_IMPORT_LIMITS.fileBytes + 1); } finally { fs.closeSync(fd); }
    expect(plan(root)).toMatchObject({ ok: false, writes: [], issues: [expect.objectContaining({ code: 'IMPORT_LIMIT_EXCEEDED' })] });
  });
});
