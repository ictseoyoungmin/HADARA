import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEvidenceCollectReport } from '../../src/cli/evidence-json';
import { resolveHadaraPaths } from '../../src/core/paths';
import { validateSchema } from '../../src/core/schema';
import { appendEvidenceWithResult, EvidenceIdempotencyArtifactConflictError, EvidenceRecordingAttachmentUnsupportedError, type EvidenceV2IndexRecord } from '../../src/evidence/evidence';
import { isBoundPrivateEvidenceManifest, isPrivateEvidenceArtifactRef, listPrivateEvidenceManifests, privateEvidenceBindingPaths, type PrivateEvidenceArtifactRef } from '../../src/evidence/private-manifest';
import { createEvidenceLintReport } from '../../src/services/evidence-lint';
import { createEvidenceListReport } from '../../src/services/evidence-list';
import { createTaskReadReport } from '../../src/services/task-read-model';
import { createLegacyFileReader } from '../../src/storage/legacy-file-reader';
import { createTaskCapsule } from '../../src/task/task-capsule';

const roots: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-private-binding-'));
  roots.push(root);
  const task = createTaskCapsule(root, 'Bound private evidence');
  const content = 'private bytes token=fixture-secret';
  fs.writeFileSync(path.join(root, 'private.log'), content);
  const input = { taskId: task.id, kind: 'command-log' as const, path: 'private.log', summary: 'Private check completed.', result: 'passed' as const, visibility: 'private' as const, idempotencyKey: 'private-check' };
  return { root, task, content, input, paths: resolveHadaraPaths({ projectRoot: root }) };
}

