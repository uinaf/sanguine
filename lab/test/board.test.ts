import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, expect, test } from "vite-plus/test";

import {
  countWeeks,
  look,
  lookFor,
  movesIn,
  movesOf,
  weeksInFile,
  weeksOf,
  withBoard,
} from "./board.ts";
import { cleanUp, lockFile } from "./lab.ts";
import { newDatabase } from "./postgres.ts";

afterEach(cleanUp);

const limitMs = 90_000;

const storages = [
  { storage: "SQLite", place: async () => ({ env: {}, savedIn: undefined }) },
  {
    storage: "Postgres",
    place: async () => {
      const { url, entriesOf } = await newDatabase();

      return { env: { SANGUINE_POSTGRES: url }, savedIn: () => entriesOf("board") };
    },
  },
];

test.for(storages)(
  "on $storage, the planner leaves a card alone that cannot move",
  { timeout: limitMs },
  async ({ place }, { task }) => {
    const { env, savedIn } = await place();

    await withBoard(
      task.name,
      async ({ saved, opens }) => {
        const ann = await opens();

        await ann.clicks("Add 40 cards");
        await ann.sets(1, 52);
        expect(await lookFor(ann.status, "Saved")).toBe("Saved");
        await ann.clicks("Ask the planner");

        const wanted = "39 on week 11, 1 on week 52";

        expect(await lookFor(async () => countWeeks(weeksOf(await saved())), wanted)).toBe(wanted);
        expect(movesOf(await saved()).filter(({ card }) => card === "card-01")).toEqual([
          { writer: "ann", card: "card-01", week: 52 },
        ]);
      },
      env,
      savedIn,
    );
  },
);

test(
  "a planner that changed nothing says so and can be asked again",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const ann = await opens();
      const nothing = "The planner changed nothing. You can ask again.";

      await ann.clicks("Add 40 cards");

      for (let card = 1; card <= 40; card += 1) {
        await ann.sets(card, 52);
      }

      expect(await lookFor(() => countWeeks(weeksInFile(lab)), "40 on week 52")).toBe(
        "40 on week 52",
      );
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");
      await ann.clicks("Ask the planner");
      expect(await lookFor(ann.note, nothing)).toBe(nothing);
      expect(await ann.button("ask")).toBe("on");
    }),
);

test(
  "a planner that gave up does not say that it changed nothing",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(
      task.name,
      async ({ lab, opens }) => {
        const ann = await opens();
        const unknown = "No card has a week from the planner. You can ask again.";

        await ann.clicks("Add 40 cards");
        expect(await lookFor(ann.status, "Saved")).toBe("Saved");

        const unlock = lockFile(lab);
        const answer = ann.page.waitForResponse("**/board/agent");

        await ann.clicks("Ask the planner");
        await lookFor(ann.note, "The planner begins.");
        expect((await answer).status()).toBe(500);
        expect(await look(ann.note, (note) => note.endsWith("You can ask again."))).toBe(unknown);
        expect(await ann.button("ask")).toBe("on");
        unlock();

        const origin = `http://127.0.0.1:${lab.port}`;
        const next = await fetch(`${origin}/board/agent`, { method: "POST", headers: { origin } });

        expect(next.status === 409 ? "busy" : "free", "after it gave up").toBe("free");
      },
      { SANGUINE_AGENT_WAIT_MS: "1000" },
    ),
);

test(
  "a planner that lost its count in a restore lets the person ask again",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(task.name, async ({ opens }) => {
      const ann = await opens();
      const unknown = "No card has a week from the planner. You can ask again.";

      await ann.clicks("Add 40 cards");
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");
      await ann.page.route("**/board/agent", (request) => request.fulfill({ status: 204 }));
      await ann.clicks("Ask the planner");
      expect(await look(ann.note, (note) => note.endsWith("You can ask again."))).toBe(unknown);
      expect(await ann.button("ask")).toBe("on");
    }),
);

test(
  "a restore while the planner moves cards gives no count and keeps the weeks already saved",
  { timeout: limitMs },
  ({ task }) =>
    withBoard(
      task.name,
      async ({ lab, opens }) => {
        const ann = await opens();

        await ann.clicks("Add 40 cards");
        expect(await lookFor(ann.status, "Saved")).toBe("Saved");

        const answer = ann.page.waitForResponse("**/board/agent");

        await ann.clicks("Ask the planner");
        expect(
          await look(
            () => movesIn(lab).length,
            (n) => n > 0,
          ),
        ).toBeGreaterThan(0);

        using database = new DatabaseSync(join(lab.storage, "lab.db"), { timeout: 5000 });

        database.exec(`
          UPDATE canvas SET history = 'restored', extended = NULL, address = '', for_stop = 0,
            earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo',
              (SELECT head FROM log WHERE canvas = 'board' AND log = '')))
          WHERE id = 'board'`);

        const saved = movesIn(lab);
        const weeks = weeksInFile(lab);
        const note = `The planner set the week of ${saved.length} cards.`;

        expect(saved.length).toBeLessThan(40);
        expect((await answer).status()).toBe(204);
        expect(await lookFor(ann.status, "Nothing to save")).toBe("Nothing to save");
        expect(await look(ann.note, (text) => text.startsWith(note))).toContain(note);
        expect(await ann.weeks()).toEqual(weeks);
        expect(await ann.button("ask")).toBe("off");
        expect(movesIn(lab)).toEqual(saved);
      },
      { SANGUINE_AGENT_PAUSE_MS: "400" },
    ),
);

