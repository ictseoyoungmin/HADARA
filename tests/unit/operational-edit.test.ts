import { describe, expect, it } from 'vitest';
import { decodeOperationalEdit, encodeOperationalEdit, OPERATIONAL_EDIT_MAX_BYTES } from '../../src/services/operational-edit';
import { operationalRevisionDigest, type OperationalCapsuleContent } from '../../src/storage/operational-domain';
import type { OperationalCapsuleSnapshot, OperationalStoreIdentity } from '../../src/storage/sqlite-operational-types';

const store: OperationalStoreIdentity = {
  projectId: 'project:edit-fixture', storeId: 'store:edit-fixture', generation: 'generation:one',
  schemaVersion: 2, minReaderVersion: 2, minWriterVersion: 2, createdAt: '2026-11-28T00:00:00.000Z'
};

function content(): OperationalCapsuleContent {
  return {
    title: 'Edit a real authored capsule', goalMarkdown: 'Preserve the goal exactly.', scopeMarkdown: 'The selected capsule only.',
    planMarkdown: '1. Edit.\n2. Apply explicitly.\n', notesMarkdown: '',
    acceptance: [{ id: 'AC-1', criterion: 'The goal is improved.', origin: 'original', required: true, deferrable: false,
      status: 'Pending', rawStatus: 'Pending', evidenceRefs: [], decisionRefs: [], riskRefs: [], followUpRefs: [] }],
    validationChecks: [{ id: 'CHECK-1', label: 'Observe revision safety', required: true,
      argvHash: `sha256:${'a'.repeat(64)}`, requiredProvenance: 'executed', evidenceRefs: [] }],
    risks: [{ id: 'R-1', summary: 'Do not lose an edited document on conflict.', status: 'mitigated', evidenceRefs: [], decisionRefs: [] }],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'Inspect the next development slice.', disposition: 'actionable',
      createTaskAllowed: true, reason: 'The current slice is bounded.', requiredReading: ['docs/DEVELOPMENT_SLICES.md'], resolutionRefs: [] }],
    decisions: [{ id: 'D-1', summary: 'Preserve the original base revision until explicit save.' }]
  };
}

function snapshot(authored = content()): OperationalCapsuleSnapshot {
  return {
    identity: { id: 'task:edit-fixture', alias: 'T-0001', kind: 'permanent' }, title: authored.title,
    lifecycle: { owner: 'lifecycle-writer', recordedStatus: 'Draft', rawStatus: 'Draft' },
    contentRevision: { kind: 'stored-revision', revision: 3, digest: operationalRevisionDigest(authored, 'Draft'), scope: 'capsule-revision', persisted: true },
    content: authored, evidenceFrontier: 2, evidence: [], evidenceVisibility: 'including-private', attempts: [], proofApplicability: 'not-evaluated'
  };
}

function baseText(document: string): string {
  return document.split('<!-- hadara:edit:base -->\n```json\n')[1].split('\n```\n<!-- /hadara:edit:base -->')[0];
}

function changeBase(document: string, change: (metadata: Record<string, any>) => void): string {
  const original = baseText(document);
  const metadata = JSON.parse(original);
  change(metadata);
  return document.replace(original, JSON.stringify(metadata, null, 2));
}

function delimiter(document: string): string { return JSON.parse(baseText(document)).delimiter; }

