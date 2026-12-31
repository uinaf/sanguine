import { expect, test } from "vite-plus/test";

import { weeksIn } from "./log.ts";
import { promiseOnSqlite } from "./places.ts";
import { lookFor, setStage } from "./stage.ts";
import { offline } from "./words.ts";

test("two changes left by a closed page name their cards, and each action works on its own", async () => {
  const { log, ann, other, open, kill, start } = await setStage(promiseOnSqlite);

  await other.closes();
  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await kill();
  expect(await lookFor(ann.status, "No connection")).toBe("No connection");
  await ann.sets("Choose the date", 30);
  await ann.sets("Find a stage", 30);
  expect(await lookFor(ann.status, offline)).toBe(offline);
  await ann.closes();
  await start();

  const next = await open();

  const first =
    'Not saved: week 30 for "Choose the date". This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work.';

  const second =
    'Not saved: week 30 for "Find a stage". This was never sent, because its page was closed. Send it now, or drop it. It can undo newer work. | Send again | Drop it';

  await expect
    .poll(
      async () => {
        const listed = await next.unsaved();

        return listed.includes(first) && listed.includes(second);
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  await next.presses("Enter", 'Send again: week 30 for "Choose the date"');
  await expect.poll(next.unsaved, { timeout: 15_000 }).toBe(second);
  expect(await lookFor(next.status, "Changes to review")).toBe("Changes to review");
  await next.clicks('Drop it: week 30 for "Find a stage"');
  await expect.poll(next.unsaved, { timeout: 15_000 }).toBe("");
  expect(await lookFor(next.status, "Saved")).toBe("Saved");
  await kill();
  expect(weeksIn(await log())["Choose the date"]).toBe(30);
  expect(weeksIn(await log())["Find a stage"]).toBe(10);
});
