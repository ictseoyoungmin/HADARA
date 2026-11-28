import { describe, expect, it } from 'vitest';
import { assertSchema, loadSchema, validateSchema } from '../../src/core/schema';
import { createInitProjectConfig } from '../../src/init/model';

const requestSchema = 'hadara.store.request.v1';
const reportSchema = 'hadara.store.development.v1';
const hash = `sha256:${'a'.repeat(64)}`;

function request(command: Record<string, unknown> = { kind: 'capsule.close', taskId: 'task:fixture', expectedRevision: 1 }) {
  return { schemaVersion: requestSchema, context: { projectId: 'project', storeId: 'store', storeGeneration: 'generation',
    actorId: 'operator', workspaceId: 'workspace', operationId: 'operation', requestKey: 'request' }, command };
}

function report() {
  return { schemaVersion: reportSchema, command: 'store.write', ok: true, authority: 'development-only', activationChanged: false,
    restoreQualified: false, domainWrites: true, readEffects: 'sqlite-wal-coordination', dbPath: '.hadara/store/development/test.sqlite3',
    receipt: { schemaVersion: 'hadara.store.operation.v1', operationId: 'operation', requestKey: 'request', requestDigest: hash,
      commandKind: 'capsule.create', projectId: 'project', storeId: 'store', generation: 'generation', commitSequence: 1,
      committedAt: '2026-11-28T00:00:00Z', taskId: 'task:fixture', alias: 'T-0001', revision: 1, revisionDigest: hash },
    issues: [] as Array<{ severity: string; code: string; message: string }> };
}

describe('declared bounds in registered schemas', () => {
  it('enforces maximum identity length through a local schema reference', () => {
    const value = request();
    value.context.projectId = 'p'.repeat(256);
    expect(validateSchema(requestSchema, value).ok).toBe(true);
    value.context.projectId += 'p';
    expect(validateSchema(requestSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.context.projectId', code: 'SCHEMA_MAX_LENGTH' }));
    value.context.projectId = '';
    expect(validateSchema(requestSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.context.projectId', code: 'SCHEMA_MIN_LENGTH' }));
  });

  it('measures Unicode code points rather than UTF-16 units or grapheme clusters', () => {
    const value = request();
    value.context.projectId = '\u{1f680}'.repeat(256);
    expect(validateSchema(requestSchema, value).ok).toBe(true);
    value.context.projectId += '\u{1f680}';
    expect(validateSchema(requestSchema, value).ok).toBe(false);
    value.context.projectId = 'e\u0301'.repeat(128);
    expect(validateSchema(requestSchema, value).ok).toBe(true);
    value.context.projectId += 'e';
    expect(validateSchema(requestSchema, value).ok).toBe(false);
  });

  it('uses the same Unicode length for a declared minimum', () => {
    const schema = loadSchema(requestSchema) as Record<string, any>;
    const field = schema.$defs.context.properties.projectId;
    const original = field.minLength;
    // Current contracts declare minimum one. Exercise the boundary without changing a shipped contract.
    field.minLength = 2;
    try {
      const value = request();
      value.context.projectId = '\u{1f680}';
      expect(validateSchema(requestSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.context.projectId', code: 'SCHEMA_MIN_LENGTH' }));
      value.context.projectId += 'a';
      expect(validateSchema(requestSchema, value).ok).toBe(true);
    } finally { field.minLength = original; }
  });

  it.each(['features', 'documentPacks'] as const)('enforces the project %s minimum at its actual array path', (field) => {
    const value = createInitProjectConfig('project', 'minimal');
    expect(validateSchema('hadara.project.v1', value).ok).toBe(true);
    value[field].pop();
    expect(validateSchema('hadara.project.v1', value).issues).toContainEqual(expect.objectContaining({ path: `$.${field}`, code: 'SCHEMA_MIN_ITEMS' }));
  });

  it('rejects report issue arrays above their published limit', () => {
    const value = report();
    value.issues = Array.from({ length: 1000 }, () => ({ severity: 'warning', code: 'OBSERVATION', message: 'Recorded.' }));
    expect(validateSchema(reportSchema, value).ok).toBe(true);
    value.issues.push({ severity: 'warning', code: 'OBSERVATION', message: 'Beyond the report limit.' });
    expect(validateSchema(reportSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.issues', code: 'SCHEMA_MAX_ITEMS' }));
    expect(() => assertSchema(reportSchema, value)).toThrow();
  });

  it('enforces attachment counts inside a discriminated request alternative', () => {
    const attachments = Array.from({ length: 32 }, () => ({ text: 'A bounded note.', visibility: 'public', artifactType: 'note' }));
    const value = request({ kind: 'evidence.append', taskId: 'task:fixture', evidence: {
      category: 'note', outcome: 'recorded', visibility: 'public', summary: 'Captured observations.', attachments } });
    expect(validateSchema(requestSchema, value).ok).toBe(true);
    attachments.push({ text: 'Another note.', visibility: 'public', artifactType: 'note' });
    expect(validateSchema(requestSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.command', code: 'SCHEMA_ONE_OF_MISMATCH' }));
  });

  it.each([0, -1])('rejects a declared expected revision of %s without coercion', (revision) => {
    const value = request();
    expect(validateSchema(requestSchema, value).ok).toBe(true);
    value.command.expectedRevision = revision;
    expect(validateSchema(requestSchema, value).ok).toBe(false);
    value.command.expectedRevision = '1';
    expect(validateSchema(requestSchema, value).ok).toBe(false);
  });

  it('enforces inclusive numeric minimums and reports the bounded field', () => {
    const value = report();
    expect(validateSchema(reportSchema, value).ok).toBe(true);
    value.receipt.commitSequence = 0;
    expect(validateSchema(reportSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.receipt.commitSequence', code: 'SCHEMA_MINIMUM' }));
  });

  it('enforces a declared inclusive maximum without changing the registered contract', () => {
    const schema = loadSchema(reportSchema) as Record<string, any>;
    const field = schema.$defs.receipt.properties.commitSequence;
    const original = field.maximum;
    // No currently shipped numeric field declares maximum; use its real registered decoder path.
    field.maximum = 3;
    try {
      const value = report();
      value.receipt.commitSequence = 3;
      expect(validateSchema(reportSchema, value).ok).toBe(true);
      value.receipt.commitSequence = 4;
      expect(validateSchema(reportSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.receipt.commitSequence', code: 'SCHEMA_MAXIMUM' }));
    } finally {
      if (original === undefined) delete field.maximum;
      else field.maximum = original;
    }
  });

  it.each([NaN, Infinity, -Infinity])('rejects non-finite numeric values such as %s', (number) => {
    const value = report();
    value.receipt.commitSequence = number;
    expect(validateSchema(reportSchema, value).issues).toContainEqual(expect.objectContaining({ path: '$.receipt.commitSequence', code: 'SCHEMA_TYPE_MISMATCH' }));
  });
});
