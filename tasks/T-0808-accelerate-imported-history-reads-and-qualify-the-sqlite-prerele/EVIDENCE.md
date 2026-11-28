# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0808:a107fcaca8124446afa1f0fc | passed | validation | Validation "Imported history integrity" passed; failureClass: none; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/sqlite-history-read-integrity.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:6ab114c310e93032435379cac30f9313e1f0db5f71631ac0e73f17e867cfc9d2; exitCode: 0; signal: null; durationMs: 6023; stdoutHash: sha256:04c7be42b9163e7f0fefbf024b745b2407534c24759b5b98999b15fdf662f5bd; stderrHash: sha256:d0cf7edf3a2c41e44dba5eeeef588ec47be3da33af4d7c55339b740967113968 |
| ev:T-0808:035c110eb6d54b41a79587ea | passed | validation | Validation "Imported history integrity" passed; failureClass: none; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/sqlite-history-read-integrity.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:6ab114c310e93032435379cac30f9313e1f0db5f71631ac0e73f17e867cfc9d2; exitCode: 0; signal: null; durationMs: 5936; stdoutHash: sha256:484cfaa1b05acf17af6a7891dea80dc3379c6d97f269f6b1eea32679f59fa6d7; stderrHash: sha256:d0cf7edf3a2c41e44dba5eeeef588ec47be3da33af4d7c55339b740967113968 |
| ev:T-0808:a7ed6387f8aa4a7599329038 | passed | validation | Validation "Project history diagnostics" passed; failureClass: none; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/project-history-diagnostics.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:dfac034af832f9fa3a355b9cd311d0bb57fe392424fc289471a71300d251cc66; exitCode: 0; signal: null; durationMs: 7224; stdoutHash: sha256:1165238b05b789c1f66b22cf2e79a03877f139754b0c40c2548507562f5e09ac; stderrHash: sha256:2b4db6ee43bd3936aab90803510d417ec9a87ab4b3caef58a345577d36abaca6 |
| ev:T-0808:8fc978007372428a9b971842 | passed | observation | Standalone retained alpha.1 CPU profiles and measured call counts identify repeated full-history validation and JSON encoding; all eight observed status/list outputs and all 14415 fixture files were unchanged. This records completed exploratory diagnostics, not wrapper execution or final alpha.2 qualification. |
| ev:T-0808:46fcc36701354d8caad53b88 | passed | observation | Actual rerun of the same focused release-runner command passed 31/31 after the owning runner records uncertain post-publish outcomes and requires a string approver. This resolves the preserved exploratory regression; final frozen full-source execution follows. |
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
| ev:T-0808:e0fe29b14b234aeabd0c3ee7 | failed | Validation "Imported history integrity" failed; failureClass: assertion; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/sqlite-history-read-integrity.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:6ab114c310e93032435379cac30f9313e1f0db5f71631ac0e73f17e867cfc9d2; exitCode: 1; signal: null; durationMs: 5653; stdoutHash: sha256:ac45919abe7861e27d832c3bfd06f6583ee0d3741bbdf8e4a62f2d7a17371a9a; stderrHash: sha256:c6abce43367d0f51a8901048917856b4f9e17f1f75b1021a61f18c039380cd7d | Resolved | ev:T-0808:a107fcaca8124446afa1f0fc |
| ev:T-0808:3a6007108f894f8fa71d70bb | failed | Validation "Project history diagnostics" failed; failureClass: assertion; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/project-history-diagnostics.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:dfac034af832f9fa3a355b9cd311d0bb57fe392424fc289471a71300d251cc66; exitCode: 1; signal: null; durationMs: 5035; stdoutHash: sha256:dedae15c74b01b6cbfc8da60eabe943f570277553a4b05d8471127755f71a4dc; stderrHash: sha256:81706aa08e0f0f0745349ab1d590725ed3cc6ae2ba1db75a410b49be460fd40c | Resolved | ev:T-0808:a7ed6387f8aa4a7599329038 |
| ev:T-0808:39182760f1d2446ebdaa3108 | failed | Validation "Project history diagnostics" failed; failureClass: assertion; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.config.ts tests/unit/project-history-diagnostics.test.ts --maxWorkers 1 --no-file-parallelism; argvHash: sha256:dfac034af832f9fa3a355b9cd311d0bb57fe392424fc289471a71300d251cc66; exitCode: 1; signal: null; durationMs: 8021; stdoutHash: sha256:ddb4443f1b29c383f84805094a1ade07e021dab388a78bda4f00c4f919b28c20; stderrHash: sha256:6964b0616a75e429e809c1d965113aec7c870c357e3b7789a7a4b3dd8bbbf409 | Resolved | ev:T-0808:a7ed6387f8aa4a7599329038 |
| ev:T-0808:34a6f1173be54c56b58e2701 | failed | Standalone focused release-runner regression: 29/31 passed; post-publish registry failure was incorrectly reported as not attempted, and a null approver was coerced. No external mutation occurred. Original command and source/log hashes are retained. | Resolved | ev:T-0808:46fcc36701354d8caad53b88 |
<!-- /hadara:slot -->
