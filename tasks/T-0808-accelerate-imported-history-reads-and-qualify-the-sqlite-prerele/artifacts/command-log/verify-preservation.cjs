#!/usr/bin/env node
'use strict';

// Required arguments: --project-root --baseline --sealed-db --cli
// --fixture-baseline --fixture-root --fixture-copy (each followed by its path).
// Run with the qualified Node runtime after all measurement readers have stopped.
// Fixture commitment covers the complete PRE-T-0808-PROFILE tree, not an earlier
// S7 full-tree inventory. SQLite WAL/SHM and fixture Git files are not excluded.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const BASE = '53fa310cd7ef9e8f886f20fb0b01414020b4f8d9';
const BASELINE = 'sha256:7a5e99027f5b1433db8f0d951c0ca01ab807c737b45bc9ec3686af946981ccbb';
const FIXTURE = 'sha256:8186974482c05cd8432eb71483a850243dd58b098ac80dc0d99bf56a17f9a70b';
const SEALED = { sha256: 'sha256:09fffee4eb754444ccd5c84be52d590894c713b3f5b1b31de8ffe3cf70b21965', byteLength: 46690304 };
const report = { schemaVersion: 'hadara.t0808.preservation.v1', ok: false, baseCommit: BASE,
  baselineSha256: BASELINE, fixtureBaselineSha256: FIXTURE, issueCount: 0, issues: [] };
const hash = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const fail = (code) => { const error = new Error(code); error.preservationCode = code; throw error; };
const issue = (subject, code, relative) => {
  report.issueCount += 1;
  if (report.issues.length < 20) report.issues.push({ subject, code,
    ...(relative === undefined ? {} : { pathSha256: hash(relative) }) });
};
const ordinal = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

function argumentsFrom(argv) {
  const required = ['project-root', 'baseline', 'sealed-db', 'cli', 'fixture-baseline', 'fixture-root', 'fixture-copy'];
  const result = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index].slice(2), value = argv[index + 1];
    if (argv[index] !== `--${name}` || !required.includes(name) || result[name] || !value || value.startsWith('--')) fail('ARGUMENTS_INVALID');
    result[name] = path.resolve(value);
  }
  if (required.some((name) => !result[name])) fail('ARGUMENTS_REQUIRED');
  return result;
}

function fileBytes(filename) {
  if (!fs.lstatSync(filename).isFile()) fail('REGULAR_FILE_REQUIRED');
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const before = fs.fstatSync(fd), bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || bytes.length !== before.size) fail('FILE_CHANGED_DURING_READ');
    return bytes;
  } finally { fs.closeSync(fd); }
}

function boundJson(filename, expected) {
  const bytes = fileBytes(filename);
  if (hash(bytes) !== expected) fail('BASELINE_DIGEST_MISMATCH');
  return JSON.parse(bytes.toString('utf8'));
}

function safeRelative(value) {
  return typeof value === 'string' && value.length > 0 && !path.isAbsolute(value)
    && !value.includes('\\') && !value.includes('\0') && !value.split('/').some((part) => !part || part === '.' || part === '..');
}

function expectedInventory(records, capsule) {
  if (!Array.isArray(records) || records.length !== (capsule ? 6877 : 14415)) fail('BASELINE_COUNT_MISMATCH');
  const files = records.map((record) => {
    const digest = capsule ? `sha256:${record.sha256}` : record.sha256;
    const bytes = capsule ? record.bytes : record.byteLength;
    if (!safeRelative(record.path) || !/^sha256:[a-f0-9]{64}$/.test(digest) || !Number.isSafeInteger(bytes) || bytes < 0
      || (capsule && !/^tasks\/T-\d{4}-[^/]+\/.+/.test(record.path))) fail('BASELINE_RECORD_INVALID');
    return { path: record.path, sha256: digest, byteLength: bytes };
  }).sort(ordinal);
  if (new Set(files.map((record) => record.path)).size !== files.length) fail('BASELINE_DUPLICATE_PATH');
  return files;
}

function inventory(root, directories, subject) {
  const files = [];
  function visit(relative) {
    const filename = path.join(root, relative);
    let stat;
    try { stat = fs.lstatSync(filename); }
    catch { issue(subject, 'ENTRY_MISSING_OR_UNREADABLE', relative); return; }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(filename).sort()) visit(relative ? `${relative}/${name}` : name);
    } else if (stat.isFile()) {
      try { const bytes = fileBytes(filename); files.push({ path: relative, sha256: hash(bytes), byteLength: bytes.length }); }
      catch { issue(subject, 'FILE_UNREADABLE_OR_CHANGED', relative); }
    } else issue(subject, 'ENTRY_TYPE_UNSUPPORTED', relative);
  }
  for (const directory of directories) visit(directory);
  return files.sort(ordinal);
}

