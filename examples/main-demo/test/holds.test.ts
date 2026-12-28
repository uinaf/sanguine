import { expect, test } from "vite-plus/test";

import { browserName } from "../../../tools/browser.ts";

import { promiseOnSqlite, ways } from "./places.ts";
import { lookFor, setStage } from "./stage.ts";
import { askPlanner, moved, weekOf } from "./words.ts";

const held = "Choose the date";

const bothSdks = ways.filter(({ name }) => name.endsWith("SQLite"));

test("undo names the held field and says how to change it", async () => {
  const { ann, other } = await setStage(promiseOnSqlite);
  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(40))).toBe(moved(40));
  await ann.beginsToType(held);
  expect(await lookFor(ann.holds, held)).toBe(held);
  await other.clicks("Undo");
  await expect.poll(other.kept).toContain(held);
  expect(await other.kept()).toBe(
    `${held}: week 11 stayed because the card was held. You can change it by hand.`,
  );
});

test.each(bothSdks)(
  "$name: an agent waits for a card that Ann types in, and moves it after she lets go",
  async (way) => {
    const { ann, other, printed } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");
    await ann.beginsToType(held);
    expect(await lookFor(ann.holds, held)).toBe(held);
    await other.clicks(askPlanner);
    expect(await lookFor(weekOf(other, "Thank everybody"), "11")).toBe("11");
    expect(await weekOf(other, held)(), "the card in her hand").toBe("10");
    await ann.endsWith(" soon");
    expect(await lookFor(ann.holds, "")).toBe("");
    expect(await lookFor(weekOf(other, `${held} soon`), "11")).toBe("11");
    expect(await lookFor(other.run, moved(40))).toBe(moved(40));
    expect(printed()).not.toContain("Left out");
  },
);

test.each(bothSdks)(
  "$name: an agent leaves out a card that Ann keeps in her hand, and says why",
  async (way) => {
    const { ann, other, printed } = await setStage(way);

    await ann.clicks("Add 40 cards");
    expect(await lookFor(ann.status, "Saved")).toBe("Saved");

    const before = await other.leftOf(held);

    await ann.drags(held, 40);
    expect(await lookFor(ann.holds, held)).toBe(held);
    await other.clicks(askPlanner);
    expect(await lookFor(other.run, moved(39))).toBe(moved(39));
    await expect.poll(printed).toContain(`Left out 1 card, because somebody held it: ${held}`);
    expect(await ann.leftOf(held), "she sees it move").toBe(before + 40);
    expect(await other.leftOf(held), "nobody else does yet").toBe(before);
    await ann.drops();
    expect(await lookFor(async () => String(await other.leftOf(held)), `${before + 40}`)).toBe(
      `${before + 40}`,
    );
    expect(await lookFor(ann.holds, "")).toBe("");
    expect(await weekOf(other, held)()).toBe("10");
  },
);

test("a card stays in the hand when Ann types in its title and then drags it", async () => {
  const { ann, other, printed } = await setStage(promiseOnSqlite);
  const title = `${held} soon`;

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  await ann.types(" soon");
  expect(await lookFor(ann.holds, held)).toBe(held);
  await ann.drags(held, 40);
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(39)), "the card in her hand").toBe(moved(39));
  expect(await weekOf(other, title)()).toBe("10");
  await expect.poll(printed).toContain(`because somebody held it: ${title}`);
  expect(await ann.holds()).toBe(title);
  await ann.drops();
  expect(await lookFor(ann.holds, "")).toBe("");
});

test("a card that loses pointer capture gives its hold back and stops looking grabbed", async () => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");

  const before = await ann.leftOf(held);

  await ann.drags(held, 40);
  expect(await lookFor(ann.holds, held)).toBe(held);
  expect(await lookFor(() => ann.cursorOf(held), "grabbing")).toBe("grabbing");
  expect(await ann.leftOf(held), "she sees it move").toBe(before + 40);

  await ann.losesCapture();

  expect(await lookFor(ann.holds, "")).toBe("");
  expect(await lookFor(() => ann.cursorOf(held), "grab")).toBe("grab");
  expect(await lookFor(async () => String(await ann.leftOf(held)), `${before}`)).toBe(`${before}`);
  await ann.drops();
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(40))).toBe(moved(40));
});

test("a tab in the background gives its card back, and holds it again when Ann is back", async () => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  expect(await lookFor(ann.holds, held)).toBe(held);
  await ann.turns("hidden");
  expect(await lookFor(ann.holds, "")).toBe("");
  await other.clicks(askPlanner);
  expect(await lookFor(other.run, moved(40))).toBe(moved(40));
  await ann.turns("visible");
  expect(await lookFor(ann.holds, held), "the cursor is still in the title").toBe(held);
  await other.clicks(askPlanner);
  expect(await lookFor(weekOf(other, "Thank everybody"), "12")).toBe("12");
  expect(await weekOf(other, held)()).toBe("11");
});

const endings =
  browserName() === "chromium" ? (["dies", "freezes"] as const) : (["freezes"] as const);

test.for(endings)("a page that %s gives its card back after 4 seconds at most", async (how) => {
  const { ann, other } = await setStage(promiseOnSqlite);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.beginsToType(held);
  expect(await lookFor(ann.holds, held)).toBe(held);
  await other.clicks(askPlanner);
  expect(await lookFor(weekOf(other, "Thank everybody"), "11")).toBe("11");
  expect(await weekOf(other, held)()).toBe("10");
  await ann[how]();

  const since = performance.now();

  expect(await lookFor(weekOf(other, held), "11")).toBe("11");
  expect(performance.now() - since, "how long the agent waited").toBeLessThan(5000);
});
