---
name: verify-performance
description: Local workload check for changes to edit traffic, disk syncs, rows or core allocations.
metadata:
  synced-at: 2d981d89aaafe854b41789f8efc737f330e58437
---

# Count the work of editing

An extra round trip per gesture can multiply the load of a busy canvas.
Check one fixed workload against the reviewed counts before interpreting timings.

## Run

Use a clean disposable checkout, Node from `.node-version`, pnpm from `package.json` and `cc`.
Run `pnpm run setup && pnpm exec vp run @sanguine.build/blood#build` once at the root.
Record `git rev-parse HEAD` and `pnpm run doctor`.

```sh
pnpm exec node lab/bench/main.ts check edit
```

- **Launch:** [openWorld](../../../lab/bench/world.ts) starts a local server and temporary
  SQLite storage. The [edit workload](../../../lab/bench/workloads.ts) starts with two tabs
  and 100 objects. Seed 27 fixes the input.
- **Drive:** create 50 objects, move 100, write 50 texts, delete 20 and change 40 in one edit.
  The bench drains work between steps. [The comparison](../../../lab/bench/main.ts) checks
  the counts against [budget.json](../../../lab/bench/budget.json) in both directions.
- **Evidence:** expect `Every count is as in the budget: edit` (0). Keep the output and
  tool versions under `.sanguine/evidence/`. Exit 2 means the check could not run.
- **Cleanup:** the bench closes its server and releases temporary resources.

## Red

Run `git apply .agents/skills/verify-performance/extra-move.patch` and repeat the command.
The extra move is valid because the create step already added object 100.
Expect exit 20 for `move 100 objects, one by one`. At the recorded revision:
`messages to the server: old 106, new 107` and `disk syncs: old 107, new 108`.
Reverse with `git apply -R` and the same path. Require a clean pass. Never accept new
counts to clear a failure.

## Scope and upkeep

The [shipped client](../../../lab/bench/tabs.ts) runs in Node and talks to a separate
[server process](../../../lab/bench/server.ts) over loopback WebSockets. The bench controls
time and client randomness and keeps device state in memory. It exercises neither a browser
nor a network between machines. Use the
[timing procedure](../../../lab/bench/README.md) for speed and memory and
[verify-website](../verify-website/SKILL.md) for browser startup.
Hosted admission, sustained drawing with three artists and physical 120 Hz delivery still
need [#672](https://github.com/uinaf/sanguine/issues/672). A browser callback cannot prove presentation.
On unexpected red run the base branch's check, compare tool versions and report the first delta.
When workloads change, reproduce drift and update this guide separately with Slopverify.
