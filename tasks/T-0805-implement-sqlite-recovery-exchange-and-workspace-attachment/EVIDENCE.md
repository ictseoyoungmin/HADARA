# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0805:1b0aebfa5b2f4544aaa43015 | passed | validation | Validation "Source checks" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 62495; stdoutHash: sha256:a880c92b377060aafc2cb2b030eb1e36546094106d3078496c3480a4011b02c6; stderrHash: sha256:70b1809a0f1c1b1829f05715acc8f16ff19e3c1ee77e0df982fdf1e494f89191 |
| ev:T-0805:35ff45b87d964f56a57072cf | passed | validation | Validation "Source checks" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 57466; stdoutHash: sha256:521682ef1cc8365b0aef2f37cee42e51a124800c46110457a9f71baef46c56c6; stderrHash: sha256:97d79b02d1ef0211b58d1c586b9baa23182dbcf049ff4d73c34ae24ba9aa6974 |
| ev:T-0805:e6915368d6cc4d4cbab06795 | passed | validation | Validation "Preservation and contracts" passed; failureClass: none; command: node tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/artifacts/command-log/s5-preservation-verifier.cjs; argvHash: sha256:ae129e56a127217971b61e16ddf45e63a3e9f806fec318732553e338d7b0f9b4; exitCode: 0; signal: null; durationMs: 3541; stdoutHash: sha256:89fdcce294a8974120e1353a0606c57a66598a08e452f45db6482b5f55777182; stderrHash: sha256:5aaf171abfeecfc2dff7b34b1acb6af4e3299ddd922128fb4a4547b32ade2ef1 |
| ev:T-0805:24f57f222102432099572b02 | passed | validation | Validation "S5 CLI recovery and transfer" passed; failureClass: none; command: node tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/artifacts/command-log/s5-cli-verifier.cjs; argvHash: sha256:ebdc5bfff6128f16a3aabc0fd4364a078c0ed6cdd6fd75717d813fe8c95dcd1c; exitCode: 0; signal: null; durationMs: 10878; stdoutHash: sha256:6747ebaf8bbf53a86cfce8c9e322e718a118993fd2893ff9d5867fde63ae6a8e; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0805:d27efb0cf8dc4c7da2248e35 | passed | validation | Validation "Preservation and contracts" passed; failureClass: none; command: node tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/artifacts/command-log/s5-preservation-verifier.cjs; argvHash: sha256:ae129e56a127217971b61e16ddf45e63a3e9f806fec318732553e338d7b0f9b4; exitCode: 0; signal: null; durationMs: 1189; stdoutHash: sha256:89fdcce294a8974120e1353a0606c57a66598a08e452f45db6482b5f55777182; stderrHash: sha256:5aaf171abfeecfc2dff7b34b1acb6af4e3299ddd922128fb4a4547b32ade2ef1 |
| ev:T-0805:723b7b56970c4a609b4ba2f7 | passed | validation | Validation "S5 CLI recovery and transfer" passed; failureClass: none; command: node tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/artifacts/command-log/s5-cli-verifier.cjs; argvHash: sha256:ebdc5bfff6128f16a3aabc0fd4364a078c0ed6cdd6fd75717d813fe8c95dcd1c; exitCode: 0; signal: null; durationMs: 11517; stdoutHash: sha256:6747ebaf8bbf53a86cfce8c9e322e718a118993fd2893ff9d5867fde63ae6a8e; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0805:efee71da91cc4478858a20ae | passed | validation | Validation "Source checks" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 59522; stdoutHash: sha256:7620f11ac3a12594b628982561c846c04498ea7b6a289c7d2bc7d49e8ff2d6c3; stderrHash: sha256:54726e7baaad26840ee150b370bd7961ca36d1bf9f970c2850996fd71830c9b2 |
| ev:T-0805:66e12da8a5494183b71e0e96 | passed | validation | Validation "Platform qualification" passed; failureClass: none; command: node tasks/T-0805-implement-sqlite-recovery-exchange-and-workspace-attachment/artifacts/command-log/s5-platform-verifier.cjs; argvHash: sha256:8f8cb9320c18562e87be30a3657e71b8a01d46a9a2c1cc5defbd0a1c9953e234; exitCode: 0; signal: null; durationMs: 1483; stdoutHash: sha256:0492f7359c8743a2f6993e19d43711690112a5b21688b6daa607111f04a0938f; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0805:969dc30b170243268616d246 | passed | audit | Final S5 verification: four actual executed gates share source sha256:75a4e1532d86f60ddf49bd30117a789341cae9fd86cf037d775b01711bd2afcf. 1677 source tests, 45 built CLI calls, 70 standard-schema samples, 6786 preserved capsule files, sealed S2 preservation, native Linux/Windows and both actual closed-backup transfer directions passed. Retained intermediate failures and explicit platform limitations remain in the aggregate record. |
| ev:T-0805:45b26f1187374cd4ae6c0922 | passed | validation | Task closePlan done-level readiness for T-0805 passed before close evidence append; taskValidationOk=true; evidenceLintOk=true; protocolDoctorOk=true; validationReportHash=sha256:8e365d1287a2846c148bbfe5ef22a9fa8477c1b4eaee3d5488c0ef5319a9e3da; sourceHash=sha256:bef45641988a8b2f7627aae5ff42a1ad550a296c9ce9e21bb8603035becb3248 |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
| close evidence | passed | ev:T-0805:a1b1fd19ece343a9bd6574de |
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0805:ec5c9bf51f4d44a9ac27ae6e | failed | S5 integration failures retained: temporary schema3 creator/schema2 DDL mismatch caused 25 workspace fixture failures during owner handoff; first policy build rejected an excess text property; first CLI build rejected a possibly undefined revision. These were actual intermediate failures, not final-source observations. The schema/owner alignment and TypeScript corrections preserve the original checks. | Resolved | ev:T-0805:1b0aebfa5b2f4544aaa43015 |
| ev:T-0805:f15020c0a24446d0ab54c95e | failed | Validation "Source checks" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 38297; stdoutHash: sha256:037b7829a005115a0f4aaef8d5e67b063649425451b092db7c08863432167eb9; stderrHash: sha256:6607fafea7b1b81abb3d7e1666a1d99129a9b4b8c053d31cf8edb3a967a75041 | Resolved | ev:T-0805:1b0aebfa5b2f4544aaa43015 |
| ev:T-0805:35fc179b34ba4a92a8d1bdf8 | failed | Actual hosted S5 run 46155792220: Linux native passed; Windows native failed during Git ownership/private-path or source observation, and both cross-platform transfers were skipped. SQLite low-level recovery checks passed on Windows. Platform qualification remains incomplete; preserve this failure and fix the shared path owner before retry. | Resolved | ev:T-0805:66e12da8a5494183b71e0e96 |
<!-- /hadara:slot -->
