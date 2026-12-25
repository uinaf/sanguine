import { expect, test } from "vite-plus/test";

import { weeksIn } from "./log.ts";
import { ways } from "./places.ts";
import { lookFor, setStage } from "./stage.ts";
import { playSteps, steps } from "./steps.ts";

const mark = { reached: 9, next: "nothing" };

test.each(ways)("the main demo with $name gets exactly as far as its mark", async (way) => {
  expect(await playSteps(steps, await setStage(way))).toEqual(mark);
});

const onPostgres = ways.filter(({ name }) => name.endsWith("Postgres"));

test.each(onPostgres)(
  "with $name, the agent leaves out a card that Ann just changed, and says so",
  async (way) => {
    const { ann, other, kill, log, printed, slowDown, isInside } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await slowDown(2, 3);
    await ann.clicks("Move every task one week later");
    await expect.poll(isInside, { timeout: 10_000 }).toBe(true);
    await ann.sets("Choose the date", 20);

    const told = "Left out 1 card, because somebody changed it: Choose the date";
    const finished = "Planner, for you: Move every task one week later. 39 cards. Finished | Undo";

    expect(await lookFor(other.run, finished)).toBe(finished);
    await expect.poll(printed).toContain(told);
    expect(printed().split("Left out")).toHaveLength(2);
    await kill();

    const { "Choose the date": hers, ...others } = weeksIn(await log());

    expect(hers).toBe(20);
    expect(new Set(Object.values(others))).toEqual(new Set([11]));
  },
);
