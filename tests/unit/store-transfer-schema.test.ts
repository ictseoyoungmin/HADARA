import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSchema, validateSchema } from '../../src/core/schema';
import { VALIDATION_OPERATIONAL_SOURCE_POLICY } from '../../src/evidence/validation-attempt';
import { exportOperationalBundleReport, importOperationalBundleReport, inspectOperationalBundleReport, parseOperationalImportRequest, verifyOperationalBundleReport, type OperationalImportRequest } from '../../src/services/operational-exchange';
import { createOperationalBackupReport, inspectOperationalBackupReport, restoreOperationalBackupReport } from '../../src/services/operational-recovery';
import { operationalRecoveryPolicyReport } from '../../src/services/operational-recovery-policy';
import { createOperationalStoreReport } from '../../src/services/operational-store';
import { assertOperationalMutationContext, assertOperationalProjectIdentity } from '../../src/services/operational-store-input';
import { inspectOperationalWorkspaceReport } from '../../src/services/operational-workspace';
import { captureValidationSubject } from '../../src/services/validation-subject';
import { canonicalOperationalJson, operationalDigest, OPERATIONAL_DOMAIN_LIMITS, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import { assertOperationalImportReceipt, type OperationalImportReceipt } from '../../src/storage/operational-transfer-receipt';
import { readOperationalTransfer } from '../../src/storage/sqlite-operational-exchange';
import { createOperationalSqliteStore, openOperationalSqliteStore } from '../../src/storage/sqlite-operational-store';
import { validateOperationalTransferData } from '../../src/storage/sqlite-operational-transfer';
import type { OperationalMutationContext, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';
import { assertMutationContext, identityText } from '../../src/storage/sqlite-operational-validation';
import { sha256 } from '../../src/storage/sqlite-runtime';

const roots: string[] = [];
const projectId = 'project:s5-schema';
const dbPath = '.hadara/store/development/schema.sqlite3';
const privatePath = '.hadara/local/exchange/private';
const publicPath = '.hadara/exports/public';
let serial = 0;
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
function temporary(): string { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-transfer-schema-')); roots.push(root); return root; }
function check(value: { schemaVersion: string }): void { expect(validateSchema(value.schemaVersion, value).issues, JSON.stringify(value)).toEqual([]); }
function requestFile(root: string, value: unknown): string { const file = `request-${++serial}.json`; fs.writeFileSync(path.join(root, file), JSON.stringify(value)); return file; }
function context(identity: OperationalStoreIdentity, extra: Partial<OperationalMutationContext> = {}): OperationalMutationContext {
  const key = `schema-${++serial}`;
  return { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation, actorId: 'schema-author', workspaceId: 'schema-workspace', operationId: key, requestKey: key, ...extra };
}
function content(): OperationalCapsuleContent {
  return { title: 'Bounded transfer contract', goalMarkdown: 'Preserve real reports and their bounds.', scopeMarkdown: 'Selected capsule.', planMarkdown: 'Inspect the schema.', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The inspection passes.', origin: 'original', required: true, deferrable: false, status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'CHECK-1', label: 'Inspection', required: true, argvHash: sha256('inspection'), requiredProvenance: 'asserted', evidenceRefs: [] }], risks: [],
    handoff: [{ id: 'H-1', phase: 'pre-close', action: 'The inspection is complete.', disposition: 'terminal', createTaskAllowed: false, reason: 'No remaining work.', requiredReading: [], resolutionRefs: [] }] };
}
function fixture(identity = projectId, withObjects = true) {
  const root = temporary(); const env = { ...process.env }; for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  expect(spawnSync('git', ['init', '--quiet', root], { env }).status).toBe(0);
  fs.writeFileSync(path.join(root, 'source.txt'), 'Bounded schema source.\n');
  const created = createOperationalStoreReport(root, { dbPath, projectId: identity }); expect(created.ok, JSON.stringify(created.issues)).toBe(true);
  const store = openOperationalSqliteStore(path.join(root, dbPath), { expectedProjectId: identity, readOnly: false });
  const authored = content(); let taskId: string;
  try {
    taskId = store.mutate({ kind: 'capsule.create', content: authored }, context(created.store!)).receipt.taskId;
    if (withObjects) for (const visibility of ['public', 'private'] as const) store.mutate({ kind: 'evidence.append', taskId, evidence: {
      category: 'note', outcome: 'recorded', visibility, summary: `${visibility} material.`,
      attachments: [{ text: `${visibility} Unicode artifact 🐬\n`, visibility, artifactType: 'note' }] } }, context(created.store!));
  } finally { store.close(); }
  return { root, identity: created.store!, taskId: taskId!, authored };
}
function bundle(f: ReturnType<typeof fixture>, includePrivate = true) {
  const output = includePrivate ? privatePath : publicPath;
  const report = exportOperationalBundleReport(f.root, { dbPath, projectId: f.identity.projectId, taskIds: [f.taskId], output, includePrivate });
  expect(report.ok, JSON.stringify(report.issues)).toBe(true); return report;
}
function rewriteBundle(root: string, relative: string, change: (manifest: any) => void): any {
  const filename = path.join(root, relative, 'manifest.json'); const manifest = JSON.parse(fs.readFileSync(filename, 'utf8'));
  change(manifest); const { bundleDigest: _old, ...basis } = manifest; manifest.bundleDigest = operationalDigest(basis);
  fs.writeFileSync(filename, canonicalOperationalJson(manifest) + '\n'); return manifest;
}
function importRequest(identity: OperationalStoreIdentity): OperationalImportRequest {
  return { schemaVersion: 'hadara.store.import.request.v1', context: context(identity), bundlePath: privatePath, expectedBundleDigest: sha256('bundle'), expectedCommitSequence: 0 };
}

describe('S5 public schemas and parser parity', () => {
  it('validates real public/private object manifests, recovery completion and destination import receipts', () => {
    const f = fixture();
    for (const includePrivate of [false, true]) {
      const report = bundle(f, includePrivate); check(report); check(report.manifest!);
      expect(report.manifest!.objects.length).toBe(includePrivate ? 2 : 1);
      expect(report.manifest!.objects.every((object) => /^objects\/[a-f0-9]{64}\.txt$/.test(object.path))).toBe(true);
      check(inspectOperationalBundleReport(f.root, { bundlePath: report.bundlePath, projectId }));
    }
    const backup = createOperationalBackupReport(f.root, { dbPath, projectId, output: '.hadara/backups/schema', includePrivate: true }); check(backup); check(backup.backup!.manifest);
    check(inspectOperationalBackupReport(f.root, { backup: '.hadara/backups/schema', projectId }));
    const restored = restoreOperationalBackupReport(f.root, { backup: '.hadara/backups/schema', projectId, dbPath: '.hadara/store/development/restored.sqlite3', actorId: 'schema-restore', workspaceId: 'schema-workspace' }); check(restored);
    expect(restored.ok, JSON.stringify(restored.issues)).toBe(true);
    const value = { ...importRequest(restored.restore!.store), expectedBundleDigest: bundle(f).manifest!.bundleDigest, expectedCommitSequence: 3 };
    check(value); const request = requestFile(f.root, value);
    const imported = importOperationalBundleReport(f.root, { dbPath: '.hadara/store/development/restored.sqlite3', requestFile: request }); check(imported); check(imported.receipt!);
    expect(imported).toMatchObject({ ok: true, domainWrites: true, replayed: false });
    check(importOperationalBundleReport(f.root, { dbPath: '.hadara/store/development/restored.sqlite3', requestFile: request }));
  });

  it.each([2, 3, 4] as const)('accepts only the matching numeric schema/min-reader/min-writer triple for schema %i', (version) => {
    const f = fixture(projectId, false); bundle(f, false);
    const original = fs.readFileSync(path.join(f.root, publicPath, 'manifest.json'));
    for (const versions of [[version, version, version], [version, version, version === 2 ? 3 : 2], [String(version), String(version), String(version)]]) {
      fs.writeFileSync(path.join(f.root, publicPath, 'manifest.json'), original);
      const manifest = rewriteBundle(f.root, publicPath, (value) => { [value.origin.schemaVersion, value.origin.minReaderVersion, value.origin.minWriterVersion] = versions; });
      const valid = versions.every((value) => value === version);
      expect(validateSchema(manifest.schemaVersion, manifest).ok).toBe(valid);
      expect(inspectOperationalBundleReport(f.root, { bundlePath: publicPath, projectId }).ok).toBe(valid);
    }
  });

  it('applies the declared task count and alias-allocation frontier to actual public manifests', () => {
    const f = fixture(projectId, false); bundle(f, false);
    const originalRecord = JSON.parse(fs.readFileSync(path.join(f.root, publicPath, 'records.jsonl'), 'utf8'));
    const records = Array.from({ length: 1000 }, (_, index) => {
      const value = structuredClone(originalRecord); value.value.identity.id = `task:scope-${index + 1}`; value.value.identity.alias = `T-${String(index + 1).padStart(4, '0')}`; return value;
    });
    const text = records.map((value) => canonicalOperationalJson(value) + '\n').join(''); fs.writeFileSync(path.join(f.root, publicPath, 'records.jsonl'), text);
    const valid = rewriteBundle(f.root, publicPath, (manifest) => {
      manifest.tasks = records.map(({ value }) => ({ taskId: value.identity.id, alias: value.identity.alias, revision: value.contentRevision.revision, revisionDigest: value.contentRevision.digest, evidenceFrontier: value.evidenceFrontier }));
      manifest.records = { ...manifest.records, count: 1000, sha256: sha256(text), byteLength: Buffer.byteLength(text) }; manifest.frontier.nextAlias = 10000;
    });
    check(valid); expect(inspectOperationalBundleReport(f.root, { bundlePath: publicPath, projectId }).ok).toBe(true);
    const overflow = rewriteBundle(f.root, publicPath, (manifest) => { manifest.tasks.push({ ...manifest.tasks[0], taskId: 'task:overflow', alias: 'T-1001' }); });
    expect(validateSchema(overflow.schemaVersion, overflow).ok).toBe(false);
    expect(inspectOperationalBundleReport(f.root, { bundlePath: publicPath, projectId }).issues).toContainEqual(expect.objectContaining({ code: 'STORE_BUNDLE_MANIFEST_INVALID' }));
    const frontier = rewriteBundle(f.root, publicPath, (manifest) => { manifest.tasks.pop(); manifest.frontier.nextAlias = 10001; });
    expect(validateSchema(frontier.schemaVersion, frontier).ok).toBe(false);
    expect(inspectOperationalBundleReport(f.root, { bundlePath: publicPath, projectId }).issues).toContainEqual(expect.objectContaining({ code: 'STORE_BUNDLE_MANIFEST_INVALID' }));
  });

  it('rejects object-size and recovery-file bounds declared outside the runtime format', () => {
    const f = fixture(); bundle(f);
    const tooLarge = rewriteBundle(f.root, privatePath, (manifest) => { manifest.objects[0].byteLength = 1048577; });
    expect(validateSchema(tooLarge.schemaVersion, tooLarge).ok).toBe(false);
    expect(inspectOperationalBundleReport(f.root, { bundlePath: privatePath, projectId }).issues).toContainEqual(expect.objectContaining({ code: 'STORE_BUNDLE_MANIFEST_INVALID' }));
    const backup = createOperationalBackupReport(f.root, { dbPath, projectId, output: '.hadara/backups/size', includePrivate: true });
    for (const byteLength of [0, 99, 268435457]) {
      const manifest = structuredClone(backup.backup!.manifest); manifest.snapshot.byteLength = byteLength;
      expect(validateSchema(manifest.schemaVersion, manifest).ok).toBe(false);
      fs.writeFileSync(path.join(f.root, '.hadara/backups/size/manifest.json'), JSON.stringify(JSON.parse(canonicalOperationalJson(manifest)), null, 2) + '\n');
      expect(inspectOperationalBackupReport(f.root, { backup: '.hadara/backups/size', projectId }).issues).toContainEqual(expect.objectContaining({ code: 'BACKUP_MANIFEST_INVALID' }));
    }
  });

  it('rejects an over-limit object inventory at both the public manifest and immutable transfer owners', () => {
    const f = fixture(); const exported = bundle(f);
    const manifest = { ...exported.manifest!, objects: Array(100001).fill(exported.manifest!.objects[0]) };
    expect(validateSchema(manifest.schemaVersion, manifest).issues).toContainEqual(expect.objectContaining({ path: '$.objects' }));
    const snapshot = readOperationalTransfer(path.join(f.root, dbPath), { expectedProjectId: projectId, readOnly: true });
    expect(() => validateOperationalTransferData({ ...snapshot, objects: Array(100001).fill(snapshot.objects[0]) })).toThrow(expect.objectContaining({ code: 'STORE_TRANSFER_LIMIT' }));
  });

  it('matches the import request path namespace, safe integer and exact context shape', () => {
    const f = fixture(projectId, false); const value = importRequest(f.identity);
    for (const bundlePath of ['.hadara/local/exchange/a', `.hadara/local/exchange/${'a'.repeat(80)}`]) {
      const item = { ...value, bundlePath }; check(item);
      expect(parseOperationalImportRequest(f.root, requestFile(f.root, item))).toEqual(item);
    }
    for (const replacement of [{ bundlePath: '.hadara/exports/public' }, { bundlePath: '../escape' }, { bundlePath: `.hadara/local/exchange/${'a'.repeat(81)}` },
      { expectedCommitSequence: -1 }, { expectedCommitSequence: 1.5 }, { expectedCommitSequence: Number.MAX_SAFE_INTEGER + 1 },
      { context: { ...value.context, actorId: '' } }, { context: { ...value.context, actorId: ' actor ' } }, { context: { ...value.context, actorId: 'actor\nname' } },
      { context: { ...value.context, authority: 'forged' } }]) {
      const item = { ...value, ...replacement }; expect(validateSchema(item.schemaVersion, item).ok).toBe(false);
      expect(() => parseOperationalImportRequest(f.root, requestFile(f.root, item))).toThrow();
    }
  });

  it.each(['a', '🦊'])('counts bounded request and receipt identities in Unicode code points (%s)', (character) => {
    const root = temporary(); const identity: OperationalStoreIdentity = { projectId, storeId: 'store:scope', generation: 'generation:scope', schemaVersion: 3, minReaderVersion: 3, minWriterVersion: 3, createdAt: new Date().toISOString() };
    const value = importRequest(identity);
    for (const length of [256, 257]) {
      const item = { ...value, context: { ...value.context, actorId: character.repeat(length) } };
      expect(validateSchema(item.schemaVersion, item).ok).toBe(length === 256);
      expect(identityText(item.context.actorId)).toBe(length === 256);
      if (length === 256) {
        expect(() => assertOperationalMutationContext(item.context)).not.toThrow(); expect(() => assertMutationContext(item.context)).not.toThrow();
        expect(parseOperationalImportRequest(root, requestFile(root, item))).toEqual(item);
      } else expect(() => parseOperationalImportRequest(root, requestFile(root, item))).toThrow();
      const receipt: OperationalImportReceipt = { schemaVersion: 'hadara.store.import.operation.v1', importId: 'import:one', requestKey: character.repeat(length), requestDigest: sha256('request'), projectId,
        storeId: identity.storeId, destinationGeneration: identity.generation, originGeneration: 'origin', bundleDigest: sha256('bundle'), sourceLogicalDigest: sha256('logical'), importedAt: new Date().toISOString(),
        tasks: [{ taskId: 'task:one', alias: 'T-0001', revision: 1, revisionDigest: sha256('revision'), evidenceFrontier: 0 }], addedRows: 0, advancedTasks: 0 };
      expect(validateSchema(receipt.schemaVersion, receipt).ok).toBe(length === 256);
      if (length === 256) expect(() => assertOperationalImportReceipt(receipt)).not.toThrow(); else expect(() => assertOperationalImportReceipt(receipt)).toThrow();
    }
  });

  it.each(['\ud800', '\udfff', 'valid-prefix\ud800', '\udfff\ud800'])('rejects malformed Unicode identities before SQLite can change their bytes: %j', (invalid) => {
    const root = temporary(); const rejected = path.join(root, 'rejected.sqlite3');
    expect(identityText(invalid)).toBe(false);
    expect(() => createOperationalSqliteStore(rejected, { projectId: invalid })).toThrow(expect.objectContaining({ code: 'STORE_PROJECT_ID_INVALID' }));
    expect(fs.existsSync(rejected)).toBe(false);
    expect(() => assertOperationalProjectIdentity(root, invalid)).toThrow(expect.objectContaining({ code: 'STORE_PROJECT_ID_INVALID' }));
    const filename = path.join(root, 'valid.sqlite3'); const identity = createOperationalSqliteStore(filename, { projectId });
    const value = { ...importRequest(identity), context: context(identity, { operationId: invalid }) };
    expect(validateSchema(value.schemaVersion, value).ok).toBe(false);
    expect(() => parseOperationalImportRequest(root, requestFile(root, value))).toThrow(expect.objectContaining({ code: 'STORE_CONTEXT_INVALID' }));
    const store = openOperationalSqliteStore(filename, { expectedProjectId: projectId, readOnly: false });
    try {
      expect(() => store.mutate({ kind: 'capsule.create', content: content() }, value.context)).toThrow(expect.objectContaining({ code: 'MUTATION_CONTEXT_INVALID' }));
      expect(store.inspect().counts).toMatchObject({ tasks: 0, operations: 0 });
    } finally { store.close(); }
  });

  it('can close, replay, and back up a project whose identity reaches the Unicode bound', () => {
    const identity = '🦊'.repeat(256); const f = fixture(identity, false); const subject = captureValidationSubject(f.root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
    expect(() => assertOperationalProjectIdentity(f.root, identity)).not.toThrow();
    expect(() => createOperationalSqliteStore(path.join(f.root, 'rejected.sqlite3'), { projectId: identity + '🦊' })).toThrow();
    const store = openOperationalSqliteStore(path.join(f.root, dbPath), { expectedProjectId: identity, readOnly: false });
    try {
      const evidence = store.mutate({ kind: 'evidence.append', taskId: f.taskId, evidence: { category: 'validation', outcome: 'passed', visibility: 'public', summary: 'Inspection passed.', checkId: 'CHECK-1' } }, context(f.identity), { currentSubject: subject });
      f.authored.acceptance[0] = { ...f.authored.acceptance[0], status: 'Met', rawStatus: 'Met', evidenceRefs: [evidence.receipt.evidenceId!] }; f.authored.validationChecks[0].evidenceRefs = [evidence.receipt.evidenceId!];
      store.mutate({ kind: 'capsule.update', taskId: f.taskId, expectedRevision: 1, content: f.authored }, context(f.identity));
      const ctx = context(f.identity, { operationId: '🐬'.repeat(256), requestKey: '🐋'.repeat(256) }); const command = { kind: 'capsule.close' as const, taskId: f.taskId, expectedRevision: 2 };
      const closed = store.mutate(command, ctx, { currentSubject: subject }); expect(store.hasCommittedRequest(ctx)).toBe(true);
      expect(store.mutate(command, ctx)).toEqual({ receipt: closed.receipt, replayed: true });
    } finally { store.close(); }
    const backup = createOperationalBackupReport(f.root, { dbPath, projectId: identity, output: '.hadara/backups/unicode', includePrivate: true });
    expect(backup.ok, JSON.stringify(backup.issues)).toBe(true); check(backup);
  });

  it('rejects invented successful transfer reports without their command-owned results', () => {
    const root = temporary();
    const failed = [
      inspectOperationalBundleReport(root, { bundlePath: publicPath, projectId }),
      importOperationalBundleReport(root, { dbPath, requestFile: 'missing.json' }),
      verifyOperationalBundleReport(root, { bundlePath: privatePath, projectId, taskId: 'T-0001', expectedRevision: 1, expectedBundleDigest: sha256('bundle'), expectedSourceManifestHash: sha256('source') }),
      inspectOperationalWorkspaceReport(root),
      operationalRecoveryPolicyReport(root, { dbPath, projectId })
    ];
    for (const report of failed) {
      expect(report.ok).toBe(false); check(report);
      expect(validateSchema(report.schemaVersion, { ...report, ok: true }).ok, report.command).toBe(false);
    }
    const f = fixture(projectId, false); const publicReport = bundle(f, false);
    expect(validateSchema(publicReport.schemaVersion, { ...publicReport, domainWrites: true }).ok).toBe(false);
  });

  it('uses the native proof evidence bound for fixed-bundle verification reports', () => {
    const native = loadSchema('hadara.store.development.v1') as any; const transfer = loadSchema('hadara.store.exchange.report.v1') as any;
    const property = transfer.properties.verification.properties.qualifyingEvidenceIds;
    if (property.$ref) expect(property.$ref).toBe('hadara.store.development.v1#/$defs/evaluation/properties/qualifyingEvidenceIds');
    else expect(property.maxItems).toBe(native.$defs.evaluation.properties.qualifyingEvidenceIds.maxItems);
    expect(native.$defs.evaluation.properties.qualifyingEvidenceIds.maxItems).toBe(OPERATIONAL_DOMAIN_LIMITS.evidenceRecords);
  });
});
