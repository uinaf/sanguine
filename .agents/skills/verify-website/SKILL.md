---
name: verify-website
description: Check the drawing, room restart, selective undo and incident review on a built website or a specific deployment.
---

# Verify the website

## Run

From a clean checkout, follow [setup](../../../AGENTS.md#run), then run:

```sh
pnpm --dir apps/www exec playwright install --with-deps chromium firefox webkit
pnpm exec vp run @sanguine.build/blood#build
pnpm --dir apps/www run verify
node apps/www/test/website.ts
```

The [driver](../../../apps/www/test/website.ts) serves the Astro build on a free loopback port.
It checks the page revision against `HEAD` before interacting. Each case gets a new browser context.
Expect exit 0 and results for Chromium, Firefox and Playwright WebKit.
Exit 2 means a prerequisite prevented the check from running. Follow the browser diagnostic.

For an approved deployment, use its exact origin and full commit from the deployment record:

```sh
node apps/www/test/website.ts --url "$ORIGIN" --revision "$SHA"
```

Report preview and production separately. Stop on a redirect or revision mismatch.

## Incident review

Run the [review driver](../../../apps/www/test/review.ts) on the same build. For a local build omit both flags.

```sh
for engine in chromium firefox webkit; do
  SANGUINE_BROWSER="$engine" node apps/www/test/review.ts --url "$ORIGIN" --revision "$SHA" || exit $?
done
```

At 390 and 1280 px, follow the docs link, comment and approve revision 1.
The status stays “Investigating”. Show the next on-call edit. Expect “Errors recurring”,
“Approval outdated” and no Approve button. Reload, request changes and check that the comment is gone.
Keep the screenshots in `.sanguine/evidence/review/`. Only same-origin GET requests are allowed.
The [shared example](../../../examples/review/README.md) runs separately on loopback. Never deploy that server.

## Homepage and example

The [homepage check](../../../apps/www/test/website-home.ts) opens `/` with and without
JavaScript. It compares all 60 original paths, taps the labels and controls, erases over
the artwork, draws, undoes and redoes. It compares live rotation with a fresh landscape
page and checks the saved stroke after reload and tab reopen. A separate browser context
must stay empty. Block opening IndexedDB and fail a write, then retry both. The screenshots
and any failure trace use the `-home` prefix after the engine name. This covers local
storage in one profile.

The [offline check](../../../apps/www/test/offline.ts) launches Chromium seven times with the
same profile. Save online, close the browser and open offline. Draw again. Check both strokes
online. Undo, reject a mixed update and a blocked cache, then redo offline. Delete the cache
and reopen online. Check both strokes and cache recovery. Upgrade with two tabs open, reopen
offline and retire the worker. Check the drawing and an unrelated cache survive retirement.
This covers a clean browser exit.
Process death and shared hosting need separate evidence.

## Scripted example at `/example/`

The [keyboard journey](../../../apps/www/test/website-play.ts) draws a stroke and moves five
feathers offline at 390 and 1280 px. Fit the drawing and zoom in with the keyboard.
Starting the agent must return from 170% on mobile or 120% on desktop to 100%.
With reduced motion, the agent cursor must stay hidden. Pen starts selected with red ink.
At both widths, tap Pen and the canvas with touch emulation. Check that the red mark
lands at the tap and that the canvas has no pointer focus outline. Tap Hand, tap the
canvas and send a horizontal wheel event. Starting the agent must preserve the opening
view (99% at 390 px, 84% at 1280 px). A real pan must still trigger Fit.
Choose white ink from the toolbar swatch for the keyboard and mouse traces.
Keyboard activation must leave a visible focus outline on the canvas.
At 1280 px the mouse draws while the agent works. The [cursor check](../../../apps/www/test/website-agent.ts)
compares its position with the latest feather tip. Five drags and two successive nudges on
the last feather must appear while paused. Expect seven waiting edits before resume.
Both journeys restart the room and undo the agent. The [drawing check](../../../apps/www/test/website-drawing.ts)
compares visible paths with the static picture, then checks each saved stroke and its writer
against the download from the reopened journal. Expect 20 unchanged heart strokes, five moved
feathers, 35 empty slots, one undo and one freehand stroke.

Run `pnpm exec vp test apps/www/test/surface.test.ts`. The [surface tests](../../../apps/www/test/surface.test.ts)
reverse a pan and a zoom and check the view after resizing. In the static artwork fixture,
selecting or erasing the heart and wings must produce no edit. Draw and erase at negative
coordinates after panning and zooming. In the private exercise, a feather must still move.
With 100, 1,000 and 10,000 strokes, erasing the first must remove one group without
rewriting later paths or losing keyboard focus. These counts do not measure frame rate.

Local Chromium opens the palette at 568×320, 667×375, 844×501 and 1024×600.
The disclosure, hint, action, toolbar and palette must clear the heart and wings.
Tap white ink and check that it becomes selected.

Local Chromium also runs with browser scrollbars enabled. The artwork and tools
must stay still when the scrollbar disappears. Only local runs interrupt the core download.
Check the static picture and source links
during loading, after failure and without JavaScript. Try again must open the canvas.
Reject an oversized pen stroke, then save a short line. The alert must clear and the page must
say “Saved in this tab”. The [worker check](../../../apps/www/test/worker-failure.ts) then interrupts the paused room.
Editing must stop and the saved drawing must still download.

The driver closes browsers and the local server. Keep the printed directory under
`.sanguine/evidence/website/`. It contains screenshots, receipts, browser versions,
response body bytes, time to the enabled Draw with agent button and failure traces.

## Compare the local scripted example

After the builds above, run `node apps/www/test/website.ts --compare` on an idle machine.
The [baseline](../../../apps/www/test/website-baseline.json) records one local run at the
listed revision. Compare the same browser versions, tracing on, at 390 and 1280 × 844.
To reproduce it, build that revision and run the driver without flags. A missing baseline
row or a different browser version prevents comparison (exit 2).
To refresh it after reviewing a change, copy `baseline.json` from a successful local run
without red controls and format it with `pnpm exec vp fmt apps/www/test/website-baseline.json`.

- `firstFrameMs` runs from navigation to the first animation callback. `readyMs` runs
  from the driver's navigation call until Playwright sees Draw with agent enabled.
  Only `--compare` and `--red delay` flag increases over 500 ms in either time.
  This leaves room for scheduling and locator polling. Repeat an unexpected slowdown.
- `first`, `ready` and the delayed cases (`held`, `unavailable`, `retry`) give the bounds
  of the skull, heart, wings and drawing tools. For the reference without JavaScript,
  wait for the load event and check that the stylesheet positioned the drawing.
  Keep recording the first animation frame on the interactive page.
  A missing element or movement over half a CSS pixel fails the run. Check again after
  Inter and OpenMono load. The white wings preview the agent's work; the room starts
  with only the 20 heart strokes.
- `transferBytes` sums Playwright's HTTP response headers and encoded bodies at readiness.
  Compare within one engine. `intervalsMs` records animation callbacks during the fixed
  [pen input](../../../apps/www/test/website-trace.ts): keyboard at 390, mouse at 1280.
  Neither measure establishes presented frames, input latency or 120 Hz performance.
- The expected white line comes from the fixed input. Only its generated ID comes from
  the page. Check the whole curve after drawing, restart, undo and in the downloaded journal.

## Red controls

After building locally, run `node apps/www/test/website.ts --red missing`.
Repeat with `--red writer` and `--red revision`. The first two alter a copy of the receipt.
Expect failures naming the edited stroke ID and, independently, a revision mismatch.
`--red drop` omits the mouse sample at (576, 166) while preserving both endpoints.
Expect `Pen trace` to name the stroke and show both paths. `--red mark` removes the entire
line after restart. Expect `restarted` to name the missing stroke. `--red delay` holds the core
request for two seconds. Expect `readyMs` to exceed the baseline.
`--red jump` moves the toolbar down 12 CSS pixels at readiness. Expect `tools moved`.
Set `PLAYWRIGHT_BROWSERS_PATH` to an empty directory for one run to check exit 2.
On an unexpected failure, compare the same case on the base branch and keep both reports.

## Scope

Driver `synced-at`: `27f277181bbc03ea539a23c4b5778903f9bd3efd` for the [static reference](../../../apps/www/test/website.ts).

`synced-at`: `0b1d2cbf9b7d023054759fae5ccfc899512ee1ed` for the [homepage](../../../apps/www/src/pages/index.astro),
[private drawing](../../../apps/www/src/canvas.ts), [example](../../../apps/www/src/studio.ts), [surface](../../../packages/client/src/editor/surface.ts)
and [drawing room](../../../apps/www/src/room/ink.ts).

The [process-kill test](../../../examples/main-demo/test/kill.test.ts) checks a separate server.
This journey cannot prove process recovery, real Safari or phone behavior.
The [docs check](../../../apps/www/test/docs.ts) runs against the local build. The deployed review journey checks the docs link and private review only.
Review `synced-at`: `e2271481904783aaf6fc845e9fb019509e626d6c` for the [page](../../../apps/www/src/pages/review.astro) and [incident](../../../examples/review/incident.ts).
Update this skill with `sync-verify-skill` when the page, room or driver changes.
