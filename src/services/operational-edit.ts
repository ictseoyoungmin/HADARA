import type { CapsuleLifecycleStatus } from '../storage/capsule-domain';
import { OperationalDomainError, canonicalOperationalJson, operationalDigest, operationalRevisionDigest, type OperationalCapsuleContent } from '../storage/operational-domain';
import { assertOperationalContent } from '../storage/operational-policy';
import type { OperationalCapsuleSnapshot, OperationalStoreIdentity } from '../storage/sqlite-operational-types';
import { identityText } from '../storage/sqlite-operational-validation';

export const OPERATIONAL_EDIT_MAX_BYTES = 8 * 1024 * 1024;

export interface OperationalEditBase {
  projectId: string;
  storeId: string;
  generation: string;
  taskId: string;
  alias: string;
  revision: number;
  revisionDigest: string;
  lifecycle: CapsuleLifecycleStatus;
}

export interface OperationalEditDocument {
  schemaVersion: 'hadara.capsule.edit.v1';
  base: OperationalEditBase;
  content: OperationalCapsuleContent;
}

export class OperationalEditError extends OperationalDomainError {
  constructor(code: string, message: string) {
    super(code, message);
    this.name = 'OperationalEditError';
  }
}

const SCHEMA_VERSION = 'hadara.capsule.edit.v1' as const;
const HEADER = '# HADARA capsule edit\n\n'
  + '> Edit only the named content sections. Preserve the base revision, section markers, and stable item IDs.\n'
  + '> Additional prose belongs inside Notes; unknown sections are rejected. Apply explicitly to save a new revision.\n\n'
  + '## Base revision (read-only)\n\n<!-- hadara:edit:base -->\n```json\n';
const BASE_END = '\n```\n<!-- /hadara:edit:base -->\n\n';
const BASE_KEYS = ['projectId', 'storeId', 'generation', 'taskId', 'alias', 'revision', 'revisionDigest', 'lifecycle'];
const LIFECYCLES: readonly CapsuleLifecycleStatus[] = ['Draft', 'In Progress', 'Blocked', 'Done', 'Partial', 'Superseded', 'Archived'];
const SECTIONS = [
  { id: 'title', heading: 'Title', kind: 'text' },
  { id: 'goalMarkdown', heading: 'Goal', kind: 'text' },
  { id: 'scopeMarkdown', heading: 'Scope', kind: 'text' },
  { id: 'planMarkdown', heading: 'Plan', kind: 'text' },
  { id: 'notesMarkdown', heading: 'Notes', kind: 'text' },
  { id: 'acceptance', heading: 'Acceptance', kind: 'json' },
  { id: 'validationChecks', heading: 'Validation checks', kind: 'json' },
  { id: 'risks', heading: 'Risks', kind: 'json' },
  { id: 'handoff', heading: 'Handoff', kind: 'json' },
  { id: 'decisions', heading: 'Decisions (null means absent)', kind: 'json' }
] as const;

/** Only authored content is materialized; evidence, proofs and availability never enter an editable document. */
export function encodeOperationalEdit(store: OperationalStoreIdentity, snapshot: OperationalCapsuleSnapshot): string {
  assertOperationalContent(snapshot.content);
  const base: OperationalEditBase = {
    projectId: store.projectId, storeId: store.storeId, generation: store.generation,
    taskId: snapshot.identity.id, alias: snapshot.identity.alias,
    revision: snapshot.contentRevision.revision, revisionDigest: snapshot.contentRevision.digest,
    lifecycle: snapshot.lifecycle.recordedStatus as CapsuleLifecycleStatus
  };
  assertBase(base);
  if (snapshot.identity.kind !== 'permanent' || snapshot.contentRevision.kind !== 'stored-revision'
    || snapshot.contentRevision.persisted !== true || snapshot.contentRevision.scope !== 'capsule-revision'
    || snapshot.title !== snapshot.content.title || snapshot.lifecycle.rawStatus !== base.lifecycle
    || operationalRevisionDigest(snapshot.content, base.lifecycle) !== base.revisionDigest) {
    throw new OperationalEditError('STORE_EDIT_SOURCE_INVALID', 'Editing requires the original complete authored revision; a redacted or inconsistent projection cannot be written back.');
  }
  // A deterministic delimiter absent from all content keeps arbitrary Markdown and fences lossless.
  const serializedContent = canonicalOperationalJson(snapshot.content);
  let suffix = 0;
  let delimiter: string;
  do { delimiter = operationalDigest({ base, suffix: suffix++ }).slice(7); } while (serializedContent.includes(delimiter));
  let document = HEADER + prettyJson({ schemaVersion: SCHEMA_VERSION, base, delimiter }) + BASE_END;
  for (const section of SECTIONS) {
    const value = snapshot.content[section.id];
    const format = section.kind === 'json' ? 'json' : needsJsonString(value as string) ? 'json-string' : 'markdown';
    const body = format === 'markdown' ? value as string : fencedJson(value === undefined ? null : value);
    document += `## ${section.heading}\n\n<!-- hadara:edit:${delimiter}:${section.id}:${format} -->\n`
      + body + `\n<!-- /hadara:edit:${delimiter}:${section.id} -->\n\n`;
  }
  document += `<!-- hadara:edit:end:${delimiter} -->\n`;
  assertDocumentSize(document);
  return document;
}

