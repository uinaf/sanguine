import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineAgent } from "@sanguine.build/client/agent";
import { openLocalServer, tell } from "@sanguine.build/server/inside";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { page } from "../page.ts";
import { Plan, Task } from "../plan.ts";
import { planner } from "../planner.ts";

import { lookFor, tabOf } from "./stage.ts";

const renamer = defineAgent(Plan, {
  name: "Renamer",
  task: "Change a title and a week",
  run: async (canvas) => {
    const task = canvas.list(Task).find(({ title }) => title === "Choose the date");

    if (task !== undefined) {
      await canvas.edit(Task.update(task, { title: "Renamed date", week: 11 }));
    }
  },
});

type Agents = NonNullable<Parameters<typeof openLocalServer>[0]["agents"]>;

async function openWith(agents: Agents) {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-undo-"));

  onTestFinished(() => rm(folder, { recursive: true, force: true }));

  const server = await openLocalServer({
    ...{ canvases: [Plan], agents, page, port: 0, people: [{ name: "Ann" }] },
    file: join(folder, "canvas.db"),
    report: tell,
    note: () => {},
  });

  onTestFinished(() => server[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const tab = await browser.newPage();

  onTestFinished(() => tab.close());
  await tab.goto(server.people[0]?.url ?? "");

  return { tab, ann: await tabOf(tab) };
}

test("a partial undo of two fields says fields, and keeps the single-field summary for a week", async () => {
  const { ann } = await openWith([renamer]);

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks("Change a title and a week");

  const finished = "Renamer, for you: Change a title and a week. 1 card. Finished | Undo";

  expect(await lookFor(ann.run, finished)).toBe(finished);
  expect((await ann.weeks())["Renamed date"]).toBe(11);
  await ann.sets("Renamed date", 20);
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks("Undo");

  const undone =
    "Renamer, for you: Change a title and a week. Undone by you. Its changes to 1 field are undone. 1 change stays as it is:";

  expect(await lookFor(ann.run, undone)).toBe(undone);
  expect(await ann.kept()).toBe("Choose the date: week 20, by you");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  expect((await ann.weeks())["Choose the date"]).toBe(20);
  expect((await ann.weeks())["Renamed date"]).toBeUndefined();
});

test("two runs with the same name have separate Undo controls, and the newest acts", async () => {
  const { tab, ann } = await openWith([planner]);
  const ask = "Move every task one week later";

  await ann.clicks("Add 40 cards");
  expect(await lookFor(ann.status, "Saved")).toBe("Saved");
  await ann.clicks(ask);

  const finished = `Planner, for you: ${ask}. 40 cards. Finished | Undo`;

  expect(await lookFor(ann.run, finished)).toBe(finished);
  expect(await lookFor(() => ann.button(ask), "on")).toBe("on");
  await ann.clicks(ask);

  const undoButtons = tab.getByRole("button", { name: new RegExp(`^Undo: ${ask}`, "u") });

  await expect.poll(() => undoButtons.count(), { timeout: 15_000 }).toBe(2);
  expect(await lookFor(ann.run, finished)).toBe(finished);

  const labels = await undoButtons.evaluateAll((all) =>
    all.map((each) => each.getAttribute("aria-label") ?? ""),
  );

  expect(new Set(labels).size).toBe(2);

  for (const label of labels) {
    expect(label).toMatch(new RegExp(`^Undo: ${ask} \\(run \\d+\\)$`, "u"));
  }

  await ann.presses("Enter", labels[0] ?? "");
  await expect.poll(ann.run).toMatch(/Undone by you\. Its changes to 40 cards are undone$/u);
  expect(new Set(Object.values(await ann.weeks()))).toEqual(new Set([11]));
});
