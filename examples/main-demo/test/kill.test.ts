import { expect, test } from "vite-plus/test";

import { changesIn, linesIn, undosIn, weeksIn } from "./log.ts";
import { promiseOnSqlite, ways } from "./places.ts";
import { lookFor, setStage } from "./stage.ts";

const moved = 20;
const offline = "Kept on this device. No connection";

test.each(ways)("$name: a kill loses nothing of Ann and doubles nothing", async (way) => {
  const { log, ann, other, kill, start } = await setStage(way, moved);

  const byAnn = async () =>
    changesIn(await log()).flatMap(({ writer, week }) => (writer === "you" ? [week] : []));

  const countByAgent = async () => changesIn(await log()).length - (await byAnn()).length;
  const weekOf = (title: string) => async () => String((await other.weeks())[title]);

  await ann.clicks("Add 40 cards");
  await ann.clicks("Move every task one week later");
  expect(await lookFor(weekOf("Rent 240 chairs"), "11"), "the tenth card").toBe("11");

  await ann.sets("Choose the date", 20);
  expect(await lookFor(weekOf("Choose the date"), "20")).toBe("20");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");

  ann.goesDeaf();
  await ann.sets("Ask the neighbours", 21);
  expect(await lookFor(weekOf("Ask the neighbours"), "21"), "stored, and Ann hears nothing").toBe(
    "21",
  );
  expect(await ann.status()).toBe("Saving");
  expect(await lookFor(weekOf("Book first aid"), "11"), "the twentieth card").toBe("11");
  await kill();

  expect(await byAnn()).toEqual([20, 21]);
  expect(await countByAgent(), "what the agent changed before the kill").toBe(moved);
  expect(await lookFor(ann.status, offline), "without an answer").toBe(offline);
  await ann.sets("Write to the town", 22);

  await start();
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.sets("Draw the street plan", 23);
  await ann.sets("Find a stage", 24);
  expect(await lookFor(weekOf("Find a stage"), "24")).toBe("24");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  expect(await ann.run()).toBe(
    `Planner, for you: Move every task one week later. ${moved} cards. Not finished | Stop | Undo`,
  );

  await ann.clicks("Undo");

  const undone = `Planner, for you: Move every task one week later. Undone by you. Its changes to ${moved - 5} cards are undone. 5 cards stay as they are:`;

  expect(await lookFor(other.run, undone)).toBe(undone);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await kill();

  expect(await byAnn(), "each change of Ann, once and in order").toEqual([20, 21, 22, 23, 24]);
  expect(await countByAgent(), "what the agent changed after the kill").toBe(moved);

  const weeks = weeksIn(await log());

  expect(Object.values(weeks).filter((week) => week === 10)).toHaveLength(35);
  expect(await ann.weeks(), "what Ann sees").toEqual(weeks);
  expect(await other.weeks(), "what her second tab shows").toEqual(weeks);
});

test("an undo whose answer got lost with the server is there once, and the page says so", async () => {
  const { log, ann, other, kill, start } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  await ann.clicks("Move every task one week later");

  const finished = "Planner, for you: Move every task one week later. 40 cards. Finished | Undo";

  expect(await lookFor(ann.run, finished)).toBe(finished);

  ann.goesDeaf();
  await ann.clicks("Undo");

  const undone =
    "Planner, for you: Move every task one week later. Undone by you. Its changes to 40 cards are undone";

  expect(await lookFor(other.run, undone), "stored").toBe(undone);
  expect(await ann.run(), "Ann hears nothing").toContain("Undoing");
  await kill();
  expect(await lookFor(ann.status, offline)).toBe(offline);
  await start();
  expect(await lookFor(ann.run, undone)).toBe(undone);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await kill();
  expect(undosIn(await log())).toBe("1 undo, then nothing");
  expect(await ann.weeks()).toEqual(weeksIn(await log()));
});

test("a run whose agent died before its first change can be stopped, and the agent can start again", async () => {
  const { ann, log, slowDown, speedUp, kill, start } = await setStage(promiseOnSqlite);

  await kill();
  await slowDown(3);
  await start();
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks("Add 40 cards");
  await ann.clicks("Move every task one week later");

  const cutOff = "Planner, for you: Move every task one week later. 0 cards. Not finished | Stop";

  expect(await lookFor(ann.run, cutOff)).toBe(cutOff);
  await kill();
  expect(linesIn(await log()).map(({ kind }) => kind)).toEqual(["edit", "runStarted"]);
  await speedUp();
  await start();
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  expect(await ann.run()).toBe(cutOff);
  await ann.clicks("Stop");

  const stopped = "Planner, for you: Move every task one week later. 0 cards. Stopped by you";

  expect(await lookFor(ann.run, stopped)).toBe(stopped);
  await ann.clicks("Move every task one week later");

  const again = "Planner, for you: Move every task one week later. 40 cards. Finished | Undo";

  expect(await lookFor(ann.run, again)).toBe(again);
  await kill();
  expect(Object.values(weeksIn(await log())).every((week) => week === 11)).toBe(true);
});