/** Parsing never mutates a store. The caller must verify the complete base and use the normal CAS/replay writer. */
export function decodeOperationalEdit(input: string): OperationalEditDocument {
  assertDocumentSize(input);
  if (Buffer.from(input, 'utf8').toString('utf8') !== input) invalid('The edit document contains invalid Unicode.');
  // Editor transport line endings are not authored carriage returns: those use JSON-string sections.
  const document = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (document.includes('\r') || !document.startsWith(HEADER)) invalid('Use the complete versioned edit document with its original framing.');
  const end = document.indexOf(BASE_END, HEADER.length);
  if (end < 0) invalid('The base revision metadata is missing or incomplete.');
  const metadata = parseJson(document.slice(HEADER.length, end));
  if (!isObject(metadata) || !exactKeys(metadata, ['schemaVersion', 'base', 'delimiter'])) invalid('The edit metadata has unknown or missing fields.');
  if (metadata.schemaVersion !== SCHEMA_VERSION) throw new OperationalEditError('STORE_EDIT_VERSION_UNSUPPORTED', 'The edit document version is unsupported.');
  assertBase(metadata.base);
  if (typeof metadata.delimiter !== 'string' || !/^[a-f0-9]{64}$/.test(metadata.delimiter)) invalid('The section delimiter is invalid.');
  const delimiter = metadata.delimiter;
  let offset = end + BASE_END.length;
  const content: Record<string, unknown> = {};
  for (const section of SECTIONS) {
    const start = `## ${section.heading}\n\n<!-- hadara:edit:${delimiter}:${section.id}:`;
    if (!document.startsWith(start, offset)) invalid(`Section ${section.id} is missing, duplicated, reordered, or preceded by unknown text.`);
    offset += start.length;
    const formatEnd = document.indexOf(' -->\n', offset);
    if (formatEnd < 0) invalid(`Section ${section.id} has an incomplete marker.`);
    const format = document.slice(offset, formatEnd);
    if (section.kind === 'json' ? format !== 'json' : format !== 'markdown' && format !== 'json-string') invalid(`Section ${section.id} has an unsupported format.`);
    offset = formatEnd + ' -->\n'.length;
    const closing = `\n<!-- /hadara:edit:${delimiter}:${section.id} -->\n\n`;
    const bodyEnd = document.indexOf(closing, offset);
    if (bodyEnd < 0) invalid(`Section ${section.id} is missing its closing marker.`);
    const body = document.slice(offset, bodyEnd);
    if (body.includes(`<!-- hadara:edit:${delimiter}:`) || body.includes(`<!-- /hadara:edit:${delimiter}:`)) invalid(`Section ${section.id} contains a duplicate or conflicting section marker.`);
    if (format === 'markdown' && needsJsonString(body)) invalid(`Section ${section.id} requires JSON-string format for control characters.`);
    const value = format === 'markdown' ? body : parseFencedJson(body);
    if (section.kind === 'text' && typeof value !== 'string') invalid(`Section ${section.id} must contain text.`);
    if (section.id !== 'decisions' || value !== null) content[section.id] = value;
    offset = bodyEnd + closing.length;
  }
  const footer = `<!-- hadara:edit:end:${delimiter} -->\n`;
  if (!document.startsWith(footer, offset) || !/^[\t\n ]*$/.test(document.slice(offset + footer.length))) invalid('The edit document contains unknown trailing content or has no completion marker.');
  assertOperationalContent(content);
  return { schemaVersion: SCHEMA_VERSION, base: metadata.base, content };
}

function assertBase(value: unknown): asserts value is OperationalEditBase {
  if (!isObject(value) || !exactKeys(value, BASE_KEYS)
    || !['projectId', 'storeId', 'generation', 'taskId', 'alias'].every((key) => identityText(value[key]))
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || typeof value.revisionDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value.revisionDigest)
    || !LIFECYCLES.includes(value.lifecycle as CapsuleLifecycleStatus)) {
    throw new OperationalEditError('STORE_EDIT_BASE_INVALID', 'The edit base must bind one complete project, store, generation, task, revision, digest, and lifecycle.');
  }
}

function assertDocumentSize(value: unknown): asserts value is string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > OPERATIONAL_EDIT_MAX_BYTES) {
    throw new OperationalEditError('STORE_EDIT_INPUT_TOO_LARGE', 'The edit document must be a bounded UTF-8 text document of at most 8 MiB.');
  }
}

function needsJsonString(value: string): boolean {
  return /[\x00-\x08\x0b-\x1f\x7f]/.test(value) || Buffer.from(value, 'utf8').toString('utf8') !== value;
}

function prettyJson(value: unknown): string { return JSON.stringify(JSON.parse(canonicalOperationalJson(value)), null, 2); }
function fencedJson(value: unknown): string { return '```json\n' + prettyJson(value) + '\n```'; }

function parseFencedJson(value: string): unknown {
  if (!value.startsWith('```json\n') || !value.endsWith('\n```')) invalid('A structured content section requires its complete JSON fence.');
  return parseJson(value.slice('```json\n'.length, -'\n```'.length));
}

/** JSON.parse validates grammar; a linear token walk rejects keys it would otherwise silently replace. */
function parseJson(value: string): unknown {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { invalid('A structured content section contains invalid JSON.'); }
  const stack: Array<Set<string> | null> = [];
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === '{') stack.push(new Set());
    else if (char === '[') stack.push(null);
    else if (char === '}' || char === ']') stack.pop();
    else if (char === '"') {
      const start = index;
      for (index += 1; index < value.length; index += 1) {
        if (value[index] === '\\') index += 1;
        else if (value[index] === '"') break;
      }
      let after = index + 1;
      while (/\s/.test(value[after] ?? '') && after < value.length) after += 1;
      if (value[after] === ':') {
        const key = JSON.parse(value.slice(start, index + 1)) as string;
        const keys = stack.at(-1);
        if (!keys || keys.has(key)) invalid('A structured content section contains duplicate JSON keys.');
        keys.add(key);
      }
    }
  }
  return parsed;
}

function isObject(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean { return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }
function invalid(message: string): never { throw new OperationalEditError('STORE_EDIT_INVALID', message); }
