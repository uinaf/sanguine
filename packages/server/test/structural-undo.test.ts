import { defineAgent } from "@sanguine.build/client/agent";
import type { WrittenObject } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import { press } from "./agent-fixtures.ts";
import { isSaved, open, openTab, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const point = (x: number, y: number) => ({ x: x * 64, y: y * 64 });

const text = (value: string) => ({ kind: { case: "text", value } }) as const;
const whole = (value: number) => ({ kind: { case: "whole", value } }) as const;

const create = (id: string, title: string, at: { x: number; y: number }, order: number) => ({
  seenUpTo: 0,
  kind: {
    case: "create" as const,
    value: {
      objectId: id,
      type: "task",
      fields: [
        { name: "title", value: text(title) },
        { name: "week", value: whole(1) },
        { name: "width", value: whole(180 * 64) },
        { name: "height", value: whole(80 * 64) },
      ],
      place: { parentId: "", order: Uint8Array.of(128 + order) },
      point: at,
    },
  },
});

type Tab = Awaited<ReturnType<typeof openTab>>;

const titleOf = ({ fields }: WrittenObject): string | undefined => {
  const field = fields.find(({ name }) => name === "title");

  return field?.value.kind.case === "text" ? field.value.kind.value : undefined;
};

const card = (tab: Tab, title: string): WrittenObject => {
  const found = [...tab.picture().objects.values()].find((one) => titleOf(one) === title);

  if (found === undefined) {
    throw new Error(`there is no card ${title}`);
  }

  return found;
};

const object = (tab: Tab, id: string): WrittenObject => {
  const found = tab.picture().objects.get(id);

  if (found === undefined) {
    throw new Error(`there is no object ${id}`);
  }

  return found;
};

const hasCard = (tab: Tab, title: string): boolean =>
  [...tab.picture().objects.values()].some((one) => titleOf(one) === title);

const moveTo = async (tab: Tab, id: string, at: { x: number; y: number }): Promise<void> => {
  await tab.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: { case: "setPoint", value: { objectId: id, from: { parentId: "" }, point: at } },
      },
    ],
  });
  await sees(() => isSaved(tab), true);
};

test("a structural undo keeps three later moves, including a card put back where it was before", async () => {
  const planner = defineAgent(Weeks, {
    name: "Planner",
    task: "Move, make and remove cards",
    run: async (canvas) => {
      const cards = canvas.list(Task);
      const find = (title: string) => cards.find((one) => one.title === title);
      const a = find("A");
      const b = find("B");
      const c = find("C");

      if (a === undefined || b === undefined || c === undefined) {
        throw new Error("the cards are not there");
      }

      const saved = async (answer: Awaited<ReturnType<typeof canvas.edit>>) => {
        if (answer.status !== "saved") {
          throw new Error(`the edit was ${answer.status}`);
        }
      };

      await saved(await canvas.edit(Task.move(a, { x: 400, y: 400 })));
      await saved(await canvas.edit(Task.update(a, { title: "A edited" })));
      await saved(await canvas.edit(Task.move(c, { x: 500, y: 500 })));
      await saved(await canvas.edit(Task.create({ title: "Made", week: 2 })));
      await saved(await canvas.edit(Task.create({ title: "Gone", week: 3 })));
      await saved(await canvas.edit(Task.remove(b)));
    },
  });

  const { port, notes, problems } = await open({ canvases: [Weeks], agents: [planner] });
  const tab = await openTab(port, "weeks");

  await sees(() => tab.picture().connection, "live");
  await tab.add({
    kind: "changes",
    changes: [
      create("a", "A", point(100, 100), 0),
      create("b", "B", point(200, 200), 1),
      create("c", "C", point(300, 300), 2),
    ],
  });
  await sees(() => isSaved(tab), true);
  await sees(
    () =>
      [...tab.picture().objects.values()]
        .map(titleOf)
        .toSorted((one, other) => (one ?? "").localeCompare(other ?? "")),
    ["A", "B", "C"],
  );

  const beforeRun = new Map(tab.picture().objects);
  const beforeA = card(tab, "A");
  const beforeB = card(tab, "B");
  const beforeC = card(tab, "C");

  await press(port, "Planner");
  await sees(() => notes.at(-1), "Planner is done. 6 edits saved.");
  await sees(() => tab.picture().runs[0]?.state.case, "ended");
  expect(problems).toEqual([]);

  const run = tab.picture().runs[0]?.number ?? 0;
  const made = card(tab, "Made");
  const agentA = object(tab, beforeA.id);
  const agentC = card(tab, "C");

  expect(agentA.point).toEqual(point(400, 400));
  expect(agentC.point).toEqual(point(500, 500));
  expect(hasCard(tab, "Gone")).toBe(true);
  expect(hasCard(tab, "B")).toBe(false);
  expect(agentA.pointWriter.agent?.run).toBe(run);

  await moveTo(tab, beforeA.id, beforeA.point);
  await moveTo(tab, made.id, point(320, 160));
  await moveTo(tab, beforeC.id, point(640, 240));

  const humanA = object(tab, beforeA.id);
  const humanMade = card(tab, "Made");
  const humanC = card(tab, "C");

  expect(humanA.point).toEqual(beforeA.point);
  expect(humanA.pointWriter).not.toEqual(agentA.pointWriter);
  expect(humanA.pointWriter.agent).toBeUndefined();

  await tab.add({ kind: "undo", target: run });
  await sees(() => tab.picture().runs.find(({ number }) => number === run)?.state.case, "undone");
  await sees(() => isSaved(tab), true);

  const afterA = object(tab, beforeA.id);
  const afterB = card(tab, "B");
  const afterC = card(tab, "C");
  const afterMade = card(tab, "Made");

  expect(hasCard(tab, "Gone")).toBe(false);
  expect(afterA.point).toEqual(beforeA.point);
  expect(afterA.pointWriter).toEqual(humanA.pointWriter);
  expect(afterB.point).toEqual(beforeB.point);
  expect(afterB.pointWriter).toEqual(beforeB.pointWriter);
  expect(afterC.point).toEqual(humanC.point);
  expect(afterC.pointWriter).toEqual(humanC.pointWriter);
  expect(afterMade.point).toEqual(humanMade.point);
  expect(afterMade.pointWriter).toEqual(humanMade.pointWriter);

  const expected = new Map(beforeRun);

  expected.set(beforeA.id, {
    ...beforeA,
    point: humanA.point,
    pointWriter: humanA.pointWriter,
  });
  expected.set(beforeC.id, {
    ...beforeC,
    point: humanC.point,
    pointWriter: humanC.pointWriter,
  });
  expected.set(made.id, afterMade);
  expect(new Map(tab.picture().objects), "the rest of the canvas").toEqual(expected);

  const undone = tab.picture().runs.find(({ number }) => number === run)?.state;
  const kept = undone?.case === "undone" ? undone.kept : [];

  expect(undone?.case).toBe("undone");
  expect(kept).toHaveLength(3);
  expect(kept.map(({ object, what, why }) => ({ object, what, why }))).toEqual(
    expect.arrayContaining([
      { what: "point", why: "changed", object: afterA.id },
      { what: "point", why: "changed", object: afterC.id },
      { what: "object", why: "inUse", object: afterMade.id },
    ]),
  );
});
