# EVIDENCE

This file is a human-readable projection from `evidence.jsonl`.

Do not hand-edit this file.

## Validation Evidence

<!-- hadara:slot evidence.validation-summary -->
| Evidence ID | Outcome | Category | Summary |
|---|---|---|---|
| ev:T-0809:2f364f6a719e42b485b4cc33 | passed | release | Actual successful main S7 qualification and downloaded candidate: advertised ZIP digest and size verified, exactly five regular files, all352 installed files and qualified alpha.2 bytes match; no publication performed. |
| ev:T-0809:d775297fe5a749a5a4904f08 | passed | release | Exact candidate manifest from successful main S7 run46186565071 attempt1 artifact15279613290, retaining main source subject and tarball identity. |
| ev:T-0809:13018e23f6f34398bb882805 | passed | release | Original command-generated release artifact report from successful main S7 qualification; exact retained files and source lineage, no publication yet. |
| ev:T-0809:dd1f0ff390bc4f02acdd09d5 | passed | release | Fresh official npm pre-publication observation: latest0.4.6, next0.5.0-rc.6, requested alpha.2 version absent (HTTP404). |
| ev:T-0809:39053d92f82f4054bbe25c09 | passed | validation | Validation "Qualified main artifact" passed; failureClass: none; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node --import tsx tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/artifacts/command-log/verify-main-candidate.mjs --request tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/release-request.json --run .hadara/local/t0809/main-artifact/run.json --jobs .hadara/local/t0809/main-artifact/jobs.json --artifact-metadata .hadara/local/t0809/main-artifact/artifact.json --retained .hadara/local/t0809/main-artifact/retained --installed-package /tmp/hadara-t0808-installed/node_modules/hadara --main-ci .hadara/local/t0809/main-ci-observations.json; argvHash: sha256:5d1404df36bcbef8d8f31d372d853bfc2660ea9dbe3332477c157d3b9a83a828; exitCode: 0; signal: null; durationMs: 986; stdoutHash: sha256:778beb0745c22c3fe66287e7a06cb97c51bf2fdb1791bae0411d317c8b481c8a; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0809:a1dd7f83ccac49db82d2dffb | passed | release | Actual read-only main candidate qualification binds all five successful main workflows, request and notes, source ancestry and matching manifests, exact retained files and all352 installed package files. ZIP transport was independently verified by the collector; no publication performed. |
| ev:T-0809:0e0fcc57acb147efa3b3916d | recorded | observation | Original hosted publication attempt46187464617/1: real request validation passed, artifact preparation failed HTTP415, all mutation/public-consumer steps skipped, exact failure ZIP and report hashes verified. |
| ev:T-0809:7a7333eeec8d4d96a1b91d7e | passed | validation | Validation "Publication transport" passed; failureClass: none; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.dev.config.ts tests/unit/release-retained-prerelease.test.ts; argvHash: sha256:7a9732c266a1b0a1a02f77a7c5b21fe6025466b0e755a2c40e299f6fb5ca6980; exitCode: 0; signal: null; durationMs: 2351; stdoutHash: sha256:6f2e12c5fca04ac0e99fb21cd311cc5c1a600af40416846b536f580bddde9c08; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0809:5248e4a69de44351a5f9a883 | passed | validation | Validation "Qualified main artifact" passed; failureClass: none; command: node --import tsx tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/artifacts/command-log/verify-main-candidate.mjs --request tasks/T-0809-publish-qualified-alpha-2-and-verify-public-consumers/release-request.json --run .hadara/local/t0809/main-artifact-repaired/run.json --jobs .hadara/local/t0809/main-artifact-repaired/jobs.json --artifact-metadata .hadara/local/t0809/main-artifact-repaired/artifact.json --retained .hadara/local/t0809/main-artifact-repaired/retained --installed-package /tmp/hadara-t0808-installed/node_modules/hadara --main-ci .hadara/local/t0809/main-ci-repaired.json; argvHash: sha256:7f76c20affcd75f836e22c37a063f5c1a7bc2eeb01702d396d5d86829288a531; exitCode: 0; signal: null; durationMs: 1080; stdoutHash: sha256:5ca3eb07884b208ddc38dfdfc683992b70a799cbcf7f83be711088ec75a6cedb; stderrHash: sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |
| ev:T-0809:73801286723d430ca1423086 | passed | release | Actual repaired-main request/source/CI and exact retained installed-content verification passed. |
| ev:T-0809:e042b0a1082848a78fedf29a | passed | release | Independent actual repaired-main S7 download, exact five-file artifact and all 352 installed files match the T-0808 qualified tarball. |
| ev:T-0809:cb54f098a0154da58bc81d7a | passed | release | Original repaired-main S7 candidate manifest binds source536bc3 and exact retained alpha.2 bytes. |
| ev:T-0809:6379f2f78db94bbf9832536b | passed | release | Original successful repaired-main release artifact owner report for the retained alpha.2 package. |
| ev:T-0809:776c9165869748d09ac107f9 | passed | release | Fresh official npm observation before the replacement request: latest0.4.6,next0.5.0-rc.6,alpha.2 absentHTTP404. |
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
| ev:T-0809:da57ca502ec840ff91eab47e | failed | Actual publication run46187464617 attempt1 failed while downloading the qualified Actions artifact: REMOTE_HTTP_415 after successful request/main validation. Publish and public-consumer steps were skipped; no npm or GitHub release mutation was executed. | Unresolved | evidence.jsonl#7 |
| ev:T-0809:b1c4fd98a0554bc6974ab13a | failed | Validation "Publication transport" failed; failureClass: assertion; command: /tmp/hadara-runtime22/node_modules/node-linux-x64/bin/node node_modules/vitest/vitest.mjs run --config vitest.dev.config.ts tests/unit/release-retained-prerelease.test.ts; argvHash: sha256:7a9732c266a1b0a1a02f77a7c5b21fe6025466b0e755a2c40e299f6fb5ca6980; exitCode: 1; signal: null; durationMs: 2377; stdoutHash: sha256:7c30a8ec7493fff9126e5b2dbd3698532ebfff09d5d687690376f1cd5d395227; stderrHash: sha256:f76f03119c66c92b774a4524fd659ff8fb406e0fe7811e25fe66cbc4a0e00c0d | Resolved | ev:T-0809:7a7333eeec8d4d96a1b91d7e |
<!-- /hadara:slot -->