test(
  "only one planner works at a time, and none on top of its own work",
  {
    timeout: limitMs,
  },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const ann = await opens();
      const origin = `http://127.0.0.1:${lab.port}`;

      const ask = async (): Promise<string> => {
        const answer = await fetch(`${origin}/board/agent`, {
          method: "POST",
          headers: { origin },
        });

        return `${answer.status} ${await answer.text()}`.trim();
      };

      await ann.clicks("Add 40 cards");
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");

      await ann.sets(1, 52);
      expect(await lookFor(() => countWeeks(weeksInFile(lab)), "39 on week 10, 1 on week 52")).toBe(
        "39 on week 10, 1 on week 52",
      );

      const [one = "", other = ""] = (await Promise.all([ask(), ask()])).toSorted();

      expect([one.slice(0, 3), other.slice(0, 3)]).toEqual(["200", "409"]);
      expect(one, "the number of cards that it moved").toBe("200 39");
      expect(await ask(), "while the cards have its week").toBe("200 0");
      expect(movesIn(lab).filter(({ writer }) => writer !== "ann")).toHaveLength(39);
      expect(await lab.ends(5000), "no timer is left after the work").toBe("ended");
    }),
);

test(
  "the button that asks the planner comes back after a reload and after a kill",
  {
    timeout: limitMs,
  },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const ann = await opens();
      const button = () => ann.button("ask");

      await ann.clicks("Add 40 cards");
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");

      const unlock = lockFile(lab);

      await ann.clicks("Ask the planner");
      expect(await lookFor(button, "off"), "while the planner begins").toBe("off");
      await ann.page.reload();
      expect(await lookFor(button, "on"), "after a reload").toBe("on");

      const busy = "The planner was already at work when you asked. You can ask again.";

      await ann.clicks("Ask the planner");
      expect(await lookFor(ann.note, busy)).toBe(busy);
      await ann.page.reload();
      await lookFor(button, "on");
      expect(await lab.ends(5000), "the planner does not hold up the end").toBe("ended");
      unlock();
      await lab.start();
      expect(await lookFor(button, "on"), "after an end and a reload").toBe("on");
      expect(await ann.note(), "nobody asked on this page").toBe("");

      const lockedAgain = lockFile(lab);

      await ann.clicks("Ask the planner");
      expect(await lookFor(button, "off"), "while it begins again").toBe("off");
      await lab.kill();
      lockedAgain();
      await lab.start();
      expect(await lookFor(button, "on"), "after a kill alone").toBe("on");
      await ann.clicks("Ask the planner");
      expect(await lookFor(() => countWeeks(weeksInFile(lab)), "40 on week 11")).toBe(
        "40 on week 11",
      );
    }),
);

test(
  "nobody can ask the planner before the own changes are saved",
  {
    timeout: limitMs,
  },
  ({ task }) =>
    withBoard(task.name, async ({ lab, opens }) => {
      const ann = await opens();

      await ann.clicks("Add 40 cards");
      expect(await lookFor(ann.status, "Saved")).toBe("Saved");
      expect(await ann.button("ask")).toBe("on");
      await ann.goesDeaf();
      await ann.sets(1, 20);
      expect(await lookFor(ann.status, "Saving")).toBe("Saving");
      expect(
        `${await ann.button("ask")} (${await ann.note()})`,
        "while a change has no answer",
      ).toBe("off (Your changes are saved first.)");
      await ann.page.reload();
      expect(await lookFor(() => ann.button("ask"), "on"), "once it is saved").toBe("on");
      await lab.kill();
      await ann.sets(2, 20);
      expect(await lookFor(ann.status, "Not saved yet. No connection"), "not sent").toBe(
        "Not saved yet. No connection",
      );
      await ann.page.close();
      await lab.start();

      const next = await opens();
      const question = "Answer the question about your change first.";

      const note = await lookFor(next.note, question);

      expect(`${await next.button("ask")} (${note})`).toBe(`off (${question})`);
      await next.clicks("Try again");
      expect(await lookFor(() => next.button("ask"), "on"), "after the answer").toBe("on");
    }),
);
