---
name: verify-artists
description: Local server journey for changes to artist cancellation, run completion or agent slot reuse.
metadata:
  synced-at: 2d981d89aaafe854b41789f8efc737f330e58437
---

# Stop a running agent

Stop must reach the agent. Refusing its late edits alone can leave it doing work.

## Run

In a clean disposable checkout use Node from `.node-version` and pnpm from `package.json`.
Run `pnpm run setup && pnpm exec vp run @sanguine.build/blood#build` once at the root.
Record `git rev-parse HEAD` and `pnpm run doctor`.

```sh
pnpm exec vp test run packages/server/test/agents.test.ts -t 'a person ends the run of a working agent, and it was stopped on the page'
```

- **Launch:** [planned](../../../packages/server/test/agents.test.ts) opens the local
  [server fixture](../../../packages/server/test/harness.ts) with SQLite and a client on `weeks`.
  Maker saves 30 edits. A POST starts [Pretend planner](../../../packages/server/test/planner.ts).
- **Drive:** after more than three cards move, the client ends run 33. The test checks
  the stop note and the ended state. Fewer than 30 cards moved. The count stays fixed
  over the test's 200 ms observation. The agent listing frees the slot and a new start returns 202.
- **Evidence:** require one pass. Keep the output under `.sanguine/evidence/` with the revision.
  The test observes the server note and client state; it does not reopen the journal.
- **Cleanup:** fixture teardown closes the server and removes its temporary files.

## Red

Run `git apply lab/guard/breaks/a-stop-does-not-reach-the-agent.patch` and repeat the test.
The patch disconnects the run observer in [startRun](../../../packages/client/src/inside.ts)
without signalling cancellation. Expect exit 1: `Pretend planner is done and returned`
instead of `Pretend planner was stopped on the page`. The saved count depends on timing.
Reverse with `git apply -R` and the same path, then require a clean pass. Exit 2 proves nothing.

## Scope and upkeep

This uses a scripted agent and a protocol client. For restart and selective undo use
[verify-collaboration](../verify-collaboration/SKILL.md). The OpenCode Worker, tool allowlist
and zero traffic after eviction need [#658](https://github.com/uinaf/sanguine/issues/658).
Pause, delayed output after resume, last departure and generation checks need
[#667](https://github.com/uinaf/sanguine/issues/667). Provider access and visible ink remain untested.
On unexpected red run the base branch's check and report the differing note and state.
When cancellation changes, reproduce drift and update this guide separately with Slopverify.
