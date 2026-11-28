#!/usr/bin/env node
'use strict';
// Capsule-owned execution wrapper. Product/harness sources remain frozen.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const hash = value => `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;
const projectRoot = path.resolve(__dirname, '../../../..');
const harness = path.join(projectRoot, 'scripts/primary-workflow-measurement.mjs');
const args = new Map();
let retained = null;
try {
  const argv = process.argv.slice(2);
  const allowed = ['--raw-output', '--projection-output', '--cli', '--artifact', '--backend', '--project'];
  for (let index = 0; index < argv.length; index += 2) {
    if (!allowed.includes(argv[index]) || args.has(argv[index]) || !argv[index + 1] || argv[index + 1].startsWith('--')) throw new Error('Invalid arguments.');
    args.set(argv[index], argv[index + 1]);
  }
  if (allowed.some(name => !args.has(name)) || !['sqlite', 'legacy'].includes(args.get('--backend'))) throw new Error('Missing arguments.');
  const rawPath = path.resolve(args.get('--raw-output'));
  const projectionPath = path.resolve(args.get('--projection-output'));
  const privateRoot = path.join(projectRoot, '.hadara/local/s7-primary-measurements');
  if (!rawPath.startsWith(privateRoot + path.sep)) throw new Error('Raw outputs require the explicit private measurement tree.');
  if ([rawPath, `${rawPath}.stdout`, `${rawPath}.stderr`, projectionPath].some(file => fs.existsSync(file))) throw new Error('Existing observations must not be overwritten.');
  fs.mkdirSync(path.dirname(rawPath), { recursive: true, mode: 0o700 });
  const childArgv = [harness, '--cli', args.get('--cli'), '--artifact', args.get('--artifact'), '--backend', args.get('--backend'),
    '--project', args.get('--project'), '--output', rawPath];
  const child = spawnSync(process.execPath, childArgv, { cwd: projectRoot, timeout: 120000, maxBuffer: 64 * 1024 * 1024, killSignal: 'SIGKILL' });
  const stdout = child.stdout ?? Buffer.alloc(0);
  const stderr = child.stderr ?? Buffer.alloc(0);
  fs.writeFileSync(`${rawPath}.stdout`, stdout, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(`${rawPath}.stderr`, stderr, { flag: 'wx', mode: 0o600 });
  const childExecution = { commandStarted: child.pid > 0, exitCode: child.status, signal: child.signal,
    timedOut: child.error?.code === 'ETIMEDOUT', stdoutSha256: hash(stdout), stdoutByteLength: stdout.length,
    stderrSha256: hash(stderr), stderrByteLength: stderr.length };
  retained = { childExecution };
  const rawBytes = fs.readFileSync(rawPath);
  if (!rawBytes.equals(stdout)) throw new Error('Raw report and actual child stdout differ.');
  const raw = JSON.parse(rawBytes.toString('utf8'));
  if (raw.schemaVersion !== 'hadara.primaryWorkflow.measurement.v3') throw new Error('Unexpected measurement schema.');
  retained.raw = { schemaVersion: raw.schemaVersion, sha256: hash(rawBytes), byteLength: rawBytes.length };
  const fixtureRoot = path.resolve(args.get('--project'));
  const packageRoot = path.dirname(path.dirname(path.dirname(path.resolve(args.get('--cli')))));
  const substitutions = [];
  const receiptLeaf = /^\/(?:actions\/\d+\/receipt|closeReceipt)\//;
  const argumentLeaf = /^\/calls\/\d+\/argv\/\d+$/;
  function project(value, pointer = '') {
    if (Array.isArray(value)) return value.map((item, index) => project(item, `${pointer}/${index}`));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, project(item, `${pointer}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`)]));
    if (typeof value !== 'string') return value;
    let next = value;
    if (argumentLeaf.test(pointer) && value === process.execPath) next = '<node-executable>';
    else if (argumentLeaf.test(pointer) || receiptLeaf.test(pointer)) {
      for (const [prefix, placeholder] of [[fixtureRoot, '<fixture-root>'], [packageRoot, '<installed-package>']]) {
        if (value === prefix || value.startsWith(prefix + path.sep)) { next = placeholder + value.slice(prefix.length).split(path.sep).join('/'); break; }
      }
    }
    if (next !== value) substitutions.push({ pointer, beforeSha256: hash(value), afterSha256: hash(next) });
    if (path.isAbsolute(next) || /^[A-Za-z]:[\\/]/.test(next) || next.includes('/tmp/') || next.includes('/workspace/')
      || next.includes(fixtureRoot) || next.includes(packageRoot) || next.includes(process.execPath)) throw new Error('An unapproved path leaf requires private inspection.');
    return next;
  }
  const report = project(raw);
  const projection = { schemaVersion: 'hadara.s7.measurement-public-projection.v1', raw: retained.raw, childExecution,
    report, substitutions, projectorSha256: hash(fs.readFileSync(__filename)), harnessSha256: hash(fs.readFileSync(harness)) };
  const publicBytes = Buffer.from(JSON.stringify(projection, null, 2) + '\n');
  fs.mkdirSync(path.dirname(projectionPath), { recursive: true });
  fs.writeFileSync(projectionPath, publicBytes, { flag: 'wx' });
  process.stdout.write(publicBytes);
  if (child.error || child.signal || child.status !== 0 || raw.ok !== true) process.exitCode = 1;
} catch {
  process.stdout.write(JSON.stringify({ schemaVersion: 'hadara.s7.measurement-public-projection-error.v1', ok: false,
    retained, message: 'Execution or public projection failed. Preserve the private raw observation for local inspection.' }, null, 2) + '\n');
  process.exitCode = 1;
}
