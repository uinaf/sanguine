# Private drawings

The homepage stores strokes and undo history in IndexedDB in this browser. Tabs share one drawing. A save finishes when the transaction commits. Clearing site data removes the drawing. The homepage never sends these strokes to a room.

Every save reads the whole drawing again. When reading, the page skips the browser’s path check for ink that exactly matches a string in the last drawing it read or saved. It checks every path submitted for writing. A damaged path stops every save until it is gone.

A move, an erase or a copy of several selected strokes is one transaction and one step to undo. Its edits stand next to each other, and their keys share the first 24 characters. A new property would say this more plainly, but a page or an offline copy from before it would then refuse the whole drawing. Such a page reads these keys, and undoes the strokes one by one.

Keyboard undo and redo wait for earlier saves. If storage fails, the preview rolls back. Try again applies the failed change and the commands behind it in order, in one transaction. A stroke that is still under way when the error appears can be finished, and then waits behind them. A drag, resize or held arrow move ends at its last visible position and waits too. All of these changes stay in memory until saved or discarded. Closing the page before then loses those changes.

If another tab changed a stroke, the conflicting command fails as a whole. A later edit of an untouched stroke in that group can still save its final position or erase it. A drag, resize or held arrow ends at the last visible position and goes through the same check. The page checks the last edit of each stroke, even when another tab drew exactly what the preview showed. A stroke that was under way is saved when it is finished. Try again makes the same checks. Discard keeps the changes that could be saved.

The service worker caches only the homepage and its static assets. A browser with a complete cached copy can reopen offline. A new build replaces it after every file matches its digest and tabs using the old worker close. The example and review pages require a connection.

When the homepage joins the shared room, use `offline({ retire: true })` in the Astro config and remove the `enableOffline()` call. Keep serving `/offline.js` so returning browsers can retire the private cache. Leave the device database intact.

## Restarting the room in `/example/`

Each visit opens a private canvas. The page keeps the client queue and a SQLite database in memory. Setup, the visitor and the scripted planner use separate clients. All send messages to the same dedicated worker. No collaboration server receives them.

Pausing disconnects the client. Edits wait in the page until the connection resumes. `marks()` reads the visitor’s view, including pending strokes and their writers. A change to an existing mark appears immediately so the next key press can move it again. `saveState()` tells you whether those edits have reached the room. A visitor can draw into a blank slot while the planner is running. The planner leaves that mark alone.

`receipt()` replays the log in a fresh Blood core from a separately opened copy of the database. It includes only stored edits. If that read fails, retry the download. Do not send a saved edit again. If SQLite loses the answer to `COMMIT`, the journal reports [an unknown outcome](../../../../docs/rules.md) so the room can retry the same batch.

Restart terminates that worker. The page releases its claim, closes SQLite and opens the saved database bytes again. A new worker claims the canvas and reads its log. The visitor's client reconnects and resends unanswered edits. The room checks their IDs before saving anything twice.

Overlapping restarts share one attempt. A worker failure or a failed restart stops editing for this visit. Try downloading the saved drawing before starting a new one.

Each visit has one planner run with 40 slots. The setup marks are separate. The planner only changes the `ink` field, so [field undo](../../../../docs/rules.md#7-undo-of-a-run) applies. Keep each encoded stroke within 65,536 UTF-8 bytes. The setup, undo and receipt must each fit their respective message limits.

“Saved” lasts for this visit. Closing or reloading the page discards the database and any pending edits. The [process-kill test](../../../../examples/main-demo/test/kill.test.ts) checks a separate guarantee: recovery after a server process dies with storage on disk.
