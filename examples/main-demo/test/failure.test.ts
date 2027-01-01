import { RunEnd } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { readEntries } from "../../../packages/core/test/words.ts";
import { failingPlanners } from "./places.ts";
import { lookFor, setStage } from "./stage.ts";
import { askPlanner } from "./words.ts";

test.each(failingPlanners)("$name: a planner fault leaves a failed run with undo", async (way) => {
  const { ann, other, kill, log, start, open } = await setStage(way, 1);
  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks(askPlanner);
  const failed = `Planner, for you: ${askPlanner}. 1 card. Failed | Undo`;
  await expect.poll(other.run).toMatch(/Failed|Finished/u);
  expect(await other.run()).toBe(failed);
  expect(await lookFor(ann.run, failed)).toBe(failed);
  await kill();

  const ends = readEntries(await log()).flatMap(({ kind }) =>
    kind.case === "runEnded" ? [kind.value.reason] : [],
  );

  expect(ends).toEqual([RunEnd.failed]);
  await start();
  const reopened = await open();
  expect(await lookFor(reopened.run, failed)).toBe(failed);
  await reopened.clicks("Undo");
  await expect.poll(reopened.run).toContain("Its changes to 1 card are undone");
});
