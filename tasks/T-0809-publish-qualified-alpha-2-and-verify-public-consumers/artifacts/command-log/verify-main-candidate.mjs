#!/usr/bin/env node
// Run with Node 22.23.5 --import tsx. This invokes read-only owners only.
// Required: --request --run --jobs --artifact-metadata --retained
//           --installed-package --main-ci. No pending inputs are fabricated.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as same } from 'node:util';
import { validateReleaseRequest, validateQualificationRun, validateRetainedArtifact } from '../../../../scripts/release/publish-retained-prerelease.mjs';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url)), require = createRequire(import.meta.url);
const { assertSchema } = require(path.join(ROOT, 'src/core/schema.ts'));
const { captureValidationSubject } = require(path.join(ROOT, 'src/services/validation-subject.ts'));
const { isValidationSubjectSnapshot } = require(path.join(ROOT, 'src/evidence/validation-attempt.ts'));
const { computeReleaseInputHash } = require(path.join(ROOT, 'tools/dev-surface/release-input.ts'));
const { verifyInstalledPackageContents } = require(path.join(ROOT, 'tools/dev-surface/package-artifact-content.cjs'));
const TASK = 'T-0809', REPOSITORY = 'ictseoyoungmin/HADARA', VERSION = '0.6.0-alpha.2';
const SOURCE = '7aceca81fcd07e99fa58f0ba81b5f5be1253c88f', QUALIFIED_SOURCE = '0d497a3ff4e1bb3cfc3a66aaa678b13e7ed50523';
const REQUEST = 'tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/release-request.json';
const POLICY = 'hadara.validation.git-inputs.v2', SHA = /^sha256:[a-f0-9]{64}$/;
const PACKAGE = { sha256: 'sha256:131e5ef7c20bae6a9d2bc6ffb6cdfefb59a759dd013e538ecb45cb3d39c9c43f', byteLength: 663838,
  contentDigest: 'sha256:a3d4cda45600b65686cf7b1049d9f84388b8b3b74c053ff04d90e0bc268ee614', files: 352 };
const WORKFLOWS = ['ci.yml', 's5-platform.yml', 's6-platform.yml', 's7-candidate.yml', 'docs-pages.yml'];
const INSTALLED_STEPS = ['Install the retained candidate without lifecycle scripts', 'Qualify installed identity, actual lifecycle and independent recovery',
  'Exercise the maintainer installed consumer helper on the native OS', 'Exercise the maintainer package smoke helper on the native OS'];
const REQUIRED_JOBS = { package: ['Pin the candidate packer', 'Retain the candidate through the release artifact owner', 'candidate-manifest'],
  'Installed candidate (ubuntu-latest)': INSTALLED_STEPS, 'Installed candidate (windows-latest)': INSTALLED_STEPS };
