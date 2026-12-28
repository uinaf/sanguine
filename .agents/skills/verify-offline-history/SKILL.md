---
name: verify-offline-history
description: Browser journey and simulator replay for changes to offline handoff, saved status or journal confirmation.
metadata:
  synced-at: 2d981d89aaafe854b41789f8efc737f330e58437
---

# Keep a closed tab's pending move

A previous save at the same coordinates cannot confirm a different edit.
Otherwise somebody may close the last tab believing the server already has the work.

## Run

In a clean disposable checkout use Node from `.node-version`, pnpm from `package.json`
and the pinned Chromium. Run `pnpm run setup && pnpm exec vp run @sanguine.build/blood#build`
once at the root. Record `git rev-parse HEAD` and `pnpm run doctor`.

```sh
pnpm exec vp test run lab/test/browser.test.ts -t 'a tab with a saved move does not call the move of a closed tab saved'
```

- **Launch:** [withPeople](../../../lab/test/people.ts) opens two tabs in a shared context
  with a private [lab server and SQLite file](../../../lab/test/lab.ts).
- **Drive:** [the test](../../../lab/test/browser.test.ts) saves Bob's move, locks the file,
  moves Ann's card to the same place, kills the server and closes Ann's tab. Bob must see
  `Saving. No connection` until recovery. After restart he sees `Saved`.
- **Evidence:** require one pass. `placesIn` reads three `80 80` positions from disk:
  initial, Bob and Ann. The harness also checks the claimed save against the specific edit.
  Copy the printed failure folder under `.sanguine/evidence/` before repeating the case.
  Keep the wire, stored rows and screenshots.
- **Cleanup:** the harness closes its browser and server and removes temporary storage.

## Red and replay

Run `git apply lab/guard/breaks/a-person-sees-saved-too-early.patch`. Repeat the test.
[runRoom](../../../packages/room/src/room.ts) now confirms before storage. Expect exit 1:
`said saved` with `not in the file`. Reverse with `git apply -R` and the same path. Rerun clean.

Check the corresponding client error under controlled event order. Keep both traces.

```sh
p=lab/guard/breaks/the-page-says-saved-too-early.patch
pnpm exec node lab/sim/main.ts --replay "$(sed -n 's/^Script: .*--replay //p' "$p")" --trace
```

After `git apply "$p"` the [client](../../../packages/client/src/client.ts) marks a sent edit saved.
Require `Broken promise saved-stays-saved: saved but not stored` (20). Reverse with
`git apply -R "$p"` and expect `Every promise was kept` (0). Exit 2 proves nothing.

## Scope and upkeep

The simulator substitutes clock, network, devices and journal. One browser tab stays open.
Offline application restart, unreadable work and lost replies need [#669](https://github.com/uinaf/sanguine/issues/669).
Read-only seek, moderation and return to live need [#670](https://github.com/uinaf/sanguine/issues/670).
On unexpected red run the base branch's check and report the first differing receipt.
When handoff changes, reproduce drift and update this guide separately with Slopverify.
