import type { Page } from "playwright";
import { expect, test } from "vite-plus/test";

import {
  addCard,
  type BoardScene,
  card,
  cardBoxes,
  deleteCard,
  dragByPixels,
  drawStroke,
  editTitle,
  focusTitle,
  moveCardTo,
  releaseHold,
  runItem,
  saveShot,
  titleBox,
  titles,
  verifyPageMatchesLog,
  waitPagesAgree,
  waitRunFinished,
  waitSaved,
  waitStatus,
  withBoard,
} from "./harness.ts";
import { cardsIn, kindsIn, type Log, strokesIn } from "./log.ts";
import { until } from "./wait.ts";
import { Board } from "../board.ts";

const journey = "a shared board keeps cards and ink through a hold, an offline move and a kill";

const byTitle = (log: ReadonlyArray<Uint8Array>) =>
  Object.fromEntries(cardsIn(log).map((each) => [each.title, each]));

const close = (one: number, other: number): boolean => Math.abs(one - other) < 1.5;

test(journey, { timeout: 120_000 }, ({ task }) =>
  withBoard(task.name, async ({ app, openProfile, note, readLog }) => {
    note("step a: Ann adds cards, edits one title and deletes one");
    const ann = (await openProfile("ann")).page;

    for (let at = 1; at <= 21; at += 1) {
      await addCard(ann);
    }

    await waitSaved(ann);
    await editTitle(ann, "Card 1", "Launch plan");
    await deleteCard(ann, "Card 21");
    await waitSaved(ann);

    note("step a: Escape in a title discards the draft");
    const launch = titleBox(ann, "Launch plan");

    await launch.fill("Not the launch plan");
    await launch.press("Escape");
    await until(
      () =>
        ann.evaluate(() => ({
          focused: document.activeElement?.getAttribute("aria-label") ?? "",
          values: [...document.querySelectorAll("input")].map((input) => input.value),
        })),
      ({ focused, values }) =>
        focused === "Title of Launch plan" &&
        values.includes("Launch plan") &&
        !values.includes("Not the launch plan"),
      "Escape to keep the saved title focused",
      3000,
    );
    await waitSaved(ann);

    const expectedTitles = [
      "Launch plan",
      ...Array.from({ length: 19 }, (_, at) => `Card ${at + 2}`),
    ].toSorted();

    expect((await titles(ann)).toSorted(), "the cards that Ann has").toEqual(expectedTitles);

    note("step a: Ben opens his own profile and sees Ann's cards");
    const benProfile = await openProfile("ben");
    const ben = benProfile.page;

    await waitSaved(ben);
    expect((await titles(ben)).toSorted(), "the cards that Ben sees").toEqual(expectedTitles);

    note("step a: Ben draws a line");
    await drawStroke(ben);
    await waitSaved(ben);

    await until(
      () => ann.getByRole("button", { name: /^Stroke \d+, /u }).count(),
      (count) => count === 1,
      "Ann to see Ben's line",
    );
    await until(
      () => ben.getByRole("button", { name: /^Stroke \d+, /u }).count(),
      (count) => count === 1,
      "Ben to see his line",
    );
    expect(
      await ann.evaluate(() => {
        const ink = document.querySelector('[role="button"][aria-label^="Stroke "] [data-ink]');

        return ink === null ? "" : getComputedStyle(ink).stroke;
      }),
      "Ben's line has the text colour on Ann's board",
    ).toBe(await ann.evaluate(() => getComputedStyle(document.documentElement).color));
    await ben.getByRole("button", { name: "Select", exact: true }).click();

    note("step b: Ann holds Card 2 while the agent organizes the cards");
    const beforeAgent = await cardBoxes(ann);

    await focusTitle(ann, "Card 2");
    await ben.getByRole("button", { name: "Organize the cards into groups", exact: true }).click();
    const heldTitle = titleBox(ann, "Card 2");

    await heldTitle.press("End");
    await ann.keyboard.type(" held");
    expect(await heldTitle.inputValue(), "the held title takes typing").toBe("Card 2 held");
    await heldTitle.press("Escape");
    expect(await heldTitle.inputValue(), "Escape keeps the saved title while held").toBe("Card 2");
    await waitRunFinished(ben);
    await waitRunFinished(ann);
    await waitSaved(ann);

    const afterAgent = await cardBoxes(ann);

    expect(close(afterAgent["Card 2"].x, beforeAgent["Card 2"].x), "the held card's x").toBe(true);
    expect(close(afterAgent["Card 2"].y, beforeAgent["Card 2"].y), "the held card's y").toBe(true);

    const movedByAgent = Object.entries(beforeAgent).filter(([title, was]) => {
      if (title === "Card 2") {
        return false;
      }

      const now = afterAgent[title];

      expect(now, `${title} after the agent`).toBeDefined();

      return !close(now.x, was.x) || !close(now.y, was.y);
    });

    expect(movedByAgent.length, "cards moved by the agent").toBeGreaterThan(10);

    await card(ann, "Card 2").getByText("Agents wait").waitFor();
    await releaseHold(ann);
    note("step b: the agent finished and Ann let go");

    note("step c: Ann moves three cards, one back to where it was before the agent");
    const arranged = await cardBoxes(ann);

    await moveCardTo(ann, "Card 3", {
      x: arranged["Card 3"].x + 90,
      y: arranged["Card 3"].y + 35,
    });
    await moveCardTo(ann, "Card 4", {
      x: arranged["Card 4"].x - 70,
      y: arranged["Card 4"].y + 50,
    });
    await moveCardTo(ann, "Card 5", {
      x: beforeAgent["Card 5"].x,
      y: beforeAgent["Card 5"].y,
    });
    await waitSaved(ann);

    const moved = await cardBoxes(ann);

    expect(close(moved["Card 5"].x, beforeAgent["Card 5"].x), "Card 5's x before the agent").toBe(
      true,
    );
    expect(close(moved["Card 5"].y, beforeAgent["Card 5"].y), "Card 5's y before the agent").toBe(
      true,
    );
    expect(!close(moved["Card 3"].x, arranged["Card 3"].x), "Card 3 moved").toBe(true);
    expect(!close(moved["Card 4"].x, arranged["Card 4"].x), "Card 4 moved").toBe(true);
    await waitPagesAgree(ann, ben);

    note("step d: Ben goes offline, moves Card 6 and comes back");
    const annBeforeOffline = await cardBoxes(ann);
    const benCardBefore = await card(ben, "Card 6").boundingBox();

    await benProfile.goOffline();
    await dragByPixels(ben, "Card 6", -80, -50);
    await waitStatus(ben, "Kept on this device");

    const benCardOffline = await card(ben, "Card 6").boundingBox();
    const annCardOffline = await card(ann, "Card 6").boundingBox();

    if (benCardBefore === null || benCardOffline === null || annCardOffline === null) {
      throw new Error("Card 6 is not visible while Ben is offline");
    }

    expect(
      !close(benCardOffline.x, benCardBefore.x) || !close(benCardOffline.y, benCardBefore.y),
      "Ben sees his offline move",
    ).toBe(true);
    expect(
      close(annCardOffline.x, annBeforeOffline["Card 6"].x),
      "Ann's Card 6 x while offline",
    ).toBe(true);
    expect(
      close(annCardOffline.y, annBeforeOffline["Card 6"].y),
      "Ann's Card 6 y while offline",
    ).toBe(true);

    await benProfile.comeOnline();
    await waitSaved(ben);
    await waitPagesAgree(ann, ben);

    const benCardOnline = await card(ben, "Card 6").boundingBox();
    const annCardOnline = await card(ann, "Card 6").boundingBox();

    if (benCardOnline === null || annCardOnline === null) {
      throw new Error("Card 6 is not visible after Ben reconnects");
    }

    expect(
      close(benCardOnline.x, benCardOffline.x) && close(benCardOnline.y, benCardOffline.y),
      "Ben's offline move stays",
    ).toBe(true);
    expect(
      close(annCardOnline.x, benCardOffline.x) && close(annCardOnline.y, benCardOffline.y),
      "Ann sees Ben's offline move",
    ).toBe(true);
    note("step d: Ben's offline move arrived");

    note("step e: the server is killed and starts again on the same file");
    await app.kill();
    await waitStatus(ann, "No connection");
    await waitStatus(ben, "No connection");

    const beforeRestart = cardsIn(readLog());

    expect(beforeRestart, "the cards on disk before the restart").toHaveLength(20);
    expect(strokesIn(readLog()), "the strokes on disk before the restart").toHaveLength(1);

    await app.start();
    await waitSaved(ann);
    await waitSaved(ben);
    await waitPagesAgree(ann, ben);

    note("step f: a fresh third profile shows the same board as the log");
    const fresh = (await openProfile("fresh")).page;

    await waitSaved(fresh);
    await waitPagesAgree(ann, fresh);
    await waitPagesAgree(ben, fresh);

    await app.kill();

    const log = readLog();

    await verifyPageMatchesLog(ann, log);
    await verifyPageMatchesLog(ben, log);
    await verifyPageMatchesLog(fresh, log);
    expect(cardsIn(log), "the cards on disk").toHaveLength(20);
    expect(strokesIn(log), "the strokes on disk").toHaveLength(1);

    await app.start();
    await waitSaved(ann);
    await waitSaved(ben);
    await waitSaved(fresh);

    await fresh.setViewportSize({ width: 390, height: 844 });

    const underPanel = await fresh.evaluate(() => {
      const panel = document.querySelector(".board-panel")?.getBoundingClientRect();

      if (panel === undefined) {
        return ["no board panel"];
      }

      return [...document.querySelectorAll("article.card, button, input")]
        .filter((node) => node.closest(".board-panel") === null)
        .flatMap((node) => {
          const box = node.getBoundingClientRect();

          const overlaps =
            box.width > 0 &&
            box.height > 0 &&
            box.left < panel.right &&
            box.right > panel.left &&
            box.top < panel.bottom &&
            box.bottom > panel.top;

          return overlaps
            ? [node.getAttribute("aria-label") ?? node.textContent ?? node.tagName]
            : [];
        });
    });

    expect(underPanel, "nothing on the board lies under the panel at 390 px").toEqual([]);
    await fresh.setViewportSize({ width: 1280, height: 800 });
  }),
);

