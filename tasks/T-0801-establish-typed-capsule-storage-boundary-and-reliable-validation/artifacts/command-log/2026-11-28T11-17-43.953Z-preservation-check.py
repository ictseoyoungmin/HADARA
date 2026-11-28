import hashlib
import json
import pathlib
import subprocess

root = pathlib.Path.cwd()
baseline = 'b0f347fa8594c2585499498a101ac39ecf35bae4'
capsule = 'tasks/T-0801-establish-typed-capsule-storage-boundary-and-reliable-validation/'

def git(*args):
    return subprocess.check_output(['git', *args], cwd=root)

protected = ['tasks/', '.hadara/slot-registry.json', 'docs/archive/', 'apps/docs/', 'package.json', 'package-lock.json']
changed = git('diff', '--name-only', baseline, '--', *protected).decode().splitlines()
unexpected = [name for name in changed if not name.startswith(capsule)]
if unexpected:
    raise AssertionError('Unexpected protected changes: ' + ', '.join(unexpected))
subprocess.run(['git', 'diff', '--check'], cwd=root, check=True)
old_tasks = git('ls-tree', '-r', '--name-only', baseline, '--', 'tasks/').decode().splitlines()
slot_path = root / '.hadara/slot-registry.json'
assert slot_path.read_bytes() == git('show', baseline + ':.hadara/slot-registry.json')
assert not (root / '.hadara/store/project.sqlite3').exists()
assert not (root / '.hadara/store/binding.json').exists()
package = json.loads((root / 'package.json').read_text())
assert package['version'] == '0.5.0-rc.6'
report = {
    'schemaVersion': 'hadara.s1.preservationObservation.v1',
    'baselineCommit': baseline,
    'checks': {
        'baselineTaskFilesUnchanged': len(old_tasks),
        'slotRegistryUnchanged': True,
        'slotRegistrySha256': hashlib.sha256(slot_path.read_bytes()).hexdigest(),
        'historicalArchivesUnchanged': True,
        'docsAppUnchangedSinceS0': True,
        'packageAndLockfileUnchanged': True,
        'diffWhitespaceCheck': 'passed',
        'operationalDbActivated': False
    },
    'limits': ['This comparison preserves tracked baseline bytes; it is not a DB migration or restore test.']
}
print(json.dumps(report, indent=2))
