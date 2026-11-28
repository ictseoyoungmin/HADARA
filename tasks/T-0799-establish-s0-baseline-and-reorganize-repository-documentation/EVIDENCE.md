# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0799:b55fe8a7f1aa422d975210a0 | passed | release | Read-only npm and GitHub API verification on 2026-11-28: latest 0.4.6, next 0.5.0-rc.6; public non-draft RC6 with three assets. Asset hashes are GitHub API observations, not downloaded-byte verification. Public installed-package recycle remains pending; no publication mutation performed. |
| ev:T-0799:011abda0e4424cc399ea505a | passed | validation | Validation "Source and contracts" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 47966; stdoutHash: sha256:73a42f275262dfac6a3077f0f9d2d9d3b9bb2ceda1fd072044e52ac385cdfbba; stderrHash: sha256:91557e4c8d82fb2676cbc868a73d8c22802b3486345b891e8a993872a2cc528d |
| ev:T-0799:79f7653bbd9443b1a87fafc1 | passed | validation | Validation "Documentation and routing" passed; failureClass: none; command: python3 .hadara/local/s0/verify-organization.py; argvHash: sha256:cb1b7b6a79c512e3bf3d2bc26b05f78626548d7ae2e104d3e08da39a69a71a85; exitCode: 0; signal: null; durationMs: 1319; stdoutHash: sha256:e478260f77492d62ff5502631277a95a2783ae87c7d9c104d7b7e1348e84a7cc; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0799:8b4f1cfc900d45ceb1ccc765 | passed | validation | S0 review: verified baseline and staged DB design, preserved 6,730 prior capsule/slot files and five exact snapshots, checked 174 current link targets and registry routing, passed Node 22 source/contract suites (1,217 tests) and docs app (17 tests/build); earlier failures and remaining limits are retained in the bound report. |
| ev:T-0799:78b3ce1e3d6545dba980c71d | passed | validation | Validation "Diff hygiene" passed; failureClass: none; command: git diff --cached --check; argvHash: sha256:7df4d822095c4c557675dbe65db2e5af3cbd2c4c666ed2b58b71df96a39bb275; exitCode: 0; signal: null; durationMs: 28; stdoutHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0799:0cb374ede5bf4bf1aca4523f | passed | validation | Task closePlan done-level readiness for T-0799 passed before close evidence append; taskValidationOk=true; evidenceLintOk=true; protocolDoctorOk=true; validationReportHash=sha256:8e365d1287a2846c148bbfe5ef22a9fa8477c1b4eaee3d5488c0ef5319a9e3da; sourceHash=sha256:4438992558ba5955328258444a7c01d72aeb0956139b8657904339279184e0ca |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
| close evidence | passed | ev:T-0799:4c39302536e9414082fab347 |
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0799:6bafa200c553453c841f8b78 | failed | Validation "Source and contracts" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 21873; stdoutHash: sha256:2d79b2ec10e6af59712e68bf58a3593d71c5a2388300fe0ad02f743a5090a73a; stderrHash: sha256:ded5a6252c1b48831aea60c4f54d5eb20632678d06559a16ade5d17afaf82fc4 | Resolved | ev:T-0799:011abda0e4424cc399ea505a |
| ev:T-0799:169599faa50f44088be482ed | failed | Validation "Documentation and routing" failed; failureClass: assertion; command: python3 .hadara/local/s0/verify-organization.py; argvHash: sha256:cb1b7b6a79c512e3bf3d2bc26b05f78626548d7ae2e104d3e08da39a69a71a85; exitCode: 1; signal: null; durationMs: 1299; stdoutHash: sha256:2dfe469b8ad366a42e4aec3719566cd057f049ebb47f42cae4480afa9541403a; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 | Resolved | ev:T-0799:79f7653bbd9443b1a87fafc1 |
<!-- /hadara:slot -->
