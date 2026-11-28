# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0802:8ff749797e014f1e842ff343 | passed | validation | Validation "SQLite import and parity" passed; failureClass: none; command: bash -o pipefail -c node .hadara/local/s2/verify-repository-import.cjs 0e086c21d09d95975565298acbbd06a8e7b8b571 s2-repository-20261128 / tee .hadara/local/s2/repository-verification.json; argvHash: sha256:5ca6327e7aee06718eb59960fa2f3881ea5c730619d9d151d33d7412b45ffa1b; exitCode: 0; signal: null; durationMs: 16706; stdoutHash: sha256:255b7eb497953dd112dea2e58a6c1610d7d434a89c6877ebe841fae4170d4ee8; stderrHash: sha256:d28c02d8536265c114a3c0e23251bbbe246bc8a94d6d0729880a8b8d792b756f |
| ev:T-0802:85e2bc3e93f14bf186537001 | passed | validation | Validation "Source and contracts" passed; failureClass: none; command: bash -o pipefail -c npm run check 2>&1 / tee .hadara/local/s2/final-source-check.log; argvHash: sha256:9655bec3727d79215354df09dacebcf46f35f9e25e5f1b9033f0ff3c94be099c; exitCode: 0; signal: null; durationMs: 42436; stdoutHash: sha256:fb8575489e740929ba5ff1a544feaac5f377faa7c6caf19c74744ac15687cf4c; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0802:604cd45f413e493c913c560b | passed | validation | Retained result of executed repository verification ev:T-0802:8ff749797e014f1e842ff343: 800 capsules, 4318 raw evidence rows, 6761 retained source files, 355 resolved relations; 6754 pre-existing capsule files unchanged; DB/raw/semantic parity and zero-write inspection/retry passed. Incomplete legacy conditions remain explicit. |
| ev:T-0802:f9232d3a608c4d10a14e7ad1 | passed | validation | Retained exact verification script used by ev:T-0802:8ff749797e014f1e842ff343. This ignored execution input is preserved for reproduction; the report binds its digest. It verifies source bytes, original IDs and ordinals, Board columns, all capsule semantics, readonly behavior, exact retry and baseline preservation. |
| ev:T-0802:f42a2373f3344c73b3dee23c | passed | validation | Retained independently executed focus logs, including initial failing reproductions and repaired behavior. Groups overlap and are not a unique total; each observation remains an assertion of its actual run. Public transcript sanitizes project paths and known secret patterns while preserving original-log digests. |
| ev:T-0802:70dcc12b0c9e46f9b615f5c6 | passed | validation | Retained sanitized stdout/stderr from executed full gate ev:T-0802:85e2bc3e93f14bf186537001: build and tools typecheck, 138 product/contract files with 1188 tests, and 18 maintainer files with 145 tests all passed. Declared source input digest remained stable across execution. Paths and known secret patterns are sanitized; Vitest local clock is Asia/Seoul. |
| ev:T-0802:cbdf30eb649f473fa7fbd3cf | passed | validation | Corrected TASK.md source-role tokens to the pre-existing controlled design/reference/constraint vocabulary. This is an asserted capsule prose repair; source code and the stable full validation subject are unchanged. Ordinary guarded close will revalidate the complete capsule. |
| ev:T-0802:b28fc51bc279414c9d200b34 | passed | validation | Task closePlan done-level readiness for T-0802 passed before close evidence append; taskValidationOk=true; evidenceLintOk=true; protocolDoctorOk=true; validationReportHash=sha256:8e365d1287a2846c148bbfe5ef22a9fa8477c1b4eaee3d5488c0ef5319a9e3da; sourceHash=sha256:67b7d03250fa4b635a7f9e4208047dbd389190b99e2abf320426040b2262b917 |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
| close evidence | passed | ev:T-0802:f0ed7ca6dc654a949bff76d5 |
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0802:f86a97ea91c046afb4e34133 | failed | Independent worker reported pre-fix handoff regression: 8 of 9 targeted tests failed, reproducing actionable/no close rejection, closed-valid delivery suppression, and unchecked later continuation rows. This is an asserted observation of the worker-run tests; wrapper execution is not claimed. | Resolved | ev:T-0802:85e2bc3e93f14bf186537001 |
| ev:T-0802:14baf04669b049a4940f9ca8 | failed | Pre-fix CLI integration run: 5 of 6 tests passed; one failed because existing-target validation masked the stale reviewed-plan error. The failure drives source-plan validation before target replay checks; no validation gate is weakened. This record asserts an already executed focused Vitest run. | Resolved | ev:T-0802:85e2bc3e93f14bf186537001 |
| ev:T-0802:41291c86abe540898bec37c8 | failed | Private-binding focused validation initially passed 85 of 86 tests. One privacy assertion incorrectly treated a public capsule slug containing private-evidence as a private storage locator; the check is being corrected to reject the actual data/private-evidence locator and opaque binding, preserving the privacy gate. Asserted worker-run observation; no wrapper execution claim. | Resolved | ev:T-0802:85e2bc3e93f14bf186537001 |
| ev:T-0802:8b172805c2904e719b1af702 | blocked | Initial guarded close correctly blocked before writes because TASK.md source roles used specification, plan, and authorization instead of the controlled role vocabulary. Product validation passed; the capsule prose must use the existing allowed design/reference/constraint roles. Guard report retained. | Resolved | ev:T-0802:cbdf30eb649f473fa7fbd3cf |
<!-- /hadara:slot -->
