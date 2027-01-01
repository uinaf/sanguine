import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openLocalServer, tell } from "@sanguine.build/server/inside";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { page } from "../page.ts";
import { Plan } from "../plan.ts";
import { planner } from "../planner.ts";

import { demoWays, mainDemo } from "./demo-ways.ts";
import { lookFor, tabOf } from "./stage.ts";

test.each(demoWays.promiseSqlite)("$name: the main demo gets exactly as far as its mark", mainDemo);

test("each person sees who asked the agent, who changed a card and who undid the work", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-demo-"));

  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  const server = await openLocalServer({
    ...{ canvases: [Plan], agents: [planner], page, port: 0 },
    people: [{ name: "Ann" }, { name: "Ben" }],
    file: join(folder, "canvas.db"),
    ...{ report: tell, note: () => {} },
  });

  onTestFinished(() => server[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const [ann = expect.fail(), ben = expect.fail()] = await Promise.all(
    server.people.map(async ({ url }) => {
      const tab = await browser.newPage();
      const actions = await tabOf(tab);

      await tab.goto(url);

      return actions;
    }),
  );

  const ask = "Move every task one week later";

  await ann.clicks("Add 40 cards");
  await ben.clicks(ask);

  const finished = (person: string) => `Planner, for ${person}: ${ask}. 40 cards. Finished | Undo`;

  expect(await lookFor(ann.run, finished("Ben"))).toBe(finished("Ben"));
  expect(await lookFor(ben.run, finished("you"))).toBe(finished("you"));
  await ann.sets("Choose the date", 20);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ben.clicks("Undo");

  const undone = (person: string, by: string) =>
    `Planner, for ${person}: ${ask}. Undone by ${by}. Its changes to 39 cards are undone. 1 card stays as it is:`;

  expect(await lookFor(ann.run, undone("Ben", "Ben"))).toBe(undone("Ben", "Ben"));
  expect(await lookFor(ben.run, undone("you", "you"))).toBe(undone("you", "you"));
  expect(await ann.kept()).toBe("Choose the date: week 20, by you");
  expect(await ben.kept()).toBe("Choose the date: week 20, by Ann");
});
