#!/usr/bin/env python3
"""Compare actual S3 runtime results with the published JSON Schema contracts.

Uses the installed jsonschema package and current built HADARA code. No packages
are installed. The runtime fixture is disposable; retained JSON contains only
reduced contract outcomes, lengths, errors and source/schema hashes.
"""
import argparse
import hashlib
import importlib.metadata
import json
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from jsonschema import Draft202012Validator


NODE_DRIVER = r"""
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const options = JSON.parse(fs.readFileSync(0, 'utf8'));
const services = require(path.join(options.repo, 'dist/services/operational-store.js'));
const { assertOperationalContent } = require(path.join(options.repo, 'dist/storage/operational-policy.js'));
const { validateSchema } = require(path.join(options.repo, 'dist/core/schema.js'));
if (spawnSync('git', ['init', '--quiet', options.root]).status !== 0) throw new Error('Fixture initialization failed.');
fs.writeFileSync(path.join(options.root, 'source.txt'), 'schema compatibility fixture\n');
const dbPath = '.hadara/store/development/schema.sqlite3';
const created = services.createOperationalStoreReport(options.root, { projectId: 'schema-compatibility', dbPath });
if (!created.ok) throw new Error('Fixture store creation failed.');
const identity = created.store;
const cases = [];
for (const length of [257, 65536, 65537]) {
  const content = { title: 'Schema compatibility fixture', goalMarkdown: 'Preserve bounded authored reading text.', scopeMarkdown: '', planMarkdown: '', notesMarkdown: '', acceptance: [], validationChecks: [], risks: [],
    handoff: [{ id: 'H-1', phase: 'post-close', action: 'Review the output.', disposition: 'actionable', createTaskAllowed: false, reason: 'Review remains.', requiredReading: ['x'.repeat(length)], resolutionRefs: [] }] };
  let domainAccepted = true;
  try { assertOperationalContent(content); } catch { domainAccepted = false; }
  const request = { schemaVersion: 'hadara.store.request.v1', context: { projectId: identity.projectId, storeId: identity.storeId, storeGeneration: identity.generation,
    actorId: 'fixture-operator', workspaceId: 'fixture-workspace', operationId: `operation-${length}`, requestKey: `request-${length}` }, command: { kind: 'capsule.create', content } };
  const requestFile = `.hadara/local/requests/request-${length}.json`;
  fs.mkdirSync(path.dirname(path.join(options.root, requestFile)), { recursive: true });
  fs.writeFileSync(path.join(options.root, requestFile), JSON.stringify(request));
  const write = services.writeOperationalStoreReport(options.root, { dbPath, requestFile });
  const read = write.ok ? services.readOperationalStoreReport(options.root, { projectId: identity.projectId, dbPath, taskId: write.receipt.taskId }) : undefined;
  if (read && !read.ok) throw new Error('Fixture snapshot read failed.');
  cases.push({ length, domainAccepted, request, internalRequestValid: validateSchema('hadara.store.request.v1', request).ok, write, ...(read ? { read } : {}) });
}
process.stdout.write(JSON.stringify({ nodeVersion: process.versions.node, cases }));
"""


def digest(data):
    return 'sha256:' + hashlib.sha256(data).hexdigest()


def error_leaves(error):
    if error.context:
        for child in error.context:
            yield from error_leaves(child)
    else:
        yield error


def validate(schema, value):
    errors = list(Draft202012Validator(schema).iter_errors(value))
    details = []
    for outer in errors:
        for error in error_leaves(outer):
            # Reduce oneOf noise to the concrete regression when present.
            if error.validator == 'maxLength':
                details.append({'path': list(error.absolute_path), 'keyword': error.validator,
                                'limit': error.validator_value, 'actualLength': len(error.instance)})
    if errors and not details:
        details = [{'path': list(error.absolute_path), 'keyword': error.validator} for error in errors[:8]]
    unique = {json.dumps(detail, sort_keys=True): detail for detail in details}
    return {'valid': not errors, 'errors': list(unique.values())[:8]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--phase', choices=['before', 'after'], required=True)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    repo = Path.cwd()
    schema_paths = {name: repo / 'src/schemas' / filename for name, filename in [
        ('request', 'store-request.schema.json'), ('report', 'store-development.schema.json')]}
    schemas = {name: json.loads(file.read_text()) for name, file in schema_paths.items()}
    for schema in schemas.values():
        Draft202012Validator.check_schema(schema)
    node = repo / '.hadara/local/s0/node22-runtime/node_modules/node-linux-x64/bin/node'
    with tempfile.TemporaryDirectory(prefix='hadara-schema-compatibility-') as directory:
        observed = subprocess.run([str(node), '-e', NODE_DRIVER], input=json.dumps({'repo': str(repo), 'root': directory}),
                                  text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        runtime = json.loads(observed.stdout)
    cases = []
    for case in runtime['cases']:
        request_validation = validate(schemas['request'], case['request'])
        write_validation = validate(schemas['report'], case['write'])
        read_validation = validate(schemas['report'], case['read']) if 'read' in case else None
        expected_accepted = case['length'] <= 65536
        ok = case['domainAccepted'] == expected_accepted and case['write']['ok'] == expected_accepted
        ok = ok and case['internalRequestValid'] == expected_accepted
        ok = ok and request_validation['valid'] == expected_accepted and write_validation['valid']
        ok = ok and (not expected_accepted or (read_validation is not None and read_validation['valid']))
        cases.append({'length': case['length'], 'runtimeAccepted': case['domainAccepted'], 'writeAccepted': case['write']['ok'],
                      'runtimeIssueCodes': [issue['code'] for issue in case['write']['issues']],
                      'internalRequestValidatorAccepted': case['internalRequestValid'],
                      'publishedRequest': request_validation, 'actualWriteReport': write_validation,
                      'actualSnapshotReport': read_validation, 'ok': ok})
    result = {'schemaVersion': 'hadara.local.schema-compatibility.v1', 'phase': args.phase,
              'scriptDigest': digest(Path(__file__).read_bytes()),
              'observedAt': datetime.now(timezone.utc).isoformat(), 'nodeVersion': runtime['nodeVersion'],
              'standardsValidator': {'name': 'jsonschema.Draft202012Validator', 'version': importlib.metadata.version('jsonschema')},
              'schemaHashes': {name: digest(file.read_bytes()) for name, file in schema_paths.items()},
              'runtimeModuleHash': digest((repo / 'dist/storage/operational-policy.js').read_bytes()),
              'cases': cases, 'ok': all(case['ok'] for case in cases), 'fixtureRemoved': True}
    output = args.output or repo / '.hadara/local/s3' / f'schema-compatibility-{args.phase}.json'
    with output.open('x', encoding='utf8') as stream:
        json.dump(result, stream, indent=2)
        stream.write('\n')
    print(json.dumps(result))
    raise SystemExit(0 if result['ok'] else 1)


if __name__ == '__main__':
    main()
