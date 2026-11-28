'use strict';

// Diagnostic only. The native tests remain the qualification gate. Report
// comparisons of synthetic paths without publishing host directory names.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assertPrivateOperationalPathIgnored } = require('../dist/services/operational-private-path.js');
const { captureValidationSubject } = require('../dist/services/validation-subject.js');
const { VALIDATION_OPERATIONAL_SOURCE_POLICY } = require('../dist/evidence/validation-attempt.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hadara-s5-path-observation-'));
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
env.GIT_OPTIONAL_LOCKS = '0'; env.LC_ALL = 'C'; env.LANG = 'C';
const git = args => spawnSync('git', ['-C', root, ...args], { env, encoding: 'utf8', timeout: 5000,
  killSignal: 'SIGKILL', maxBuffer: 32768, windowsHide: true });
const alias = value => /(?:^|[\\/])[^\\/]*~\d+(?:[\\/]|$)/i.test(value);

try {
  const initialized = git(['init', '--quiet']);
  if (initialized.status !== 0 || initialized.error) throw new Error('Synthetic Git initialization failed.');
  fs.writeFileSync(path.join(root, '.gitignore'), '.hadara/\n');
  fs.writeFileSync(path.join(root, 'source.txt'), 'Synthetic native path fixture.\n');
  const observed = git(['rev-parse', '--show-toplevel']);
  if (observed.status !== 0 || observed.error) throw new Error('Synthetic Git root observation failed.');
  const fromGit = observed.stdout.replace(/\r?\n$/, '');
  const selectedJs = fs.realpathSync(root);
  const gitJs = fs.realpathSync(fromGit);
  const selectedNative = fs.realpathSync.native(root);
  const gitNative = fs.realpathSync.native(fromGit);
  let privatePathCheck;
  try { assertPrivateOperationalPathIgnored(root, ['.hadara/local/probe.json']); privatePathCheck = { ok: true }; }
  catch (error) { privatePathCheck = { ok: false, code: typeof error?.code === 'string' ? error.code : 'UNEXPECTED' }; }
  const captured = captureValidationSubject(root, { policy: VALIDATION_OPERATIONAL_SOURCE_POLICY });
  process.stdout.write(JSON.stringify({ schemaVersion: 'hadara.s5.path-observation.v1', diagnosticOnly: true,
    runtime: { nodeVersion: process.versions.node, platform: process.platform, arch: process.arch },
    gitOutput: { lineEnding: observed.stdout.endsWith('\r\n') ? 'CRLF' : observed.stdout.endsWith('\n') ? 'LF' : 'missing',
      terminatorHex: Buffer.from(observed.stdout.endsWith('\r\n') ? observed.stdout.slice(-2) : observed.stdout.slice(-1)).toString('hex') },
    pathIdentity: { selectedHasDosAlias: alias(root), gitHasDosAlias: alias(fromGit),
      javaScriptRealpathsEqual: selectedJs === gitJs, nativeRealpathsEqual: selectedNative === gitNative,
      selectedChangesUnderNativeResolution: selectedJs !== selectedNative, gitChangesUnderNativeResolution: gitJs !== gitNative },
    privatePathCheck, sourceCapture: { state: captured.state, ...(captured.state === 'unavailable' ? { reason: captured.reason } : { manifestHash: captured.manifestHash }) }
  }, null, 2) + '\n');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
