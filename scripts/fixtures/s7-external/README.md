# S7 external development cases

`verify-s7-external-workflows.mjs` exercises real development in independent
committed-source copies with an explicitly installed HADARA candidate. It does
not write to the original repositories or push their changes. RefAs is a public
MIT project; its bounded production counter regression and minimal owner patch
are included here. The declared source commit and selected files are in
`refas-case.example.json`. This is a focused transaction check, not a claim that
the whole RefAs project or its visual output was qualified.

Copy the example recipe to a private location and set `original` to the local
checkout of the declared commit. `fixture` and `patch` paths resolve relative to
the recipe, so update them when moving the example. Run with Node 22 and an
installed candidate entrypoint:

```sh
node scripts/verify-s7-external-workflows.mjs \
  --cli /private/install/node_modules/hadara/dist/cli/main.js \
  --tarball /private/candidate/hadara.tgz \
  --output /private/new-external-run \
  --case-config /private/external-cases.json
```

Recipes declare exact source commits, source selections, regression and existing
test commands, their expected test counts, a reproducible failure message, and
the patch. Private cases keep their recipes, tests and patches outside Git and
use `visibility: private` with an anonymous `private-N` label. Their public report
omits origin, commit and source paths; hashes, counts and observed lifecycle
outcomes remain available. Review a case's visibility before publishing any
result.

Each run retains full command output, source inventories, private recipes,
installed-CLI identity, its verifier and recovery copies in the selected private
output directory. Publish only the reviewed reduced `report.json`. Original
preservation compares HEAD, tracked Git status and the changed owner's source
hash before and after; it does not inventory unrelated private or untracked
assets. Ordinary Markdown churn is measured after Init scaffolding. Explicit
intent, acceptance and handoff authorship is counted separately from manual
identity, revision, proof, Board or history maintenance.