describe('canonical private evidence binding', () => {
  it('retains verified identity-bound bytes while every public projection omits the storage binding', () => {
    const { root, task, content, input, paths } = fixture();
    const collected = createEvidenceCollectReport(root, input);
    expect(collected.ok).toBe(true);
    const rawText = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8');
    const record = JSON.parse(rawText.trim()) as EvidenceV2IndexRecord;
    const reference = record.privateArtifact!;
    expect(isPrivateEvidenceArtifactRef(reference)).toBe(true);
    expect(reference).toMatchObject({ sha256: `sha256:${crypto.createHash('sha256').update(content).digest('hex')}`, byteLength: Buffer.byteLength(content) });
    const bindingPaths = privateEvidenceBindingPaths(task.id, reference.manifestId);
    const manifest = JSON.parse(fs.readFileSync(path.join(paths.portableRoot, bindingPaths.manifestPath), 'utf8'));
    expect(validateSchema('hadara.privateEvidence.v2', manifest).ok).toBe(true);
    expect(isBoundPrivateEvidenceManifest(manifest, { taskId: task.id, evidenceId: record.id, reference })).toBe(true);
    expect(fs.readFileSync(path.join(paths.portableRoot, bindingPaths.artifactPath), 'utf8')).toBe(content);
    expect(listPrivateEvidenceManifests(root, task.id)).toEqual([expect.objectContaining({ schemaVersion: 'hadara.privateEvidence.v1', evidenceId: reference.manifestId })]);
    expect(rawText).not.toContain('data/private-evidence/');
    expect(rawText).not.toContain(root);
    expect(rawText).not.toContain(content);

    const projections = [
      collected,
      createEvidenceCollectReport(root, input),
      createEvidenceListReport(root, { taskId: task.id, includePrivate: true }),
      createEvidenceLintReport(root, task.id),
      createTaskReadReport(root, task.id, { includePrivate: true }),
      createLegacyFileReader(root).readSnapshot({ kind: 'task', taskId: task.id, includePrivate: true }),
      fs.readFileSync(path.join(task.dir, 'EVIDENCE.md'), 'utf8')
    ];
    for (const projection of projections) {
      const text = JSON.stringify(projection);
      expect(text).not.toContain('privateArtifact');
      expect(text).not.toContain(reference.manifestId);
      expect(text).not.toContain(reference.sha256);
      expect(text).not.toContain('data/private-evidence/');
      expect(text).not.toContain(content);
    }
  });

  it('replays one bound recording without duplicate artifacts and rejects changed private bytes', () => {
    const { root, task, input, paths } = fixture();
    const first = appendEvidenceWithResult(root, input);
    const privateDir = path.join(paths.dataRoot, 'private-evidence', task.id);
    const files = fs.readdirSync(privateDir).sort();
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));
    const replay = appendEvidenceWithResult(root, input);
    expect(replay).toMatchObject({ existing: true, jsonlAppended: false, evidence: first.evidence });
    expect(fs.readdirSync(privateDir).sort()).toEqual(files);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
    fs.writeFileSync(path.join(root, 'private.log'), 'different private bytes');
    expect(() => appendEvidenceWithResult(root, input)).toThrow(EvidenceIdempotencyArtifactConflictError);
    expect(fs.readdirSync(privateDir).sort()).toEqual(files);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
  });

  it('does not append a canonical reference if immutable manifest preparation fails', () => {
    const { root, task, input, paths } = fixture();
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));
    const privateDir = path.join(paths.dataRoot, 'private-evidence', task.id);
    const originalOpen = fs.openSync;
    vi.spyOn(fs, 'openSync').mockImplementation((file, flags, mode) => {
      if (typeof file === 'string' && file.startsWith(`${privateDir}${path.sep}`) && file.endsWith('.json')) throw new Error('Injected manifest preparation failure.');
      return originalOpen(file, flags, mode);
    });

    const report = createEvidenceCollectReport(root, input);
    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_EVIDENCE_STORAGE_FAILED' }));
    expect(JSON.stringify(report)).not.toContain(privateDir);
    expect(JSON.stringify(report)).not.toContain('pev_');
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
    expect(listPrivateEvidenceManifests(root, task.id)).toEqual([]);
    // The completed unreferenced blob is retained for explicit recovery.
    expect(fs.readdirSync(privateDir)).toEqual([expect.stringMatching(/^pev_[a-f0-9]{32}\.bin$/)]);
  });

  it.each(['missing-blob', 'tampered-blob', 'missing-manifest', 'wrong-manifest-identity'] as const)('fails replay without repairing canonical or private state after %s', (damage) => {
    const { root, task, input, paths, content } = fixture();
    const first = appendEvidenceWithResult(root, input).evidence as EvidenceV2IndexRecord;
    const relative = privateEvidenceBindingPaths(task.id, first.privateArtifact!.manifestId);
    const blobPath = path.join(paths.portableRoot, relative.artifactPath);
    const manifestPath = path.join(paths.portableRoot, relative.manifestPath);
    if (damage === 'missing-blob') fs.unlinkSync(blobPath);
    if (damage === 'tampered-blob') fs.writeFileSync(blobPath, 'x'.repeat(Buffer.byteLength(content)));
    if (damage === 'missing-manifest') fs.unlinkSync(manifestPath);
    if (damage === 'wrong-manifest-identity') {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, evidenceId: `ev:${task.id}:${'f'.repeat(24)}` }));
    }
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));
    const privateDir = path.dirname(blobPath);
    const privateFiles = fs.readdirSync(privateDir).map((name) => [name, fs.readFileSync(path.join(privateDir, name)).toString('hex')]);

    const replay = createEvidenceCollectReport(root, input);

    expect(replay.ok).toBe(false);
    expect(replay.issues).toContainEqual(expect.objectContaining({ code: damage.startsWith('missing-') ? 'PRIVATE_EVIDENCE_STORAGE_UNAVAILABLE' : 'PRIVATE_EVIDENCE_STORAGE_CORRUPT' }));
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
    expect(fs.readdirSync(privateDir).map((name) => [name, fs.readFileSync(path.join(privateDir, name)).toString('hex')])).toEqual(privateFiles);
    expect(JSON.stringify(replay)).not.toContain(first.privateArtifact!.manifestId);
  });

  it('rejects private storage symlinks before appending canonical evidence', () => {
    const { root, task, input, paths } = fixture();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-private-outside-'));
    roots.push(outside);
    fs.mkdirSync(path.join(paths.dataRoot, 'private-evidence'), { recursive: true });
    fs.symlinkSync(outside, path.join(paths.dataRoot, 'private-evidence', task.id), 'dir');
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));

    const report = createEvidenceCollectReport(root, input);

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_EVIDENCE_STORAGE_UNSAFE' }));
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('preserves metadata-only private evidence as unavailable without guessing a binding', () => {
    const { root, task, input, paths } = fixture();
    const report = createEvidenceCollectReport(root, { ...input, path: '../outside-private.log' });
    expect(report.ok).toBe(true);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_EVIDENCE_SOURCE_UNAVAILABLE', severity: 'warning' }));
    const record = JSON.parse(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'), 'utf8').trim());
    expect(record).not.toHaveProperty('privateArtifact');
    expect(fs.existsSync(path.join(paths.dataRoot, 'private-evidence', task.id))).toBe(false);
  });

  it('does not relax strict recording attachment rejection', () => {
    const { root, task, input, paths } = fixture();
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));
    expect(() => appendEvidenceWithResult(root, { ...input, recordingRequestId: 'strict-request' })).toThrow(EvidenceRecordingAttachmentUnsupportedError);
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
    expect(fs.existsSync(path.join(paths.dataRoot, 'private-evidence', task.id))).toBe(false);
  });

  it('rejects a manifest beyond the replay read bound before appending a canonical reference', () => {
    const { root, task, input } = fixture();
    const before = fs.readFileSync(path.join(task.dir, 'evidence.jsonl'));

    const report = createEvidenceCollectReport(root, { ...input, summary: 'x'.repeat(1024 * 1024 + 1) });

    expect(report.ok).toBe(false);
    expect(report.issues).toContainEqual(expect.objectContaining({ code: 'PRIVATE_EVIDENCE_STORAGE_INVALID' }));
    expect(fs.readFileSync(path.join(task.dir, 'evidence.jsonl'))).toEqual(before);
  });

  it('rejects unsafe locators and mismatched canonical manifest identity', () => {
    const { root, task, input, paths } = fixture();
    const result = appendEvidenceWithResult(root, input);
    const record = result.evidence as EvidenceV2IndexRecord;
    const reference = record.privateArtifact as PrivateEvidenceArtifactRef;
    const bindingPaths = privateEvidenceBindingPaths(task.id, reference.manifestId);
    const manifest = JSON.parse(fs.readFileSync(path.join(paths.portableRoot, bindingPaths.manifestPath), 'utf8'));
    expect(isPrivateEvidenceArtifactRef({ ...reference, manifestId: '../foreign' })).toBe(false);
    expect(() => privateEvidenceBindingPaths('../foreign', reference.manifestId)).toThrow();
    expect(isBoundPrivateEvidenceManifest(manifest, { taskId: task.id, evidenceId: `ev:${task.id}:${'f'.repeat(24)}`, reference })).toBe(false);
    expect(isBoundPrivateEvidenceManifest({ ...manifest, storage: { ...manifest.storage, relativePath: 'data/private-evidence/other.bin' } }, { taskId: task.id, evidenceId: record.id, reference })).toBe(false);
  });
});
