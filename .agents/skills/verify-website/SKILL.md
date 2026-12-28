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

## Evidence

The [keyboard journey](../../../apps/www/test/website-play.ts) draws a stroke and moves five
feathers offline at 390 px. The view must fit the drawing from 170% to 100%.
With reduced motion, the agent cursor must stay hidden.
At 1280 px the mouse draws while the agent works. The [cursor check](../../../apps/www/test/website-agent.ts)
compares its position with the latest feather tip. Five drags and two successive nudges on
the last feather must appear while paused. Expect seven waiting edits before resume.
Both journeys restart the room and undo the agent. The [drawing check](../../../apps/www/test/website-drawing.ts)
compares visible paths with the static picture, then checks each saved stroke and its writer
against the download from the reopened journal. Expect 20 unchanged heart strokes, five moved
feathers, 35 empty slots, one undo and one freehand stroke.

Only local runs interrupt the core download. Check the static picture and source links
during loading, after failure and without JavaScript. Try again must open the canvas.
Reject an oversized pen stroke, then save a short line. The alert must clear and the page must
say “Saved in this tab”. The [worker check](../../../apps/www/test/worker-failure.ts) then interrupts the paused room.
Editing must stop and the saved drawing must still download.

The driver closes browsers and the local server. Keep the printed directory under
`.sanguine/evidence/website/`. It contains screenshots, receipts, browser versions,
response body bytes, time to the enabled Draw with agent button and failure traces.

## Red controls

After building locally, run `node apps/www/test/website.ts --red missing`.
Repeat with `--red writer` and `--red revision`. The first two alter a copy of the receipt.
Expect failures naming the edited stroke ID and, independently, a revision mismatch.
Set `PLAYWRIGHT_BROWSERS_PATH` to an empty directory for one run to check exit 2.
On an unexpected failure, compare the same case on the base branch and keep both reports.

## Scope

`synced-at`: `d8caf477dd35027d408ea25ab881c4a39e1874a2` for the [homepage](../../../apps/www/src/pages/index.astro),
[controls](../../../apps/www/src/studio.ts), [surface](../../../apps/www/src/drawing/surface.ts)
and [drawing room](../../../apps/www/src/room/ink.ts).

The [process-kill test](../../../examples/main-demo/test/kill.test.ts) checks a separate server.
This journey cannot prove process recovery, real Safari or phone behavior.
The [docs check](../../../apps/www/test/docs.ts) runs against the local build. The deployed review journey checks the docs link and private review only.
Review `synced-at`: `e2271481904783aaf6fc845e9fb019509e626d6c` for the [page](../../../apps/www/src/pages/review.astro) and [incident](../../../examples/review/incident.ts).
Update this skill with `sync-verify-skill` when the page, room or driver changes.
