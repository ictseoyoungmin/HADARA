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
<!-- /hadara:slot -->
