import { afterEach, expect, test } from "vite-plus/test";

import { mark } from "../guard/main-demo.ts";
import { countWeeks, look, lookFor, movesIn, weeksInFile, withBoard } from "./board.ts";
import { cleanUp } from "./lab.ts";
import { playDemo, stepCount } from "./main-demo.ts";

afterEach(cleanUp);

const limitMs = 90_000;

test("the main demo gets exactly as far as its mark", { timeout: limitMs }, async ({ task }) => {
  const outcome = await withBoard(task.name, playDemo);

  console.log(`main demo: ${outcome.reached} of ${stepCount}. Next: ${outcome.next}`);
  expect(outcome).toEqual(mark);
});

test(
  "a kill stops the planner for good, and each change of Ann is there once",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(
      task.name,
      async ({ lab, opens }) => {
        const [ann, other] = [await opens(), await opens()];
        const annsMoves = () => movesIn(lab).filter(({ writer }) => writer === "ann");
        const countPlanner = () => movesIn(lab).length - annsMoves().length;

        await ann.clicks("Add 40 cards");
        await ann.clicks("Ask the planner");
        await look(countPlanner, (count) => count >= 8);

        await ann.sets(1, 20);
        expect(await lookFor(ann.status, "Saved")).toBe("Saved");

        await ann.goesDeaf();
        await ann.sets(2, 20);
        await look(annsMoves, ({ length }) => length === 2);
        await lab.kill();

        const before = countPlanner();

        expect(before < 40 ? "in the middle" : "at the end", "when the kill came").toBe(
          "in the middle",
        );
        expect(await lookFor(ann.status, "Saving. No connection"), "without an answer").toBe(
          "Saving. No connection",
        );

        await ann.sets(3, 20);
        await lab.start();
        await lookFor(ann.status, "Saved");
        await ann.sets(4, 20);
        await ann.sets(5, 20);
        expect(await lookFor(ann.status, "Saved")).toBe("Saved");
        expect(await lookFor(other.status, "Nothing to save")).toBe("Nothing to save");

        expect(annsMoves().map(({ card, week }) => `${card} on ${week}`)).toEqual([
          "card-01 on 20",
          "card-02 on 20",
          "card-03 on 20",
          "card-04 on 20",
          "card-05 on 20",
        ]);
        expect(countPlanner() === before ? "nothing" : "more", "what the planner did then").toBe(
          "nothing",
        );
        expect(await ann.button("ask"), "the button that asks the planner again").toBe("off");

        const file = weeksInFile(lab);

        await lookFor(async () => countWeeks(await other.weeks()), countWeeks(file));
        expect(await ann.weeks(), "what Ann sees").toEqual(file);
        expect(await other.weeks(), "what her second tab shows").toEqual(file);
      },
      { SANGUINE_AGENT_PAUSE_MS: "200" },
    ),
);

test("the planner leaves a card alone that cannot move", { timeout: limitMs }, ({ task }) =>
  withBoard(task.name, async ({ lab, opens }) => {
    const ann = await opens();

    await ann.clicks("Add 40 cards");
    await ann.sets(1, 52);
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await ann.clicks("Ask the planner");

    const wanted = "39 on week 11, 1 on week 52";

    expect(await lookFor(() => countWeeks(weeksInFile(lab)), wanted)).toBe(wanted);
    expect(movesIn(lab).filter(({ card }) => card === "card-01")).toEqual([
      { writer: "ann", card: "card-01", week: 52 },
    ]);
  }),
);
