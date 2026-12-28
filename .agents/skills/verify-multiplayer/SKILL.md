---
name: verify-multiplayer
description: Browser journey and simulator replay for changes to room fan-out, ordering or client convergence.
metadata:
  synced-at: 2d981d89aaafe854b41789f8efc737f330e58437
---

# See the other tab's move

Each reader must see the ordered log. A writer can see Saved while a peer stays behind.

## Run

From the root with Node from `.node-version`, pnpm from `package.json` and the pinned
Chromium installed, run `pnpm run setup && pnpm exec vp run @sanguine.build/blood#build` once.
Use a clean disposable checkout. Record `git rev-parse HEAD` and `pnpm run doctor`.

```sh
pnpm exec vp test run lab/test/browser.test.ts -t 'a move in one tab appears in the other'
```

- **Launch:** [withPeople](../../../lab/test/people.ts) starts a loopback lab with its own SQLite file.
  Ann and Bob open two tabs in one browser context.
- **Drive:** [the browser test](../../../lab/test/browser.test.ts) moves the card from `80 80`
  to `280 180`. Ann sees Saved. Bob sees the move and Nothing to save. Bob moves it back
  by `-50 30`. He sees Saved and both see `230 210`. Require one pass.
- **Evidence:** the harness checks saves against the file. On failure copy the printed folder
  under `.sanguine/evidence/` before rerunning. Keep `seen.txt`, `wire.txt`, `stored.txt` and screenshots.
- **Cleanup:** the harness closes the browser and server and removes temporary storage.

## Red and replay

Run `git apply lab/guard/breaks/entries-reach-only-the-writer.patch` and repeat the test.
Expect exit 1: Bob sees `80 80` instead of `280 180`. This breaks reader notification
in [runRoom](../../../packages/room/src/room.ts). Reverse with `git apply -R` and the same
path before rerunning clean.

For the client side, replay the fixed order from the guard. Save each trace separately.

```sh
p=lab/guard/breaks/a-client-skips-an-entry.patch
pnpm exec node lab/sim/main.ts --replay "$(sed -n 's/^Script: .*--replay //p' "$p")" --trace
```

That patch makes [newCopy](../../../packages/client/src/copy.ts) ignore a gap.
After `git apply "$p"` require `Broken promise same-canvas: canvases differ` (20).
After `git apply -R "$p"` require `Every promise was kept` (0). Exit 2 proves nothing.

## Scope and upkeep

The simulator replaces the network, clock, devices and journal. Independent profiles,
ink previews, cursor expiry and hosted joins still need [#665](https://github.com/uinaf/sanguine/issues/665).
On unexpected red, run the base branch's check and report the first mismatch and trace.
When delivery changes, reproduce drift and update this guide separately with Slopverify.
