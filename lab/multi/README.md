# Draw together on loopback

Run `pnpm exec vp test lab/multi lab/test/gesture.test.ts apps/www/test/shared.test.ts apps/www/test/artist.test.ts`
after building the pinned core. The browser tests start the same Astro drawing tools
with a separate entry point. Two browser profiles connect to a local SQLite room.
The normal website build still opens the private drawing.

`hosts.test.ts` sends the same two strokes and erase to the Node server and
the local `workerd` Durable Object. Both use SQLite. The test kills the
process after the first save and waits for the second stroke to reach the
test device before restarting. A new reader checks both strokes and the
erase. `editBytes` lists outgoing edit messages in order: first stroke,
offline stroke after reconnect, erase. `emptyJoinBytes` and `joinBytes` count
incoming protocol bytes through the first load of the writer and reader
respectively. `joinMs` includes opening the reader. `firstSaveBytes` counts
incoming writer bytes between loading and the first save. `remoteEraseBytes`
counts reader bytes from first load until the erase appears. These intervals
can include other protocol traffic. All counts exclude transport headers.
The fixtures use a single test identity. They do not exercise public access,
real browser storage or the hosted Cloudflare service.

`apps/www/test/worker-room.test.ts` loads the built page from local workerd.
The canvas Durable Object stores profile digests and the drawing in SQLite.
Two Chromium profiles draw, reconnect after a kill and reload. A third
profile opens the same drawing. The Worker accepts only HTTP on localhost.
The object signs a view and edit pass for the current history and position.
Each pass ends by the profile deadline. With `SHORT_PROFILE=yes` the server
gives the profile five seconds while the browser keeps its cookie. Both idle
tabs must disconnect and the same cookie must fail after restart.
The workerd room admits 16 live drawing connections. The test fills them
with one Chromium page and 15 protocol clients, then checks that another
returning visitor sees **Room full. Retrying…** and joins after a client leaves.
A first visit while full gets HTTP 503 without a cookie or a new profile row.
Reload to try again. Workerd counts a pending undo toward the 16 places
from the start of its history read. Node counts only visitor tabs here.
Opening sockets have a separate limit. Loading the HTML reserves no place.

Both hosts use the same relay for cursors and unfinished strokes. Each has
16 separate presence slots. The workerd object checks the visitor cookie
and closes presence sockets on rotation, expiry, removal or moderation.
While paused, it accepts reconnects and drops samples. Presence alone
cannot file a report. Slow readers still need testing on Cloudflare.

Only `operator-fixture.ts` exposes a local removal command to the test,
with a random key for that run. SQLite records the request ID and stops
issuing passes and closes the profile's sockets before the room ends access.
The operator must retry until the room answers `stored`. The test interrupts
the first attempt after the profile block, then kills workerd. A repeat after
restart must finish the removal exactly once. There is no
public operator service or artist here. Do not deploy it.

The same fixture records pause, resume, ink removal and report resolution
decisions in SQLite. Resolving a report closes only the matching reporter,
history, position and stroke. It leaves the drawing alone.
Each decision has a unique ID. A retry waits until the earlier decision
finishes and returns the current canvas state in `X-Canvas-State` without
applying an old pause again. A new action needs a new ID. The test
key stands in for the owner. The audit log records that role, the action,
the target and the time. Restarting restores the last pause or resume.

