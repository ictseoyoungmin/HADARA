# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0805:1b0aebfa5b2f4544aaa43015 | passed | validation | Validation "Source checks" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 62495; stdoutHash: sha256:a880c92b377060aafc2cb2b030eb1e36546094106d3078496c3480a4011b02c6; stderrHash: sha256:70b1809a0f1c1b1829f05715acc8f16ff19e3c1ee77e0df982fdf1e494f89191 |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0805:ec5c9bf51f4d44a9ac27ae6e | failed | S5 integration failures retained: temporary schema3 creator/schema2 DDL mismatch caused 25 workspace fixture failures during owner handoff; first policy build rejected an excess text property; first CLI build rejected a possibly undefined revision. These were actual intermediate failures, not final-source observations. The schema/owner alignment and TypeScript corrections preserve the original checks. | Resolved | ev:T-0805:1b0aebfa5b2f4544aaa43015 |
| ev:T-0805:f15020c0a24446d0ab54c95e | failed | Validation "Source checks" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 38297; stdoutHash: sha256:037b7829a005115a0f4aaef8d5e67b063649425451b092db7c08863432167eb9; stderrHash: sha256:6607fafea7b1b81abb3d7e1666a1d99129a9b4b8c053d31cf8edb3a967a75041 | Resolved | ev:T-0805:1b0aebfa5b2f4544aaa43015 |
| ev:T-0805:35fc179b34ba4a92a8d1bdf8 | failed | Actual hosted S5 run 46155792220: Linux native passed; Windows native failed during Git ownership/private-path or source observation, and both cross-platform transfers were skipped. SQLite low-level recovery checks passed on Windows. Platform qualification remains incomplete; preserve this failure and fix the shared path owner before retry. | Unresolved | evidence.jsonl#4 |
<!-- /hadara:slot -->