const inputs = new Map(), bindings = {};
const digest = bytes => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const identity = bytes => ({ sha256: digest(bytes), byteLength: bytes.length });
const need = (condition, code) => { if (!condition) throw new Error(code); };
let stage = 'arguments';
function read(filename) {
  const absolute = path.resolve(filename), before = fs.lstatSync(absolute, { bigint: true });
  need(before.isFile() && before.size <= 64n * 1024n * 1024n, 'INPUT_FILE_PROFILE');
  const bytes = fs.readFileSync(absolute), after = fs.lstatSync(absolute, { bigint: true }), hash = digest(bytes);
  need(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => before[key] === after[key]) && BigInt(bytes.length) === before.size
    && (!inputs.has(absolute) || inputs.get(absolute) === hash), 'INPUT_CHANGED');
  inputs.set(absolute, hash); return bytes;
}
function main() {
  const flags = ['request', 'run', 'jobs', 'artifact-metadata', 'retained', 'installed-package', 'main-ci'];
  const args = process.argv.slice(2), options = new Map();
  need(args.length === flags.length * 2 && process.versions.node === '22.23.5', 'ARGUMENTS_OR_RUNTIME');
  for (let index = 0; index < args.length; index += 2) {
    need(args[index].startsWith('--') && flags.includes(args[index].slice(2)) && !options.has(args[index]) && args[index + 1], 'INVALID_ARGUMENT');
    options.set(args[index], args[index + 1]);
  }
  const absolute = name => path.resolve(ROOT, options.get(`--${name}`));
  const json = name => { const bytes = read(absolute(name)); bindings[name] = identity(bytes); return JSON.parse(bytes); };
  const verifier = identity(read(fileURLToPath(import.meta.url)));
  const git = args => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', timeout: 10000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  stage = 'request-and-notes';
  need(absolute('request') === path.join(ROOT, REQUEST), 'REQUEST_PATH_MISMATCH');
  const request = validateReleaseRequest(json('request'), REQUEST);
  need(request.taskId === TASK && request.source.commit === SOURCE && request.package.version === VERSION
    && request.package.tarball.sha256 === PACKAGE.sha256 && request.package.tarball.byteLength === PACKAGE.byteLength, 'QUALIFIED_PACKAGE_REQUEST');
  const notes = read(path.join(ROOT, request.notes.path));
  need(digest(notes) === request.notes.sha256, 'APPROVED_NOTES_MISMATCH'); bindings.notes = identity(notes);

  stage = 'source';
  const head = git(['rev-parse', 'HEAD']);
  git(['merge-base', '--is-ancestor', QUALIFIED_SOURCE, SOURCE]); git(['merge-base', '--is-ancestor', SOURCE, head]);
  const subject = captureValidationSubject(ROOT, { policy: POLICY }), releaseInputHash = computeReleaseInputHash(ROOT);
  need(isValidationSubjectSnapshot(subject) && subject.state === 'available' && subject.headCommit === head
    && subject.manifestHash === request.source.manifestHash && releaseInputHash === request.source.releaseInputHash, 'CURRENT_SOURCE_IDENTITY');

  stage = 'main-ci';
  const run = json('run'), jobsInput = json('jobs'), jobs = Array.isArray(jobsInput) ? jobsInput : jobsInput.jobs;
  const artifact = json('artifact-metadata'), ciInput = json('main-ci'), ci = Array.isArray(ciInput) ? ciInput : ciInput.workflow_runs;
  validateQualificationRun(request, run, jobs, artifact);
  need(Array.isArray(ci) && SHA.test(artifact.digest), 'MAIN_CI_INPUT');
  const workflows = WORKFLOWS.map(file => {
    const matches = ci.filter(item => item.path === `.github/workflows/${file}` && item.head_sha === SOURCE && item.event === 'push' && item.head_branch === 'main');
    need(matches.length === 1, 'MAIN_WORKFLOW_SELECTION');
    const item = matches[0];
    need(item.repository?.full_name === REPOSITORY && item.head_repository?.full_name === REPOSITORY && item.status === 'completed'
      && item.conclusion === 'success' && Number.isSafeInteger(item.id) && item.id > 0 && Number.isSafeInteger(item.run_attempt) && item.run_attempt > 0, 'MAIN_WORKFLOW_NOT_SUCCESSFUL');
    if (file === 's7-candidate.yml') need(item.id === run.id && item.run_attempt === run.run_attempt, 'MAIN_S7_RUN_MISMATCH');
    return { workflow: file, id: item.id, attempt: item.run_attempt, headSha: item.head_sha, event: item.event, status: item.status, conclusion: item.conclusion };
  });
  need(new Set(workflows.map(item => item.id)).size === WORKFLOWS.length, 'MAIN_WORKFLOW_IDENTITIES');
  const requiredJobs = jobs.map(job => {
    need(Number.isSafeInteger(job.id) && job.id > 0 && job.head_sha === SOURCE && Array.isArray(job.steps), 'S7_JOB_IDENTITY');
    const requiredSteps = REQUIRED_JOBS[job.name].map(label => {
      const steps = job.steps.filter(step => label === 'candidate-manifest' ? /^Run node scripts\/verify-s7-installed\.mjs manifest /.test(step.name) : step.name === label);
      need(steps.length === 1 && steps[0].status === 'completed' && steps[0].conclusion === 'success', 'S7_REQUIRED_STEP_NOT_EXECUTED');
      return { name: label, number: steps[0].number, status: 'completed', conclusion: 'success' };
    });
    return { id: job.id, name: job.name, status: job.status, conclusion: job.conclusion, requiredSteps };
  });
  const packageJob = jobs.find(job => job.name === 'package');
  need(Date.parse(packageJob.started_at) <= Date.parse(artifact.created_at) && Date.parse(artifact.created_at) <= Date.parse(packageJob.completed_at), 'ARTIFACT_RUN_ATTEMPT_MISMATCH');

  stage = 'retained-files';
  const directory = absolute('retained'), installed = absolute('installed-package');
  const names = ['artifact-report.json', ...['tarball', 'checksum', 'manifest', 'candidateManifest'].map(kind => request.package[kind].name)].sort();
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  need(entries.every(entry => entry.isFile()) && same(entries.map(entry => entry.name).sort(), names), 'EXACT_FIVE_REGULAR_FILES_REQUIRED');
  const retainedFiles = names.map(name => ({ name, ...identity(read(path.join(directory, name))) }));
  const retained = validateRetainedArtifact(request, directory, assertSchema), tarball = retained.assets[0].bytes;
  need(same({ ...retained.candidate.sourceSubject, headCommit: head }, subject), 'CANDIDATE_CURRENT_SOURCE_PARITY');
  const contents = verifyInstalledPackageContents(tarball, installed);
  need(digest(tarball) === PACKAGE.sha256 && tarball.length === PACKAGE.byteLength && contents.digest === PACKAGE.contentDigest
    && contents.files === PACKAGE.files && retained.manifest.files.length === PACKAGE.files, 'QUALIFIED_INSTALLED_CONTENT');
  const metadata = JSON.parse(read(path.join(installed, 'package.json'))), cliHash = digest(read(path.join(installed, 'dist/cli/main.js')));
  need(metadata.name === 'hadara' && metadata.version === VERSION && metadata.private === false && cliHash === retained.candidate.cliSha256, 'INSTALLED_PACKAGE_IDENTITY');
  for (const file of retained.manifest.files) {
    need(!file.path.includes('\\') && file.path.split('/').every(part => part && part !== '.' && part !== '..'), 'MANIFEST_PATH_INVALID');
    const stat = fs.lstatSync(path.join(installed, file.path));
    need(stat.isFile() && (file.byteLength === undefined || file.byteLength === stat.size), 'MANIFEST_FILE_IDENTITY');
  }
  stage = 'final-stability';
  for (const [filename, hash] of inputs) need(digest(read(filename)) === hash, 'INPUT_CHANGED');
  need(git(['rev-parse', 'HEAD']) === head && same(captureValidationSubject(ROOT, { policy: POLICY }), subject)
    && computeReleaseInputHash(ROOT) === releaseInputHash && same(verifyInstalledPackageContents(tarball, installed), contents), 'SOURCE_OR_INSTALL_CHANGED');
  return { schemaVersion: 'hadara.t0809.main-candidate-verification.v1', ok: true, taskId: TASK, verifier, inputs: bindings,
    request: { path: REQUEST, approved: true, notesSha256: request.notes.sha256 },
    source: { qualifiedDevelopmentCommit: QUALIFIED_SOURCE, artifactCommit: SOURCE, currentHead: head, ancestryVerified: true,
      currentOperationalSubject: subject, releaseInputHash }, workflows, qualification: { runId: run.id, runAttempt: run.run_attempt, jobs: requiredJobs },
    artifact: { id: artifact.id, name: artifact.name, advertisedZip: { sha256: artifact.digest, byteLength: artifact.size_in_bytes },
      zipBytesRehashedHere: false, retainedFiles },
    package: { name: 'hadara', version: VERSION, tarballSha256: PACKAGE.sha256, tarballByteLength: PACKAGE.byteLength,
      installedContentDigest: contents.digest, installedFiles: contents.files, cliSha256: cliHash, exactQualifiedPackageMatch: true },
    publicationExecuted: false, scope: 'Read-only request, notes, main CI, source, retained-file and installed-content verification. ZIP transport bytes are verified separately by the artifact collector.' };
}
let report;
try { report = main(); }
catch (error) { report = { schemaVersion: 'hadara.t0809.main-candidate-verification.v1', ok: false, taskId: TASK,
  issues: [{ stage, code: /^[A-Z][A-Z0-9_]{2,100}$/.test(error?.message ?? '') ? error.message : 'VERIFICATION_INPUT_OR_READ_FAILED' }] }; }
let output = `${JSON.stringify(report)}\n`;
if (Buffer.byteLength(output) >= 16384) { report = { schemaVersion: 'hadara.t0809.main-candidate-verification.v1', ok: false, taskId: TASK,
  issues: [{ stage: 'output', code: 'CAPTURE_LIMIT_EXCEEDED' }] }; output = `${JSON.stringify(report)}\n`; }
process.stdout.write(output);
process.exitCode = report.ok ? 0 : 1;
