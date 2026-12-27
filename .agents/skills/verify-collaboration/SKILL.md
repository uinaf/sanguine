---
name: verify-collaboration
description: Run the main demo and two simulated orders when changing restart, reconnect or undo.
metadata:
  synced-at: 77238c0466ab6c2c930e121a8e54153633125e73
---

# Keep the five edits

An undo after a restart must leave the person's later changes alone. A second click must store nothing ([U1–U4](../../../docs/rules.md)).

## Run

Use Node from [`.node-version`](../../../.node-version) and pnpm from [package.json](../../../package.json). From the root:

```sh
pnpm run setup && pnpm exec vp run @sanguine.build/blood#build && pnpm exec vp test run examples/main-demo/test/demo.test.ts lab/sim/test/undo.test.ts -t "Promise on SQLite: the main demo|one undo survives"
```

Require three passes. The filter selects one browser journey and two orders. Record `git rev-parse HEAD`, `git status --short`, `pnpm run doctor`, the command and its output. A setup failure gives no verdict.

- **Launch:** [setStage](../../../examples/main-demo/test/stage.ts) starts a private local server and SQLite file. Two Chromium tabs wait for the header. No login or fixed port.
- **Drive:** [steps](../../../examples/main-demo/test/steps.ts) adds 40 cards, runs Planner, changes five weeks and kills the process. After reconnect, undo with the other tab offline. Ask again there and reconnect.
- **Storage:** [tasksIn](../../../examples/main-demo/test/log.ts) replays the reopened journal through the independent model. Find a stage, Borrow the tents, Name a lead helper, Design the poster and Buy the prizes stay at 20. The other 35 return to 10. All weeks are by `you`. One undo remains.
- **Orders:** [undo.test.ts](../../../lab/sim/test/undo.test.ts) runs the real client, room and core with a simulated clock, network, devices and journal. One card, three pages, one server, seed 2. Kill before the undo commits or after storage before the answer. Both clicks must converge at entry five.
- **Scope:** This covers local process death. It leaves power loss, deployed services, the website worker and other browsers untested.

## Red controls

Use a clean disposable checkout. Run the command above after each change, reverse it with `git apply -R` using the same path, then rerun clean.

1. `git apply .agents/skills/verify-collaboration/swap.patch` swaps two equal-length titles only in the bytes handed to the model. Totals stay the same. Require `Find a stage in the reopened log: wanted week 20 by you, got week 10 by you`.
2. `git apply lab/guard/breaks/undo-takes-later-work-back.patch` removes the writer check. Require `stored something else` in both orders. Use the printed tokens with `node lab/sim/main.ts --replay <token> --trace` before and after the clean rebuild. Expect `Broken promise saved-stays-saved` (exit 20), then `Every promise was kept` (0). Other exits prove nothing.

## Evidence and cleanup

The test closes its browser, server and temporary storage. Before another run, copy `.sanguine/evidence/demo-*/` outside the checkout. Check both `tab-*.png` screenshots, `console.txt`, sent frames in `wire.txt` and the original entries in `stored.json`.

For a CI control, check the failed `checks (tests)` job's upload step and download `tests-evidence` from that run. Open all five files. The lab's `checks (browser)` job uploads `browser-evidence` separately.

On failure, repeat with the base branch's check. Report the first mismatch, replay, substitutions and missing evidence. Keep product fixes separate. Update this skill with `sync-verify-skill` when covered code changes.
