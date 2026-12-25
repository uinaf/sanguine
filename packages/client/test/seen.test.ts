import { type Edit, type Entry, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, entry, entryOf, fieldSet, withEdit } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import type { OpenCanvas } from "../src/canvas.ts";
import { openOn, startRun } from "../src/inside.ts";
import { entries, type Line, newWires, sees, type welcome } from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const editsIn = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const greeting = (position: number, clientId = "A", historyId = "history") =>
  ({
    case: "welcome",
    value: { you: { id: "bot", agent: { personId: "ann" } }, clientId, historyId, position },
  }) satisfies ReturnType<typeof welcome>;

const startOf = ({ digest }: Edit): Entry =>
  entryOf("A1/x", "bot 2/ann", () => ({
    case: "runStarted",
    value: {
      clientId: "A",
      number: 1,
      digest,
      oldestOpenEdit: 1,
      name: "Tidy up",
      plannedObjects: 0,
    },
  }));

const taskIn = ({ list }: Pick<OpenCanvas<typeof Plan>, "list">, id: string) =>
  list(Task).find((each) => each.id === id) ?? expect.fail(`there is no ${id}`);

async function working() {
  const { tab, line, lines, clock } = newWires();
  const canvas = await openOn(Plan, "plan-1", tab);
  const first = stored(task("one", { week: 1 }), task("two", { week: 1 }));
  let server = await line(0);
  let head = 2;

  server.tell(greeting(1));
  server.tell(entries(0, first));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);
  server.tell(entries(1, ...editsIn(server).map((start) => bytesOf(startOf(start)))));

  const { canvas: agent } = await begun;
  const nodes = { one: taskIn(canvas, "one"), two: taskIn(canvas, "two") };

  return {
    ...{ agent, nodes },
    personWrites: async (id: string, week: number) => {
      server.tell(entries(head, stored(fieldSet(id, "week", week, 1, "ann"))));
      head += 1;
      await sees(() => taskIn(canvas, id).week, week);
    },
    says: async () => {
      const count = editsIn(server).length;

      const answered = agent.edit([
        Task.update(nodes.one, { week: 9 }),
        Task.remove(nodes.two),
        Task.create({ title: "new" }),
      ]);

      await sees(() => editsIn(server).length, count + 1);

      const sent = editsIn(server).at(-1) ?? expect.fail("the agent sent nothing");

      server.tell({
        case: "answer",
        value: {
          ...{ clientId: sent.clientId, editNumber: sent.number },
          outcome: { case: "refused", value: { reason: RefusalReason.changed } },
        },
      });

      return {
        ...{ answer: await answered, run: sent.run, seenIn: sent.seenIn },
        seen: sent.changes.map(({ seenUpTo }) => seenUpTo),
      };
    },
    moves: async () => {
      const answered = agent.edit(Task.update(nodes.one, { week: 8 }));

      await sees(() => editsIn(server).length, 2);

      const { digest } = editsIn(server).at(-1) ?? expect.fail("the agent sent nothing");
      const saved = entry("A2/x", "bot 2/ann", [fieldSet("one", "week", 8, 1, "ann")]);

      server.tell(entries(head, bytesOf(withEdit(saved, { digest }))));
      head += 1;
      expect(await answered).toMatchObject({ status: "saved", nodes: [{ id: "one", week: 8 }] });
    },
    restore: async () => {
      server.cut();
      clock.pass(patience.longestPauseMs);
      server = await line(lines.length);
      server.tell(greeting(1, "B", "restored"));
    },
    loads: async () => {
      server.tell(entries(0, first));
      await sees(() => taskIn(canvas, "one").week, 1);
    },
  };
}

test("an agent that has read nothing says so, and hears what to do", async () => {
  const { says } = await working();

  expect(await says()).toEqual({
    answer: {
      ...{ status: "refused", code: "changed", id: "A/2" },
      message: "Somebody else has changed this since the agent read it.",
      next: "Read it again, and make a new change.",
    },
    ...{ run: 2, seenIn: "history", seen: [0, 0, 0] },
  });
});

test("a list counts for each of its nodes, up to the moment of the reading", async () => {
  const { agent, says, personWrites } = await working();

  agent.list(Task);
  expect((await says()).seen).toEqual([2, 2, 0]);
  await personWrites("one", 5);
  await personWrites("two", 6);
  expect((await says()).seen, "nobody has read again").toEqual([2, 2, 0]);
  agent.list(Task, ({ week }) => week === 6);
  expect((await says()).seen, "the question saw them all").toEqual([4, 4, 0]);
});

test("get counts for one node, and an older list stays", async () => {
  const { agent, nodes, says, personWrites } = await working();

  agent.get(Task, nodes.one.id);
  expect((await says()).seen).toEqual([2, 0, 0]);
  agent.list(Task);
  await personWrites("one", 5);
  agent.get(Task, nodes.one.id);
  expect((await says()).seen).toEqual([3, 2, 0]);
});

test("the answer to an edit shows its nodes, and that counts too", async () => {
  const { moves, says } = await working();

  await moves();
  expect((await says()).seen).toEqual([3, 0, 0]);
});

test("what a person reads on the same canvas does not count for the agent", async () => {
  const { says, personWrites } = await working();

  await personWrites("one", 5);
  expect((await says()).seen).toEqual([0, 0, 0]);
});

test("after a restore only a new reading counts", async () => {
  const { agent, says, personWrites, restore, loads } = await working();

  await personWrites("one", 5);
  agent.list(Task);
  await restore();
  agent.list(Task);
  await loads();
  expect(await says()).toMatchObject({ seenIn: "restored", seen: [0, 0, 0] });
  agent.list(Task);
  expect(await says()).toMatchObject({ seenIn: "restored", seen: [1, 1, 0] });
});