describe('operational authored Markdown edit codec', () => {
  it('roundtrips every authored field and stable ID without materializing machine-owned records', () => {
    const source = snapshot();
    source.evidence = [{ id: 'private:evidence', taskId: source.identity.id, sequence: 2, payloadDigest: `sha256:${'b'.repeat(64)}`,
      recordedAt: '2026-11-28T00:00:01.000Z', category: 'note', outcome: 'recorded', visibility: 'private', summary: 'Private evidence body excluded.',
      provenance: 'asserted', artifacts: [], resolves: [], supersedes: [] }];
    source.attempts = [{ id: 'private:attempt', taskId: source.identity.id, checkId: 'CHECK-1', definitionDigest: `sha256:${'c'.repeat(64)}`,
      argvHash: `sha256:${'a'.repeat(64)}`, state: 'pending' }];
    const document = encodeOperationalEdit(store, source);
    expect(decodeOperationalEdit(document)).toEqual({ schemaVersion: 'hadara.capsule.edit.v1', base: {
      projectId: store.projectId, storeId: store.storeId, generation: store.generation, taskId: source.identity.id,
      alias: source.identity.alias, revision: 3, revisionDigest: source.contentRevision.digest, lifecycle: 'Draft'
    }, content: source.content });
    expect(document).not.toContain('private:evidence');
    expect(document).not.toContain('Private evidence body excluded.');
    expect(document).not.toContain('private:attempt');
    expect(document).not.toContain('evidenceFrontier');
    expect(document).not.toContain('createdAt');
    expect(document).not.toContain('proofApplicability');
  });

  it('is deterministic across key insertion order and unrelated evidence observations', () => {
    const first = snapshot();
    const reordered = snapshot(structuredClone(first.content));
    reordered.content.acceptance[0] = Object.fromEntries(Object.entries(first.content.acceptance[0]).reverse()) as typeof first.content.acceptance[0];
    reordered.content = Object.fromEntries(Object.entries(reordered.content).reverse()) as unknown as OperationalCapsuleContent;
    reordered.evidenceFrontier += 1;
    expect(encodeOperationalEdit({ ...store, createdAt: '2026-11-28T12:00:00.000Z' }, reordered)).toBe(encodeOperationalEdit(store, first));
  });

  it.each(['', 'one line', '\n', 'one line\n', 'one line\n\n\n', '  lead\tand tail  ',
    '# Nested heading\n\n```json\n{"marker":"value"}\n```\n\n<!-- hadara:edit:other:notesMarkdown:markdown -->\n',
    '## Goal\n~~~\n## Handoff\n~~~\n<!-- /hadara:edit:other:goalMarkdown -->', '정확한 목표 🐦‍⬛\n日本語 café\u2028more'])('preserves Markdown whitespace and syntax exactly: %j', (value) => {
    const authored = content();
    authored.notesMarkdown = value;
    const document = encodeOperationalEdit(store, snapshot(authored));
    expect(decodeOperationalEdit(document).content).toEqual(authored);
    expect(document).not.toContain('\r');
  });

  it.each(['first\r\nsecond\r\n', 'a\rb', '\u001b[31mred\u001b[0m', '\ud800 isolated high', 'isolated low \udfff'])('uses lossless JSON text for non-LF or invalid raw Unicode: %j', (value) => {
    const authored = content();
    authored.notesMarkdown = value;
    const document = encodeOperationalEdit(store, snapshot(authored));
    expect(document).toContain(':notesMarkdown:json-string -->');
    expect(document).not.toContain('\r');
    expect(Buffer.from(document).toString('utf8')).toBe(document);
    expect(decodeOperationalEdit(document).content).toEqual(authored);
  });

  it('accepts editor CRLF/BOM transport while retaining originally authored CRLF through JSON strings', () => {
    const authored = content();
    authored.notesMarkdown = 'Authored\r\ncarriage return.\r';
    const document = '\uFEFF' + encodeOperationalEdit(store, snapshot(authored)).replace(/\n/g, '\r\n');
    expect(decodeOperationalEdit(document).content).toEqual(authored);
  });

  it('applies explicit narrative and structured edits while retaining stable IDs and the original base', () => {
    const source = snapshot();
    const document = encodeOperationalEdit(store, source);
    const updated = decodeOperationalEdit(document.replace('Preserve the goal exactly.', 'A deliberately improved goal.\n')
      .replace('"criterion": "The goal is improved."', '"criterion": "The complete goal is improved."'));
    expect(updated.content.goalMarkdown).toBe('A deliberately improved goal.\n');
    expect(updated.content.acceptance[0]).toEqual({ ...source.content.acceptance[0], criterion: 'The complete goal is improved.' });
    expect(updated.base.revisionDigest).toBe(source.contentRevision.digest);
    expect(updated.base.revision).toBe(3);
  });

  it.each(['absent', 'empty', 'populated'])('preserves optional decisions as %s', (kind) => {
    const authored = content();
    if (kind === 'absent') delete authored.decisions;
    if (kind === 'empty') authored.decisions = [];
    const actual = decodeOperationalEdit(encodeOperationalEdit(store, snapshot(authored))).content;
    expect(actual).toEqual(authored);
    expect(Object.hasOwn(actual, 'decisions')).toBe(kind !== 'absent');
  });

  it('rejects a public/redacted or otherwise inconsistent content projection before an edit can be prepared', () => {
    const source = snapshot();
    source.content.goalMarkdown = '[REDACTED]';
    expect(() => encodeOperationalEdit(store, source)).toThrow(expect.objectContaining({ code: 'STORE_EDIT_SOURCE_INVALID' }));
  });

  it.each([
    (document: string) => '# TASK\n\nA normal exported document.\n' + document,
    (document: string) => document + '\n## An unknown section\nDo not drop this text.\n',
    (document: string) => document.replace('## Goal\n\n', '## Unknown replacement\n\n'),
    (document: string) => document.replace('## Scope\n\n', '## Goal\n\n'),
    (document: string) => document.replace('<!-- hadara:edit:end:', '<!-- missing:end:'),
    (document: string) => document.replace(/:goalMarkdown:markdown -->/, ':goalMarkdown:html -->'),
    (document: string) => document.replace(/<!-- \/hadara:edit:[a-f0-9]{64}:title -->/, '<!-- removed -->'),
    (document: string) => document.replace('## Acceptance\n\n', 'Unexpected prose outside content.\n\n## Acceptance\n\n')
  ])('rejects extra, missing, duplicate, ordinary-export and unknown-format input without dropping text', (alter) => {
    const input = alter(encodeOperationalEdit(store, snapshot()));
    expect(() => decodeOperationalEdit(input)).toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
  });

  it('rejects an inserted closing marker and duplicate markers rather than truncating a narrative', () => {
    const document = encodeOperationalEdit(store, snapshot());
    const token = delimiter(document);
    for (const marker of [`\n<!-- /hadara:edit:${token}:goalMarkdown -->\n\n`, `<!-- hadara:edit:${token}:title:markdown -->`]) {
      expect(() => decodeOperationalEdit(document.replace('Preserve the goal exactly.', marker + 'Keep all this prose.')))
        .toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
    }
  });

  it('rejects unsupported versions and malformed or extended immutable base metadata', () => {
    const document = encodeOperationalEdit(store, snapshot());
    expect(() => decodeOperationalEdit(changeBase(document, (value) => { value.schemaVersion = 'hadara.capsule.edit.v2'; })))
      .toThrow(expect.objectContaining({ code: 'STORE_EDIT_VERSION_UNSUPPORTED' }));
    for (const change of [
      (value: Record<string, any>) => { value.base.revision = 0; },
      (value: Record<string, any>) => { value.base.revision = Number.MAX_SAFE_INTEGER + 1; },
      (value: Record<string, any>) => { value.base.lifecycle = 'closed-valid'; },
      (value: Record<string, any>) => { value.base.generation = ''; },
      (value: Record<string, any>) => { delete value.base.storeId; },
      (value: Record<string, any>) => { value.base.revisionDigest = 'sha256:unverified'; },
      (value: Record<string, any>) => { value.base.proof = 'manufactured'; }
    ]) expect(() => decodeOperationalEdit(changeBase(document, change))).toThrow(expect.objectContaining({ code: 'STORE_EDIT_BASE_INVALID' }));
    expect(() => decodeOperationalEdit(changeBase(document, (value) => { value.evidence = []; })))
      .toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
    expect(() => decodeOperationalEdit(changeBase(document, (value) => { value.delimiter = 'invalid'; })))
      .toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
  });

  it('rejects injected machine-owned fields, malformed authored arrays and duplicate stable IDs through domain policy', () => {
    const document = encodeOperationalEdit(store, snapshot());
    const cases = [
      document.replace('"criterion": "The goal is improved."', '"criterion": "The goal is improved.", "lifecycle": "Done"'),
      document.replace('"requiredProvenance": "executed"', '"requiredProvenance": "executed", "provenance": "executed"'),
      document.replace('"status": "Pending"', '"status": "Met"'),
      document.replace('"summary": "Do not lose an edited document on conflict."', '"summary": 5'),
      document.replace('"requiredReading": [', '"requiredReading": {')
    ];
    for (const input of cases) expect(() => decodeOperationalEdit(input)).toThrow();
    const authored = content();
    authored.acceptance.push({ ...authored.acceptance[0] });
    expect(() => encodeOperationalEdit(store, snapshot(authored))).toThrow(expect.objectContaining({ code: 'STORE_CONTENT_INVALID' }));
  });

  it('rejects duplicate JSON keys including escaped aliases instead of letting JSON.parse discard a value', () => {
    const document = encodeOperationalEdit(store, snapshot());
    const cases = [
      document.replace('"revision": 3', '"revision": 2, "revision": 3'),
      document.replace('"id": "AC-1"', '"id": "discarded", "\\u0069d": "AC-1"'),
      document.replace('"summary": "Preserve the original base revision until explicit save."', '"summary": "lost", "summary": "Preserve the original base revision until explicit save."')
    ];
    for (const input of cases) expect(() => decodeOperationalEdit(input)).toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
  });

  it('rejects bounded-size violations and invalid raw Unicode before parsing', () => {
    expect(() => decodeOperationalEdit('a'.repeat(OPERATIONAL_EDIT_MAX_BYTES + 1))).toThrow(expect.objectContaining({ code: 'STORE_EDIT_INPUT_TOO_LARGE' }));
    expect(() => decodeOperationalEdit(encodeOperationalEdit(store, snapshot()).replace('Preserve the goal exactly.', '\ud800')))
      .toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
    expect(() => decodeOperationalEdit(encodeOperationalEdit(store, snapshot()).replace('Preserve the goal exactly.', '\u001b[31mhidden control')))
      .toThrow(expect.objectContaining({ code: 'STORE_EDIT_INVALID' }));
  });
});
