# What we promise, and how we check it

<!-- `pnpm guard --page` writes this file. Do not edit it. -->

When people and agents edit a canvas together, nobody should lose work. This page lists what we promise about that, and shows for each promise how you can check that we keep it.

**A green test alone does not tell you much,** because a test can also pass when it checks nothing. So we test our tests. We make a mistake in a copy of our code on purpose, for example "say saved before anything is stored". Then the test for that promise has to fail. If it still passes, the test is no good, and we hear of it.

Each merge gets its own run with every mistake on this page. [Here are the latest runs](https://github.com/uinaf/sanguine/actions/workflows/after-merge.yml?query=branch%3Amain). To do it yourself, run `pnpm guard` in a checkout. It takes about 15 minutes.

Under each promise you find the test that checks it, and the mistakes that this test caught. Each link to a mistake shows the lines that we changed.

[CI](../.github/workflows/ci.yml) splits `pnpm verify` across jobs on each change. [The after-merge workflow](../.github/workflows/after-merge.yml) runs the deliberate breaks, and [the daily workflow](../.github/workflows/daily.yml) runs longer searches and tests other browsers and platforms. [AGENTS.md](../AGENTS.md) names the check for each change. This page is generated from [the rules](rules.md), the breaks in [lab/guard](../lab/guard/README.md), and [seen.ts](../lab/guard/seen.ts).

Of the 113 rules, 54 have a kept break and no listed gap, 25 were tested once by hand with no listed gap, 17 are partly built, 15 are not built, and 2 are definitions without separate tests. A partly built rule also has a kept break or a test. **This page is not a claim that every rule is built or tested yet.**

## The promises

### Your work is safe

When the page says that your work is saved, it stays saved, also when a server stops or a connection breaks.

#### A saved edit is never lost

- Checked by: [the operator hears of the third restore in a minute, with the history that the room had](../packages/room/test/setbacks.test.ts)
  - Caught this mistake: [The server forgets each restore at once, so the operator never hears that a canvas goes back again and again](../lab/guard/breaks/a-canvas-that-goes-back-again-and-again-is-no-news.patch)
- Checked by: [an undo of 16 native changes on SQLite survives a kill after the commit](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [On SQLite, a commit stores its entries first, and its head in a second transaction](../lab/guard/breaks/a-commit-on-sqlite-is-two-transactions.patch)
- Checked by: [a log of format 6 opens as it was: a run that wrote on 70 objects](../packages/core/test/format-6.test.ts)
  - Caught this mistake: [A log does not open when one run wrote on 70 objects](../lab/guard/breaks/a-large-run-does-not-open.patch)
- Checked by: [a log without its beginning does not open as an empty canvas](../packages/room/test/opening.test.ts)
  - Caught this mistake: [A log that is not complete opens as an empty canvas](../lab/guard/breaks/a-log-without-its-beginning-opens-empty.patch)
- Checked by: [a tab says saved only when the file has the move](../lab/test/browser.test.ts)
  - Caught this mistake: [The server confirms before it stores, seen in the browser](../lab/guard/breaks/a-person-sees-saved-too-early.patch)
- Checked by: [a process that is killed after the commit leaves both an entry and what finds it, or neither](../packages/journal/test/object.test.ts)
  - Caught this mistake: [A Durable Object says stored now, and writes 200 ms later](../lab/guard/breaks/an-object-writes-later.patch)
- Checked by: [nobody hears anything before the batch is stored](../packages/room/test/room.test.ts)
  - Caught this mistake: [The room confirms before it stores](../lab/guard/breaks/confirm-before-storing.patch)
- Checked by: [on macOS a journal starts only when a flush reaches the disk](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [On macOS the journal starts although a flush can stop in the cache of the drive](../lab/guard/breaks/no-disk-flush.patch)
- Checked by: [a database that may lose a confirmed batch, or reads old rows, is refused](../packages/journal/test/postgres.test.ts)
  - Caught this mistake: [The journal starts on a Postgres that confirms before the disk has the data](../lab/guard/breaks/postgres-may-be-late.patch)
- Checked by: the script [model/src/guard.ts](../model/src/guard.ts)
  - Caught this mistake: [\`stored\` accepts a head above the one of the group](../lab/guard/breaks/stored-accepts-a-higher-head.patch)
- Checked by: the script [lab/sim/main.ts](../lab/sim/main.ts)
  - Caught this mistake: [The page says "saved" when it has sent the edit](../lab/guard/breaks/the-page-says-saved-too-early.patch)

#### No edit happens twice

- Checked by: [an edit that is in the log is saved where it is, under any number and client id](../packages/room/test/look.test.ts)
  - Caught this mistake: [A room that opens stores an edit that the log has, and does not name it to the journal](../lab/guard/breaks/a-new-room-stores-an-old-edit-again.patch)
- Checked by: [a run that wrote nothing is undone without an object](../packages/core/test/runs.test.ts)
  - Caught this mistake: [A second undo of a run gets an entry of its own](../lab/guard/breaks/a-second-undo-is-saved.patch)
- Checked by: [a tab beside one that is frozen shows everything, takes no edit and says why](../examples/main-demo/test/device.test.ts)
  - Caught this mistake: [A write that waited too long still lands after the page said that it is not kept](../lab/guard/breaks/a-write-lands-after-not-kept.patch)
- Checked by: [an edit that the log has is never stored again](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [The journal stores an edit again that the log has](../lab/guard/breaks/an-edit-is-stored-a-second-time.patch)
- Checked by: [an edit that only looks like an initial edit does not stop setup](../packages/client/test/initial.test.ts)
  - Caught this mistake: [Any edit that looks like an initial edit counts as one](../lab/guard/breaks/an-initial-shape-is-enough.patch)
- Checked by: [the newest connection of a client counts, and the older one is closed](../packages/room/test/room.test.ts)
  - Caught this mistake: [Two connections with one client id stay open](../lab/guard/breaks/an-older-connection-goes-on.patch)
- Checked by: [a look that comes from an older copy is made again](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room believes a look into an older copy of the log](../lab/guard/breaks/an-older-copy-says-not-in-the-log.patch)
- Checked by: [setup is shared across people and a different setup cannot take its place](../packages/testing/test/app.test.ts)
  - Caught this mistake: [Two people give the initial edit different ids](../lab/guard/breaks/each-page-starts-its-own-set.patch)
- Checked by: [Promise on SQLite: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo.test.ts)
  - Caught this mistake: [In the main demo, the undo of the second tab gets an entry of its own](../lab/guard/breaks/the-demo-undoes-twice.patch)

#### Every edit ends as saved or refused, or as unknown after a restore, and that is true

- Checked by: [an undo of 16 native changes on Postgres survives a kill after the commit](../packages/journal/test/postgres.test.ts)
  - Caught this mistake: [On Postgres, a log keeps the id of its first batch, so a stored batch is not known when it comes again](../lab/guard/breaks/a-batch-on-postgres-loses-its-id.patch)
- Checked by: [a canvas with an edit that is not stored yet stays until it is](../packages/room/test/unused.test.ts)
  - Caught this mistake: [A canvas leaves the memory before the edit of a person who left is stored](../lab/guard/breaks/a-canvas-ends-with-an-open-edit.patch)
- Checked by: [a chain says to save its first create only when that can still be saved](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [Only the first change after a create with a lost parent says to drop it](../lab/guard/breaks/a-chain-forgets-its-lost-parent.patch)
- Checked by: [a refused change needs a way to add every missing node](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A refused change says to save a node even though nothing adds the other one](../lab/guard/breaks/a-change-can-find-only-one-node.patch)
- Checked by: [a change of an undecided create waits until the create is on its way, and then follows it](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A person can retry a change before the edit that adds its missing node](../lab/guard/breaks/a-change-goes-before-its-node.patch)
- Checked by: [a change of a missing node waits until the canvas has loaded](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A page that has not loaded says to drop a change of a node that it cannot see yet](../lab/guard/breaks/a-change-is-given-up-before-the-canvas-loads.patch)
- Checked by: [a change waits for the first look at closed tabs when its look step is slow](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A page says to drop a change before it has seen what closed tabs left](../lab/guard/breaks/a-change-is-given-up-before-the-first-look.patch)
- Checked by: [nobody says that a run has ended when its person only got other permissions](../packages/cloudflare/test/ended.test.ts)
  - Caught this mistake: [An edit still on its way counts as refused when its person changes permissions but keeps the run](../lab/guard/breaks/a-change-of-rights-ends-a-run.patch)
- Checked by: [E5: a changed retry of a closed-tab edit stays on the list when the core stops](../packages/client/test/page.test.ts)
  - Caught this mistake: [A changed edit of a closed tab leaves the list when the core stops during its retry](../lab/guard/breaks/a-changed-retry-leaves-the-list.patch)
- Checked by: [a client without closed tabs also waits for its saved create](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A client without closed tabs ignores a saved create while waiting for the entry](../lab/guard/breaks/a-client-misses-its-own-create.patch)
- Checked by: [only a related change waits while the page opens what the closed tab had sent](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [While the page opens a closed tab, no change can go out, also one of another node](../lab/guard/breaks/a-closed-tab-holds-every-change.patch)
- Checked by: [a saved move of a closed tab waits for its page when the restored canvas fails to open at first](../packages/client/test/page.test.ts)
  - Caught this mistake: [A move of a closed tab says saved while the page still shows the canvas from before the restore](../lab/guard/breaks/a-closed-tab-is-saved-before-its-page-opens.patch)
- Checked by: [a change waits while the page still opens what the closed tab had sent](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change can go out while the page still opens the closed tab that had sent its create](../lab/guard/breaks/a-closed-tab-opens-after-its-change.patch)
- Checked by: [a saved create of a closed tab helps until this page reaches it](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A saved create leaves the list before this page reads the entry](../lab/guard/breaks/a-closed-tab-reads-a-create-for-everyone.patch)
- Checked by: [E12: a stale closed tab cannot repeat an edit already saved under another number](../packages/client/test/edits.test.ts)
  - Caught this mistake: [A closed tab lets a person send the same edit before the server checks its original id](../lab/guard/breaks/a-closed-tab-retries-before-lookup.patch)
- Checked by: [a second open page with the same client id gets a new one, and the first page goes on](../packages/room/test/look.test.ts)
  - Caught this mistake: [A second open page goes on with the client id of the first](../lab/guard/breaks/a-copied-tab-takes-the-same-client-id.patch)
- Checked by: [a change of a created node does not say to drop the create before the canvas has loaded](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change says to drop its create while the parent can still be on the canvas](../lab/guard/breaks/a-create-is-given-up-before-the-canvas-loads.patch)
- Checked by: [a change waits for the first look at closed tabs when its take step is slow](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change says to drop its create while a closed tab can still add the parent](../lab/guard/breaks/a-create-is-given-up-before-the-first-look.patch)
- Checked by: [a change says to drop it once this page has read the create and its deletion](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change waits for this page to load a create that it has already read and seen deleted](../lab/guard/breaks/a-deleted-node-is-still-awaited.patch)
- Checked by: [a change that can be sent again still waits for the closed tab after its node was deleted](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change can go out before the closed tab has finished, because its node was deleted](../lab/guard/breaks/a-deleted-node-lets-its-change-go.patch)
- Checked by: [when the log begins at 3, an edit that was made at 1 is: A9 cannotTell](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room decides an edit that can be in a deleted part of the log](../lab/guard/breaks/a-deleted-part-of-the-log-says-no.patch)
- Checked by: [a dropped group also answers an edit that was saved before](../packages/core/test/refusals.test.ts)
  - Caught this mistake: [A dropped group answers only the edits that it refuses](../lab/guard/breaks/a-dropped-group-leaves-out-old-answers.patch)
- Checked by: [E5: a changed retry of a closed-tab edit stays on the list when the device is full](../packages/client/test/page.test.ts)
  - Caught this mistake: [A changed retry disappears before the device accepts the drop](../lab/guard/breaks/a-failed-drop-loses-a-changed-retry.patch)
- Checked by: [a stroke drawn after a restored drawing failed to open is still there after a reload](../packages/client/test/restoring.test.ts)
  - Caught this mistake: [After a restored drawing failed to open, a reload loses each new stroke](../lab/guard/breaks/a-failed-restore-keeps-strokes-off-the-device.patch)
- Checked by: [a change waits until a later attempt opens what the closed tab had sent](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change can go out after the page failed to open the closed tab that had sent its create](../lab/guard/breaks/a-failed-start-lets-the-change-go.patch)
- Checked by: [a change says to drop its create when nobody can save that one any more](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change tells the person to save a create that nobody can send again](../lab/guard/breaks/a-final-create-is-offered-to-save.patch)
- Checked by: [a create that this page finds saved helps until its entry comes, and an undo goes on](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [The page forgets a create as soon as a lookup says it was saved, before reading the entry](../lab/guard/breaks/a-found-create-is-forgotten-before-its-entry.patch)
- Checked by: [a create from before a restore no longer helps while the device is full](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A page with a full device waits for a create from before a restore](../lab/guard/breaks/a-full-device-waits-in-the-wrong-history.patch)
- Checked by: [a drop that the device cannot keep goes back](../lab/test/browser.test.ts)
  - Caught this mistake: [The page waits for ever when the full disk ends a write](../lab/guard/breaks/a-full-disk-is-not-noticed.patch)
- Checked by: [a change waits while nobody can see what a closed tab left, and can be dropped](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A look that did not get in counts as proof that no closed tab adds the node](../lab/guard/breaks/a-hidden-closed-tab-counts-as-seen.patch)
- Checked by: [an ordinary host keeps its own names and tables at the earliest compatibility date](../packages/cloudflare/test/inventory.test.ts)
  - Caught this mistake: [A host that did not ask for intents loses a name that it uses for something else](../lab/guard/breaks/a-host-loses-its-own-intents.patch)
- Checked by: [the list has the create first already while the server looks for both edits](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change stands before its create in the list until the lookup of both has ended](../lab/guard/breaks/a-lookup-hides-the-create.patch)
  - Caught this mistake: [The page cannot tell that the server is still checking a closed tab](../lab/guard/breaks/the-lookup-looks-finished.patch)
- Checked by: [a change of a run from before a restore keeps its place during a lookup](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change of a run from before a restore moves in the list only while the server looks for it](../lab/guard/breaks/a-lookup-moves-a-change-of-an-old-run.patch)
- Checked by: [a room that lost its claim does not say refused objectMissing, also not again](../packages/room/test/refusals.test.ts)
  - Caught this mistake: [The room refuses an edit when the journal says that its claim is lost](../lab/guard/breaks/a-lost-claim-is-refused.patch)
- Checked by: [a lost connection keeps the advice, and a restored canvas has to load first](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A page that has loaded says after a lost connection that it still has to load](../lab/guard/breaks/a-lost-connection-unloads-the-canvas.patch)
- Checked by: [a change says to drop a create whose parent nothing adds, until the parent is there](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change tells the person to save a create whose parent nothing can add](../lab/guard/breaks/a-lost-parent-is-offered-to-save.patch)
- Checked by: [when the create is refused again behind it, the change can still be sent later](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [The immediate answer tells the person to drop a change that waits for its missing node](../lab/guard/breaks/a-missing-change-says-to-drop-it.patch)
- Checked by: [a run is not forgotten while its edits are on their way, also under a new claim of the same object](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [A new claim says an edit was not saved while the same tab can still send it](../lab/guard/breaks/a-new-claim-forgets-an-edit-still-on-its-way.patch)
- Checked by: [no edit is lost or refused because a pass ended](../packages/client/test/signed.test.ts)
  - Caught this mistake: [A page gives up its open edits when its pass has ended](../lab/guard/breaks/a-page-drops-its-edits-with-its-pass.patch)
- Checked by: [both questions about a client id share the 5 seconds](../packages/room/test/look.test.ts)
  - Caught this mistake: [A page waits for ever when the list of client ids does not answer](../lab/guard/breaks/a-page-waits-for-ever-for-its-client-id.patch)
- Checked by: [a permission that ends while an intent waits stops what has not left, and a stop what has](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [The permission of an operation is read when it is asked for, and not when it leaves](../lab/guard/breaks/a-permission-counts-from-before-the-wait.patch)
- Checked by: the script [model/src/guard.ts](../model/src/guard.ts)
  - Caught this mistake: [A preview does not say that an open edit is forgotten](../lab/guard/breaks/a-preview-hides-a-forgotten-edit.patch)
- Checked by: [what the caller writes with the intent cannot wait, so a promise sends nothing](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [An operation leaves while the decision of its caller is still a promise](../lab/guard/breaks/a-promise-counts-as-permission.patch)
- Checked by: [E5: a changed retry stays separate when its original is saved, queued: true](../packages/client/test/page.test.ts)
  - Caught this mistake: [A drop behind a late answer dismisses the original and keeps the changed retry](../lab/guard/breaks/a-queued-drop-forgets-the-retry.patch)
- Checked by: [a lost connection sends the same edits again, and names the oldest open one](../packages/client/test/client.test.ts)
  - Caught this mistake: [The client does not send its open edits again](../lab/guard/breaks/a-reconnect-sends-nothing-again.patch)
- Checked by: [on Node, with lost edits, a removed person keeps the open edit, and it is saved once after the return](../packages/server/test/removed.test.ts)
  - Caught this mistake: [A page that loses its access drops the edits that nobody answered yet](../lab/guard/breaks/a-removed-page-drops-its-open-edits.patch)
- Checked by: [a restore can leave the saved create of a closed tab behind](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A restored page still waits for a create that was saved only in the old history](../lab/guard/breaks/a-restored-page-waits-for-a-lost-create.patch)
- Checked by: [a change of a missing node stays refused when no edit creates it, or the node was deleted](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A retry treats a deleted node like a missing one that has appeared since](../lab/guard/breaks/a-retry-brings-back-a-deleted-node.patch)
- Checked by: [a node waits for its parent, also when it moves there](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A child can go out while the change that adds its parent is still set aside](../lab/guard/breaks/a-retry-forgets-the-parent.patch)
- Checked by: [a change waits while the create that a closed tab had sent has no answer](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change can go out before the closed tab hears whether its create was saved](../lab/guard/breaks/a-retry-ignores-the-closed-tab.patch)
- Checked by: [a saved create still helps while the closed tab waits for its entry](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change says to drop it as soon as another connection hears that its node was saved](../lab/guard/breaks/a-saved-create-no-longer-helps.patch)
- Checked by: [an end that came after the look says nothing about an edit that landed between them](../packages/cloudflare/test/intents-proof.test.ts)
  - Caught this mistake: [The end of a run is read past the look, so an edit that landed between them counts as not saved](../lab/guard/breaks/a-saved-operation-counts-as-not-saved.patch)
- Checked by: [a retry of an edit that is left \> E5: a changed one that waits behind the saved original gets its own row](../packages/client/test/page.test.ts)
  - Caught this mistake: [A changed retry that waits behind its saved original counts as saved](../lab/guard/breaks/a-saved-original-answers-for-a-changed-retry.patch)
- Checked by: [E5: a changed retry stays separate when its original is saved, queued: false](../packages/client/test/page.test.ts)
  - Caught this mistake: [A late save of the original edit erases the changed retry](../lab/guard/breaks/a-saved-original-erases-a-changed-retry.patch)
- Checked by: [of two calls at once only the one that made the edit gets its answer](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [A second caller gets the answer of the first although only the first issued an edit](../lab/guard/breaks/a-second-caller-gets-the-first-answer.patch)
- Checked by: [two clicks at once send only the create](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A click sends a change even while its node is still waiting for a device write](../lab/guard/breaks/a-second-click-ignores-the-wait.patch)
- Checked by: [a change of one closed tab waits for the create that another one had sent](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [The page looks for sent creates only in the first closed tab](../lab/guard/breaks/a-second-closed-tab-is-read-too-late.patch)
- Checked by: [a second closed tab without room tells the page it can add a missing node](../packages/client/test/starved-create.test.ts)
  - Caught this mistake: [A second closed tab without room never tells the page that it can add the missing node](../lab/guard/breaks/a-second-closed-tab-stays-quiet.patch)
- Checked by: [a change says to wait while its create has no answer, and can be dropped meanwhile](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change asks the person to save a create that is not on the list because it has no answer yet](../lab/guard/breaks/a-sent-create-asks-for-a-choice.patch)
- Checked by: [setup clicked while a restored canvas opens is not sent to it](../packages/client/test/restoring.test.ts)
  - Caught this mistake: [Setup clicked while a restored canvas opens goes to it before the page shows it](../lab/guard/breaks/a-setup-takes-the-announced-history.patch)
- Checked by: [a stop goes out at once while 200 edits wait](../packages/client/test/places.test.ts)
  - Caught this mistake: [A stop goes out only after the edits that wait before it](../lab/guard/breaks/a-stop-waits-behind-the-edits.patch)
- Checked by: [nobody hears that an edit is refused when it is stored: alone](../packages/room/test/held.test.ts)
  - Caught this mistake: [The room passes on that an edit is refused after it stored the edit](../lab/guard/breaks/a-stored-edit-is-refused.patch)
- Checked by: [an edit is never refused while the journal does not answer at all](../packages/room/test/room.test.ts)
  - Caught this mistake: [A journal that does not answer in time counts as failed](../lab/guard/breaks/a-timeout-is-refused.patch)
- Checked by: [an agent hears only on its own connection that its edit is saved](../packages/client/test/shared.test.ts)
  - Caught this mistake: [An agent hears that its edit is saved from the connection of another agent](../lab/guard/breaks/an-agent-hears-for-another.patch)
- Checked by: [a commit to an artifact cannot confirm an edit of the canvas](../packages/cloudflare/test/intents-proof.test.ts)
  - Caught this mistake: [The head of an artifact log confirms a later operation in the canvas](../lab/guard/breaks/an-artifact-confirms-a-canvas-edit.patch)
- Checked by: [an edit that uses a node before its own create is never offered again](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [An edit that uses a node before its own create is offered again after every refusal](../lab/guard/breaks/an-edit-that-cannot-work-is-offered-again.patch)
- Checked by: [a page that goes on under a new client id gives up what still waits under the old one](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room still decides an edit that a page left under its older client id](../lab/guard/breaks/an-edit-under-an-older-client-id-is-still-decided.patch)
- Checked by: [expiry while answering a saved retry frees the next edit and leaves other writers live](../packages/room/test/gate.test.ts)
  - Caught this mistake: [An edit whose pass ends during a saved reply gets a trusted grant](../lab/guard/breaks/an-expired-edit-becomes-trusted.patch)
- Checked by: [a change of an old setup says to drop that setup, and can go on after it](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change tells the person to save a setup from before a restore](../lab/guard/breaks/an-old-setup-is-offered-to-save.patch)
- Checked by: [a page that connects again gives up what its older connection still waits for](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room still decides what an older connection of the same page sent](../lab/guard/breaks/an-older-connection-saves-after-a-new-one.patch)
- Checked by: [a change waits for the open create of another closed tab while it does not fit](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change goes out while the closed tab that adds its node still waits for room](../lab/guard/breaks/an-open-create-is-invisible-until-it-fits.patch)
- Checked by: [operations from before a restore keep their places, and a full object sends nothing](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [An operation from before a restore is answered from the history after it](../lab/guard/breaks/an-operation-counts-after-a-restore.patch)
- Checked by: [a save whose answer was lost in a crash is found for its owner, whatever people did since](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [An operation counts as saved before the journal has answered the room](../lab/guard/breaks/an-operation-counts-as-saved-too-early.patch)
- Checked by: [other content under the same edit id does not count as saved](../packages/cloudflare/test/intents-proof.test.ts)
  - Caught this mistake: [A saved edit with another digest counts as the operation of the agent](../lab/guard/breaks/an-operation-takes-another-payload.patch)
- Checked by: [a change waits for a closed tab that only another version can read, and an undo does not](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [The page says to drop a change when an unreadable tab could still add the node](../lab/guard/breaks/an-unreadable-tab-is-empty.patch)
- Checked by: [a change waits for the unseen create of another closed tab while it does not fit](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change goes out while a refused create still waits for room in another closed tab](../lab/guard/breaks/an-unseen-create-is-invisible-until-it-fits.patch)
- Checked by: [a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts)
  - Caught this mistake: [An edit made offline is dropped when the page comes back](../lab/guard/breaks/board-a-lost-offline-edit.patch)
- Checked by: [after a restart a run is kept until somebody could tell how its edit ended](../packages/cloudflare/test/intents.test.ts)
  - Caught this mistake: [After a restart, making room deletes an operation that nobody could look up yet](../lab/guard/breaks/making-room-deletes-an-unknown-operation.patch)
- Checked by: [the end of a run is never kept as an operation that was not sent](../packages/cloudflare/test/intents-proof.test.ts)
  - Caught this mistake: [The end of a run takes the name of an operation that was never sent](../lab/guard/breaks/the-end-of-a-run-becomes-an-operation.patch)
- Checked by: [the list offers the create first even after a failed retry put it last](../packages/client/test/retry-order.test.ts)
  - Caught this mistake: [A change is offered first even though it waits for a later decision in the list](../lab/guard/breaks/the-first-choice-hides-the-create.patch)
- Checked by: [two explicit retries save the missing task and its change once for a fresh reader](../packages/room/test/retry-order.test.ts)
  - Caught this mistake: [A change that was refused for a missing node cannot be sent even after the node is there](../lab/guard/breaks/the-missing-node-stays-missing.patch)
- Checked by: [of two pages that come at once with the same client id, one gets a new one, and both stay open](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room looks for another open page before it knows the client id, so two pages that come at once pass](../lab/guard/breaks/two-pages-that-come-at-once-share-a-client-id.patch)

#### A room stores an entry only when its changes are those of the edit that it received. Until then the edit stays not saved, and three people with such an edit close the canvas

- Checked by: [an edit that reaches the core damaged is not stored: another text](../packages/room/test/held.test.ts)
  - Caught this mistake: [The room stores an entry that has another text than the edit](../lab/guard/breaks/a-damaged-edit-is-stored.patch)
- Checked by: [initial strokes and another canvas of the same name keep their original order keys](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A drawing changes the order keys of its shared initial edit](../lab/guard/breaks/a-drawing-changes-its-initial-edit.patch)
- Checked by: [an edit already on a device keeps its key when the next page sees higher strokes](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [An edit on the device changes its order key when the person sends it again](../lab/guard/breaks/a-drawing-rewrites-a-stored-edit.patch)
- Checked by: [an edit with the digest of another one ends the connection](../packages/room/test/look.test.ts)
  - Caught this mistake: [The room believes the digest that a page sends](../lab/guard/breaks/a-page-names-its-own-digest.patch)

#### An edit that breaks a rule or a limit is refused, and changes nothing

- Checked by: [an agent sends nothing when one of its changes names another type](../packages/client/test/seen.test.ts)
  - Caught this mistake: [A page sends a change that names another type than its node has](../lab/guard/breaks/a-change-under-another-type-is-sent.patch)
- Checked by: [an edit with a field twice is refused and changes nothing](../packages/core/test/refusals.test.ts)
  - Caught this mistake: [A new object can have a field twice](../lab/guard/breaks/a-field-twice-is-allowed.patch)
- Checked by: [an edit with a later field twice is refused and changes nothing](../packages/core/test/refusals.test.ts)
  - Caught this mistake: [Only the first two fields of a new object are compared with each other](../lab/guard/breaks/a-later-field-twice-is-allowed.patch)
- Checked by: [an early group that no longer fits one edit stays on the page](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A group made before the first welcome disappears when its new order keys make it too large to send](../lab/guard/breaks/a-page-loses-an-oversized-group.patch)
- Checked by: [the folder above in the middle is no path](../packages/artifacts/test/tree.test.ts)
  - Caught this mistake: [A path can lead to the folder above](../lab/guard/breaks/a-path-climbs-out.patch)
- Checked by: [a change that was put aside before the canvas has loaded goes nowhere when its type is wrong](../packages/client/test/edits.test.ts)
  - Caught this mistake: [A change from before the page had loaded goes out under another type than its node has](../lab/guard/breaks/an-early-change-under-another-type-is-sent.patch)
- Checked by: [longer order keys cannot overfill the device queue on the first send](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page checks a group against the queue before it knows the length of its order keys](../lab/guard/breaks/an-early-stroke-overfills-the-queue.patch)

#### A late write from an old server is refused

- Checked by: [a claim that waits for a batch names the head after it](../packages/journal/test/postgres.test.ts)
  - Caught this mistake: [On Postgres, a commit checks its fence and does not lock the canvas](../lab/guard/breaks/a-commit-on-postgres-checks-without-a-lock.patch)
- Checked by: [after a takeover and a Stop, an artifact save of the dead server does not land](../packages/room/test/stop-takeover.test.ts)
  - Caught this mistake: [A save of an artifact from a dead server lands after a Stop on the next one](../lab/guard/breaks/a-dead-server-saves-an-artifact-after-a-stop.patch)
- Checked by: [an old owner, another history and another head store nothing](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [The journal takes a batch from an old owner](../lab/guard/breaks/no-fence-check.patch)

#### After a restore, every page shows the restored canvas. No older run goes on, and its work never counts for another run

- Checked by: [a run whose end failed still hears of a restore](../packages/client/test/restored.test.ts)
  - Caught this mistake: [An agent that could not save the end of its run never hears of a restore](../lab/guard/breaks/a-failed-end-stops-listening.patch)
- Checked by: [a restore while the end of a late start waits is not a problem of the server](../packages/server/test/restored-start.test.ts)
  - Caught this mistake: [The server reports a problem when a restore ends an outside run that started too late](../lab/guard/breaks/a-late-end-reports-a-restore.patch)
- Checked by: [a run whose start is answered only after a restore belongs to the history before it](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A start answered after a restore lets an older run go on in the new history](../lab/guard/breaks/a-late-start-takes-the-history-of-its-answer.patch)
- Checked by: [a new run asked for while the restored canvas opens waits, and begins there](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A new run asked for during a restore is refused as an old one](../lab/guard/breaks/a-new-run-is-mistaken-for-an-old-one.patch)
- Checked by: [a new run cannot start in the old history if the restored canvas fails to open](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A start from the new history goes on the device under the old one after the core failed to open](../lab/guard/breaks/a-new-run-starts-in-the-old-history.patch)
- Checked by: [a page whose last position before a restore is still in the log gets the whole canvas](../packages/room/test/restored.test.ts)
  - Caught this mistake: [A page that comes back after a restore keeps what the canvas lost, and hears only what is new](../lab/guard/breaks/a-page-keeps-what-a-restore-took.patch)
- Checked by: [a run of a client stays over at the old server after a restored canvas that fails to open](../packages/client/test/announced.test.ts)
  - Caught this mistake: [A client takes work of an older run when an old server names the first history again](../lab/guard/breaks/a-raw-run-counts-by-its-id-again.patch)
- Checked by: [a run whose end failed goes on after a reconnect in the same history, and can end](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A new connection to the same history ends a run](../lab/guard/breaks/a-reconnect-looks-like-a-restore.patch)
- Checked by: [a restore that repairs a read-only canvas while the end of its run waits ends the run without a failed edit](../packages/server/test/agents.test.ts)
  - Caught this mistake: [A restore ends a run on a read-only canvas and the server counts a failed edit](../lab/guard/breaks/a-repair-counts-as-a-failed-edit.patch)
- Checked by: [after a restore that keeps its start, an agent hears that its run is over](../packages/server/test/agents.test.ts)
  - Caught this mistake: [The server tells the person that somebody pressed Stop when the canvas was restored](../lab/guard/breaks/a-restore-is-called-a-stop.patch)
- Checked by: [a restore that repairs a read-only canvas while the agent waits ends the run without a failed edit](../packages/server/test/agents.test.ts)
  - Caught this mistake: [The server says that a run is still open after a restore repaired a read-only canvas](../lab/guard/breaks/a-restore-leaves-a-read-only-run-open.patch)
- Checked by: [an agent's stroke during a restore ends with its run and is not left to the person](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A stroke that an agent makes during a restore lands on the list of its person, who can send it as their own](../lab/guard/breaks/a-restore-leaves-the-stroke-of-an-agent-to-its-person.patch)
- Checked by: [the end of another run with the same number after a restore is not a stop of this one](../packages/client/test/restored.test.ts)
  - Caught this mistake: [An agent waiting for work never hears of a restore](../lab/guard/breaks/a-restore-never-reaches-the-agent.patch)
- Checked by: [an agent whose start met a read-only canvas says that a restore ended its run](../packages/server/test/restored-start.test.ts)
  - Caught this mistake: [A start that met a read-only canvas still says so after a restore repaired it](../lab/guard/breaks/a-restored-start-says-read-only.patch)
- Checked by: [after a restore no older run goes on, and it can still be undone](../packages/room/test/restored.test.ts)
  - Caught this mistake: [A run from before a restore goes on, under a number that another run can have](../lab/guard/breaks/a-run-goes-on-after-a-restore.patch)
- Checked by: [nothing from an old run goes into the new page's unsaved work, even an invalid change](../packages/client/test/restored.test.ts)
  - Caught this mistake: [Invalid work of a run from before a restore goes into unsaved work](../lab/guard/breaks/a-run-keeps-invalid-work-after-a-restore.patch)
- Checked by: [a run that reads as the restored copy opens stops before its listeners hear](../packages/client/test/restored.test.ts)
  - Caught this mistake: [An agent still waits for a restore that its read already saw](../lab/guard/breaks/a-run-misses-a-restore-while-reading.patch)
- Checked by: [a restore that takes a Stop back does not open its run again](../packages/room/test/stop-takeover.test.ts)
  - Caught this mistake: [A run from before a restore goes on when its agent names the new history](../lab/guard/breaks/a-run-names-the-new-history.patch)
- Checked by: [the old run cannot read the restored canvas even if its code ignores the stop](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A stopped agent goes on reading the canvas in a later history](../lab/guard/breaks/a-run-reads-the-next-history.patch)
- Checked by: [an idle run stops while the restored copy is still opening](../packages/client/test/restored.test.ts)
  - Caught this mistake: [An idle agent keeps working until the restored copy opens](../lab/guard/breaks/a-run-waits-for-the-new-core.patch)
- Checked by: [a saved edit of an old run returns no nodes from the restored canvas](../packages/client/test/restored.test.ts)
  - Caught this mistake: [An agent learns what changed after a restore from the answer to an earlier edit](../lab/guard/breaks/a-saved-edit-reveals-a-later-history.patch)
- Checked by: [a run that was starting is over when the restored canvas opens and the old server then confirms its start](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A run that was starting goes on when an old server confirms its start after a restore](../lab/guard/breaks/a-start-forgets-an-intervening-restore.patch)
- Checked by: [when a person stopped the run before a restore, its number goes away but the stop still counts](../packages/server/test/agents.test.ts)
  - Caught this mistake: [The list of agents shows a run number from an earlier history while its agent finishes](../lab/guard/breaks/a-stopped-run-keeps-its-number-after-a-restore.patch)
- Checked by: [a restore during the end of a run is not a failed edit by its agent](../packages/server/test/agents.test.ts)
  - Caught this mistake: [A restore takes the end of a run away and the server counts a failed edit](../lab/guard/breaks/an-old-end-counts-as-a-failed-edit.patch)
- Checked by: [a run that a restore stopped cannot end after an old server welcomes its page again](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A run stopped by a restore sends its end when the old server answers](../lab/guard/breaks/an-old-server-gets-the-end-of-a-run.patch)
- Checked by: [a run that a restore stopped cannot edit after an old server welcomes its page again](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A run stopped by a restore sends an edit when its old server answers](../lab/guard/breaks/an-old-server-lets-a-run-edit-again.patch)
- Checked by: [a run that a restore stopped cannot read after an old server welcomes its page again](../packages/client/test/restored.test.ts)
  - Caught this mistake: [A run stopped by a restore reads the drawing again when its old server answers](../lab/guard/breaks/an-old-server-lets-a-run-read-again.patch)
- Checked by: [a start kept by a restore comes too late for the outside agent, without an error ending it](../packages/server/test/outside-ends.test.ts)
  - Caught this mistake: [The server tries to end an outside run that a restore has already ended](../lab/guard/breaks/an-outside-agent-ends-a-restored-run.patch)
- Checked by: [work of a run that waits for its turn when a restore arrives does not reach the device](../packages/client/test/announced.test.ts)
  - Caught this mistake: [Work of a run that waited for its turn goes on the device after a restore](../lab/guard/breaks/waiting-work-misses-a-restore.patch)

#### A canvas opens only from a snapshot that was checked, and never empty because one is damaged

- Checked by: [a checker that takes all memory costs the canvas one start for each try, and the tries get rare](../packages/cloudflare/test/checks.test.ts)
  - Caught this mistake: [A Durable Object does not store that a check began, so a checker that ends it does so again after each start](../lab/guard/breaks/a-checker-ends-the-canvas-again-and-again.patch)
- Checked by: [a snapshot with another text is wrong](../packages/checker/test/check.test.ts)
  - Caught this mistake: [A readable snapshot passes even if its text differs from the log](../lab/guard/breaks/a-checker-ignores-a-different-value.patch)
- Checked by: [a part that is missing or changed is damaged, and the others are not (P8)](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [A part of a snapshot that the disk has damaged is read as good](../lab/guard/breaks/a-damaged-part-is-read-as-good.patch)
- Checked by: [a canvas never opens from a snapshot that nobody has checked](../packages/room/test/from-snapshot.test.ts)
  - Caught this mistake: [A canvas opens from a snapshot that nobody has checked](../lab/guard/breaks/a-snapshot-that-nobody-checked-opens.patch)

#### A canvas never grows so long that it cannot open again. Changes wait for the next snapshot instead

- Checked by: [a canvas at its limit takes no edit before the next checked snapshot, and the edit that waits starts it](../packages/room/test/length.test.ts)
  - Caught this mistake: [A canvas takes edits also when its log is too long to open again](../lab/guard/breaks/a-canvas-outgrows-its-start.patch)
- Checked by: [P11: a check at 59 seconds keeps its deadline across restarts (told: true)](../packages/cloudflare/test/retry.test.ts)
  - Caught this mistake: [A restart makes waiting edits wait another minute for a snapshot check](../lab/guard/breaks/a-restart-delays-the-next-check.patch)
- Checked by: [while no snapshot succeeds, the room tries again each minute, and no edit is stored](../packages/room/test/length.test.ts)
  - Caught this mistake: [At the limit nothing starts the snapshot for which the edits wait](../lab/guard/breaks/a-waiting-edit-starts-no-snapshot.patch)

#### A stored log that does not fit is refused, and nothing of it is loaded

- Checked by: [a log with a hole is never read as if it were whole](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [A log opens although an entry in the middle is missing](../lab/guard/breaks/a-gap-in-the-log-is-not-seen.patch)
- Checked by: [a log undone after 1,000 closings is not valid in format 6](../packages/core/test/format-6.test.ts)
  - Caught this mistake: [The core keeps a run after 1,000 closings, so a log with a later undo of it opens](../lab/guard/breaks/an-old-run-is-gone-from-the-log.patch)
- Checked by: the script [model/src/guard.ts](../model/src/guard.ts)
  - Caught this mistake: [\`load\` accepts entries after a gap](../lab/guard/breaks/load-accepts-entries-after-a-gap.patch)

#### A canvas with an entry that stops the core can still be read, and says that it saves nothing

- Checked by: [on a canvas that can only be read, an edit is neither stored nor refused, and the page hears why again and again](../packages/room/test/read-only.test.ts)
  - Caught this mistake: [A canvas that can only be read decides edits](../lab/guard/breaks/a-canvas-that-can-only-be-read-takes-edits.patch)

#### After an edit stopped the core, the other edits of its sender wait for a minute. Everybody else goes on, and no edit is lost

- Checked by: [for a minute after a trap, only the new edits of its sender get no answer](../packages/room/test/room.test.ts)
  - Caught this mistake: [After an edit stopped the core, the next edits of its sender are decided at once](../lab/guard/breaks/a-sender-does-not-wait-after-a-trap.patch)
  - Caught this mistake: [For a minute after a trap, the room answers nobody](../lab/guard/breaks/a-trap-holds-back-everybody.patch)

#### A revision never changes, and its name never finds another one

- Checked by: [a name is used once, and the first file stays as it is](../packages/artifacts/test/folder.test.ts)
  - Caught this mistake: [A file with a name that exists replaces the first one](../lab/guard/breaks/a-stored-file-is-overwritten.patch)

#### The files of artifacts stay within the limit of their canvas, and leave the space that edits need

- Checked by: [two canvases cannot share the last bytes of a disk](../packages/artifacts/test/quota.test.ts)
  - Caught this mistake: [The disk does not count what other saves have reserved](../lab/guard/breaks/two-canvases-get-the-same-space.patch)

#### The id of a deleted object is never used again

- Checked by: [an edit with a create after a delete is refused and changes nothing](../packages/core/test/refusals.test.ts)
  - Caught this mistake: [The id of a deleted object is free again](../lab/guard/breaks/a-deleted-id-comes-back.patch)
- Checked by: [a restored deletion stays deleted and a new setup gets new node ids](../packages/testing/test/app.test.ts)
  - Caught this mistake: [A restored setup reuses the fixed node ids of an older history](../lab/guard/breaks/a-restored-setup-reuses-deleted-node-ids.patch)

#### No object is left without the one in which it lies, and none lies in itself

- Checked by: [a delete with children](../packages/core/test/tree.test.ts)
  - Caught this mistake: [The core deletes an object in which others lie](../lab/guard/breaks/a-group-goes-and-its-cards-stay.patch)

#### A drawing saves every copy in a selection together or none of them

- Checked by: [empty ink in a group of copies leaves the local drawing and its redo alone](../packages/react/test/editor.test.ts)
  - Caught this mistake: [The local drawing accepts an empty copy and loses the next redo](../lab/guard/breaks/a-copy-loses-the-next-redo.patch)
- Checked by: [empty ink in a group of new strokes leaves nothing to send or retry](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The shared drawing checks only the first copy for empty ink](../lab/guard/breaks/a-copy-sends-an-erased-mark.patch)
- Checked by: [an empty stroke in a group of copies keeps every copy out of the drawing](../lab/test/private-drawing.test.ts)
  - Caught this mistake: [An empty stroke leaves the other copies in the drawing](../lab/guard/breaks/a-copy-skips-one-stroke.patch)
- Checked by: [new copies keep their ids and undo together when the drawing opens again](../lab/test/private-drawing.test.ts)
  - Caught this mistake: [The drawing undoes just the last stroke of a copy](../lab/guard/breaks/a-copy-undo-leaves-strokes-behind.patch)
- Checked by: [new strokes of a group go out as one edit, and a refusal takes all of them back](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The room receives only the first stroke of the copied selection](../lab/guard/breaks/a-room-keeps-only-the-first-copy.patch)

#### After a group move fails, a later edit can still save a stroke that another tab left alone

- Checked by: [an erase and a new group can follow two rejected moves and a stale undo](../lab/test/private-drawing.test.ts)
  - Caught this mistake: [A later move still expects the first of two rejected previews](../lab/guard/breaks/a-move-skips-only-one-rejected-group.patch)
  - Caught this mistake: [A move overwrites an edit from another tab because the ink looks the same](../lab/guard/breaks/an-equal-stroke-counts-as-the-same-edit.patch)
- Checked by: [a rejected group leaves its untouched stroke free on save](../lab/test/private-drawing.test.ts)
  - Caught this mistake: [A later edit expects the preview of a group that failed to save](../lab/guard/breaks/a-rejected-group-blocks-a-later-edit.patch)
- Checked by: [a rejected group leaves its untouched stroke free on retry](../lab/test/private-drawing.test.ts)
  - Caught this mistake: [Try again forgets which groups failed before the next command](../lab/guard/breaks/a-retry-skips-the-wrong-groups.patch)

#### Retry keeps a move or stroke that was under way when a private save failed

- Checked by: [a conflict keeps the last move of a stroke that the other tab left alone](../lab/test/private-retry.test.ts)
  - Caught this mistake: [A conflict with another tab drops a move still in progress on an untouched stroke](../lab/guard/breaks/a-conflict-drops-another-move.patch)
- Checked by: [the app can end a move once before rolling the drawing back](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A rollback can keep an arrow move but loses a drag](../lab/guard/breaks/a-drag-is-lost-at-rollback.patch)
- Checked by: [a failed private save keeps the move on screen and the stroke finished during retry](../lab/test/private-retry.test.ts)
  - Caught this mistake: [A failed save rolls back the drawing without asking for the move still on screen](../lab/guard/breaks/a-failed-save-drops-the-held-move.patch)
  - Caught this mistake: [A move that finishes after storage fails never reaches the list for Retry](../lab/guard/breaks/a-move-misses-the-retry.patch)
  - Caught this mistake: [A stroke joins the failed edits while Retry is already saving them](../lab/guard/breaks/a-stroke-races-retry.patch)
- Checked by: [committing a resize before rollback keeps the visible corner and saves it only once](../packages/client/test/resize.test.ts)
  - Caught this mistake: [Committing a move before rollback forgets the corner in the hand](../lab/guard/breaks/a-resize-is-lost-at-rollback.patch)
- Checked by: [a stroke waiting for Retry gets the latest storage error](../lab/test/private-retry.test.ts)
  - Caught this mistake: [Finishing a stroke brings back the first error after Retry failed for another reason](../lab/guard/breaks/a-stroke-brings-back-an-old-error.patch)
- Checked by: [a stroke preview ends once on cancellation or just before saving](../packages/client/test/editor.test.ts)
  - Caught this mistake: [An app still waits for a stroke after the person cancelled it](../lab/guard/breaks/a-stroke-stays-under-way-after-escape.patch)

#### The page offers a change you can send and keeps your choice when the list changes

- Checked by: [new advice for the same change replaces a failure and the failure stays gone](../lab/test/recovery.test.ts)
  - Caught this mistake: [A failed retry hides the new advice when a closed tab has the missing change](../lab/guard/breaks/a-failed-retry-hides-new-advice.patch)
- Checked by: [a failure stays with its change even when the next one appears before the answer](../lab/test/recovery.test.ts)
  - Caught this mistake: [A failure that comes late hides the reason for the next change](../lab/guard/breaks/a-late-error-hides-the-next-choice.patch)
- Checked by: [when all changes need a lookup, drop stays on the offered change](../lab/test/recovery.test.ts)
  - Caught this mistake: [While the server checks every change, Discard switches to the first one](../lab/guard/breaks/a-lookup-changes-the-offer.patch)
- Checked by: [a lookup keeps send on the offered change when another one can go out](../lab/test/recovery.test.ts)
  - Caught this mistake: [While the server checks the offered change, Send switches to another one](../lab/guard/breaks/a-lookup-gives-way-to-another-change.patch)
- Checked by: [leaving the panel during a lookup reveals a change that can go out](../lab/test/recovery.test.ts)
  - Caught this mistake: [A lookup keeps hiding a change after the person has moved on](../lab/guard/breaks/a-lookup-hides-an-unrelated-change.patch)
- Checked by: [the next change keeps focus on send and needs a new key press](../lab/test/recovery.test.ts)
  - Caught this mistake: [A closed tab changes the offer and the button loses keyboard focus](../lab/guard/breaks/a-new-offer-loses-focus.patch)
- Checked by: [a press on drop never acts on the change that came under it](../lab/test/recovery.test.ts)
  - Caught this mistake: [Discard drops a different change when the list changes while the button is down](../lab/guard/breaks/a-press-discards-the-next-change.patch)
- Checked by: [a retry never takes focus back after a click on the background](../lab/test/recovery.test.ts)
  - Caught this mistake: [A retry takes focus back from the page and Space sends another change](../lab/guard/breaks/a-retry-takes-focus-back.patch)
- Checked by: [a tap on send never acts on the change that came under the finger](../lab/test/recovery.test.ts)
  - Caught this mistake: [A tap sends the change that came under the finger](../lab/guard/breaks/a-tap-sends-a-different-change.patch)
- Checked by: [a change that waits does not hide one that can go out, which then stays on offer](../lab/test/recovery.test.ts)
  - Caught this mistake: [An unsaved change that has to wait hides the one that can make room](../lab/guard/breaks/a-waiting-change-hides-the-way-out.patch)
- Checked by: [when the create is refused, Discard offers it before the change that needs it](../lab/test/recovery.test.ts)
  - Caught this mistake: [The page asks to drop the create but Discard drops the change that needs it](../lab/guard/breaks/discard-offers-the-dependent-change.patch)
- Checked by: [the next change keeps focus on drop and needs a new key press](../lab/test/recovery.test.ts)
  - Caught this mistake: [Holding Enter discards the change after the one that the person chose](../lab/guard/breaks/holding-enter-discards-another-change.patch)
- Checked by: [Send now stays focused while the server checks a closed tab again](../lab/test/recovery.test.ts)
  - Caught this mistake: [Send now loses focus when the server checks a closed tab after a disconnect](../lab/guard/breaks/send-now-vanishes-during-a-lookup.patch)
  - Caught this mistake: [Send now works after reconnecting while the server still checks a closed tab](../lab/guard/breaks/send-now-works-before-the-lookup.patch)
- Checked by: [Send keeps keyboard focus through a disconnect unless the person moves on](../lab/test/recovery.test.ts)
  - Caught this mistake: [A focused Send button works even while the page is offline](../lab/guard/breaks/send-works-while-offline.patch)
- Checked by: [Send keeps focus when a lookup finds its change saved before the next answer](../lab/test/recovery.test.ts)
  - Caught this mistake: [Send loses focus when a lookup removes its change and the next one is still checked](../lab/guard/breaks/the-next-lookup-loses-focus.patch)

#### A private save asks for strict durability, keeps the older history and stops at a damaged stroke. It reuses checks for unchanged ink when reading

- Checked by: [a save keeps an older history as it is, and a broken path in it stops every save until it is gone](../lab/test/private-history.test.ts)
  - Caught this mistake: [A page that has a drawing accepts a damaged path that something else wrote](../lab/guard/breaks/a-damaged-private-stroke-is-trusted.patch)
  - Caught this mistake: [A private save drops the erased strokes from the saved history](../lab/guard/breaks/a-private-save-drops-erased-strokes.patch)
- Checked by: [a group that names a stroke twice saves nothing and keeps undo and redo](../lab/test/private-history.test.ts)
  - Caught this mistake: [A group that erases a stroke twice makes the saved drawing unreadable](../lab/guard/breaks/a-private-erase-is-stored-twice.patch)
- Checked by: [a save, a move, an undo and a retry check only new paths, also in the other tab](../lab/test/private-history.test.ts)
  - Caught this mistake: [Each private save checks every path in the history again](../lab/guard/breaks/a-private-save-checks-every-path-again.patch)
- Checked by: [each private save, undo and retry asks for strict durability](../lab/test/private-history.test.ts)
  - Caught this mistake: [A private save lets the browser say saved before the disk has it](../lab/guard/breaks/a-private-save-is-not-durable.patch)
- Checked by: [a changed path under a known key must still pass the browser’s check](../lab/test/private-history.test.ts)
  - Caught this mistake: [A page accepts a damaged path because it is in a JSON object](../lab/guard/breaks/a-private-save-trusts-json.patch)

#### A full drawing keeps a place through a short disconnect and frees it on goodbye

- Checked by: [a place that went from tab to tab waits for each of them](../lab/test/door.test.ts)
  - Caught this mistake: [A tab that borrows a place forgets the other pages that it still waits for](../lab/guard/breaks/a-borrowed-place-forgets-its-page.patch)
- Checked by: [two losses of a live connection can each shorten one pause](../packages/client/test/passes.test.ts)
  - Caught this mistake: [A second welcome with the old pass cancels the early request for a new one](../lab/guard/breaks/a-late-welcome-stops-the-return.patch)
- Checked by: [a returning page asks for a fresh pass before its place runs out](../packages/client/test/signed.test.ts)
  - Caught this mistake: [A page waits through the whole pause for a pass even when the server is about to give away its place](../lab/guard/breaks/a-page-asks-too-late-for-its-place.patch)
- Checked by: [a page with a place asks for a pass before trying the socket, even with a recent pass](../packages/client/test/signed.test.ts)
  - Caught this mistake: [A page tries its socket with a recent pass while the network is still down](../lab/guard/breaks/a-page-tries-the-socket-too-soon.patch)
- Checked by: [a real socket tells the retry of a page from its goodbye](../lab/test/goodbye.test.ts)
  - Caught this mistake: [A page closes its socket without saying that it will come back](../lab/guard/breaks/a-retry-sounds-like-a-goodbye.patch)
- Checked by: [a page back in the room has no early request left](../packages/client/test/passes.test.ts)
  - Caught this mistake: [A page cuts a later pause short after it has already got its place back](../lab/guard/breaks/a-returning-page-keeps-asking.patch)
- Checked by: [a late loss on another connection leaves the newer pass and its timers alone](../packages/client/test/passes.test.ts)
  - Caught this mistake: [A late disconnect drops the new pass when it has the same text as the old one](../lab/guard/breaks/an-old-connection-drops-a-new-pass.patch)
- Checked by: [a full room keeps a returning page’s place until it says goodbye](../lab/test/seats.test.ts)
  - Caught this mistake: [The room frees the place when a page says it will be back](../lab/guard/breaks/the-room-gives-away-a-returning-place.patch)

### People stay in charge of agents

An agent works only when somebody asks it. It never takes a card out of your hand, and after Stop nothing more of its work is saved.

#### No agent takes a card out of your hand. When you let go or your connection ends, the card is free only after your last edits are decided

- Checked by: [a page that does not hear of a planned stop keeps its card](../packages/room/test/holds.test.ts)
  - Caught this mistake: [A server gives a canvas back as free while a hold still runs](../lab/guard/breaks/a-canvas-with-a-hold-is-given-back-as-free.patch)
- Checked by: [the holds of a closed connection go only after its edits are decided](../packages/room/test/holds.test.ts)
  - Caught this mistake: [The holds of a closed connection go before the room has decided its last edits](../lab/guard/breaks/a-closed-connection-lets-go-at-once.patch)
- Checked by: [H9: releasing a hold during the wait cannot save either queued copy](../packages/server/test/outside-ends.test.ts)
  - Caught this mistake: [An outside agent repeats a refused edit after a hold without reading again](../lab/guard/breaks/a-held-edit-repeats.patch)
- Checked by: [a hold counts from the question, however late the answer comes](../packages/client/test/holds.test.ts)
  - Caught this mistake: [A page counts its hold from the answer, so it believes in a hold that the server has ended](../lab/guard/breaks/a-page-counts-its-hold-from-the-answer.patch)
- Checked by: [while the last edit cannot leave, the page keeps the hold for it](../packages/client/test/holds.test.ts)
  - Caught this mistake: [A page lets go of a card while its last edit is still here](../lab/guard/breaks/a-page-lets-go-before-its-last-edit-has-left.patch)
- Checked by: [a page with a slow clock stops believing in its hold before an agent gets the card](../packages/room/test/holds.test.ts)
  - Caught this mistake: [The room gives a page no margin, so a page with a slow clock still believes in a hold that is over](../lab/guard/breaks/a-page-with-a-slow-clock-believes-too-long.patch)
- Checked by: [a hold on an unused id cannot block creation under a held parent](../packages/room/test/h9-create.test.ts)
  - Caught this mistake: [A refusal names the first held id instead of the one that blocked the edit](../lab/guard/breaks/a-refusal-names-an-unused-id.patch)
- Checked by: [the next server waits for the drop when the pass of the second copy ends](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The room gives the canvas back as free while a released hold still waits for the drop](../lab/guard/breaks/a-release-tells-the-next-server-the-card-is-free.patch)
- Checked by: [refused / retry together](../packages/room/test/h11.test.ts)
  - Caught this mistake: [A retry of a decided edit brings back the released hold](../lab/guard/breaks/a-retry-brings-back-a-released-hold.patch)
- Checked by: [after a takeover, agents and undo wait for the holds of the last owner, and nobody else](../packages/room/test/holds.test.ts)
  - Caught this mistake: [After a takeover, an agent changes a card that a person still holds from the last server](../lab/guard/breaks/an-agent-does-not-wait-after-a-takeover.patch)
- Checked by: [nobody takes a card out of a hand but a person, and an agent hears who holds it](../packages/room/test/holds.test.ts)
  - Caught this mistake: [An agent changes an object that a person holds](../lab/guard/breaks/an-agent-takes-a-held-card.patch)
- Checked by: [before a hold the object stores until when it can exist, and the next one waits so long](../packages/cloudflare/test/claims.test.ts)
  - Caught this mistake: [A Durable Object grants a hold and stores nothing, so after a restart an agent changes the card at once](../lab/guard/breaks/an-object-forgets-its-holds-at-a-restart.patch)
- Checked by: [a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts)
  - Caught this mistake: [An agent moves a card that a person holds on the board](../lab/guard/breaks/board-no-hold.patch)
- Checked by: [the hold keeps an agent out when the pass of the second copy ends](../packages/room/test/gate.test.ts)
  - Caught this mistake: [Forgetting the second copy of a drop lets an agent take the card before the first copy is decided](../lab/guard/breaks/the-second-copy-releases-the-card.patch)

#### An agent never overwrites a value that somebody else wrote and it has not seen

- Checked by: [what an agent has not seen, as in the specification](../packages/core/test/seen.test.ts)
  - Caught this mistake: [The core saves a change of an agent over a value that it has not seen](../lab/guard/breaks/an-agent-overwrites-what-it-has-not-seen.patch)
- Checked by: [an undo changes the observation only of objects that went back or away](../packages/client/test/ledger.test.ts)
  - Caught this mistake: [The client misses a change of order when an undo puts a card back](../lab/guard/breaks/an-undo-leaves-an-old-observation-valid.patch)

#### An agent begins only when a person of this site asks it, also after a kill, and says when it did nothing

- Checked by: [a restore while the planner moves cards gives no count and keeps the weeks already saved](../lab/test/board.test.ts)
  - Caught this mistake: [The server reports a failure when a restore ends the planner](../lab/guard/breaks/a-restore-gives-a-server-error.patch)
- Checked by: [a restore between two moves ends the planner without a failure or a count](../lab/test/planner.test.ts)
  - Caught this mistake: [The planner gives the count of the old board after a restore](../lab/guard/breaks/a-restore-keeps-the-old-planner-count.patch)
- Checked by: [a planner that lost its count in a restore lets the person ask again](../lab/test/board.test.ts)
  - Caught this mistake: [The page says the planner changed nothing when a restore took the count away](../lab/guard/breaks/a-restore-says-the-planner-changed-nothing.patch)
- Checked by: [a planner that gave up does not say that it changed nothing](../lab/test/board.test.ts)
  - Caught this mistake: [The server reports a restore when the planner waited too long for an answer](../lab/guard/breaks/a-timeout-looks-like-a-restore.patch)
- Checked by: [Promise on SQLite: a kill loses nothing of Ann and doubles nothing](../examples/main-demo/test/kill.test.ts)
  - Caught this mistake: [The planner goes on by itself when the server starts again](../lab/guard/breaks/the-planner-starts-with-the-server.patch)

#### After Stop, nothing more from the run is saved

- Checked by: [a server that takes over knows a Stop that the dead one had stored](../packages/room/test/stop-takeover.test.ts)
  - Caught this mistake: [A server that takes over loads the end of a run and leaves the run open](../lab/guard/breaks/a-new-server-forgets-a-stop.patch)
- Checked by: [an ended run takes no edit and no second end, and one click still puts it back](../packages/core/test/runs.test.ts)
  - Caught this mistake: [A late edit of a run that has ended is saved](../lab/guard/breaks/an-ended-run-saves.patch)
- Checked by: [Promise on Postgres: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo-promise-postgres.test.ts)
  - Caught this mistake: [In the main demo, a change that the agent sends after Stop is saved](../lab/guard/breaks/the-demo-takes-a-late-change.patch)

#### When the planner fails, the demo says so and lets you undo the work it saved

- Checked by: [Promise: a planner fault leaves a failed run with undo](../examples/main-demo/test/failure.test.ts)
  - Caught this mistake: [The planner returns normally after an unexpected error](../lab/guard/breaks/the-planner-hides-an-error.patch)

#### After Stop or undo, the agent stops its work

- Checked by: [a run whose end failed still hears when a person stops it](../packages/client/test/restored.test.ts)
  - Caught this mistake: [When its end fails a run keeps waiting for that end and ignores a person's Stop](../lab/guard/breaks/a-failed-end-hides-a-stop.patch)
- Checked by: [a person ends the run of a working agent, and it was stopped on the page](../packages/server/test/agents.test.ts)
  - Caught this mistake: [An agent works on after a person stopped its run](../lab/guard/breaks/a-stop-does-not-reach-the-agent.patch)

#### After a restart, an artist draws nothing until the room gives it a new grant, and then it can draw again

- Checked by: [a server killed during a save comes back closed, and only a new grant draws](../lab/test/artist.test.ts)
  - Caught this mistake: [A restarted artist goes on with its old drawing and asks for no grant](../lab/guard/breaks/a-restarted-artist-goes-on-without-a-grant.patch)
  - Caught this mistake: [A restarted artist refuses the new grant too, because it refused the old drawing](../lab/guard/breaks/a-restarted-artist-stays-closed.patch)

#### During a drawing in local workerd, an artist sends HTTP requests only through what its host gave it

- Checked by: [a complete drawing sends nothing through the global fetch](../lab/test/artist.test.ts)
  - Caught this mistake: [An artist also sends a request through the global fetch, and hides that it failed](../lab/guard/breaks/an-artist-asks-behind-its-host.patch)

#### With one call per reply, an artist can observe, draw nine strokes and finish, and it gets no step with tools after that

- Checked by: [an artist finishes after nine strokes, on its last step with tools](../lab/test/artist.test.ts)
  - Caught this mistake: [An artist has one step less, so nine strokes leave none for finish](../lab/guard/breaks/an-artist-cannot-finish-nine-strokes.patch)
- Checked by: [a finish one step later never reaches the room, and the ten strokes stay](../lab/test/artist.test.ts)
  - Caught this mistake: [An artist gets one more step with tools, so it also finishes after ten strokes](../lab/guard/breaks/an-artist-gets-one-step-more.patch)

#### A line that an artist draws straight back to its start stays straight

- Checked by: [a closed stroke straight back to its start is saved as one straight line](../lab/test/artist.test.ts)
  - Caught this mistake: [A closed stroke of three points that returns to its start closes a second time and gets a bulge](../lab/guard/breaks/a-line-back-to-its-start-gets-a-bulge.patch)

#### Undo lists later work and says when a hold kept a field from going back

- Checked by: [undo keeps the three cards Ann moved and puts the rest back](../examples/board/test/journey.test.ts)
  - Caught this mistake: [An undo also takes the cards that Ann moved back](../lab/guard/breaks/board-undo-takes-anns-moves-back.patch)
- Checked by: [undo names the held field and says how to change it](../examples/main-demo/test/holds.test.ts)
  - Caught this mistake: [The client reports a held field as a later edit](../lab/guard/breaks/undo-forgets-why-a-field-stayed.patch)
- Checked by: the script [lab/sim/main.ts](../lab/sim/main.ts)
  - Caught this mistake: [The client leaves a held field out of what an undo kept](../lab/guard/breaks/undo-leaves-out-a-kept-field.patch)
- Checked by: [one click puts a run back, as in the specification](../packages/core/test/runs.test.ts)
  - Caught this mistake: [An undo also takes back what somebody else wrote after the run](../lab/guard/breaks/undo-takes-later-work-back.patch)
- Checked by: [an undo of a field that another undo took away has no line](../packages/core/test/runs.test.ts)
  - Caught this mistake: [An undo stores an empty line when an earlier undo removed the field](../lab/guard/breaks/undo-writes-an-empty-line.patch)

#### An undo sees all that its run changed until then, and never overtakes an earlier change of the same person on that page

- Checked by: [nobody sends the undo of another version that a closed tab had sent](../packages/client/test/meaning.test.ts)
  - Caught this mistake: [The page sends an unmarked undo from a closed tab](../lab/guard/breaks/an-older-undo-goes-out.patch)
- Checked by: [an undo waits while nobody can see what a closed tab left](../packages/client/test/runs.test.ts)
  - Caught this mistake: [The page takes an undo while a frozen tab hides what closed tabs left](../lab/guard/breaks/an-undo-goes-out-unseen.patch)
- Checked by: [an undo takes back what the same group decided just before it](../packages/core/test/runs.test.ts)
  - Caught this mistake: [An undo misses what its run changed just before it, in the same group](../lab/guard/breaks/an-undo-misses-the-last-change.patch)
- Checked by: [an undo waits for a tab that closed since the last look](../packages/client/test/runs.test.ts)
  - Caught this mistake: [The page takes an undo without a last look for a tab that has just closed](../lab/guard/breaks/an-undo-overtakes-a-change.patch)

#### A second click on Undo or Stop makes no second edit

- Checked by: [a second click hears of the first undo: a run undone before 1,000 others ended](../packages/core/test/format-6.test.ts)
  - Caught this mistake: [After 1,000 more closings, a second undo of an undone run gets an entry of its own](../lab/guard/breaks/a-late-second-undo-is-saved.patch)
- Checked by: [a second click on undo or stop adds nothing](../packages/client/test/runs.test.ts)
  - Caught this mistake: [The page does not see that the same undo or stop already waits](../lab/guard/breaks/a-second-click-is-an-edit.patch)

#### A saved change names who made it: the person, or the agent with its run and its person

- Checked by: [two people at one computer \> a tab with the work of somebody else sends nothing of it, and starts a new record](../packages/client/test/page.test.ts)
  - Caught this mistake: [A tab sends the unsent work of whoever used it before](../lab/guard/breaks/a-tab-sends-the-work-of-somebody-else.patch)
- Checked by: [Promise on SQLite: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo.test.ts)
  - Caught this mistake: [The room leaves the run and the person of the planner out of an entry](../lab/guard/breaks/an-entry-loses-its-run.patch)

#### A pass never gives an agent more permissions than its person

- Checked by: [an agent never has more than its person](../packages/access/test/pass.test.ts)
  - Caught this mistake: [A pass for an agent has every permission that it asks for](../lab/guard/breaks/an-agent-gets-what-it-asks-for.patch)

### What you see is true

Everybody gets the same changes in the same order, and what your page only guesses never counts as saved.

#### Everyone sees the same canvas

- Checked by: [a gap or a message that makes no sense starts again from the first entry](../packages/client/test/client.test.ts)
  - Caught this mistake: [The client drops entries that do not follow its own, and goes on](../lab/guard/breaks/a-client-skips-an-entry.patch)
- Checked by: [the last picture includes a write kept after close: true](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The last picture of a closed drawing leaves out the stroke the device kept](../lab/guard/breaks/a-closed-drawing-misses-its-last-stroke.patch)
- Checked by: [a peer's order keys take precedence, then the ids in byte order](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A drawing orders tied strokes by UTF-16 code units instead of UTF-8 bytes](../lab/guard/breaks/a-drawing-sorts-by-code-unit.patch)
  - Caught this mistake: [A drawing ignores the order of strokes in the saved canvas](../lab/guard/breaks/a-drawing-sorts-by-id-alone.patch)
- Checked by: the script [model/src/guard.ts](../model/src/guard.ts)
  - Caught this mistake: [A stored group is sent as if it came after its own last entry](../lab/guard/breaks/a-group-is-sent-after-its-own-head.patch)
  - Caught this mistake: [An answer after a number that the core never gave is not whole](../lab/guard/breaks/a-number-from-the-future-gets-a-part.patch)
  - Caught this mistake: [An entry says nothing was there when a set replaced \`false\`](../lab/guard/breaks/a-replaced-false-is-stored-as-nothing.patch)
  - Caught this mistake: [An answer about changes lists an object that a preview deleted](../lab/guard/breaks/an-answer-lists-an-object-that-is-gone.patch)
- Checked by: [a group keeps its stacking order when the room sorts the marks by id](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A group of copies loses its stacking order when the drawing has reached the last order key](../lab/guard/breaks/a-group-reverses-at-the-last-key.patch)
- Checked by: [a drawing loaded while the page opens keeps the first offline stroke on the device](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page that finishes loading before it opens leaves its first offline stroke in memory](../lab/guard/breaks/a-loaded-drawing-forgets-it-can-save.patch)
- Checked by: [a new stroke during the first load waits for the person, also after a disconnect](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A stroke drawn after the welcome goes out before the page has the drawing it belongs on](../lab/guard/breaks/a-new-stroke-leaves-before-loading.patch)
- Checked by: the script [lab/sim/main.ts](../lab/sim/main.ts)
  - Caught this mistake: [A page that only looks never asks whether the server is still there](../lab/guard/breaks/a-page-never-asks-a-quiet-server.patch)
  - Caught this mistake: [A server never hears that another one has its canvas](../lab/guard/breaks/a-server-never-hears-that-its-claim-is-lost.patch)
- Checked by: [two canvases in one store never touch each other](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [The log of every canvas is read](../lab/guard/breaks/a-read-mixes-two-canvases.patch)
- Checked by: [a large copy comes in pages, whole and in order](../packages/core/test/copies.test.ts)
  - Caught this mistake: [A reading goes on in another copy](../lab/guard/breaks/a-reading-changes-its-copy.patch)
- Checked by: [the last possible order key needs an id tie only while it is in use](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The order key of a refused stroke still decides where new strokes go](../lab/guard/breaks/a-refused-stroke-keeps-its-place.patch)
- Checked by: [strokes made before an answer keep their stacking order on a fresh page too](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A new stroke ignores an earlier one still waiting for the device](../lab/guard/breaks/a-stroke-forgets-its-waiting-neighbor.patch)
- Checked by: [a trail waits off screen until the last mark with its writer and tag is gone](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [An unfinished trail reappears while a second stroke still covers it](../lab/guard/breaks/a-trail-returns-too-soon.patch)
- Checked by: [a canvas edit puts each stroke above the last, agent: true](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A stroke from an agent goes behind the strokes it has seen](../lab/guard/breaks/an-agent-draws-behind-the-page.patch)
- Checked by: [a stroke set aside before loading takes its place when first sent](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A stroke from before the first welcome goes behind the strokes that arrived with it](../lab/guard/breaks/an-early-stroke-ignores-the-drawing.patch)
- Checked by: [an early stroke stays on the list until the first drawing has loaded](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The first welcome lets an early stroke go out before the drawing arrives](../lab/guard/breaks/an-early-stroke-leaves-before-loading.patch)
- Checked by: [an early stroke takes its place in the restored drawing after it loads](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page that loaded an earlier drawing trusts its order after a restore](../lab/guard/breaks/an-early-stroke-trusts-the-previous-drawing.patch)
- Checked by: [a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts)
  - Caught this mistake: [A new card stays on the page where it was made and never goes to the room](../lab/guard/breaks/board-a-card-written-only-on-the-page.patch)
- Checked by: [a move in one tab appears in the other](../lab/test/browser.test.ts)
  - Caught this mistake: [New entries go only to the tab that wrote them](../lab/guard/breaks/entries-reach-only-the-writer.patch)
- Checked by: [two tabs of the copied starter see a week change, the planner and undo](../tools/pack/test/starter.test.ts)
  - Caught this mistake: [The other tab gets no update when a week is saved](../lab/guard/breaks/the-other-tab-gets-no-update.patch)

#### What a screen shows before the answer never becomes a saved fact

- Checked by: the script [model/src/guard.ts](../model/src/guard.ts)
  - Caught this mistake: [The shown copy keeps a group that was dropped with \`forget\`](../lab/guard/breaks/a-forgotten-group-stays-on-the-screen.patch)

#### A server whose claim ran out sends no more changes

- Checked by: [a room that hears its log after the stop welcomes nobody, and leaves the canvas to the next server](../packages/room/test/room.test.ts)
  - Caught this mistake: [A room that opens after the server closed welcomes its clients](../lab/guard/breaks/a-closed-server-welcomes-a-client.patch)
- Checked by: [an object that is not the object any more shows nothing and ends its room](../packages/cloudflare/test/claims.test.ts)
  - Caught this mistake: [A Durable Object that another one has replaced goes on showing its canvas](../lab/guard/breaks/a-replaced-object-goes-on-showing.patch)
- Checked by: [a quiet room sends nothing about its canvas, and then everything in order](../packages/room/test/quiet.test.ts)
  - Caught this mistake: [A server that stood still shows changes before it knows that the canvas is still its own](../lab/guard/breaks/a-server-without-a-claim-speaks.patch)
- Checked by: [an owner with another fence reads and finds nothing, and the history counts first](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [An owner reads and finds edits after a newer claim](../lab/guard/breaks/an-old-owner-reads-on.patch)

#### A canvas says when it has loaded, also to an app that never waits for it, and counts what it leaves out

- Checked by: [has loaded only when everything that was saved is there](../packages/client/test/canvas.test.ts)
  - Caught this mistake: [A canvas says that it has loaded while entries are missing](../lab/guard/breaks/a-canvas-has-loaded-too-early.patch)

#### A page that is too old for its server says so and stops trying

- Checked by: [a page that is too old tries no more, and its edits go out after it loads again](../packages/client/test/versions.test.ts)
  - Caught this mistake: [A page that is too old for its server tries again for ever](../lab/guard/breaks/an-old-page-tries-again-for-ever.patch)

#### When your changes wait, the page says why

- Checked by: [a full server and a blocked device: the page never says that the device keeps what it does not have](../packages/client/test/edits.test.ts)
  - Caught this mistake: [A page says that the browser is full while another tab holds it up](../lab/guard/breaks/a-blocked-device-is-called-full.patch)
- Checked by: [a canvas at its limit takes no edit before the next checked snapshot, and the edit that waits starts it](../packages/room/test/length.test.ts)
  - Caught this mistake: [A canvas that waits for a snapshot does not tell the page why its changes wait](../lab/guard/breaks/a-canvas-that-needs-a-snapshot-gives-no-reason.patch)
- Checked by: [says to somebody who only looks that the canvas can only be read and that newer changes are missing](../packages/client/test/canvas.test.ts)
  - Caught this mistake: [A page does not say that its canvas can only be read](../lab/guard/breaks/a-canvas-to-read-gives-no-reason.patch)
- Checked by: [a page that waits for nothing says why it takes no edit on a full device](../packages/client/test/edits.test.ts)
  - Caught this mistake: [A page whose device takes nothing more does not say so](../lab/guard/breaks/a-full-device-gives-no-reason.patch)
- Checked by: [a room without space says so at once and every 5 seconds, only to who waits, and saves once there is space](../packages/room/test/quiet.test.ts)
  - Caught this mistake: [A server without space does not tell the page why its changes wait](../lab/guard/breaks/a-full-server-gives-no-reason.patch)

#### A pointer finds the place that is painted under it, also right after the drawing is resized

- Checked by: [the first pointer follows a second resize inside the app's zoom callback](../packages/client/test/viewport.test.ts)
  - Caught this mistake: [A pointer misses the resize that the app made while hearing the zoom](../lab/guard/breaks/a-pointer-misses-a-second-resize.patch)
- Checked by: [on a phone with the drawing of the page, a pointer right after a resize finds the place that is painted under it](../packages/client/test/viewport.test.ts)
  - Caught this mistake: [A pointer right after a resize is placed with the old scale](../lab/guard/breaks/a-pointer-reads-an-old-size.patch)

#### Moving a corner of a box or ellipse keeps the opposite corner in place

- Checked by: [a corner in a shadow root resizes the box without moving it](../packages/client/test/resize.test.ts)
  - Caught this mistake: [Looking for handles in the outer page misses a corner inside a shadow root](../lab/guard/breaks/a-corner-disappears-in-a-shadow-root.patch)
- Checked by: [a held Alt+Left stays with the drawing after another person erases the shape](../packages/client/test/resize.test.ts)
  - Caught this mistake: [When the selection disappears, the browser gets Alt+Left in the middle of a resize](../lab/guard/breaks/a-held-resize-goes-back.patch)
- Checked by: [a resize sends no drag and saves no part of another person's move](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A person resizing one corner shows the others a move of the whole shape](../lab/guard/breaks/a-resize-moves-the-whole-shape.patch)
- Checked by: [the opposite corner of an ellipse stays exactly, also between two stored steps](../packages/client/test/resize.test.ts)
  - Caught this mistake: [Rounding the new middle of an ellipse moves its opposite corner](../lab/guard/breaks/a-resized-ellipse-drifts.patch)
- Checked by: [the resize shortcut in the canvas description widens a rectangle for both people](../lab/test/keyboard-resize.test.ts)
  - Caught this mistake: [The arrow key in the help moves a rectangle while Alt is down](../lab/guard/breaks/alt-moves-a-rectangle-instead-of-resizing.patch)
- Checked by: [the right edge of an ellipse stays put when the left edge lands between tenths](../packages/client/test/resize.test.ts)
  - Caught this mistake: [Rounding the left side and the width separately moves the opposite side of an ellipse](../lab/guard/breaks/an-ellipse-rounds-its-width-twice.patch)

#### A click on a stroke, a card or a corner changes nothing when the hand slips, and a drag starts without a jump

- Checked by: [at zoom 1 a hand that slips in a click moves nothing, and a small slow drag starts without a jump](../packages/client/test/drags.test.ts)
  - Caught this mistake: [A stroke jumps to the pointer when a drag starts](../lab/guard/breaks/a-drag-starts-with-a-jump.patch)
  - Caught this mistake: [A hand that slips one pixel in a click moves the stroke and saves it](../lab/guard/breaks/a-slip-in-a-click-moves-a-stroke.patch)
- Checked by: [at zoom 0.5 a hand that slips in a click moves nothing, and a small slow drag starts without a jump](../packages/client/test/drags.test.ts)
  - Caught this mistake: [The room for a slip is measured in the drawing, so a click moves the stroke when zoomed out](../lab/guard/breaks/a-slip-counts-more-when-zoomed-out.patch)
- Checked by: [a hand that slips in a click on a card moves nothing at any zoom, and a small drag starts without a jump](../packages/react/test/editor-canvas.test.ts)
  - Caught this mistake: [A hand that slips in a click on a card moves the card and saves it](../lab/guard/breaks/a-slip-in-a-click-moves-a-card.patch)
- Checked by: [a hand that slips in a click on a corner resizes nothing at any zoom](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A hand that slips in a click on a corner resizes the shape](../lab/guard/breaks/a-slip-in-a-click-resizes-a-shape.patch)

#### The pen keeps the bends between the ends of a stroke

- Checked by: [the pen keeps the middle bend even when both endpoints match](../lab/guard/test/website.test.ts)
  - Caught this mistake: [The pen drops the middle bend of the line](../lab/guard/breaks/website-pen.patch)

#### Beside any drawing, a tap on a control counts after a quick stroke begun with the menus closed

- Checked by: [a tap on a drawing in a shadow root closes an open popover, inside or outside of it](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A tap on the drawing leaves a popover open that shares its shadow root](../lab/guard/breaks/a-popover-in-a-shadow-root-stays-open.patch)
- Checked by: [a tap on the drawing closes an open popover](../lab/test/after-stroke.test.ts)
  - Caught this mistake: [A tap on the drawing leaves the open popover on the screen](../lab/guard/breaks/a-tap-on-the-drawing-leaves-a-popover-open.patch)
- Checked by: [a browser without popovers also keeps the tap after a stroke](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A browser that does not know popovers loses the tap after a quick stroke](../lab/guard/breaks/an-older-browser-loses-the-next-tap.patch)
- Checked by: [in the React editor a tap on a control after a quick stroke counts once](../lab/test/after-stroke.test.ts)
  - Caught this mistake: [Only our website keeps the tap on a button after a quick stroke, and an app with the editor loses it](../lab/guard/breaks/only-our-website-keeps-the-next-tap.patch)
- Checked by: [in the example a tap on a control after a quick stroke counts once](../lab/test/after-stroke.test.ts)
  - Caught this mistake: [Only the homepage keeps the tap on a button after a quick stroke](../lab/guard/breaks/only-the-homepage-keeps-the-next-tap.patch)
- Checked by: [taps, a key, the mouse, a pinch and short strokes work as usual](../lab/test/after-stroke.test.ts)
  - Caught this mistake: [The page cancels touches on its controls too, so taps do nothing](../lab/guard/breaks/the-drawing-cancels-taps-on-controls.patch)
- Checked by: [a tap on a control right after a quick stroke counts once](../lab/test/after-stroke.test.ts)
  - Caught this mistake: [After a quick stroke, the next tap on a control does nothing](../lab/guard/breaks/the-tap-after-a-stroke-is-lost.patch)

#### Holding a selection shortcut changes the selection only once

- Checked by: [a held selection shortcut toggles the focused stroke once per press](../packages/client/test/editor.test.ts)
  - Caught this mistake: [Holding Shift and Enter changes the selection on every repeat](../lab/guard/breaks/a-held-key-flips-the-selection.patch)

#### Copies keep the order and position of the selection, shifted together

- Checked by: [copies keep the stacking order even when selected from the top down](../packages/client/test/editor.test.ts)
  - Caught this mistake: [The last stroke selected always comes to the front of the copy](../lab/guard/breaks/a-copy-changes-stacking-order.patch)
- Checked by: [Ctrl+D copies a held move from where the person sees it, after the move is saved](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A copy starts from the position before a held arrow key moved the selection](../lab/guard/breaks/a-copy-loses-a-held-move.patch)
- Checked by: [a copy during a held resize keeps the shape on the screen](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A copy keeps the old shape when the person is still holding an arrow key to resize it](../lab/guard/breaks/a-copy-loses-a-held-resize.patch)

#### A press picks the ink under it first, then the top stroke within twelve pixels at any zoom

- Checked by: [a press after the drawing gets narrower picks only the stroke under the new view](../packages/client/test/viewport.test.ts)
  - Caught this mistake: [A press in empty space after a resize selects the stroke that used to be there](../lab/guard/breaks/a-press-follows-a-stale-target.patch)
- Checked by: [a press beside a held move finds the box at its visible position](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A press beside a stroke that a held arrow moved looks in its old place](../lab/guard/breaks/a-press-misses-a-held-move.patch)
- Checked by: [a press beside a held resize finds the box at its visible width](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A press beside a box that a held arrow widened still checks the old width](../lab/guard/breaks/a-press-misses-a-held-resize.patch)
- Checked by: [a press beside a peer's drag finds the stroke only where it appears](../packages/client/test/drags.test.ts)
  - Caught this mistake: [A press beside a stroke that someone else is dragging finds it in its old place](../lab/guard/breaks/a-press-misses-a-peer-drag.patch)
- Checked by: [in a shadow root, ink under the pointer wins over the wide path of a higher stroke](../packages/client/test/editor.test.ts)
  - Caught this mistake: [Looking for the painted stroke in the outer page lets a higher stroke take the press](../lab/guard/breaks/a-press-misses-ink-in-a-shadow-root.patch)
- Checked by: [when the browser misses the wide path, a press finds visible ink then the top stroke in reach](../packages/client/test/editor.test.ts)
  - Caught this mistake: [The editor misses a nearby stroke when the browser skips the wide path](../lab/guard/breaks/a-press-misses-nearby-ink.patch)
  - Caught this mistake: [A press still looks for the stroke in the box of its old path](../lab/guard/breaks/a-press-uses-an-old-path.patch)

#### When a page comes back, a cursor that kept moving stays connected

- Checked by: [a returning page leaves active cursor streams alone in a full profile](../lab/test/seats.test.ts)
  - Caught this mistake: [A cursor that spoke after a page came back is still taken for a lost connection](../lab/guard/breaks/a-moving-cursor-still-looks-lost.patch)

#### A returning cursor replaces its own connection and leaves the other tabs alone

- Checked by: [a returning page waits for its welcome before opening a cursor socket](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page keeps a cursor connection while it has no connection to the drawing](../lab/guard/breaks/a-cursor-goes-before-its-page.patch)
- Checked by: [a cursor reconnects with the same name until the page is reloaded](../lab/test/seats.test.ts)
  - Caught this mistake: [The page no longer gives its cursor a name that survives a disconnect](../lab/guard/breaks/a-cursor-has-no-name.patch)
- Checked by: [a cursor that reconnects on its own leaves no other copy in a quiet room](../lab/test/door.test.ts)
  - Caught this mistake: [The old cursor stays open on reconnect when the room still has space](../lab/guard/breaks/a-cursor-leaves-a-second-copy.patch)
- Checked by: [a cursor can replace only its own stream when every other tab is quiet](../lab/test/door.test.ts)
  - Caught this mistake: [An older page that dials again can close a quiet cursor with a name](../lab/guard/breaks/a-cursor-replaces-a-named-neighbor.patch)
- Checked by: [a new named cursor cannot evict a quiet older page through its fallback](../lab/test/door.test.ts)
  - Caught this mistake: [A new cursor takes the connection of a quiet older page that never sent a name](../lab/guard/breaks/a-cursor-takes-an-older-tab.patch)
- Checked by: [at the stream limit, a returning cursor replaces its own socket in its own profile](../lab/test/seats.test.ts)
  - Caught this mistake: [A cursor with the same name in another profile takes over this one](../lab/guard/breaks/a-cursor-takes-another-profile.patch)
- Checked by: [a malformed name cannot take a cursor stream](../lab/test/seats.test.ts)
  - Caught this mistake: [A blank or repeated cursor name gets in](../lab/guard/breaks/a-cursor-uses-an-empty-name.patch)
- Checked by: [a page waiting outside a full room gives up its cursor until it gets back in](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page outside a full room keeps a cursor that a page inside needs](../lab/guard/breaks/a-waiting-page-takes-a-cursor.patch)

#### After a short stall, a page sees the newest cursors and clears those of people who left

- Checked by: [a clock that steps back as people leave keeps no place from the next people](../lab/test/cursor-replacement.test.ts)
  - Caught this mistake: [A clock that steps back during a departure can leave a cursor in somebody else's place](../lab/guard/breaks/a-clock-step-keeps-a-cursor.patch)
- Checked by: [everybody else is replaced while a viewer is blocked: 15 clears and 15 new cursors arrive](../lab/test/cursor-replacement.test.ts)
  - Caught this mistake: [After the clear, the place still counts for the tab that left](../lab/guard/breaks/a-cursor-forgets-its-borrowed-place.patch)
  - Caught this mistake: [New cursors have to move again when all places hold a clear](../lab/guard/breaks/a-new-cursor-has-to-move-again.patch)
  - Caught this mistake: [A new cursor removes the clear of a tab that left](../lab/guard/breaks/a-new-cursor-removes-a-clear.patch)
- Checked by: [a cursor can take a place as soon as a clock that stepped back is right again](../lab/test/cursor-replacement.test.ts)
  - Caught this mistake: [The next cursor inherits the whole wait of a clock that stepped back](../lab/guard/breaks/a-new-cursor-inherits-a-long-wait.patch)
- Checked by: [a cursor that waits for a clear shows its newest move, and nothing after it clears or leaves](../lab/test/cursor-replacement.test.ts)
  - Caught this mistake: [A waiting cursor that leaves replaces the clear before it](../lab/guard/breaks/a-waiting-cursor-replaces-a-clear.patch)
- Checked by: [a waiting cursor keeps its one place when another place becomes free](../lab/test/cursor-replacement.test.ts)
  - Caught this mistake: [A waiting cursor takes a second place as soon as one is free](../lab/guard/breaks/a-waiting-cursor-takes-a-second-place.patch)

### Only the right people get in

Nobody takes over the connection of another person. A canvas that asks for a pass opens only with a good one. Passes are not finished yet, so do not open a canvas to a network today.

#### Nobody takes the connection of another person

- Checked by: [a client id belongs to one author, in every run of an agent](../packages/journal/test/sqlite.test.ts)
  - Caught this mistake: [The server takes a client id from everybody who says it](../lab/guard/breaks/a-client-id-counts-for-everybody.patch)

#### When the host requires approval, even a trusted agent cannot edit directly

- Checked by: [a trusted agent without a pass respects requireAgentApproval=true](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A trusted agent keeps edit permission when approval is required](../lab/guard/breaks/a-trusted-agent-skips-approval.patch)

#### A smaller pass stops new changes, and a saved edit still gets its first answer

- Checked by: [a smaller pass keeps the first answer and refuses only new edits](../packages/core/test/refusals.test.ts)
  - Caught this mistake: [The core checks permission before looking up a saved edit](../lab/guard/breaks/a-smaller-pass-hides-a-saved-edit.patch)
- Checked by: [a smaller pass applies to waiting edits and preserves a saved retry](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The room sends waiting edits without their current rights](../lab/guard/breaks/a-waiting-edit-keeps-its-rights.patch)
- Checked by: [core checks all grant sources before lookup, after the open group](../model/test/grants.test.ts)
  - Caught this mistake: [An unmarked grant reaches saved-answer lookup](../lab/guard/breaks/an-unmarked-pass-counts.patch)

#### When a pass is over, its page hears and saves nothing more, and loses no work

- Checked by: [a failed queued pong closes only its reader before the next rights note](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A reader whose send failed still builds a queued rights note](../lab/guard/breaks/a-closed-reader-builds-a-note.patch)
- Checked by: [without a timer, nothing goes to somebody whose pass is over](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A pass still counts after its end](../lab/guard/breaks/a-pass-never-ends.patch)

#### After a removal, the person receives and saves nothing

- Checked by: [S16: a snapshot keeps the latest end for each person and protects their agents](../packages/core/test/snapshots.test.ts)
  - Caught this mistake: [A pass one position behind a removal still counts for the agent](../lab/guard/breaks/a-pass-survives-the-next-removal.patch)
- Checked by: [S9: each queued removal has a full claim lifetime for its own save](../packages/room/test/end-access.test.ts)
  - Caught this mistake: [A removal spends its save deadline waiting for the previous removal](../lab/guard/breaks/a-queued-removal-loses-time.patch)
- Checked by: [S9: a removal waits for the sent edit and saves no waiting edit](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A removal closes the connection before sending the first saved answer](../lab/guard/breaks/a-removal-loses-a-saved-answer.patch)
- Checked by: [S9: a removal drains every artifact log before it reaches the canvas](../packages/room/test/door.test.ts)
  - Caught this mistake: [A removal reaches the canvas before the artifact save has an answer](../lab/guard/breaks/a-removal-passes-an-artifact.patch)
- Checked by: the script [lab/sim/main.ts](../lab/sim/main.ts)
  - Caught this mistake: [A removed page stays connected and goes on](../lab/guard/breaks/a-removed-page-stays-connected.patch)
  - Caught this mistake: [An edit that waited during a removal is saved after it](../lab/guard/breaks/a-waiting-edit-outlives-its-removal.patch)
- Checked by: [on Node, whoever is removed receives and saves nothing in any tab, also after a restart](../packages/server/test/removed.test.ts)
  - Caught this mistake: [A server that starts again forgets who was removed](../lab/guard/breaks/a-restart-forgets-who-was-removed.patch)
- Checked by: [S4: a suspended owner wakes after removal in another process](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A suspended owner sends an entry after another process removes the visitor](../lab/guard/breaks/a-suspended-owner-sends-after-removal.patch)
- Checked by: [a bystander follows a change of rights and removal live and from the first entry](../packages/client/test/runs.test.ts)
  - Caught this mistake: [A bystander sees every open run stop when one person leaves](../lab/guard/breaks/a-tab-stops-every-run.patch)
- Checked by: [S3: a removal on another server waits for the old owner to go quiet](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The fallback confirms removal one millisecond before the old owner must be quiet](../lab/guard/breaks/a-takeover-returns-too-soon.patch)
- Checked by: [S2: a failed visitor opening leaves the same call free to take over](../packages/room/test/end-access.test.ts)
  - Caught this mistake: [The fallback gives up when a visitor fails to open the room](../lab/guard/breaks/a-visitor-loses-the-takeover.patch)
- Checked by: [S3: after every start, a removal waits until an older object must be quiet, also one that is stored already](../packages/cloudflare/test/removed.test.ts)
  - Caught this mistake: [An object confirms a removal while an older one can still show the canvas](../lab/guard/breaks/an-object-confirms-a-removal-too-soon.patch)
- Checked by: [S17: an interrupted call is cleared by its exact removal after repair](../packages/room/test/read-only.test.ts)
  - Caught this mistake: [A different removal clears a pending local shut-out](../lab/guard/breaks/another-removal-clears-the-shut-out.patch)

#### When an app hides an object, its content goes to nobody, and it can be shown again

- Checked by: [what is in a hidden object goes to no reader, and every other entry goes as it is](../packages/room/test/hidden.test.ts)
  - Caught this mistake: [The delete of a hidden object still says what was in it](../lab/guard/breaks/a-deleted-object-tells-what-is-hidden.patch)
  - Caught this mistake: [A hidden object goes to readers with its content](../lab/guard/breaks/a-hidden-object-goes-out-as-it-is.patch)
  - Caught this mistake: [A change of a hidden object still says what it replaced](../lab/guard/breaks/a-hidden-object-tells-what-it-replaced.patch)
  - Caught this mistake: [An undo still says what it puts back into a hidden object](../lab/guard/breaks/an-undo-tells-what-is-hidden.patch)
- Checked by: [a hidden object goes to nobody with its content, also after a restart, until it is shown again](../packages/cloudflare/test/network.test.ts)
  - Caught this mistake: [A room that is open does not hear that an object is hidden](../lab/guard/breaks/an-open-room-goes-on-showing-what-is-hidden.patch)
- Checked by: [an undo that brings a deleted hidden object back sends it blank](../packages/room/test/hidden.test.ts)
  - Caught this mistake: [An undo of a delete sends what is in the hidden object](../lab/guard/breaks/an-undo-brings-back-what-is-hidden.patch)

#### What was in an erased object is in no entry and no snapshot any more, and the rest of the canvas stays as it was

- Checked by: [nothing is erased: still on the canvas](../packages/cloudflare/test/erase.test.ts)
  - Caught this mistake: [An object that is still on the canvas is erased](../lab/guard/breaks/an-object-in-use-is-erased.patch)
- Checked by: [nothing is erased: the log starts at 2](../packages/cloudflare/test/erase.test.ts)
  - Caught this mistake: [Erasing deletes the snapshot that the canvas needs to open](../lab/guard/breaks/erasing-deletes-the-only-start.patch)
- Checked by: [erasing leaves the same canvas, without the content in the log or in a late snapshot](../packages/cloudflare/test/erase.test.ts)
  - Caught this mistake: [Erasing stops after the first hundred entries](../lab/guard/breaks/erasing-forgets-the-later-entries.patch)
  - Caught this mistake: [Erasing leaves the old snapshots with the content](../lab/guard/breaks/erasing-forgets-the-snapshots.patch)
  - Caught this mistake: [Erasing looks once, so what the room saves in between stays](../lab/guard/breaks/erasing-misses-a-late-write.patch)
- Checked by: [nothing is erased: too many bytes](../packages/cloudflare/test/erase.test.ts)
  - Caught this mistake: [Erasing leaves a log with too many bytes to open without the snapshot](../lab/guard/breaks/erasing-leaves-too-many-bytes-to-open.patch)
- Checked by: [nothing is erased: too many entries](../packages/cloudflare/test/erase.test.ts)
  - Caught this mistake: [Erasing leaves a log with too many entries to open without the snapshot](../lab/guard/breaks/erasing-leaves-too-many-entries-to-open.patch)

#### Nobody makes the server open or load a canvas without a good pass. A stranger costs it one check of a signature

- Checked by: [a stranger with a wrong signature costs no claim, no load and no question](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The canvas opens before the pass of the page is read](../lab/guard/breaks/a-stranger-opens-a-canvas.patch)
- Checked by: [an object that checks passes lets nobody in whom the Worker names](../packages/cloudflare/test/removed.test.ts)
  - Caught this mistake: [An object that checks passes still believes a Worker that names a person](../lab/guard/breaks/an-object-believes-a-named-person.patch)
- Checked by: [on Cloudflare, whoever is removed receives and saves nothing in any tab, also after a restart](../packages/cloudflare/test/removed.test.ts)
  - Caught this mistake: [An object lets a page in without looking at its pass](../lab/guard/breaks/an-object-looks-at-no-pass.patch)

#### No agent works on a canvas that a network reaches, until a stopped agent can no longer start again with an old pass

- Checked by: [a server that checks passes does not start with agents](../packages/cloudflare/test/network.test.ts)
  - Caught this mistake: [A Cloudflare server that checks passes on a network starts with agents](../lab/guard/breaks/a-network-server-starts-with-agents.patch)
- Checked by: [on a network, nobody starts a run, and the host cannot vouch for anybody](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The room hands a start of a run from a network to the core](../lab/guard/breaks/a-person-starts-a-run-on-a-network.patch)
- Checked by: [on a network, a person with a pass edits, and neither an agent, a wrong pass nor a run comes in](../packages/cloudflare/test/network.test.ts)
  - Caught this mistake: [A page that starts a run on a network loses its connection instead of hearing a refusal](../lab/guard/breaks/a-start-of-a-run-costs-the-connection.patch)
- Checked by: [on a network, a good pass of an agent opens nothing, and the same person comes in](../packages/room/test/gate.test.ts)
  - Caught this mistake: [A good pass of an agent opens a canvas on a network](../lab/guard/breaks/an-agent-pass-counts-on-a-network.patch)

#### The local server has no login, so it answers only this computer and its own page

- Checked by: [the socket takes only a page of this server](../packages/server/test/server.test.ts)
  - Caught this mistake: [Any website in the same browser opens the canvas and edits it](../lab/guard/breaks/another-page-opens-the-socket.patch)
- Checked by: [another site cannot open the canvas](../lab/test/server.test.ts)
  - Caught this mistake: [A page of another site can open the canvas](../lab/guard/breaks/any-site-may-connect.patch)

#### A damaged or oversized message is refused

- Checked by: [TypeScript reads or refuses an edit without its last byte](../tools/schema/test/refused.test.ts)
  - Caught this mistake: [A length that goes past the end of the message is read as far as it goes](../lab/guard/breaks/a-cut-message-is-read.patch)
- Checked by: [a message that is too large closes the connection](../packages/client/test/client.test.ts)
  - Caught this mistake: [A message is read, however large it is](../lab/guard/breaks/a-message-of-any-size-is-read.patch)

### One person cannot slow down the others

What one person sends, or does not receive, has a limit. So the others can go on. The shared drawing editor shows a drag until its drop or cancellation (W9 in the rules).

#### Many edits of one person do not hold up the edits of the others

- Checked by: [while many edits that are refused wait on one canvas, another canvas of the server goes on](../packages/room/test/between-groups.test.ts)
  - Caught this mistake: [The room decides one group after another and lets nobody in between](../lab/guard/breaks/a-group-lets-nobody-in.patch)
- Checked by: [one edit does not wait for 1,000 others that are saved](../packages/room/test/turns.test.ts)
  - Caught this mistake: [The room reads everything that one connection sent before it reads the next one](../lab/guard/breaks/one-connection-takes-every-turn.patch)

#### One author saves only as much as everybody else can follow, and loses nothing

- Checked by: [two tabs of one person get the rate of one, and nobody else waits](../packages/room/test/debts.test.ts)
  - Caught this mistake: [The room counts what each connection saves, and not what its author saves](../lab/guard/breaks/each-connection-has-its-own-rate.patch)

#### A reader that does not confirm what it got costs the server one window and no more. Saved goes ahead of what waits, everybody else goes on, and a silent page is gone after 10 seconds

- Checked by: [a reader that reads nothing gets one window and no more, and the others go on](../packages/room/test/window.test.ts)
  - Caught this mistake: [The room sends a reader all entries, also when it confirms nothing](../lab/guard/breaks/a-silent-reader-gets-everything.patch)

#### A message for many readers is encoded once. A drag goes out at once, then only its newest place in each round, and never after its drop. Who saw it also hears its end. One client cannot fill a round

- Checked by: [an older reader waits for the first drop to be refused while the new group is cancelled](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [Cancelling a group makes the room forget to end a single drag when its drop is refused](../lab/guard/breaks/a-cancelled-group-forgets-an-earlier-drop.patch)
- Checked by: [a full socket skips places but always sends the end of the drag](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page keeps sending new drag places after a whole round has backed up](../lab/guard/breaks/a-client-fills-the-socket-with-drags.patch)
- Checked by: [a drop replaces the preview and the underlying ink together](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page shows the displacement again on top of the saved move](../lab/guard/breaks/a-client-keeps-a-drag-after-its-drop.patch)
- Checked by: [two drags by the same person stay separate and a missed round clears them all](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page keeps old drag positions when it misses a round](../lab/guard/breaks/a-client-keeps-drags-after-missing-a-round.patch)
- Checked by: [a drag shows its first place at once and the newest one each round without saving](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page sends more drag places before a round has passed](../lab/guard/breaks/a-client-sends-every-drag-place.patch)
- Checked by: [committing a live drag before rollback ends it only after the group save returns](../packages/client/test/drags.test.ts)
  - Caught this mistake: [Committing a drag before rollback tells the room it was cancelled](../lab/guard/breaks/a-committed-drag-ends-before-saving.patch)
- Checked by: [each group place changes the whole snapshot once and leaves earlier snapshots alone](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [The next place of a group moves the marks in the earlier snapshot too](../lab/guard/breaks/a-drag-changes-an-earlier-snapshot.patch)
- Checked by: [a drag never comes after the entry of its drop](../packages/room/test/readers.test.ts)
  - Caught this mistake: [A drag that waits for its round goes out after the entry of its drop](../lab/guard/breaks/a-drag-comes-after-its-drop.patch)
- Checked by: [a drag loses its last stroke before the drop](../packages/client/test/drags.test.ts)
  - Caught this mistake: [A drag still moves a stroke after the last one was erased](../lab/guard/breaks/a-drag-moves-a-vanished-stroke.patch)
- Checked by: [a page leaves with a drop on the page, and an edit before the drag does not hold it](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A mark waits for an edit that went out before its drag began](../lab/guard/breaks/a-drag-waits-for-an-edit-before-it.patch)
- Checked by: [a drop that waits for a new mark is no cancellation](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page tells the room that a drop was cancelled while its edit waits for a new mark](../lab/guard/breaks/a-drop-behind-a-new-mark-looks-like-a-cancellation.patch)
- Checked by: [a cancelled group does not wait for a drop of another group with the same next edit](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A cancelled group waits for a drop of a different group with the same next edit](../lab/guard/breaks/a-drop-holds-back-another-group.patch)
- Checked by: [a failed device write ends the drag without announcing a drop that cannot arrive](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page tells the room to wait for a drop that its device did not keep](../lab/guard/breaks/a-failed-save-promises-a-drop.patch)
- Checked by: [a group that does not fit into 3,200 places changes nothing, and one that just fits shows whole](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page with almost no places left shows a part of a group, so it comes apart](../lab/guard/breaks/a-full-page-shows-a-part-of-a-group.patch)
- Checked by: [a full selection moves and ends in one message each also in a full room of 512](../packages/client/test/whole-drag.test.ts)
  - Caught this mistake: [A full room has too few bytes for each reader, so nobody sees a whole selection move](../lab/guard/breaks/a-full-room-shows-no-selection.patch)
- Checked by: [an older reader waits for the first drop to be saved while the new group is cancelled](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A group that has a mark from an earlier drop falls apart when the person cancels the drag](../lab/guard/breaks/a-group-cancelled-in-pieces.patch)
- Checked by: [an older reader waits for the first drop to be saved while the new group is held](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A group ends an older reader's single preview while its drop is still being saved](../lab/guard/breaks/a-group-cancels-an-unanswered-drop.patch)
- Checked by: [an older reader keeps a still mark when another drag joins a group](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A group ends the single drag of another person who is holding still](../lab/guard/breaks/a-group-clears-a-still-mark.patch)
- Checked by: [a group of singles ends only what an older reader saw, within each round](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [The room forgets to count the ends for older readers, so they hear too much in one round](../lab/guard/breaks/a-group-ends-every-single-for-free.patch)
- Checked by: [a late drop that is refused ends the group as one](../packages/client/test/whole-drag.test.ts)
  - Caught this mistake: [The room ends a refused group mark by mark, so it falls apart on its way back](../lab/guard/breaks/a-group-ends-mark-by-mark.patch)
- Checked by: [a group moves in one message, and also ends in one](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [The page lets go of a group, and the room ends only its first object](../lab/guard/breaks/a-group-ends-only-its-first-mark.patch)
- Checked by: [a page leaves with its second drop on the page, and the whole group waits for the first drop](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [Taking a mark into a new group makes its earlier drop count as an edit before the drag](../lab/guard/breaks/a-group-forgets-the-first-drop.patch)
- Checked by: [a group gives back its bytes once, also when it goes piece by piece](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [Each object of a group gives back the bytes of the whole message, so a client can keep more than its place](../lab/guard/breaks/a-group-gives-back-its-bytes-twice.patch)
  - Caught this mistake: [The bytes of a group are never free again, so later drags of that client are forgotten](../lab/guard/breaks/a-group-never-gives-back-its-bytes.patch)
- Checked by: [an older reader sees the single drag even when its turn comes first](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [An older page loses the drag of one person when another moves a group later in the same round](../lab/guard/breaks/a-group-hides-the-drag-of-another-person.patch)
- Checked by: [when a page leaves while its drop is stored, and the drop is saved, the group ends as one](../packages/client/test/whole-drag.test.ts)
  - Caught this mistake: [A page leaves while its drop is stored, and the group jumps back before anybody knows the answer](../lab/guard/breaks/a-group-jumps-back-when-its-page-leaves.patch)
- Checked by: [each next place of a group comes to others as one](../packages/client/test/whole-drag.test.ts)
  - Caught this mistake: [A page sends each mark of a group separately, so others see it come apart](../lab/guard/breaks/a-group-moves-mark-by-mark.patch)
- Checked by: [a group that goes past the limit of objects changes nothing, and fits when others end](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A group counts as one object, so a client can move more than the limit](../lab/guard/breaks/a-group-passes-the-limit-of-objects.patch)
- Checked by: [a later drop of an unseen drag that fails does not end an earlier drop that waits](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A second drop of an unseen drag replaces the first one before the device has it](../lab/guard/breaks/a-later-drop-replaces-a-waiting-one.patch)
- Checked by: [the end of a group is cut when more readers came and it fits into no round](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [The end of a group is not cut for a crowd, so it is larger than its round](../lab/guard/breaks/a-long-end-passes-the-round.patch)
- Checked by: [one mark taken again and cancelled before the sent drop is saved does not go back early](../packages/client/test/drag-room.test.ts)
  - Caught this mistake: [A second drag ends before the first drop has an answer, so the mark jumps back](../lab/guard/breaks/a-new-drag-forgets-the-drop.patch)
- Checked by: [a slow write does not queue old gestures for the room to play back, already visible: false](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page sends old drags when a slow device catches up](../lab/guard/breaks/a-page-replays-cancelled-drags.patch)
- Checked by: [a pass ends with a second drop waiting, and the mark waits for the first drop](../packages/room/test/gate.test.ts)
  - Caught this mistake: [When a pass ends, the answer to the waiting drop hides the one that is still being stored](../lab/guard/breaks/a-pass-ends-the-first-drop-too.patch)
- Checked by: [a second drag held still outlives the first drop that waited: a group](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A drop that waited ends a newer drag while the hand holds still](../lab/guard/breaks/a-queued-drop-ends-a-newer-drag.patch)
- Checked by: [a drop waiting behind 64 edits ends only the drag of the mark that it changes](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page lets go before the room knows a drop is waiting for a place](../lab/guard/breaks/a-queued-drop-looks-like-a-cancellation.patch)
- Checked by: [others still see the drag after a queued edit gets an answer: change before any drag, saved](../packages/client/test/queued-drag.test.ts)
  - Caught this mistake: [A change kept behind a new mark makes the observer forget the drag that came later](../lab/guard/breaks/a-queued-edit-ends-the-hand.patch)
- Checked by: [a pass ends with a second copy of the drop waiting, and the mark waits for the first copy](../packages/room/test/gate.test.ts)
  - Caught this mistake: [The pass of a second copy runs out and the room ends a drag while saving the first copy](../lab/guard/breaks/a-reconnect-ends-a-drop-too-soon.patch)
- Checked by: [when a page leaves while its drop is stored, and the drop is refused, the group ends as one](../packages/client/test/whole-drag.test.ts)
  - Caught this mistake: [A page that left and whose drop is refused keeps its group in the hand of everybody](../lab/guard/breaks/a-refused-group-stays-after-its-page-left.patch)
- Checked by: [a mark taken again before its drop is saved, and let go after that answer, leaves no drag behind](../packages/client/test/drag-room.test.ts)
  - Caught this mistake: [The answer to the first drop makes the room forget a newer drag of the same mark](../lab/guard/breaks/a-second-drag-is-lost-with-the-first-drop.patch)
- Checked by: [a second drop that never left the page does not take the mark back before the first is saved](../packages/client/test/drag-room.test.ts)
  - Caught this mistake: [A drop that never went out makes the room forget the one that it is still saving](../lab/guard/breaks/a-second-drop-hides-the-first.patch)
- Checked by: [an older reader clears a single drag when the mark joins a group](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [A mark joins a group, and an older reader still sees its earlier single drag](../lab/guard/breaks/a-single-stays-under-a-group.patch)
  - Caught this mistake: [A page that reads only one mark of a group can keep a second mark displaced after a cancellation](../lab/guard/breaks/an-older-page-sees-only-the-first-mark.patch)
- Checked by: [a drop holds back only the marks that moved on with it, and not the rest of their group](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [Marks that others saw in one group all wait for a drop, also those that the hand had left at an earlier place](../lab/guard/breaks/an-earlier-place-waits-for-a-later-drop.patch)
- Checked by: [an edit takes its objects out of a group that waits, also the first one](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [An object that an edit took out of a waiting group still moves with it after the entry](../lab/guard/breaks/an-edited-mark-moves-again-with-its-group.patch)
- Checked by: [while the drop is being stored, nobody hears that the drag is over](../packages/room/test/readers.test.ts)
  - Caught this mistake: [The end of a drag goes out while the edit of its drop is still being stored](../lab/guard/breaks/an-end-does-not-wait-for-the-drop.patch)
- Checked by: [an end names the edit after the newest place, so a group can end in two messages](../packages/room/test/drag-groups.test.ts)
  - Caught this mistake: [Objects with places from before and after an edit end together, and the end names the wrong edit](../lab/guard/breaks/an-end-names-an-older-edit.patch)
- Checked by: [a group drag keeps moving the strokes left after a peer erases one](../packages/client/test/drags.test.ts)
  - Caught this mistake: [A drag still names an erased stroke, so the other strokes stop moving for peers](../lab/guard/breaks/an-erased-stroke-stops-the-group.patch)
- Checked by: [an older room gets separate ends when several drops fail together](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page tells an older room to end several drags in a message it cannot read](../lab/guard/breaks/an-old-room-gets-a-group-end.patch)
- Checked by: [after reconnecting to an older room the page sends only single drags and the final edit](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page sends a group to a room that knows only its first mark](../lab/guard/breaks/an-old-room-gets-a-group.patch)
- Checked by: [a second drag that a full socket holds back does not end a drop that waits](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A second drag kept back by a full socket cancels a drop that still waits](../lab/guard/breaks/an-unsent-place-ends-a-drop.patch)
- Checked by: [drops that fail together end in messages of at most 100 marks](../packages/client/test/drag-preview.test.ts)
  - Caught this mistake: [A page puts more ends in one message than the schema can write](../lab/guard/breaks/too-many-drags-end-in-one-message.patch)

#### A canvas that was loaded takes the memory of its objects, and not of its long log

- Checked by: [a core that loaded 10,000 objects and 10,000 entries stays in its budget](../packages/room/test/opening.test.ts)
  - Caught this mistake: [A room loads its log in pieces of 4 MiB](../lab/guard/breaks/a-log-loads-in-large-pieces.patch)
- Checked by: [a page of 10,000 entries of one length stops before it holds them all](../packages/journal/test/object.test.ts)
  - Caught this mistake: [A page of the log takes every row from SQLite before it cuts the list](../lab/guard/breaks/a-log-page-collects-every-row.patch)
  - Caught this mistake: [A page of the log counts only the bytes of its entries](../lab/guard/breaks/a-log-page-counts-only-its-payload.patch)
- Checked by: [a page of the log is bounded by its rows as well as their bytes](../packages/journal/test/postgres.test.ts)
  - Caught this mistake: [A page of the log in Postgres counts only the bytes of its entries](../lab/guard/breaks/a-log-page-in-postgres-counts-only-its-payload.patch)

#### A page that left and a room that ended stay in no memory, except for the newest edits that trapped. The cache counts the cost of each older entry and drops late reads when the last reader leaves. A finished sleep or deferred run leaves no listener, and an answered device request leaves no timer. A stopped checker sends no late reads to its thread

- Checked by: [a page that arrives after the last reader leaves is forgotten](../packages/room/test/older.test.ts)
  - Caught this mistake: [An older page stays after its last reader leaves](../lab/guard/breaks/a-late-page-stays-in-memory.patch)
- Checked by: [an open room keeps nothing of a page that was welcomed](../packages/room/test/memory.test.ts)
  - Caught this mistake: [The room keeps the connection of every page that left](../lab/guard/breaks/a-page-that-left-stays-in-memory.patch)
- Checked by: [a late journal page never reaches a stopped thread](../packages/checker/test/check.test.ts)
  - Caught this mistake: [A late read reaches a checker after its thread closed](../lab/guard/breaks/a-stopped-check-keeps-reading.patch)
- Checked by: [once the end of a run is saved, the server keeps no listener for it](../packages/server/test/agents.test.ts)
  - Caught this mistake: [A run whose end waited for space keeps its listener on the server](../lab/guard/breaks/a-wait-that-ended-still-listens.patch)
- Checked by: [a request that answers leaves no timer and no listener behind](../packages/client/test/device.test.ts)
  - Caught this mistake: [A device request that answered keeps its timer](../lab/guard/breaks/a-wait-that-ended-still-times-out.patch)
- Checked by: [small pages of older entries stay up to the same number of bytes](../packages/room/test/older.test.ts)
  - Caught this mistake: [The cache counts an older entry as only its payload](../lab/guard/breaks/older-entries-cost-only-their-payload.patch)

#### The core that every page downloads stays below its limit

- Checked by: the script [lab/bench/main.ts](../lab/bench/main.ts)
  - Caught this mistake: [The core refuses an id that is a web address, and so brings all the tables of domain names](../lab/guard/breaks/an-id-is-read-as-a-web-address.patch)

### For those who build on it and run it

What an app can expect of our packages, and what an operator can.

<details>

<summary>9 promises</summary>

#### A page in React renders only what changed, shares one open canvas, and says why it has none

- Checked by: [a drag by a selected box moves the card with it live and as one saved edit](../packages/react/test/editor-canvas.test.ts)
  - Caught this mistake: [A drag by a selected box leaves the selected card behind](../lab/guard/breaks/a-box-drag-leaves-selected-cards-behind.patch)
- Checked by: [putting a stroke on the device and confirming it leave the visible marks alone](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [A page draws the same strokes again when the device has kept them](../lab/guard/breaks/a-drawing-replaces-unchanged-marks.patch)
- Checked by: [focus follows reordered strokes in a shadow root and respects a caller moving it](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A drawing takes focus back after the app moved it to a button](../lab/guard/breaks/a-drawing-takes-focus-back.patch)
- Checked by: [a box dropped together with a card keeps its frame around it and has no corners](../packages/react/test/editor-canvas.test.ts)
  - Caught this mistake: [A box dropped together with a card keeps corners that resize only the box](../lab/guard/breaks/a-dropped-box-keeps-its-corners.patch)
- Checked by: [selecting and moving many strokes lays the drawing out once and repaints none of them](../packages/client/test/drags.test.ts)
  - Caught this mistake: [A group drop writes the path of each stroke again, though only its position changed](../lab/guard/breaks/a-group-drop-repaints-each-stroke.patch)
  - Caught this mistake: [Selecting many strokes makes the browser lay out the drawing for each of them](../lab/guard/breaks/selecting-lays-out-each-stroke.patch)
- Checked by: [the live stroke has a layer without the saved marks, so a move does not raster them](../packages/client/test/editor.test.ts)
  - Caught this mistake: [Each move of the pen repaints every saved stroke](../lab/guard/breaks/a-live-stroke-repaints-saved-ink.patch)
- Checked by: [adding a stroke leaves the browser out of the search through the earlier strokes](../packages/client/test/editor.test.ts)
  - Caught this mistake: [A page reads the order of every earlier SVG group to add a stroke](../lab/guard/breaks/a-new-stroke-visits-every-group.patch)
- Checked by: [the browser paints the ink of a stroke and not the wider path that takes the pointer](../packages/client/test/editor.test.ts)
  - Caught this mistake: [The browser paints the wide path that takes the pointer again for every new stroke](../lab/guard/breaks/a-stroke-paints-its-hit-path.patch)
- Checked by: [a new stroke leaves the handles of a selected shape alone](../packages/client/test/resize.test.ts)
  - Caught this mistake: [A new stroke draws the handles of the same selected shape again](../lab/guard/breaks/a-stroke-redraws-an-unchanged-selection.patch)
- Checked by: [two parts of a page share one open canvas, and the last one closes it](../packages/react/test/react.test.ts)
  - Caught this mistake: [The first part that leaves closes the canvas of the others](../lab/guard/breaks/the-first-to-leave-closes-for-all.patch)

#### An app reads the same values and pixels of a node that it wrote

- Checked by: [initial strokes and another canvas of the same name keep their original order keys](../packages/client/test/drawing.test.ts)
  - Caught this mistake: [The name of a canvas changes how its objects stack](../lab/guard/breaks/a-drawing-takes-another-canvas-for-its-own.patch)
- Checked by: [one edit moves table and guest by 80 in canvas pixels (table first)](../packages/client/test/moving.test.ts)
  - Caught this mistake: [A move in a parent writes the canvas point instead of the point from its parent](../lab/guard/breaks/a-move-writes-a-canvas-point-as-relative.patch)
- Checked by: [a moved table gives new values to every guest inside it, and only those](../packages/client/test/moving.test.ts)
  - Caught this mistake: [A moved table refreshes only its direct children and forgets the levels below](../lab/guard/breaks/a-moved-table-refreshes-only-one-level.patch)
- Checked by: [a node that is written and read again \> stands where it was put, in steps of 1/64 pixel](../packages/core/test/define.test.ts)
  - Caught this mistake: [A place on the canvas loses its part of a pixel](../lab/guard/breaks/a-place-loses-its-part-of-a-pixel.patch)
- Checked by: [a group can choose canvas order keys, which count towards the encoded size](../packages/core/test/define.test.ts)
  - Caught this mistake: [A reusable order key changes the place of a stroke already written](../lab/guard/breaks/a-stroke-borrows-an-order-key.patch)

#### Every package works in an empty project, with only what it names

- Checked by: [every entry of a package loads when the project has no other package of ours](../tools/pack/test/packed.test.ts)
  - Caught this mistake: [The packed room does not name the packages that it needs](../lab/guard/breaks/a-package-hides-what-it-needs.patch)

#### A core of another version takes no input, and the error names both versions

- Checked by: [a core of another version gets no input, and the error says what to do](../packages/core/test/version.test.ts)
  - Caught this mistake: [The core answers a caller of another version](../lab/guard/breaks/a-core-of-another-version-answers.patch)

#### No release and no other package gets the messages between the core and its host

- Checked by: [the package of the core gives out no codec of its messages](../tools/pack/test/packed.test.ts)
  - Caught this mistake: [The package of the core exports everything of its generated file](../lab/guard/breaks/the-core-gives-out-its-codecs.patch)

#### A problem that the operator hears of names the canvas that has it

- Checked by: [a problem names its canvas, also when no room is open there](../packages/room/test/trouble.test.ts)
  - Caught this mistake: [A room that does not open names the canvas that opened first](../lab/guard/breaks/a-problem-names-another-canvas.patch)
- Checked by: [a room that does not open in time says why only if that took most of it: two failures take most of the time](../packages/room/test/opening.test.ts)
  - Caught this mistake: [A room that does not open in time hides the failure that took most of the time](../lab/guard/breaks/a-room-that-does-not-open-hides-why.patch)
- Checked by: [a room that does not open in time says why only if that took most of it: a failure comes at once](../packages/room/test/opening.test.ts)
  - Caught this mistake: [A room that does not open in time blames a failure that was over at once](../lab/guard/breaks/an-early-failure-is-blamed-for-a-silence.patch)

#### The website comparison flags a two second startup delay

- Checked by: [a two second startup delay exceeds the comparison allowance](../lab/guard/test/website.test.ts)
  - Caught this mistake: [The comparison accepts a two second delay](../lab/guard/breaks/website-startup.patch)

#### We ship nothing with a license that we cannot ship

- Checked by: [in a real workspace \> allows an exception for development and refuses it in something we ship](../tools/test/licenses.test.ts)
  - Caught this mistake: [An exception for development also covers something that we ship](../lab/guard/breaks/an-exception-covers-what-we-ship.patch)

#### Together the jobs plant each break once. Each job runs every control and reports every unreadable break

- Checked by: [a bad break stops every part from passing](../lab/guard/test/parts.test.ts)
  - Caught this mistake: [A job ignores an unreadable break](../lab/guard/breaks/a-job-ignores-an-unreadable-break.patch)
- Checked by: [the command checks the part before starting any jobs](../lab/guard/test/parts.test.ts)
  - Caught this mistake: [A job ignores which part of the breaks it should run](../lab/guard/breaks/a-job-ignores-its-part.patch)
- Checked by: [the guard refuses an impossible or empty part](../lab/guard/test/parts.test.ts)
  - Caught this mistake: [A job accepts a part with only controls](../lab/guard/breaks/a-job-runs-only-the-controls.patch)
- Checked by: [CI plants each break once and every control in each job](../lab/guard/test/parts.test.ts)
  - Caught this mistake: [A job skips its first break](../lab/guard/breaks/a-job-skips-its-first-break.patch)
  - Caught this mistake: [Only the first job runs the controls](../lab/guard/breaks/only-one-job-runs-the-controls.patch)

</details>

## The rules

[The rules](rules.md) say exactly how saving, reconnecting and undo have to work. A rule that is built has a test, and we have seen that test fail with the rule taken out. **Kept** means that the mistake is in the list above, so the machine makes it again. For the others we did it once, by hand. The table also says which rules are partly built, not built, or definitions without a separate test.

### [1. Journal](rules.md#1-journal)

| Rule | Its test |
| --- | --- |
| J1 | [a group with a refusal and a repeat](../packages/core/test/examples.test.ts) |
| J2 | [a lost answer is unknown: the same batch goes again and is saved once](../packages/room/test/room.test.ts) |
| J3 | [a claim that waits for a batch names the head after it](../packages/journal/test/postgres.test.ts) (kept) |
| J4 | [a log with a hole is never read as if it were whole](../packages/journal/test/sqlite.test.ts) (kept)<br>[a log without its beginning does not open as an empty canvas](../packages/room/test/opening.test.ts) (kept)<br>[two canvases in one store never touch each other](../packages/journal/test/sqlite.test.ts) (kept) |
| J5 | [an edit is never refused while the journal does not answer at all](../packages/room/test/room.test.ts) (kept) |
| J6 | [on macOS a journal starts only when a flush reaches the disk](../packages/journal/test/sqlite.test.ts) (kept)<br>[a database that may lose a confirmed batch, or reads old rows, is refused](../packages/journal/test/postgres.test.ts) (kept) |
| J7 | Definition without a separate test: It says what the journal does not have. |
| J8 | [a room that lost its claim does not say refused objectMissing, also not again](../packages/room/test/refusals.test.ts) (kept) |
| J9 | [a client that came back while the room asked hears refused only after a new question](../packages/room/test/refusals.test.ts) |
| J10 | [the operator hears of the third restore in a minute, with the history that the room had](../packages/room/test/setbacks.test.ts) (kept)<br>[an owner with another fence reads and finds nothing, and the history counts first](../packages/journal/test/sqlite.test.ts) (kept) |
| J11 | [a database is checked again on each write, and a copy answers nothing](../packages/journal/test/postgres.test.ts)<br>Partly built: [#41](https://github.com/uinaf/sanguine/issues/41) |
| J12 | [an end that came after the look says nothing about an edit that landed between them](../packages/cloudflare/test/intents-proof.test.ts) (kept)<br>[a commit to an artifact cannot confirm an edit of the canvas](../packages/cloudflare/test/intents-proof.test.ts) (kept)<br>[a look that comes from an older copy is made again](../packages/room/test/look.test.ts) (kept)<br>[a save whose answer was lost in a crash is found for its owner, whatever people did since](../packages/cloudflare/test/intents.test.ts) (kept)<br>[other content under the same edit id does not count as saved](../packages/cloudflare/test/intents-proof.test.ts) (kept) |

### [2. Ownership](rules.md#2-ownership)

| Rule | Its test |
| --- | --- |
| O1 | [a server that loses its claim while it opens a room steps down, and the next one opens](../packages/room/test/opening.test.ts) |
| O2 | the script [lab/sim/main.ts](../lab/sim/main.ts) (kept) |
| O3 | [a room that hears its log after the stop welcomes nobody, and leaves the canvas to the next server](../packages/room/test/room.test.ts) (kept)<br>[a quiet room sends nothing about its canvas, and then everything in order](../packages/room/test/quiet.test.ts) (kept) |
| O7 | [a quiet room says why an edit waits, only to its page, and sends all away after 30 seconds](../packages/room/test/quiet.test.ts) |
| O4 | Not built: [#76](https://github.com/uinaf/sanguine/issues/76) |
| O5 | Definition without a separate test: The condition is in O9. |
| O6 | [an object that is not the object any more shows nothing and ends its room](../packages/cloudflare/test/claims.test.ts) (kept) |
| O8 | [a room that loses its claim halfway through a large group stops there](../packages/room/test/room.test.ts) |
| O9 | the script [lab/sim/main.ts](../lab/sim/main.ts) (kept) |
| O10 | [a claim for a Stop takes a canvas at once, and loses it only when it is stored](../packages/journal/test/sqlite.test.ts)<br>Partly built: [#76](https://github.com/uinaf/sanguine/issues/76) |
| O11 | [an attempt gets its own claim again, and nothing after it was given back](../packages/journal/test/sqlite.test.ts) |

### [3. State in a room](rules.md#3-state-in-a-room)

| Rule | Its test |
| --- | --- |
| R1 | [an open group already shows its new floor in the decided copy only](../packages/core/test/refusals.test.ts) |
| R2 | [a tab says saved only when the file has the move](../lab/test/browser.test.ts) (kept)<br>[a process that is killed after the commit leaves both an entry and what finds it, or neither](../packages/journal/test/object.test.ts) (kept)<br>[nobody hears anything before the batch is stored](../packages/room/test/room.test.ts) (kept)<br>the script [model/src/guard.ts](../model/src/guard.ts) (kept) |
| R3 | [for a minute after a trap, only the new edits of its sender get no answer](../packages/room/test/room.test.ts) (kept) |
| R4 | [on a canvas that can only be read, an edit is neither stored nor refused, and the page hears why again and again](../packages/room/test/read-only.test.ts) (kept)<br>[says to somebody who only looks that the canvas can only be read and that newer changes are missing](../packages/client/test/canvas.test.ts) (kept) |
| R5 | [an edit that reaches the core damaged is not stored: another text](../packages/room/test/held.test.ts) (kept) |
| R6 | [a canvas with an edit that is not stored yet stays until it is](../packages/room/test/unused.test.ts) (kept) |

### [4. Edits and reconnecting](rules.md#4-edits-and-reconnecting)

| Rule | Its test |
| --- | --- |
| E1 | [a client id belongs to one author, in every run of an agent](../packages/journal/test/sqlite.test.ts) (kept)<br>[a second open page with the same client id gets a new one, and the first page goes on](../packages/room/test/look.test.ts) (kept)<br>[both questions about a client id share the 5 seconds](../packages/room/test/look.test.ts) (kept)<br>[two people at one computer \> a tab with the work of somebody else sends nothing of it, and starts a new record](../packages/client/test/page.test.ts) (kept)<br>[the newest connection of a client counts, and the older one is closed](../packages/room/test/room.test.ts) (kept)<br>[of two pages that come at once with the same client id, one gets a new one, and both stay open](../packages/room/test/look.test.ts) (kept) |
| E2 | [initial strokes and another canvas of the same name keep their original order keys](../packages/client/test/drawing.test.ts) (kept)<br>[an edit already on a device keeps its key when the next page sees higher strokes](../packages/client/test/drawing.test.ts) (kept)<br>[an edit with the digest of another one ends the connection](../packages/room/test/look.test.ts) (kept)<br>[an edit that only looks like an initial edit does not stop setup](../packages/client/test/initial.test.ts) (kept)<br>[setup is shared across people and a different setup cannot take its place](../packages/testing/test/app.test.ts) (kept)<br>Partly built: [#39](https://github.com/uinaf/sanguine/issues/39)<br>Note: The rest of E2 has no test of its own yet. |
| E3 | [an edit that is in the log is saved where it is, under any number and client id](../packages/room/test/look.test.ts) (kept)<br>[nobody hears that an edit is refused when it is stored: alone](../packages/room/test/held.test.ts) (kept)<br>[a look that comes from an older copy is made again](../packages/room/test/look.test.ts) (kept)<br>[one edit does not wait for 1,000 others that are saved](../packages/room/test/turns.test.ts) (kept) |
| E4 | [the floor forgets every number below it, never above the edit's own number](../packages/core/test/refusals.test.ts)<br>Partly built: [#39](https://github.com/uinaf/sanguine/issues/39) |
| E5 | [a full server and a blocked device: the page never says that the device keeps what it does not have](../packages/client/test/edits.test.ts) (kept)<br>[E5: a changed retry of a closed-tab edit stays on the list when the core stops](../packages/client/test/page.test.ts) (kept)<br>[E5: a changed retry of a closed-tab edit stays on the list when the device is full](../packages/client/test/page.test.ts) (kept)<br>[a stroke drawn after a restored drawing failed to open is still there after a reload](../packages/client/test/restoring.test.ts) (kept)<br>[a page that waits for nothing says why it takes no edit on a full device](../packages/client/test/edits.test.ts) (kept)<br>[a drop that the device cannot keep goes back](../lab/test/browser.test.ts) (kept)<br>[a press on drop never acts on the change that came under it](../lab/test/recovery.test.ts) (kept)<br>[E5: a changed retry stays separate when its original is saved, queued: true](../packages/client/test/page.test.ts) (kept)<br>[a lost connection sends the same edits again, and names the oldest open one](../packages/client/test/client.test.ts) (kept)<br>[on Node, with lost edits, a removed person keeps the open edit, and it is saved once after the return](../packages/server/test/removed.test.ts) (kept)<br>[a retry of an edit that is left \> E5: a changed one that waits behind the saved original gets its own row](../packages/client/test/page.test.ts) (kept)<br>[E5: a changed retry stays separate when its original is saved, queued: false](../packages/client/test/page.test.ts) (kept)<br>[a tab beside one that is frozen shows everything, takes no edit and says why](../examples/main-demo/test/device.test.ts) (kept)<br>[a page that is too old tries no more, and its edits go out after it loads again](../packages/client/test/versions.test.ts) (kept)<br>[a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts) (kept)<br>[the next change keeps focus on drop and needs a new key press](../lab/test/recovery.test.ts) (kept)<br>the script [lab/sim/main.ts](../lab/sim/main.ts) (kept) |
| E6 | [a page whose last position before a restore is still in the log gets the whole canvas](../packages/room/test/restored.test.ts) (kept)<br>[a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts) (kept)<br>Partly built: [#39](https://github.com/uinaf/sanguine/issues/39) |
| E7 | [a page that goes on under a new client id gives up what still waits under the old one](../packages/room/test/look.test.ts) (kept)<br>[the newest connection of a client counts, and the older one is closed](../packages/room/test/room.test.ts) (kept)<br>[a page that connects again gives up what its older connection still waits for](../packages/room/test/look.test.ts) (kept) |
| E8 | [a lost connection sends the same edits again, and names the oldest open one](../packages/client/test/client.test.ts) (kept) |
| E9 | [a gap or a message that makes no sense starts again from the first entry](../packages/client/test/client.test.ts) (kept) |
| E10 | Not built: [#39](https://github.com/uinaf/sanguine/issues/39) |
| E11 | [a run whose end failed still hears of a restore](../packages/client/test/restored.test.ts) (kept)<br>[a restore while the end of a late start waits is not a problem of the server](../packages/server/test/restored-start.test.ts) (kept)<br>[a run whose start is answered only after a restore belongs to the history before it](../packages/client/test/restored.test.ts) (kept)<br>[a new run asked for while the restored canvas opens waits, and begins there](../packages/client/test/restored.test.ts) (kept)<br>[a new run cannot start in the old history if the restored canvas fails to open](../packages/client/test/restored.test.ts) (kept)<br>[a page whose last position before a restore is still in the log gets the whole canvas](../packages/room/test/restored.test.ts) (kept)<br>[a run of a client stays over at the old server after a restored canvas that fails to open](../packages/client/test/announced.test.ts) (kept)<br>[a run whose end failed goes on after a reconnect in the same history, and can end](../packages/client/test/restored.test.ts) (kept)<br>[a restore that repairs a read-only canvas while the end of its run waits ends the run without a failed edit](../packages/server/test/agents.test.ts) (kept)<br>[a restore while the planner moves cards gives no count and keeps the weeks already saved](../lab/test/board.test.ts) (kept)<br>[after a restore that keeps its start, an agent hears that its run is over](../packages/server/test/agents.test.ts) (kept)<br>[a restore between two moves ends the planner without a failure or a count](../lab/test/planner.test.ts) (kept)<br>[a restore that repairs a read-only canvas while the agent waits ends the run without a failed edit](../packages/server/test/agents.test.ts) (kept)<br>[an agent's stroke during a restore ends with its run and is not left to the person](../packages/client/test/drawing.test.ts) (kept)<br>[the end of another run with the same number after a restore is not a stop of this one](../packages/client/test/restored.test.ts) (kept)<br>[a planner that lost its count in a restore lets the person ask again](../lab/test/board.test.ts) (kept)<br>[an agent whose start met a read-only canvas says that a restore ended its run](../packages/server/test/restored-start.test.ts) (kept)<br>[after a restore no older run goes on, and it can still be undone](../packages/room/test/restored.test.ts) (kept)<br>[nothing from an old run goes into the new page's unsaved work, even an invalid change](../packages/client/test/restored.test.ts) (kept)<br>[a run that reads as the restored copy opens stops before its listeners hear](../packages/client/test/restored.test.ts) (kept)<br>[a restore that takes a Stop back does not open its run again](../packages/room/test/stop-takeover.test.ts) (kept)<br>[the old run cannot read the restored canvas even if its code ignores the stop](../packages/client/test/restored.test.ts) (kept)<br>[an idle run stops while the restored copy is still opening](../packages/client/test/restored.test.ts) (kept)<br>[a saved edit of an old run returns no nodes from the restored canvas](../packages/client/test/restored.test.ts) (kept)<br>[a run that was starting is over when the restored canvas opens and the old server then confirms its start](../packages/client/test/restored.test.ts) (kept)<br>[when a person stopped the run before a restore, its number goes away but the stop still counts](../packages/server/test/agents.test.ts) (kept)<br>[a restore during the end of a run is not a failed edit by its agent](../packages/server/test/agents.test.ts) (kept)<br>[a run that a restore stopped cannot end after an old server welcomes its page again](../packages/client/test/restored.test.ts) (kept)<br>[a run that a restore stopped cannot edit after an old server welcomes its page again](../packages/client/test/restored.test.ts) (kept)<br>[a run that a restore stopped cannot read after an old server welcomes its page again](../packages/client/test/restored.test.ts) (kept)<br>[operations from before a restore keep their places, and a full object sends nothing](../packages/cloudflare/test/intents.test.ts) (kept)<br>[a start kept by a restore comes too late for the outside agent, without an error ending it](../packages/server/test/outside-ends.test.ts) (kept)<br>[work of a run that waits for its turn when a restore arrives does not reach the device](../packages/client/test/announced.test.ts) (kept) |
| E12 | [a chain says to save its first create only when that can still be saved](../packages/client/test/retry-order.test.ts) (kept)<br>[a refused change needs a way to add every missing node](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of an undecided create waits until the create is on its way, and then follows it](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of a missing node waits until the canvas has loaded](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits for the first look at closed tabs when its look step is slow](../packages/client/test/retry-order.test.ts) (kept)<br>[a client without closed tabs also waits for its saved create](../packages/client/test/retry-order.test.ts) (kept)<br>[only a related change waits while the page opens what the closed tab had sent](../packages/client/test/retry-order.test.ts) (kept)<br>[a saved move of a closed tab waits for its page when the restored canvas fails to open at first](../packages/client/test/page.test.ts) (kept)<br>[a change waits while the page still opens what the closed tab had sent](../packages/client/test/retry-order.test.ts) (kept)<br>[a saved create of a closed tab helps until this page reaches it](../packages/client/test/retry-order.test.ts) (kept)<br>[E12: a stale closed tab cannot repeat an edit already saved under another number](../packages/client/test/edits.test.ts) (kept)<br>[a change of a created node does not say to drop the create before the canvas has loaded](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits for the first look at closed tabs when its take step is slow](../packages/client/test/retry-order.test.ts) (kept)<br>[a change says to drop it once this page has read the create and its deletion](../packages/client/test/retry-order.test.ts) (kept)<br>[a change that can be sent again still waits for the closed tab after its node was deleted](../packages/client/test/retry-order.test.ts) (kept)<br>[when the log begins at 3, an edit that was made at 1 is: A9 cannotTell](../packages/room/test/look.test.ts) (kept)<br>[new advice for the same change replaces a failure and the failure stays gone](../lab/test/recovery.test.ts) (kept)<br>[a change waits until a later attempt opens what the closed tab had sent](../packages/client/test/retry-order.test.ts) (kept)<br>[a change says to drop its create when nobody can save that one any more](../packages/client/test/retry-order.test.ts) (kept)<br>[a create that this page finds saved helps until its entry comes, and an undo goes on](../packages/client/test/retry-order.test.ts) (kept)<br>[a create from before a restore no longer helps while the device is full](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits while nobody can see what a closed tab left, and can be dropped](../packages/client/test/retry-order.test.ts) (kept)<br>[a failure stays with its change even when the next one appears before the answer](../lab/test/recovery.test.ts) (kept)<br>[when all changes need a lookup, drop stays on the offered change](../lab/test/recovery.test.ts) (kept)<br>[a lookup keeps send on the offered change when another one can go out](../lab/test/recovery.test.ts) (kept)<br>[leaving the panel during a lookup reveals a change that can go out](../lab/test/recovery.test.ts) (kept)<br>[the list has the create first already while the server looks for both edits](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of a run from before a restore keeps its place during a lookup](../packages/client/test/retry-order.test.ts) (kept)<br>[a lost connection keeps the advice, and a restored canvas has to load first](../packages/client/test/retry-order.test.ts) (kept)<br>[a change says to drop a create whose parent nothing adds, until the parent is there](../packages/client/test/retry-order.test.ts) (kept)<br>[when the create is refused again behind it, the change can still be sent later](../packages/client/test/retry-order.test.ts) (kept)<br>[the next change keeps focus on send and needs a new key press](../lab/test/recovery.test.ts) (kept)<br>[a restore can leave the saved create of a closed tab behind](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of a missing node stays refused when no edit creates it, or the node was deleted](../packages/client/test/retry-order.test.ts) (kept)<br>[a node waits for its parent, also when it moves there](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits while the create that a closed tab had sent has no answer](../packages/client/test/retry-order.test.ts) (kept)<br>[a retry never takes focus back after a click on the background](../lab/test/recovery.test.ts) (kept)<br>[a saved create still helps while the closed tab waits for its entry](../packages/client/test/retry-order.test.ts) (kept)<br>[two clicks at once send only the create](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of one closed tab waits for the create that another one had sent](../packages/client/test/retry-order.test.ts) (kept)<br>[a second closed tab without room tells the page it can add a missing node](../packages/client/test/starved-create.test.ts) (kept)<br>[a change says to wait while its create has no answer, and can be dropped meanwhile](../packages/client/test/retry-order.test.ts) (kept)<br>[setup clicked while a restored canvas opens is not sent to it](../packages/client/test/restoring.test.ts) (kept)<br>[a tap on send never acts on the change that came under the finger](../lab/test/recovery.test.ts) (kept)<br>[a change that waits does not hide one that can go out, which then stays on offer](../lab/test/recovery.test.ts) (kept)<br>[an edit that uses a node before its own create is never offered again](../packages/client/test/retry-order.test.ts) (kept)<br>[a change of an old setup says to drop that setup, and can go on after it](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits for the open create of another closed tab while it does not fit](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits for a closed tab that only another version can read, and an undo does not](../packages/client/test/retry-order.test.ts) (kept)<br>[a change waits for the unseen create of another closed tab while it does not fit](../packages/client/test/retry-order.test.ts) (kept)<br>[when the create is refused, Discard offers it before the change that needs it](../lab/test/recovery.test.ts) (kept)<br>[Send now stays focused while the server checks a closed tab again](../lab/test/recovery.test.ts) (kept)<br>[Send keeps keyboard focus through a disconnect unless the person moves on](../lab/test/recovery.test.ts) (kept)<br>[the list offers the create first even after a failed retry put it last](../packages/client/test/retry-order.test.ts) (kept)<br>[two explicit retries save the missing task and its change once for a fresh reader](../packages/room/test/retry-order.test.ts) (kept)<br>[Send keeps focus when a lookup finds its change saved before the next answer](../lab/test/recovery.test.ts) (kept) |
| E13 | [Promise on SQLite: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo.test.ts) (kept) |
| E14 | [a second click on undo or stop adds nothing](../packages/client/test/runs.test.ts) (kept)<br>[a stop goes out at once while 200 edits wait](../packages/client/test/places.test.ts) (kept)<br>[an undo waits while nobody can see what a closed tab left](../packages/client/test/runs.test.ts) (kept)<br>[an undo waits for a tab that closed since the last look](../packages/client/test/runs.test.ts) (kept) |
| E15 | [what an agent has not seen, as in the specification](../packages/core/test/seen.test.ts) (kept)<br>[an undo changes the observation only of objects that went back or away](../packages/client/test/ledger.test.ts) (kept) |

### [5. Stop, removal and passes](rules.md#5-stop-removal-and-passes)

| Rule | Its test |
| --- | --- |
| S1 | [a stop is done by its own entry, also when the end and the undo come together](../packages/client/test/runs.test.ts)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S2 | [S2: a failed visitor opening leaves the same call free to take over](../packages/room/test/end-access.test.ts) (kept)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) and [#76](https://github.com/uinaf/sanguine/issues/76) |
| S3 | [S3: a removal on another server waits for the old owner to go quiet](../packages/room/test/gate.test.ts) (kept)<br>[S3: after every start, a removal waits until an older object must be quiet, also one that is stored already](../packages/cloudflare/test/removed.test.ts) (kept)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S4 | the script [lab/sim/main.ts](../lab/sim/main.ts) (kept)<br>[on Node, whoever is removed receives and saves nothing in any tab, also after a restart](../packages/server/test/removed.test.ts) (kept)<br>[S4: a suspended owner wakes after removal in another process](../packages/room/test/gate.test.ts) (kept)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S5 | [S9: a removal waits for the sent edit and saves no waiting edit](../packages/room/test/gate.test.ts) (kept)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S6 | [who may only look sends no drag and holds nothing, also what they held before](../packages/room/test/gate.test.ts)<br>Partly built: [#47](https://github.com/uinaf/sanguine/issues/47) |
| S7 | [an agent never has more than its person](../packages/access/test/pass.test.ts) (kept) |
| S8 | [a run whose end failed still hears when a person stops it](../packages/client/test/restored.test.ts) (kept)<br>[a server that takes over knows a Stop that the dead one had stored](../packages/room/test/stop-takeover.test.ts) (kept)<br>[an end that came after the look says nothing about an edit that landed between them](../packages/cloudflare/test/intents-proof.test.ts) (kept)<br>[a person ends the run of a working agent, and it was stopped on the page](../packages/server/test/agents.test.ts) (kept)<br>[an ended run takes no edit and no second end, and one click still puts it back](../packages/core/test/runs.test.ts) (kept)<br>[Promise on Postgres: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo-promise-postgres.test.ts) (kept)<br>[Promise: a planner fault leaves a failed run with undo](../examples/main-demo/test/failure.test.ts) (kept) |
| S9 | [S9: each queued removal has a full claim lifetime for its own save](../packages/room/test/end-access.test.ts) (kept)<br>[S9: a removal drains every artifact log before it reaches the canvas](../packages/room/test/door.test.ts) (kept)<br>the script [lab/sim/main.ts](../lab/sim/main.ts) (kept)<br>[a save is on its way as soon as it is sent, so that nothing closes the door in between](../packages/room/test/door.test.ts)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S10 | [a new pass for another person ends the connection](../packages/access/test/held.test.ts) |
| S11 | [a failed queued pong closes only its reader before the next rights note](../packages/room/test/gate.test.ts) (kept)<br>[no edit is lost or refused because a pass ended](../packages/client/test/signed.test.ts) (kept)<br>[expiry while answering a saved retry frees the next edit and leaves other writers live](../packages/room/test/gate.test.ts) (kept) |
| S12 | [a smaller pass keeps the first answer and refuses only new edits](../packages/core/test/refusals.test.ts) (kept)<br>[a smaller pass applies to waiting edits and preserves a saved retry](../packages/room/test/gate.test.ts) (kept)<br>[core checks all grant sources before lookup, after the open group](../model/test/grants.test.ts) (kept) |
| S13 | Not built: [#47](https://github.com/uinaf/sanguine/issues/47) |
| S14 | [a stranger with a wrong signature costs no claim, no load and no question](../packages/room/test/gate.test.ts) (kept)<br>[an object that checks passes lets nobody in whom the Worker names](../packages/cloudflare/test/removed.test.ts) (kept)<br>[on Cloudflare, whoever is removed receives and saves nothing in any tab, also after a restart](../packages/cloudflare/test/removed.test.ts) (kept) |
| S15 | [without a timer, nothing goes to somebody whose pass is over](../packages/room/test/gate.test.ts) (kept) |
| S16 | [nobody says that a run has ended when its person only got other permissions](../packages/cloudflare/test/ended.test.ts) (kept)<br>[S16: a snapshot keeps the latest end for each person and protects their agents](../packages/core/test/snapshots.test.ts) (kept)<br>[a bystander follows a change of rights and removal live and from the first entry](../packages/client/test/runs.test.ts) (kept)<br>Partly built: [#47](https://github.com/uinaf/sanguine/issues/47) and [#48](https://github.com/uinaf/sanguine/issues/48) |
| S17 | [S17: an interrupted call is cleared by its exact removal after repair](../packages/room/test/read-only.test.ts) (kept)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| S18 | [what is in a hidden object goes to no reader, and every other entry goes as it is](../packages/room/test/hidden.test.ts) (kept)<br>[a hidden object goes to nobody with its content, also after a restart, until it is shown again](../packages/cloudflare/test/network.test.ts) (kept)<br>[an undo that brings a deleted hidden object back sends it blank](../packages/room/test/hidden.test.ts) (kept) |
| S19 | [nothing is erased: still on the canvas](../packages/cloudflare/test/erase.test.ts) (kept)<br>[nothing is erased: the log starts at 2](../packages/cloudflare/test/erase.test.ts) (kept)<br>[erasing leaves the same canvas, without the content in the log or in a late snapshot](../packages/cloudflare/test/erase.test.ts) (kept)<br>[nothing is erased: too many bytes](../packages/cloudflare/test/erase.test.ts) (kept)<br>[nothing is erased: too many entries](../packages/cloudflare/test/erase.test.ts) (kept) |

### [6. Holds](rules.md#6-holds)

| Rule | Its test |
| --- | --- |
| H1 | [nobody takes a card out of a hand but a person, and an agent hears who holds it](../packages/room/test/holds.test.ts) (kept)<br>[a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts) (kept) |
| H2 | [while the change of an agent is being stored, nobody gets a new hold](../packages/room/test/holds.test.ts) |
| H3 | [no hold outlives a claim with 250 ms left](../packages/room/test/holds.test.ts) |
| H4 | [a hold counts from the question, however late the answer comes](../packages/client/test/holds.test.ts) (kept) |
| H5 | [a page that does not hear of a planned stop keeps its card](../packages/room/test/holds.test.ts) (kept)<br>[the next server waits for the drop when the pass of the second copy ends](../packages/room/test/gate.test.ts) (kept)<br>[after a takeover, agents and undo wait for the holds of the last owner, and nobody else](../packages/room/test/holds.test.ts) (kept)<br>[before a hold the object stores until when it can exist, and the next one waits so long](../packages/cloudflare/test/claims.test.ts) (kept) |
| H6 | [a page with a slow clock stops believing in its hold before an agent gets the card](../packages/room/test/holds.test.ts) (kept) |
| H7 | [a hold covers what the group itself moved into it, and no longer what left it](../packages/core/test/tree.test.ts)<br>Partly built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| H8 | [a hold ends after 4 seconds, unless its page renews it](../packages/room/test/holds.test.ts) |
| H9 | [H9: releasing a hold during the wait cannot save either queued copy](../packages/server/test/outside-ends.test.ts) (kept)<br>[a hold on an unused id cannot block creation under a held parent](../packages/room/test/h9-create.test.ts) (kept)<br>[nobody takes a card out of a hand but a person, and an agent hears who holds it](../packages/room/test/holds.test.ts) (kept)<br>[a shared board keeps cards and ink through a hold, an offline move and a kill](../examples/board/test/journey.test.ts) (kept) |
| H10 | [undo names the held field and says how to change it](../examples/main-demo/test/holds.test.ts) (kept)<br>the script [lab/sim/main.ts](../lab/sim/main.ts) (kept) |
| H11 | [the holds of a closed connection go only after its edits are decided](../packages/room/test/holds.test.ts) (kept)<br>[while the last edit cannot leave, the page keeps the hold for it](../packages/client/test/holds.test.ts) (kept)<br>[refused / retry together](../packages/room/test/h11.test.ts) (kept)<br>[the hold keeps an agent out when the pass of the second copy ends](../packages/room/test/gate.test.ts) (kept) |
| H12 | [a hold that waits goes before the next group, also when an agent never stops](../packages/room/test/holds.test.ts) |

### [7. Undo of a run](rules.md#7-undo-of-a-run)

| Rule | Its test |
| --- | --- |
| U1 | [one click puts a run back, as in the specification](../packages/core/test/runs.test.ts) (kept) |
| U2 | [an undo takes back what the same group decided just before it](../packages/core/test/runs.test.ts) (kept) |
| U3 | [a second click hears of the first undo: a run undone before 1,000 others ended](../packages/core/test/format-6.test.ts) (kept)<br>[a run that wrote nothing is undone without an object](../packages/core/test/runs.test.ts) (kept)<br>[Promise on SQLite: the main demo gets exactly as far as its mark](../examples/main-demo/test/demo.test.ts) (kept) |
| U4 | [undo keeps the three cards Ann moved and puts the rest back](../examples/board/test/journey.test.ts) (kept)<br>[an undo of a field that another undo took away has no line](../packages/core/test/runs.test.ts) (kept) |
| U5 | [undo keeps the three cards Ann moved and puts the rest back](../examples/board/test/journey.test.ts) (kept) |
| U6 | [an undo in a tree](../model/test/examples.test.ts) |
| U7 | [one entry undoes 10,000 native changes on SQLite, also after a kill](../packages/journal/test/sqlite.test.ts) |
| U8 | [an undo whose answer was lost is still saved when it comes again after 1,000 closings](../packages/server/test/undo-limit.test.ts) |
| U9 | [two undos after each short story, apart and in one group](../model/test/two-undos.test.ts) |

### [8. Text](rules.md#8-text)

| Rule | Its test |
| --- | --- |
| T1 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T2 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T3 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T4 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T5 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T6 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T7 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T8 | Not built: [#60](https://github.com/uinaf/sanguine/issues/60) |
| T9 | Not built: [#61](https://github.com/uinaf/sanguine/issues/61) |

### [9. Snapshots and old entries](rules.md#9-snapshots-and-old-entries)

| Rule | Its test |
| --- | --- |
| P1 | [the next snapshot waits until the log since the last one is as large as that one](../packages/room/test/snapshots.test.ts) |
| P2 | [a checker that takes all memory costs the canvas one start for each try, and the tries get rare](../packages/cloudflare/test/checks.test.ts) (kept)<br>[a snapshot with another text is wrong](../packages/checker/test/check.test.ts) (kept)<br>[a canvas never opens from a snapshot that nobody has checked](../packages/room/test/from-snapshot.test.ts) (kept)<br>[a late journal page never reaches a stopped thread](../packages/checker/test/check.test.ts) (kept) |
| P3 | [a snapshot stays as it was at its first part, whatever is saved between two parts](../packages/core/test/snapshots.test.ts) |
| P4 | Not built: [#41](https://github.com/uinaf/sanguine/issues/41) |
| P5 | [runs that one end of access ended can each be undone, also after a snapshot](../model/test/ended-together.test.ts) |
| P6 | Not built: [#41](https://github.com/uinaf/sanguine/issues/41) |
| P7 | [the oldest of three goes, with its parts, after both newer ones were read](../packages/room/test/snapshots.test.ts) |
| P8 | [a part that is missing or changed is damaged, and the others are not (P8)](../packages/journal/test/sqlite.test.ts) (kept) |
| P9 | [an edit with a create after a delete is refused and changes nothing](../packages/core/test/refusals.test.ts) (kept)<br>[a restored deletion stays deleted and a new setup gets new node ids](../packages/testing/test/app.test.ts) (kept) |
| P10 | Not built: [#98](https://github.com/uinaf/sanguine/issues/98) |
| P11 | [a canvas at its limit takes no edit before the next checked snapshot, and the edit that waits starts it](../packages/room/test/length.test.ts) (kept)<br>[P11: a check at 59 seconds keeps its deadline across restarts (told: true)](../packages/cloudflare/test/retry.test.ts) (kept)<br>[while no snapshot succeeds, the room tries again each minute, and no edit is stored](../packages/room/test/length.test.ts) (kept) |

### [11. What is on its way to a reader](rules.md#11-what-is-on-its-way-to-a-reader)

| Rule | Its test |
| --- | --- |
| W1 | [a piece is encoded once while somebody is behind, and forgotten after that](../packages/room/test/sending.test.ts) |
| W2 | [a reader that reads nothing gets one window and no more, and the others go on](../packages/room/test/window.test.ts) (kept) |
| W3 | [readers that are behind at the same place share their bytes](../packages/room/test/window.test.ts) |
| W4 | [a stop goes out at once while 200 edits wait](../packages/client/test/places.test.ts) (kept) |
| W5 | [a page that guesses a mark loses its connection](../packages/room/test/window.test.ts) |
| W6 | the script [lab/sim/main.ts](../lab/sim/main.ts) (kept) |
| W7 | [a quiet room sends nothing about its canvas, and then everything in order](../packages/room/test/quiet.test.ts)<br>Partly built: [#48](https://github.com/uinaf/sanguine/issues/48) |
| W8 | [the 513th person hears that the canvas is full, and one of the others can come back](../packages/room/test/window.test.ts) |
| W9 | [an older reader waits for the first drop to be refused while the new group is cancelled](../packages/room/test/drag-groups.test.ts) (kept)<br>[a full socket skips places but always sends the end of the drag](../packages/client/test/drag-preview.test.ts) (kept)<br>[a drop replaces the preview and the underlying ink together](../packages/client/test/drag-preview.test.ts) (kept)<br>[two drags by the same person stay separate and a missed round clears them all](../packages/client/test/drag-preview.test.ts) (kept)<br>[a drag shows its first place at once and the newest one each round without saving](../packages/client/test/drag-preview.test.ts) (kept)<br>[committing a live drag before rollback ends it only after the group save returns](../packages/client/test/drags.test.ts) (kept)<br>[each group place changes the whole snapshot once and leaves earlier snapshots alone](../packages/client/test/drag-preview.test.ts) (kept)<br>[a drag loses its last stroke before the drop](../packages/client/test/drags.test.ts) (kept)<br>[a page leaves with a drop on the page, and an edit before the drag does not hold it](../packages/room/test/drag-groups.test.ts) (kept)<br>[a drop that waits for a new mark is no cancellation](../packages/client/test/drag-preview.test.ts) (kept)<br>[a cancelled group does not wait for a drop of another group with the same next edit](../packages/room/test/drag-groups.test.ts) (kept)<br>[a failed device write ends the drag without announcing a drop that cannot arrive](../packages/client/test/drag-preview.test.ts) (kept)<br>[a group that does not fit into 3,200 places changes nothing, and one that just fits shows whole](../packages/client/test/drag-preview.test.ts) (kept)<br>[a full selection moves and ends in one message each also in a full room of 512](../packages/client/test/whole-drag.test.ts) (kept)<br>[an older reader waits for the first drop to be saved while the new group is cancelled](../packages/room/test/drag-groups.test.ts) (kept)<br>[an older reader waits for the first drop to be saved while the new group is held](../packages/room/test/drag-groups.test.ts) (kept)<br>[an older reader keeps a still mark when another drag joins a group](../packages/room/test/drag-groups.test.ts) (kept)<br>[a group of singles ends only what an older reader saw, within each round](../packages/room/test/drag-groups.test.ts) (kept)<br>[a late drop that is refused ends the group as one](../packages/client/test/whole-drag.test.ts) (kept)<br>[a group moves in one message, and also ends in one](../packages/room/test/drag-groups.test.ts) (kept)<br>[a page leaves with its second drop on the page, and the whole group waits for the first drop](../packages/room/test/drag-groups.test.ts) (kept)<br>[a group gives back its bytes once, also when it goes piece by piece](../packages/room/test/drag-groups.test.ts) (kept)<br>[an older reader sees the single drag even when its turn comes first](../packages/room/test/drag-groups.test.ts) (kept)<br>[when a page leaves while its drop is stored, and the drop is saved, the group ends as one](../packages/client/test/whole-drag.test.ts) (kept)<br>[each next place of a group comes to others as one](../packages/client/test/whole-drag.test.ts) (kept)<br>[a group that goes past the limit of objects changes nothing, and fits when others end](../packages/room/test/drag-groups.test.ts) (kept)<br>[a later drop of an unseen drag that fails does not end an earlier drop that waits](../packages/client/test/drag-preview.test.ts) (kept)<br>[the end of a group is cut when more readers came and it fits into no round](../packages/room/test/drag-groups.test.ts) (kept)<br>[one mark taken again and cancelled before the sent drop is saved does not go back early](../packages/client/test/drag-room.test.ts) (kept)<br>[a slow write does not queue old gestures for the room to play back, already visible: false](../packages/client/test/drag-preview.test.ts) (kept)<br>[a pass ends with a second drop waiting, and the mark waits for the first drop](../packages/room/test/gate.test.ts) (kept)<br>[a press beside a peer's drag finds the stroke only where it appears](../packages/client/test/drags.test.ts) (kept)<br>[a second drag held still outlives the first drop that waited: a group](../packages/client/test/drag-preview.test.ts) (kept)<br>[a drop waiting behind 64 edits ends only the drag of the mark that it changes](../packages/client/test/drag-preview.test.ts) (kept)<br>[others still see the drag after a queued edit gets an answer: change before any drag, saved](../packages/client/test/queued-drag.test.ts) (kept)<br>[a pass ends with a second copy of the drop waiting, and the mark waits for the first copy](../packages/room/test/gate.test.ts) (kept)<br>[when a page leaves while its drop is stored, and the drop is refused, the group ends as one](../packages/client/test/whole-drag.test.ts) (kept)<br>[a resize sends no drag and saves no part of another person's move](../packages/client/test/resize.test.ts) (kept)<br>[a mark taken again before its drop is saved, and let go after that answer, leaves no drag behind](../packages/client/test/drag-room.test.ts) (kept)<br>[a second drop that never left the page does not take the mark back before the first is saved](../packages/client/test/drag-room.test.ts) (kept)<br>[an older reader clears a single drag when the mark joins a group](../packages/room/test/drag-groups.test.ts) (kept)<br>[a drop holds back only the marks that moved on with it, and not the rest of their group](../packages/room/test/drag-groups.test.ts) (kept)<br>[an edit takes its objects out of a group that waits, also the first one](../packages/room/test/drag-groups.test.ts) (kept)<br>[while the drop is being stored, nobody hears that the drag is over](../packages/room/test/readers.test.ts) (kept)<br>[an end names the edit after the newest place, so a group can end in two messages](../packages/room/test/drag-groups.test.ts) (kept)<br>[a group drag keeps moving the strokes left after a peer erases one](../packages/client/test/drags.test.ts) (kept)<br>[an older room gets separate ends when several drops fail together](../packages/client/test/drag-preview.test.ts) (kept)<br>[after reconnecting to an older room the page sends only single drags and the final edit](../packages/client/test/drag-preview.test.ts) (kept)<br>[a second drag that a full socket holds back does not end a drop that waits](../packages/client/test/drag-preview.test.ts) (kept)<br>[drops that fail together end in messages of at most 100 marks](../packages/client/test/drag-preview.test.ts) (kept)<br>Partly built: [#89](https://github.com/uinaf/sanguine/issues/89)<br>Note: Shared drawings show pointer drags of up to 32 marks. Larger selections and the card demo show the drop only. |
