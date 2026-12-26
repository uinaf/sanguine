# Tape harness (#33)

Records model-checked stories once, then replays the same input and output bytes on native, Node, workerd and the three browsers. The tool is an experimental proof harness for #33; it changes no core, model or product code.

## Prerequisites

- `pnpm run setup` and `node tools/build.ts core` (the checkout build of the core).
- Clang 16 or newer for the native player; set `SANGUINE_NATIVE_CC` to pick one.
- Playwright Chromium, Firefox and WebKit for browser replay.

## Build the players

```sh
node lab/tape/build.ts --out .sanguine/tape/build --commit "$(git rev-parse HEAD)"
```

`build.json` records the commit, core inputs, source, model and artifact digests. Replay and gate verify these against the checkout and player files. Record checks the checkout's Wasm build and binds each recording to the source and model.

## Plan

Save this pilot as `.sanguine/tape/plan.json`. Replace `COMMIT` with the same full revision used above. Use a clean checkout: the tools take the revision as a label so they also work without Git.

```json
{
  "schema": "sanguine-tape-plan/2",
  "commit": "COMMIT",
  "scope": "pilot",
  "targetSentEdits": 500,
  "shards": [
    { "id": "pilot-a", "seedStart": 3300001, "stories": 4, "steps": 60 },
    { "id": "pilot-b", "seedStart": 3300005, "stories": 4, "steps": 60 },
    { "id": "pilot-c", "seedStart": 3300010, "stories": 1, "steps": 300 }
  ]
}
```

For the long pilot, use separate plan, data and result paths with the same build:

```json
{
  "schema": "sanguine-tape-plan/2",
  "commit": "COMMIT",
  "scope": "pilot",
  "targetSentEdits": 1,
  "shards": [{ "id": "step2000", "seedStart": 3300020, "stories": 1, "steps": 2000 }]
}
```

- A `release` plan needs `targetSentEdits >= 100000000`. All six hosts must match the same whole stories. The set must reach the submission target and contain at least 100 million **taken** proposals. Count the set once across hosts. Keep fixed cases separate. A passing `pilot` reports `release: false`.
- `sentEdits` counts proposals in decodable `decide` inputs from the main comparison, including faulting requests and untaken suffixes. The gate reconstructs `recordedSentEdits` from the tape. Invariant checks and extra probes contribute zero. All outputs still have to match.
- `takenEdits` comes from `Coverage.edits`. The gate independently derives `recordedTakenEdits` from the matching replies: `toStore.decided` or `released.answers` gives the length of the taken prefix. A fault takes none. The two counts must agree in every shard.
- `repeatedSubmissions` counts later occurrences of the same client ID, edit number and digest within a story. It includes retries and deliberate repeats. It does not change either threshold.
- `savedEdits` counts entries newly confirmed by `stored` in the main comparison. `editEntries` is the subset with kind `edit`; the rest start or end runs or record undo. `savedAnswers` counts every saved reply. `replayedSavedAnswers` counts replies beyond the first for each newly confirmed position, including replies for older positions. The gate checks these counts against the tape and counts `probeSteps` separately. Use fresh data for metadata version 3.
- Shard raw tape is capped at 64 MiB (`lab/tape/limits.ts`). Record aborts above the cap; gate and replay refuse an oversized shard. Keep one 2,000-step story per shard and split smaller stories so each shard stays under the cap.

## Record, replay and gate

```sh
node lab/tape/record.ts --plan .sanguine/tape/plan.json --data .sanguine/tape/data
node lab/tape/replay.ts --host all --plan .sanguine/tape/plan.json --data .sanguine/tape/data --results .sanguine/tape/results --build .sanguine/tape/build
node lab/tape/gate.ts --plan .sanguine/tape/plan.json --data .sanguine/tape/data --results .sanguine/tape/results --build .sanguine/tape/build
```

- Both commands accept `--slice k/n` (zero-based, by plan order). Only `record.ts` accepts `--shard <id>`. Share one plan and build across slices. Collect the data and results under their original paths before gating. Resume verifies selected tapes and completed results before skipping them. Keep inputs immutable during replay.
- `replay.ts --host all` runs the full six-host matrix one shard at a time; native paths are batched to stay under argv limits.
- Replay exits 1 on a difference. It keeps the result and reports it again on resume. Use a separate results directory for another attempt. Use a filesystem with hard links for atomic publication. A player launch, transport or timeout failure exits 2. Fix the cause and rerun the same command to resume. `--timeout-ms` can shorten the five-minute wait for a reply.
- `gate.ts` checks plan, meta, tapes, result coverage, all six hosts and the release threshold. It rejects missing, duplicate or damaged results and any wrong output byte.

## Controls

Small controls are discovered by the normal test runner and need no browser or native build:

```sh
pnpm exec vp test lab/tape/test
```

They cover plan validation, slices, native argv bounds, the shard byte cap, independent proposal counting, inflated header and meta, probe exclusion and zero-step stories.

Run the full controls on the nine-story pilot with the native player, Chromium and workerd installed:

```sh
node lab/tape/controls.ts --plan .sanguine/tape/plan.json --data .sanguine/tape/data --results .sanguine/tape/results --build .sanguine/tape/build
```

They add native/Node result difference, missing/duplicate/truncated results, stale artifacts and resumable checks. Keep the six-host browser matrix manual; do not add it to every CI run.

## Tape format `SGT2`

- `1` story: `u32 seed`, `u32 sentEdits` (header)
- `4` piece: `u32 length`, bytes
- `2` comparison core start; `5` probe core start
- `3` step: `u32 input piece index`, `u32 output piece index`

Gate counts proposals only in `decide` inputs recorded under comparison cores (`2`); probe cores (`5`) are replayed and checked but excluded from the sent-edit total. Every story must contain at least one comparison step.