function compare(root, directories, expected, subject) {
  const issueCount = report.issueCount;
  const actual = inventory(root, directories, subject), byPath = new Map(actual.map((record) => [record.path, record]));
  let matched = 0, missing = 0, changed = 0;
  for (const record of expected) {
    const found = byPath.get(record.path); byPath.delete(record.path);
    if (!found) { missing += 1; issue(subject, 'FILE_MISSING', record.path); }
    else if (found.sha256 !== record.sha256 || found.byteLength !== record.byteLength) { changed += 1; issue(subject, 'FILE_CHANGED', record.path); }
    else matched += 1;
  }
  for (const relative of byPath.keys()) issue(subject, 'FILE_ADDED', relative);
  return { ok: report.issueCount === issueCount, expectedFiles: expected.length, observedFiles: actual.length,
    matchedFiles: matched, missingFiles: missing, changedFiles: changed, addedFiles: byPath.size,
    expectedInventorySha256: hash(JSON.stringify(expected)), observedInventorySha256: hash(JSON.stringify(actual)) };
}

try {
  const args = argumentsFrom(process.argv.slice(2));
  report.verifier = { sha256: hash(fileBytes(__filename)), nodeVersion: process.versions.node };
  const baseline = boundJson(args.baseline, BASELINE);
  if (baseline.base !== BASE || baseline.sealedS2.bytes !== SEALED.byteLength || `sha256:${baseline.sealedS2.sha256}` !== SEALED.sha256) fail('BASELINE_IDENTITY_MISMATCH');
  const capsules = expectedInventory(baseline.files, true);
  const directories = [...new Set(capsules.map((record) => record.path.split('/').slice(0, 2).join('/')))].sort();
  if (directories.length !== 805) fail('BASELINE_CAPSULE_COUNT_MISMATCH');
  if (!fs.lstatSync(path.join(args['project-root'], 'tasks')).isDirectory()) fail('CAPSULE_ROOT_TYPE_INVALID');
  report.priorCapsules = { capsules: directories.length, ...compare(args['project-root'], directories, capsules, 'prior-capsules') };

  const sealed = fileBytes(args['sealed-db']);
  report.sealedS2 = { sha256: hash(sealed), byteLength: sealed.length };
  if (report.sealedS2.sha256 !== SEALED.sha256 || sealed.length !== SEALED.byteLength) issue('sealed-s2', 'SEALED_BYTES_CHANGED');

  const cli = fileBytes(args.cli);
  const authority = spawnSync(process.execPath, [args.cli, 'store', 'authority', '--project', args['project-root'], '--json'],
    { cwd: args['project-root'], encoding: 'utf8', timeout: 60000, maxBuffer: 1024 * 1024, windowsHide: true });
  let observed;
  try { observed = JSON.parse(authority.stdout || ''); } catch { /* Raw output stays private to the process. */ }
  report.fileAuthority = { ok: !authority.error && authority.status === 0 && observed?.schemaVersion === 'hadara.store.cutover.v1'
    && observed.command === 'store.authority' && observed.ok === true && observed.authority === 'legacy-files'
    && observed.activationChanged === false && observed.domainWrites === false && Array.isArray(observed.writes) && observed.writes.length === 0,
    cliSha256: hash(cli), cliByteLength: cli.length };
  if (!report.fileAuthority.ok) issue('file-authority', 'LEGACY_AUTHORITY_NOT_VERIFIED');

  const expected = expectedInventory(boundJson(args['fixture-baseline'], FIXTURE), false);
  if (fs.realpathSync(args['fixture-root']) === fs.realpathSync(args['fixture-copy'])) fail('FIXTURE_COPY_NOT_DISTINCT');
  report.measurementFixture = { baselineProvenance: 'complete-tree-before-t0808-profiling', walShmExcluded: false, gitExcluded: false,
    source: compare(args['fixture-root'], [''], expected, 'fixture-source'),
    preservedCopy: compare(args['fixture-copy'], [''], expected, 'fixture-copy') };
  report.ok = report.issueCount === 0;
} catch (error) {
  issue('verification', typeof error?.preservationCode === 'string' ? error.preservationCode : 'VERIFICATION_INPUT_OR_READ_FAILED');
}
report.omittedIssues = report.issueCount - report.issues.length;
process.stdout.write(JSON.stringify(report, null, 2) + '\n');
process.exitCode = report.ok ? 0 : 1;
