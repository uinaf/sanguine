import { startApp } from "@sanguine.build/testing";
// oxlint-disable-next-line vite-plus/prefer-vite-plus-imports
import { expect, test } from "vitest";

import { moveLater, Plan, Task } from "./plan.ts";

const patient = { timeout: 10_000 };

const newTasks = (count: number) =>
  Array.from({ length: count }, () => Task.create({ title: "Paint", week: 10 }));

test("the action moves each task by one week", async () => {
  await using app = await startApp("server.ts");
  const ann = await app.openTab(Plan);

  await ann.edit(newTasks(3));
  expect(await ann.edit(moveLater(ann.list(Task)))).toMatchObject({ status: "saved" });
  expect((await app.openTab(Plan)).list(Task).map(({ week }) => week)).toEqual([11, 11, 11]);
});

test("the agent moves each task by one week", async () => {
  await using app = await startApp("server.ts");
  const ann = await app.openTab(Plan);

  await ann.edit(newTasks(3));
  await app.startAgent("Planner");
  await expect.poll(app.output, patient).toContain("Planner is done. 3 edits saved.");
  await expect.poll(() => ann.list(Task).map(({ week }) => week), patient).toEqual([11, 11, 11]);
});

test("a crash in the middle of the agent's work loses nothing", async () => {
  await using app = await startApp("server.ts");
  const ann = await app.openTab(Plan);
  const countMoved = () => ann.list(Task, ({ week }) => week === 11).length;

  await ann.edit(newTasks(20));
  await app.startAgent("Planner");
  await expect.poll(countMoved, patient).toBeGreaterThan(2);
  await app.kill();

  const moved = countMoved();
  const late = ann.edit(Task.create({ title: "Sand", week: 20 }));

  await app.start();
  expect(await late).toMatchObject({ status: "saved" });

  const other = await app.openTab(Plan);

  expect(other.list(Task)).toHaveLength(21);
  expect(moved).toBeLessThan(20);
  expect(other.list(Task, ({ week }) => week === 11).length).toBeGreaterThanOrEqual(moved);
  expect(other.runs()[0]?.state).toEqual({ case: "open" });
  expect(app.output(), "the agent does not go on by itself").not.toContain("Planner started");
});
