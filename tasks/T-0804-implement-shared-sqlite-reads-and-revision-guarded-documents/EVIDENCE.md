# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0804:e563a10e22ed4ade9c178e63 | passed | validation | Validation "S4 focused documents" passed; failureClass: none; command: npm test -- tests/unit/operational-documents.test.ts; argvHash: sha256:e916861b1c2244a6dbfb025a4df1bcde39a889ce80c7a483e3ba9c9e18efc912; exitCode: 0; signal: null; durationMs: 5200; stdoutHash: sha256:a483db7b82b6552443f8166a3bdf1cea00c681cb82ea301bd1cbfd928f625b12; stderrHash: sha256:9aac3da9a7039a99c345545c32f286aa65c358d571bfce7e00d94625d095c829 |
| ev:T-0804:788ebee62d10402c92120408 | passed | validation | After declaring the two explicit document write boundaries in the registry owner, npm run build completed with exit 0. This direct observation resolves the preceding integration type failure; final source qualification is recorded separately. |
| ev:T-0804:1c7f4f16f4674f8f92002220 | passed | validation | Validation "Schema compatibility" passed; failureClass: none; command: node tasks/T-0804-implement-shared-sqlite-reads-and-revision-guarded-documents/artifacts/command-log/s4-schema-verifier.cjs; argvHash: sha256:7c7428a803a19014e7cad8f340ff49eca2965ac7dd29fe6b4307b084d49ceb8f; exitCode: 0; signal: null; durationMs: 2670; stdoutHash: sha256:403bac297f4ff8ecc56df301e1caefa77100f55477e934871878bde59b238beb; stderrHash: sha256:5aaf171abfeecfc2dff7b34b1acb6af4e3299ddd922128fb4a4547b32ade2ef1 |
| ev:T-0804:4debf3ee849a4bf6a2b1c296 | passed | validation | Validation "Preservation and contracts" passed; failureClass: none; command: node tasks/T-0804-implement-shared-sqlite-reads-and-revision-guarded-documents/artifacts/command-log/s4-preservation-verifier.cjs; argvHash: sha256:16381de92d957a1fd9b15505f0e5d736859fb698c937e8d6a97eafcba1274206; exitCode: 0; signal: null; durationMs: 11357; stdoutHash: sha256:9c3446e5532abb5931820e0069db4c90f46bbf5e1d2e2be17dc0f069fb01c970; stderrHash: sha256:5aaf171abfeecfc2dff7b34b1acb6af4e3299ddd922128fb4a4547b32ade2ef1 |
| ev:T-0804:455fea801eb848f4b12d6091 | passed | validation | Validation "S4 CLI lifecycle" passed; failureClass: none; command: node tasks/T-0804-implement-shared-sqlite-reads-and-revision-guarded-documents/artifacts/command-log/s4-cli-verifier.cjs; argvHash: sha256:f4c05f1e5d258e6469af890c5fcc00d1ebce0308fc6458424f7859a31594fc3f; exitCode: 0; signal: null; durationMs: 24852; stdoutHash: sha256:12e5be9386651e73d3b47a7b5cd785c037554247deb999357b3a44becc4d5308; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0804:10f443a2a3c14278b0858b78 | passed | validation | Validation "Source checks" passed; failureClass: none; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 0; signal: null; durationMs: 66553; stdoutHash: sha256:3717f040d91b7feb78dcebf1a1442157dfcdd80c97d8b25ddf17fd6e0706fc99; stderrHash: sha256:a38830d3f1642413fa379f0dbb9866e9a6eff932a202415f7703ba4f1a83fc40 |
| ev:T-0804:80b65ca39469495289c1c27f | passed | validation | Final S4 review artifact binds four executed gates to the same stable source manifest: 1554 source tests, 50 built CLI invocations, 6778 unchanged prior capsule files and sealed S2 bytes, and 52 standard-schema samples. Retained failures and their explicit resolutions remain visible. |
| ev:T-0804:291ac0ccd226489fb317bef6 | passed | validation | Task closePlan done-level readiness for T-0804 passed before close evidence append; taskValidationOk=true; evidenceLintOk=true; protocolDoctorOk=true; validationReportHash=sha256:8e365d1287a2846c148bbfe5ef22a9fa8477c1b4eaee3d5488c0ef5319a9e3da; sourceHash=sha256:264fe4e4ab3f2669264479a7d543fac4dc596851ea4f9a8b714b18e9ae79439a |
<!-- /hadara:slot -->

## Close Proof

<!-- hadara:slot evidence.close-proof -->
| Check | Result | Evidence |
|---|---|---|
| close evidence | passed | ev:T-0804:2bab5d3d76a443d883940498 |
<!-- /hadara:slot -->

## Failed / Blocked / Residual Evidence

<!-- hadara:slot evidence.residuals -->
| Evidence ID | Outcome | Summary | Disposition | Reference |
|---|---|---|---|---|
| ev:T-0804:83b4ef3c5d894f01b45be2c7 | failed | Development integration build failed because the new document-export and private-edit-document command boundaries were missing from the typed registry; the failure was observed directly before repair. | Resolved | ev:T-0804:788ebee62d10402c92120408 |
| ev:T-0804:0c2bc31bdc844013813721b7 | failed | Validation "Source checks" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 30680; stdoutHash: sha256:d58b50eb308b65e4504e3cd5ea77f01f512932fc897526ed0f87ab07460dcafa; stderrHash: sha256:427e034d6e793e02139c18b0cacf5abf76bf70851d83369e4d2d3472ffdaefc5 | Resolved | ev:T-0804:10f443a2a3c14278b0858b78 |
| ev:T-0804:34287d39a87340b78aef00a7 | failed | Validation "Source checks" failed; failureClass: assertion; command: npm run check; argvHash: sha256:698d6dd5422de2503349def717b72b78035aad247ef33cb92b78a6b2f2ca956a; exitCode: 1; signal: null; durationMs: 38854; stdoutHash: sha256:190c003ff7876f8abd1acf17d499b6bed6785713c95e4cb30a0472b62cb02ca2; stderrHash: sha256:18233ecd2eacb32f398d2859f00bb2676f6aafa6ccdf832ca78c81b0adb62b38 | Resolved | ev:T-0804:10f443a2a3c14278b0858b78 |
<!-- /hadara:slot -->