const undo = "undo keeps the three cards Ann moved and puts the rest back";

test(undo, { timeout: 120_000 }, ({ task }) =>
  withBoard(task.name, async ({ app, openProfile, note, readLog }) => {
    note("undo: Ann adds 20 cards");
    const ann = (await openProfile("ann")).page;

    for (let at = 1; at <= 20; at += 1) {
      await addCard(ann);
    }

    await waitSaved(ann);

    const beforeAgent = await cardBoxes(ann);
    const ben = (await openProfile("ben")).page;

    note("undo: the agent organizes the cards");
    await ann.getByRole("button", { name: "Organize the cards into groups", exact: true }).click();
    await waitRunFinished(ann);
    await waitRunFinished(ben);
    await waitSaved(ann);
    await waitSaved(ben);

    const arranged = await cardBoxes(ann);

    note("undo: Ann moves three cards");
    const three = ["Card 3", "Card 4", "Card 5"];

    await moveCardTo(ann, "Card 3", {
      x: arranged["Card 3"].x + 80,
      y: arranged["Card 3"].y + 30,
    });
    await moveCardTo(ann, "Card 4", {
      x: arranged["Card 4"].x - 60,
      y: arranged["Card 4"].y + 40,
    });
    await moveCardTo(ann, "Card 5", {
      x: beforeAgent["Card 5"].x,
      y: beforeAgent["Card 5"].y,
    });
    await waitSaved(ann);
    await waitPagesAgree(ann, ben);

    const annPlaces = await cardBoxes(ann);
    const held = "Card 6";

    note("undo: Ann holds Card 6 while Ben undoes the agent's run");
    await focusTitle(ann, held);
    await saveShot(ann, "board-undo-before");

    await ben.getByRole("button", { name: /^Undo: Organize the cards into groups/u }).click();

    await expectUndoKeepsAnnMoves({
      app,
      ann,
      ben,
      openProfile,
      note,
      readLog,
      annPlaces,
      beforeAgent,
      arranged,
      three,
      held,
    });
  }),
);

