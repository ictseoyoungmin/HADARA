# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0800:c3233f4a8aec48b38e6b097e | passed | validation | Validation "Source and contracts" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 47053; stdoutHash: sha256:1964096ef46fbe511105463b3aa5b144f5e48ce688423afb5a51e9941ad324cb; stderrHash: sha256:91557e4c8d82fb2676cbc868a73d8c22802b3486345b891e8a993872a2cc528d |
| ev:T-0800:5af60a72bd5c4df48bf3f820 | passed | validation | Preserved all six T-0799 files byte-for-byte against ffde329; git diff --check passed. The only test change is the exact repository-specific generated-to-compact fallback expectation; Init v1 templates and product runtime are unchanged. |
| ev:T-0800:7637d602e61843699c3a18f0 | passed | validation | Task closePlan done-level readiness for T-0800 passed before close evidence append; taskValidationOk=true; evidenceLintOk=true; protocolDoctorOk=true; validationReportHash=sha256:8e365d1287a2846c148bbfe5ef22a9fa8477c1b4eaee3d5488c0ef5319a9e3da; sourceHash=sha256:e3e1842c7615ea2ac02546cba18b8f1acdee198c7c13d269a03f621a8924d284 |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
| close evidence | passed | ev:T-0800:6a9e261b0e8e4acaa3c82de4 |
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0800:cc90a98b12024113aedd4739 | failed | Hosted S0 CI on ffde329 failed one repository-doc assertion: root AGENTS now correctly says compact legacy routing fallback, while the test still expected generated. 1,071 product tests passed and one failed; the final prose edit followed the recorded local suite. | Resolved | ev:T-0800:c3233f4a8aec48b38e6b097e |
<!-- /hadara:slot -->
