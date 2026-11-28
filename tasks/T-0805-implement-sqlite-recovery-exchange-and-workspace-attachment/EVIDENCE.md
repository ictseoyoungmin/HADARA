# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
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
| ev:T-0805:ec5c9bf51f4d44a9ac27ae6e | failed | S5 integration failures retained: temporary schema3 creator/schema2 DDL mismatch caused 25 workspace fixture failures during owner handoff; first policy build rejected an excess text property; first CLI build rejected a possibly undefined revision. These were actual intermediate failures, not final-source observations. The schema/owner alignment and TypeScript corrections preserve the original checks. | Unresolved | evidence.jsonl#1 |
| ev:T-0805:f15020c0a24446d0ab54c95e | failed | Validation "Source checks" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 38297; stdoutHash: sha256:037b7829a005115a0f4aaef8d5e67b063649425451b092db7c08863432167eb9; stderrHash: sha256:6607fafea7b1b81abb3d7e1666a1d99129a9b4b8c053d31cf8edb3a967a75041 | Unresolved | evidence.jsonl#2 |
<!-- /hadara:slot -->