type UndoScene = {
  readonly app: BoardScene["app"];
  readonly ann: Page;
  readonly ben: Page;
  readonly openProfile: BoardScene["openProfile"];
  readonly note: BoardScene["note"];
  readonly readLog: () => Log;
  readonly annPlaces: Record<string, { readonly x: number; readonly y: number }>;
  readonly beforeAgent: Record<string, { readonly x: number; readonly y: number }>;
  readonly arranged: Record<string, { readonly x: number; readonly y: number }>;
  readonly three: ReadonlyArray<string>;
  readonly held: string;
};

const keptWords = async (page: Page): Promise<Array<string>> => {
  const kept = page.getByRole("list", { name: "Kept cards" });

  await kept.waitFor();

  return kept
    .getByRole("listitem")
    .evaluateAll((items) => items.map((item) => (item.textContent ?? "").trim()));
};

/** The final assertions for an undo that puts moves back and keeps later moves and held cards. */
export async function expectUndoKeepsAnnMoves({
  app,
  ann,
  ben,
  openProfile,
  note,
  readLog,
  annPlaces,
  beforeAgent,
  arranged,
  three,
  held,
}: UndoScene): Promise<void> {
  for (const page of [ann, ben]) {
    await until(
      () => runItem(page).textContent(),
      (words) => words !== null && words.includes("Undone"),
      "the run to be undone",
      20_000,
    );
  }

  await waitSaved(ann);
  await waitSaved(ben);
  await waitPagesAgree(ann, ben);

  const words = await runItem(ann).textContent();

  expect(words, "the run says how many cards are undone").toContain(
    "Its changes to 16 cards are undone",
  );
  expect(words, "the run says how many cards stay").toContain("4 cards stay as they are");

  const expectedKept = [
    ...three.map((title) => `${title}: moved by you`),
    `${held}: place stayed because the card was held. You can change it by hand.`,
  ].toSorted();

  expect((await keptWords(ann)).toSorted(), "the cards that stayed and why").toEqual(expectedKept);
  expect((await keptWords(ben)).toSorted(), "what Ben sees stayed").toEqual(expectedKept);

  const afterUndo = await cardBoxes(ann);

  for (const title of three) {
    expect(close(afterUndo[title].x, annPlaces[title].x), `${title}'s x stays on the page`).toBe(
      true,
    );
    expect(close(afterUndo[title].y, annPlaces[title].y), `${title}'s y stays on the page`).toBe(
      true,
    );
  }

  expect(close(afterUndo[held].x, arranged[held].x), `${held}'s x stays while held`).toBe(true);
  expect(close(afterUndo[held].y, arranged[held].y), `${held}'s y stays while held`).toBe(true);

  for (const [title, was] of Object.entries(beforeAgent)) {
    if (three.includes(title) || title === held) {
      continue;
    }

    expect(close(afterUndo[title].x, was.x), `${title}'s x goes back on the page`).toBe(true);
    expect(close(afterUndo[title].y, was.y), `${title}'s y goes back on the page`).toBe(true);
  }

  await releaseHold(ann);
  await saveShot(ann, "board-undo-after");

  note("undo: the server is killed and starts again");
  await app.kill();

  const log = readLog();

  await verifyPageMatchesLog(ann, log);
  await verifyPageMatchesLog(ben, log);

  const lines = kindsIn(log);
  const firstRun = lines.indexOf("runStarted");
  const initial = byTitle(log.slice(0, firstRun === -1 ? 20 : firstRun));
  const undone = byTitle(log);
  const beforeUndo = byTitle(log.slice(0, lines.indexOf("undo")));

  expect(lines, "the undo entry in the log").toContain("undo");

  for (const [title, was] of Object.entries(initial)) {
    const now = undone[title];

    expect(now, `${title} after the undo`).toBeDefined();

    if (three.includes(title)) {
      expect(now, `${title} stays exactly where Ann saved it`).toEqual(beforeUndo[title]);
    } else if (title === held) {
      expect(
        !close(now.x, was.x) || !close(now.y, was.y),
        `${held} stays where the agent put it`,
      ).toBe(true);
    } else {
      expect(now.x, `${title}'s x goes back`).toBeCloseTo(was.x, 5);
      expect(now.y, `${title}'s y goes back`).toBeCloseTo(was.y, 5);
    }
  }

  await app.start();
  await waitSaved(ann);
  await waitSaved(ben);
  await waitPagesAgree(ann, ben);

  note("undo: a fresh profile shows the same board after the restart");
  const fresh = (await openProfile("fresh")).page;

  await waitSaved(fresh);
  await waitPagesAgree(ann, fresh);
  await waitPagesAgree(ben, fresh);
  await verifyPageMatchesLog(ann, log);
  await verifyPageMatchesLog(ben, log);
  await verifyPageMatchesLog(fresh, log);

  expect((await keptWords(fresh)).toSorted(), "what the fresh profile says stayed").toEqual(
    expectedKept,
  );
  expect(await runItem(fresh).textContent(), "the run in the fresh profile").toContain("Undone");

  note("undo: a second undo changes nothing");
  const tab = await app.openTab(Board);

  await until(
    () => tab.runs()[0]?.state.case,
    (state) => state === "undone",
    "the undone run in another tab",
    15_000,
  );

  const run = tab.runs()[0];

  if (run === undefined) {
    throw new Error("the undone run is not in the other tab");
  }

  expect((await tab.undo(run.number)).status, "the second undo is saved").toBe("saved");

  await app.kill();

  const afterSecond = readLog();

  expect(
    kindsIn(afterSecond).filter((kind) => kind === "undo"),
    "the undo entries after a second undo",
  ).toHaveLength(1);
  expect(afterSecond.length, "the log after a second undo").toBe(log.length);
  expect(cardsIn(afterSecond), "the cards after a second undo").toEqual(cardsIn(log));
}