`ownerService` verifies the [Cloudflare Access assertion](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
against the configured issuer, application and owner. After sign-in, open
`/operator` to read reports or the audit log. Each button submits a same-origin
POST and displays the JSON response. Only decision and target headers reach
the drawing. The page has no scripts or controls that change the drawing.
If sign-in returns you to a report or audit URL, the browser goes back to
`/operator`. Press the button again to read the data.
The Worker logs a short reason for a rejected assertion. It omits the
assertion, account details and the provider’s error message.
The fixture's random key is for local tests only.

`apps/www/test/cutover.test.ts` switches the same origin from the private build
to the rehearsal. A returning browser fetches the shared page online, drops
the private page cache and keeps its IndexedDB drawing. The test switches back
to check that the original drawing is still there.

`apps/www/test/shared-offline.test.ts` builds a second shared version for the
next visit. The worker caches a static shell and the core, without fetching a
visitor cookie or keeping room data. After losing the connection, draw a line
and close the tab. A fresh tab can reopen the shell offline. Drawing stays
disabled until the room identifies the visitor. The visitor then reviews the
unsent line and can choose to send it once the room has checked its original id.
The test also crashes a Chromium renderer and reopens its profile. One case
holds the next IndexedDB transaction open after `put` succeeds. The page
still says “Saving…”. Only the first stroke survives the crash. A separate
case drops the save reply after another visitor sees the line. The next tab
resends the identical open edit, and both visitors see one line.

Two Chromium cases fill storage after the first offline stroke. One adds
an oversized write to the second transaction under a 1 MiB quota. The other
throws `QuotaExceededError` during the write. The dialog warns that closing
the page loses the second stroke. After reopening, the visitor can still
send the first stroke. These tests leave the browser profile intact.

## Personal undo

The Undo button and Ctrl or Command + Z use the last 100 confirmed gestures
in this tab. Reloading clears that list. A receipt identifies the gesture by
history and log position, even if the same batch contains newer edits.

The server reads the entry, checks the author and derives the previous ink.
It blanks a created stroke and restores an erased or moved stroke. A short
server run named `Undo stroke` checks the revision when it reads the stroke.
The core refuses the write if another writer changed the ink since that read.
This protects even an identical rewrite. The run adds start and end entries.

Node and workerd use the same inverse and save checks. In workerd the
temporary undo client needs a drawing seat. A full room returns “Undo busy”
and keeps the receipt. The client signs in for the visitor who requested the
undo, with a pass that ends by the visitor’s deadline.

For consecutive changes to one stroke the server checks up to 512 intervening
log entries (up to 4 MiB). Each later change must belong to the visitor and have a matching
undo that restored the previous ink. Another writer's change blocks undo even
if the ink looks the same. The rehearsal has no redo or persistent undo list.

## Replaying older ink

In workerd, reports and replay share the two slots for reading history.
`GET /replay/<position>` checks the visitor and history again after reading
SQLite. It excludes removed strokes even at earlier positions and tells the
browser not to cache the response. The workerd test removes a stroke while
another visitor is watching its creation, then checks both positions again
after restarting the object.

`hosts.test.ts` also saves 20 strokes large enough to trigger a snapshot in
workerd. It waits for the checker, saves a different stroke and restarts.
Replay at position 1 must read no snapshot parts. Replay at position 21 must
read the snapshot and include the later stroke. The test compares the IDs
and ink at both positions with the original edits. After the operator removes
the first stroke and the object restarts again, position 1 must be empty.
Position 21 and a new visitor's live drawing must show the other 20 strokes.

`archive.test.ts` compares a full replay with the room opening from a snapshot
verified by the checker. It writes one stroke 10 or 100 times over 90 simulated
days. The room reads the snapshot's last entry and two newer entries in either
case. A separate replay reads older positions from immutable files and the
tail from SQLite. Opening that archive reader still checks every segment.
The rehearsal keeps the entire SQLite log.

For a local rollover call `await room.readOnly(true)`, close the rehearsal,
then call `await archiveStopped(file)` from `rollover.ts` with the same SQLite
path. The journal requires exclusive access. The copy records its target in
the profiles database and advances only after rereading each published segment.
Retry the same command after interruption. Keep the `.archive` directory and
`.profiles.sqlite` file with the drawing.

Start the rehearsal again and call `await room.readOnly(false)` to verify the
archive and resume. Replay and personal undo read the archive before the live
tail. An incomplete copy or missing segment keeps the room view-only. Losing
a segment during a read also pauses the room. Restore the files and verify
again. If the files are lost, pause and stop the rehearsal, move any remaining
`.archive` directory aside and call `await archiveStopped(file, { rebuild: true })`.
This requires the complete journal with the original history ID. After an
interruption, retry with `archiveStopped(file)`. If the rebuild stopped before
recording its new target and a segment is still missing, move the new directory
aside and rebuild again. A restored journal with a different history ID stays
view-only. It needs review of the archive and moderation records before use.
The rehearsal does no pruning, background rollover or R2 upload.

Only the site owner may review reports, remove ink or pause the public
canvas. Review is manual with no promised response time. The queue keeps
the first report time in milliseconds since the Unix epoch, even after a
retry. Reports filed before timestamps were recorded have an unknown time.

Select a saved stroke and choose **Report selected stroke** in the menu.
Reports accept all object IDs of 1 to 64 UTF-8 bytes. `X-Canvas-Stroke`
uses `encodeURIComponent(id)` so whitespace and non-ASCII IDs survive HTTP.
The workerd queue and its operator commands use this same spelling. The
Node process methods and the removed list returned to tabs use the original ID.
In view-only mode, choose **Select a stroke to report** first. Selecting
ink this way leaves drawing, moving and erasing disabled.
Reports require a verified archive and a view that matches saved ink. If the
archive is unavailable the server refuses reports. The menu hides the action
while local changes differ from the saved drawing.
The server reads that position to find the writer. SQLite stores a reference
to the stroke and the reporter. A repeated report at the same position takes
one slot. The queue holds eight open reports per visitor and 256 in total.
After review, the operator can call `resolveReport(reporter, history, position, stroke)`
to free one slot. Retrying the same report leaves it closed. Resolving a report
does not change which ink is visible. SQLite retains the resolved references.

Only the rehearsal process can read `reports()` and call
`hideFromReplay(history, stroke)` for a reported stroke. This hides all
versions of that stroke from replay and reconnects everyone to clear open
replays. The personal undo endpoint checks the exclusion before opening a run and again
before sending an edit that restores ink. This leaves the live drawing and
the raw journal intact. An edit already sent can still land after the operator
gets confirmation. Direct room edits and run undo bypass this endpoint. Public use
must use the stronger removal below.

`removeInk(history, stroke)` on the Node rehearsal requires a report too.
It records the stroke ID across restores, then reopens the room. The server
keeps the original journal, snapshots and archives for restricted recovery.
Readers get empty ink for the stroke before the server groups entries or
splits a large one. This includes replaced values, deleted objects and run
undo. Replay and personal undo use the same exclusions. On reconnect the
page asks for removed IDs. When it learns of another removal, it rereads
the filtered history from the first entry so later edits agree with the
values they replace. Pending edits keep their IDs. Offline copies cannot
be recalled.

The workerd fixture verifies a report against the drawing at that position.
The room stores reports and exclusions in the same SQLite object as the drawing.
The browser test checks both open tabs and a new download after restart.

`access/operator.ts` accepts same-origin POST requests from the configured
Cloudflare Access owner. It permits only `reports` and `audit` by default.
Leave `OWNER_ACTIONS` unset until the owner has verified a real sign-in.
Disabling actions while paused leaves the room paused until actions are
enabled again and the owner resumes it. Both handlers must use the same
`CANVAS` namespace backed by the moderated `Canvas` class. A separate
namespace would show an empty queue and pause a different room.
The local test runs both handlers together and again as separate Workers.
In the split test `access/visitors.ts` owns `Canvas` and `Checker`. Only
`access/operator.ts` gets the owner configuration. It reaches the visitor
Worker’s `Canvas` through a cross-script binding. The test supplies its own
signing key and exercises pause, restart and retry with actions both disabled
and enabled. Neither `owner-fixture.ts`
nor `operator-fixture.ts` belongs in a deployment.

Public use still needs a hosted login check, independently stored audit records, bounded delivery
of exclusions, offline retry checks and hosted recovery tests.

## Artists

Each server owns one coordinator. Only the host may join a verified visitor.
The host gets the writer from the same cookie as the room connection. A visitor
chooses a name or asks for a free artist. The artist draws a procedural sketch
from a random seed. No model or provider runs in this exercise.

Runs that create nodes cannot be undone. The visitor reserves fresh blank nodes
in one edit. The artist then fills their ink fields. Stop keeps the saved lines.
Undo clears the fields the artist still owns, leaving later changes in place.
Blank nodes remain in history.

Keep this on loopback. Membership and reservations live in memory and disappear
on restart. Neither a provider nor a fallback timer may rely on them for durable
authorization. Before hosting, the room must reject stale generations and check
the current run and observed revision when committing each operation.

## Removing a visitor on loopback

Only the rehearsal process can call `readOnly(true)`. It saves the pause in
SQLite, stops the artists and reopens the room. Visitors reconnect with view
permission alone. `readOnly(false)` lets them reconnect with view and edit
permission. The pause applies across restarts. A visitor who was already
offline can still make local edits until the page learns about the pause.
The server refuses edits that reach it during the pause. They stay on the
device for review. Lifting the pause does not retry refused edits. Presence
connections stay open, but the server drops cursor and pen previews.

The Node rehearsal admits 16 drawing tabs and 16 separate presence connections.
Tabs sharing one profile each count. When drawing seats run out, first visits
get a 503 before a profile is created. A known visitor can reload. The WebSocket
checks again and tells a waiting tab to retry without joining the drawing.
A page load does not reserve a seat.
This is a local limit, not a measured public capacity.

The profile expires after 30 idle days. A top-level visit to the drawing
with a valid cookie renews the cookie and SQLite deadline on both hosts.
The shared offline worker marks forwarded document requests with
`X-Canvas-Visit: document` because `fetch` can lose the destination.
The marker alone grants no access.
Background fetches, socket reconnects and presence do not renew it.
Expiry leaves the shared history intact. Unsent edits stay on the device.
They must not move to a different writer without review.
Rows from before the rehearsal recorded deadlines count as expired. The browser
can rotate the cookie with a same-origin `POST /profile/rotate` and the header
`X-Canvas-Profile: rotate`. This closes the profile's current connections and
keeps the writer and current deadline.
While workerd saves the replacement, status checks for the old cookie
return 503 so open tabs keep retrying. The old cookie cannot join the room.
If the rotation response is lost, the old cookie no longer works. An expired
or unrecognized cookie gets a 403. Reload after another tab finishes rotating.
If the browser never received the replacement or still has a legacy cookie,
clearing that cookie starts a new profile and loses access to the previous one.

Only the process running the rehearsal can call `remove(writer)`. It stops
issuing passes for that profile and persists the request id before asking the
room to end access. If the answer is anything other than `stored`, the caller
must repeat the call with the same writer, also after a restart. A blocked
profile cannot reconnect, request replay or get a new cookie on reload.
When a drawing socket closes, the page checks `/profile/status`. After a 403
marked `X-Canvas-Profile: denied`, the page tries to reconnect so a replacement
cookie can arrive. Another marked refusal closes the drawing and shows
**Access denied**. A successful connection clears the first refusal.
An outage or an unmarked network error leaves offline editing and reconnects
available. The check neither creates nor renews a profile.
Clearing cookies can create a new profile. This does not qualify the room
for public use.
