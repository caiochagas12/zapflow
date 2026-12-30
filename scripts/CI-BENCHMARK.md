# CI Win – deterministic duration-aware test sharding

## Measured baseline, 2026-12-29/30

| PR | CI run | Wall (created → last job completed) | Sum job durations |
|---|---:|---:|---:|
| #53 | 52646469522 | 9m32s | 50m57s |
| #54 | 52646486046 | 11m01s | 45m46s |
| #55 | 52646505852 | 13m29s | 46m35s |

Each CI run executes four shards on each Node 22 and 24 (same eight jobs today).
The separate Docker workflow has four jobs and completed in 58–107 seconds.
Queues and provisioning are included in wall time; compute sums job execution only.

`lib/test-shard-weights.json` contains integer milliseconds, rounded from the median
elapsed time between consecutive test-file start markers (last file ends at the
final passed-count marker) in all 24 successful matrix jobs from those three
public CI runs. This includes test process overhead, not just test body time.
No logs, credentials, customer data, or externally downloaded code are committed.
The current combined inventory has 234 files; all have observations (2–6 each).
Unseen filenames receive a fixed 7000 ms estimate (~observed 75th percentile,
rounded up). A new file is never skipped. This is a planning estimate,
not a learned acceptance rule. The manifest may lag new/edited tests.

## Reproduction without executing test bodies

```sh
node scripts/test-ci-shards.mjs
node scripts/run-tests.mjs --shard=1/4 --list
node scripts/run-tests.mjs --shard=1/4 --balanced --list
```

Run each list for shards 1–4. Their union equals the full existing inventory
(no duplicates). The non-sharded CLI and round-robin mode are unchanged.
Using an explicit `--balanced` argument activates deterministic largest-first
selection, with stable input-order tie-breaks. Filenames remain sorted in each
shard so the per-file process order is preserved.

Estimated test-phase maximum (not wall time, not a measured CI win):
- Branch base ea39ea0, 230 files: 363.29s → 300.81s (−17.2%).
- Local combined tree 0be0e50, 234 files: 441.38s → 305.04s (−30.9%).
The number of jobs and the tested Node versions remain unchanged. Full regression,
typecheck, build, secret scan, and Docker jobs remain required. No fixture is
changed except `test-ci-shards.mjs`.

## A/B acceptance before calling it faster

Use the exact same application tree and lockfile in two isolated CI branches:
A invokes the old round-robin selector; B adds only `--balanced`.
Run at least three alternating pairs, ideally without concurrent CI runs or
other job demand. Record all runs (including failures and setup outliers), cold
or warm cache evidence, queue per job and total wall from workflow creation
to the final required job. Compare median wall, max per-shard test duration
on both Node versions, summed runner seconds/minutes rounded per job, and
all required checks. If a job fails or coverage differs, hold the change and
triage; don't discard data. If B does not improve wall reproducibly, retain A
or improve the weights with a fresh measurement. No measured gain is claimed
until GitHub A/B runs exist. The current public repository uses standard runners,
so runner-compute charges are zero; savings here concern waiting and computer
minutes, not a claimed billing reduction.

Later changes (e.g. 6/8 shards or cache/provisioning improvements) are independent
experiments, not part of this PR. Check account concurrency/queue before adding
jobs, and preserve both Node versions and all tests.
