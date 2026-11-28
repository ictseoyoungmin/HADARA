# Correcting an unpublished evidence attachment

This repo-local maintainer tool corrects a mistakenly public attachment in a new,
open file capsule before any capsule content enters Git. It is deliberately absent
from the public command registry. It cannot edit a DB event, a completed capsule,
an indexed capsule, or the same task identity under any title found in local Git
refs or reflog history. Shallow repositories are rejected because absent history
cannot establish that scope. The
operator must also know that the selected material has never been shared through
another channel; local Git inspection cannot establish that fact.

The supported record is a byte-bound v2 public attachment with no validation
attempt, recording receipt, actor, close snapshot, or semantic tags. Its original
event ID, time, category, outcome, legacy result and safe request key are retained.
The summary becomes fixed generic text, the public artifact path is replaced by
the existing opaque private-manifest binding, and the evidence owner recomputes
the fingerprint. Every other existing ledger line remains byte-identical. Failed
or blocked outcomes remain failed or blocked; the correction audit does not resolve
them or turn them into a passing observation.

## Review and execute

Run from the source checkout with its installed development dependencies:

```sh
node --import tsx tools/privatize-unpublished-evidence.ts \
  --project <absolute-project-root> --task T-XXXX --evidence ev:T-XXXX:<24-hex-digits>
```

The zero-write preview returns the exact before hashes, original outcome/time,
fixed public summary/reason and a `plan.planHash`. Review those inputs and keep the
capsule out of the Git index until the completion receipt is returned:

```sh
node --import tsx tools/privatize-unpublished-evidence.ts \
  --project <absolute-project-root> --task T-XXXX --evidence ev:T-XXXX:<24-hex-digits> \
  --execute --plan-hash sha256:<reviewed-plan-digest>
```

The operation uses the evidence append lock. It first preserves exact original
ledger, projection and attachment bytes under the ignored private recovery tree
and prepares the existing immutable private artifact/manifest pair. A durable
pending marker then prevents ordinary evidence appends, migration and projection
execution, and makes evidence lint
block close. The owner publishes the changed target and one correction audit row
in one atomic ledger replacement, refreshes the generated public projection,
removes only the matching untracked original attachment, and records a durable
completion receipt before clearing the marker.

The audit contains the original record and artifact digests and the fixed reason;
the complete original event remains recoverable in the private preimage. Recovery
files and portable-store evidence under `.hadara/local/` are durable private data,
not caches. This tool requires the configured portable root to be inside that
ignored project-local tree. The whole local tree must be excluded by Git and
contain no indexed files; exact recovery files are checked again before writes.
The tool neither changes that configuration nor creates an
ignore exception automatically. Linux parent directories are synchronized; the
receipt states the existing native Windows directory-sync limitation.

## Interrupted execution

Keep the original reviewed hash. Add `--plan-hash` to a preview to inspect the
prepared correction, then repeat the same execute command to resume it. Matching
completed retries return the original receipt without another audit event or
private object. A changed before hash, unexpected journal/payload bytes, newly
indexed content, completed lifecycle, or inconsistent public projection blocks
recovery and preserves the observed files for inspection.

An abrupt process kill can also leave the existing evidence append lock behind.
Follow that lock owner's inspection guidance after confirming its process is no
longer running; this tool does not guess that a live lock is stale. Do not remove
the privacy pending marker or private recovery journal to bypass a blocked close.

This is not a way to revise committed history, erase a failed check, revoke a
published attachment, or claim that a previously shared payload was never public.
