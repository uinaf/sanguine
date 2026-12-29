# Observe one shared pen stroke

After setup, build the pinned core and install Playwright Chromium as in
[website verification](../../.agents/skills/verify-website/SKILL.md). Run
`node apps/www/test/measure.ts` from the repository root. Keep all three JSON lines
with the revision and browser version. `dirty` means the checkout had changes
when the run began. Use a clean checkout for comparisons.

Each sample starts a fresh loopback rehearsal, SQLite file and two independent
Chromium contexts. Both pages use the [shared test build](../../apps/www/test/measure-site.ts)
at 1280 × 844. After the two cursors appear, Playwright draws the five mouse
positions from the website trace with Pen. The driver holds the button down
until both pages show the last point. It checks that the reader still has no
committed human stroke, releases the button, then compares the saved human marks and author.

Chromium timestamps the following events on one trace clock:

- `local` and `remoteUnfinished` start at the writer's final `pointermove`
  capture listener. `domMs` ends when a mutation observer finds the matching
  endpoint on the local preview or the peer's unfinished polyline.
- `commitAckMs` runs from `pointerup` capture to the writer showing **Saved**.
  It includes client work and the round trip. The server's SQLite commit time
  alone cannot be inferred from this interval.
- `remoteCommitted` starts at the same `pointerup`. Its `domMs` ends at the
  reader's first visible committed stroke from that writer.
- `nextPaintEndMs` uses each row's start and the end of the first Chromium
  `Paint` event starting after that DOM observation on the same renderer thread.
  Other content can paint too. Animation callbacks only give Chromium time to
  paint. Neither signal establishes which pixels reached a display.

The second sample without artists holds outgoing presence messages for 500 ms. The room socket
continues normally. Both unfinished remote intervals must increase by more than
half the injected delay. This checks sensitivity to the delay; it sets no
latency goal. To test the check, change the timer in `routeWebSocket` to zero
while keeping the declared delay. Expect `Unfinished ink did not register the
presence delay`. Restore the timer and rerun.

The artist sample runs without the delay. The reader summons Pip, Moss and Orbit
through the local procedural artist service. Each must put ink on the page before
the human stroke and add another stroke after the save. To check this, skip the
last summon and expect the wait for Orbit's first path to time out. This sample
measures drawing alongside three active runs. It excludes model inference.
It runs last by default. Alternate with `node apps/www/test/measure.ts --artists-first`
and repeat before comparing, since the first sample starts with a cold browser.
Presence sends samples every 100 ms, so the timing of one move within that
interval can change the observed delay by nearly 100 ms.

Tracing, SVG measurement, Playwright routing and the presence sampling interval
affect these observations. This short headless run cannot establish throughput,
latency percentiles, physical input latency, missed refreshes or 120 Hz delivery.

## Draw together for ten minutes

Run `node apps/www/test/crowd.ts --smoke` for two visitors over three seconds.
Omit `--smoke` for ten visitors over ten minutes. Each Chromium context draws
one stroke per second with ten mouse positions. The schedule starts together
and never shifts to accommodate slow input. A move issued a full slot late
counts as missed and fails the run. Falling a second behind at pen up stops it.

The driver checks each author's color, width, placement and pen path against
the scheduled points. It checks the stacking order by stroke ID and compares
all visible marks in screen order across visitors
and again in a fresh browser context after restarting the server. To check the
driver, add one pixel to the x coordinate only at tick 5 of `page.mouse.move`.
Expect `Wrong x at 4.5` at the midpoint. Restore the input and rerun.

`maxLagMs` measures lateness before issuing a mouse move. `sampledNodeRssBytes`
includes the driver, site build and local server, sampled at the start and
after pen up. It excludes Chromium. `checkedAfterMs` includes reading and
comparing all tabs after the last pen up. Each visitor's `samples` record
counts nonempty cursor messages sent and received by writer, including
unfinished strokes. The browser can combine several movements into a single
message. The run fails if a visitor hears nothing from any one of the others.
Stopping a run for lag writes partial counts and the revision to stderr.

`edits` counts binary drawing traffic in bytes and matches each outgoing edit
to its saved reply by client ID and edit number. `maxWaiting` counts distinct
edits awaiting replies. `maxReplyMs` uses the times Playwright reports the
frames to the driver. To check the count, omit the first saved reply from
`edits.saved` and expect `Missing save replies`.

`sampledQueuePeaks` reports the largest totals seen at the start and after each pen up on
the Node server. `drawingBytes` sums writable stream buffers and `presenceBytes`
sums WebSocket buffered amounts. `largestDrawingBytes` and `largestPresenceBytes`
give the largest single socket buffer seen on each channel. `closed` counts
browser socket closures from the start through the final heap samples. Even
if a reconnect restores the socket count, a closure fails the run.
A zero byte count can miss a burst between samples and says nothing
about kernel buffers or work still waiting inside the room. To check the
observation, omit registering drawing sockets and expect `Missing drawing sockets`.
Close one presence socket at the first pen up and expect `Socket closed during load`.

The heap samples measure JavaScript in each tab after joining and after
checking the drawings. They exclude native memory and do not force garbage
collection. `restartMs` measures opening the room again. `freshJoinMs` starts
at navigation in a new context and includes reading the confirmed drawing.

To check those failures, disable broadcasting in `relay.ts` and expect
`Missing peer samples`. Restore it, reverse the stroke order in `client.ts`
and expect `Wrong stacking order`. Restore the order before measuring.
The loopback exercise cannot establish hosted capacity.
