import { startApp } from "@sanguine.build/testing";
import { expect, onTestFinished, test } from "vite-plus/test";

import { Board, Card } from "../board.ts";
import { readLogFrom } from "./harness.ts";
import { cardsIn, kindsIn } from "./log.ts";
import { until } from "./wait.ts";

const titles = Array.from({ length: 20 }, (_, at) => `Card ${at + 1}`);

const startPlace = (at: number) => ({
  x: -455 + (at % 4) * 230,
  y: -260 + Math.floor(at / 4) * 106,
});

const targetPlace = (title: string) => {
  const at = [...titles].toSorted().indexOf(title);

  return {
    x: -455 + Math.floor(at / 5) * (220 + 10),
    y: -260 + (at % 5) * (96 + 10),
  };
};

test(
  "the organizer moves every card into groups of five in the log",
  { timeout: 60_000 },
  async () => {
    const app = await startApp(new URL("../server.ts", import.meta.url));

    onTestFinished(() => app[Symbol.asyncDispose]());

    const canvas = await app.openTab(Board);

    const answer = await canvas.edit(
      titles.map((title, at) => Card.create({ title }, startPlace(at))),
    );

    expect(answer.status, "the cards were saved").toBe("saved");
    await app.startAgent("Organizer");
    await until(
      () => canvas.runs()[0]?.state,
      (state) => state?.case === "ended",
      "the organizer to finish",
      30_000,
    );

    const ended = canvas.runs()[0];

    expect(ended.state.case, "the run ended").toBe("ended");

    if (ended.state.case === "ended") {
      expect(ended.state.reason, "the run finished").toBe("finished");
    }

    await app.kill();

    const log = readLogFrom(app.folder);
    const cards = cardsIn(log);

    expect(cards, "the cards in the log").toHaveLength(20);

    for (const title of titles) {
      const found = cards.find((each) => each.title === title);
      const wanted = targetPlace(title);

      if (found === undefined) {
        throw new Error(`${title} is not in the log`);
      }

      expect(found.x, `x of ${title}`).toBe(wanted.x);
      expect(found.y, `y of ${title}`).toBe(wanted.y);
      expect(found.width, `width of ${title}`).toBe(220);
      expect(found.height, `height of ${title}`).toBe(96);
    }

    expect(kindsIn(log).filter((kind) => kind === "edit").length, "the edits in the log").toBe(21);
  },
);

test("a person can stop the organizer and what it moved stays", { timeout: 60_000 }, async () => {
  const app = await startApp(new URL("../server.ts", import.meta.url));

  onTestFinished(() => app[Symbol.asyncDispose]());

  const canvas = await app.openTab(Board);

  const answer = await canvas.edit(
    titles.map((title, at) => Card.create({ title }, startPlace(at))),
  );

  expect(answer.status, "the cards were saved").toBe("saved");
  await app.startAgent("Organizer");

  await until(
    () => canvas.list(Card),
    (cards) =>
      cards.some((each) => {
        const start = startPlace(titles.indexOf(each.title));

        return each.x !== start.x || each.y !== start.y;
      }),
    "the organizer to move a card",
  );

  const run = canvas.runs()[0];

  expect(run, "the run of the organizer").toBeDefined();
  await canvas.stop(run.number);
  await until(
    () => canvas.runs()[0]?.state,
    (state) => state?.case === "ended",
    "the organizer to stop",
    10_000,
  );

  const ended = canvas.runs()[0];

  expect(ended.state.case, "the run ended").toBe("ended");

  if (ended.state.case === "ended") {
    expect(ended.state.reason, "the run was stopped").toBe("stopped");
  }

  await app.kill();

  const cards = cardsIn(readLogFrom(app.folder));

  expect(cards, "the cards stay in the log").toHaveLength(20);
  expect(
    cards.some((each) => {
      const start = startPlace(titles.indexOf(each.title));

      return each.x !== start.x || each.y !== start.y;
    }),
    "a moved card stays",
  ).toBe(true);
});
