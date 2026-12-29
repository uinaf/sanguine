import { type Edit, type Entry, type Held, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  entry,
  entryOf,
  fieldSet,
  move,
  remove,
  set,
  setOrder,
  setPoint,
  withEdit,
} from "../../core/test/words.ts";
import type { OpenCanvas } from "../src/canvas.ts";
import { openOn, startRun } from "../src/inside.ts";
import { newSeen } from "../src/seen.ts";
import { entries, type Line, newWires, sees, type welcome, keyFor } from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const editsIn = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const greeting = (position: number) =>
  ({
    case: "welcome",
    value: {
      you: { id: "bot", agent: { personId: "ann" } },
      clientId: "A",
      historyId: "history",
      position,
      unreadUpTo: 0,
    },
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
  const { tab, line } = newWires();
  const canvas = await openOn(Plan, "plan-1", tab);
  const first = stored(task("one", { week: 1 }), task("two", { week: 1 }));
  const server = await line(0);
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
    says: async (held?: ReadonlyArray<Held>, reason: RefusalReason = RefusalReason.changed) => {
      const count = editsIn(server).length;

      const answered = agent.edit([
        Task.update(nodes.one, { week: 9 }),
        Task.remove(nodes.two),
        Task.create({ title: "new" }),
      ]);

      await sees(() => editsIn(server).length, count + 1);

      const sent = editsIn(server).at(-1) ?? expect.fail("the agent sent nothing");

      const to = { clientId: sent.clientId, editNumber: sent.number };

      server.tell(
        held === undefined
          ? {
              case: "answer",
              value: {
                ...to,
                outcome: { case: "refused", value: { reason } },
              },
            }
          : { case: "refusedHeld", value: { ...to, held: [...held] } },
      );

      return {
        ...{ answer: await answered, run: sent.run, countsIn: sent.countsIn },
        seen: sent.changes.map(({ seenUpTo }) => seenUpTo),
      };
    },
    sent: () => editsIn(server).length,
    moves: async (personWritesToo = false) => {
      const answered = agent.edit(Task.update(nodes.one, { week: 8 }));

      await sees(() => editsIn(server).length, 2);

      const { digest } = editsIn(server).at(-1) ?? expect.fail("the agent sent nothing");
      const saved = entry("A2/x", "bot 2/ann", [fieldSet("one", "week", 8, 1, "ann")]);

      const later = personWritesToo
        ? [bytesOf(entry("Z1/z", "ann", [fieldSet("one", "week", 33, 8, "bot 2/ann")]))]
        : [];

      server.tell(entries(head, bytesOf(withEdit(saved, { digest })), ...later));
      head += 1 + later.length;

      return answered;
    },
  };
}

test("an agent that has read nothing says so, and hears what to do", async () => {
  const { says } = await working();

  expect(await says()).toEqual({
    answer: {
      ...{ status: "refused", code: "changed", id: keyFor("A/2") },
      message: "Somebody else has changed this since the agent read it.",
      next: "Read it again, and make a new change.",
    },
    ...{ run: 2, countsIn: "history", seen: [0, 0, 0] },
  });
});

test("an agent hears which nodes somebody holds, who, and for how long at most", async () => {
  const { agent, nodes, says } = await working();
  const { answer } = await says([{ objectId: "one", holder: { id: "ben" }, leftMs: 3200 }]);

  expect(answer).toEqual({
    ...{ status: "refused", code: "held", id: keyFor("A/2") },
    message: "Somebody is moving or changing this right now.",
    next: "Wait until they let go, or go on with something else. Then read it again, and make a new change.",
    held: [{ node: "one", by: { id: "ben" }, leftMs: 3200 }],
  });

  const [first] = answer.status === "refused" ? (answer.held ?? []) : [];

  expect(first && agent.get(Task, first.node)).toEqual(nodes.one);
});

test("a held refusal without a list still says what to do next", async () => {
  const { says } = await working();
  const { answer } = await says(undefined, RefusalReason.held);

  expect(answer).toEqual({
    ...{ status: "refused", code: "held", id: keyFor("A/2") },
    message: "Somebody is moving or changing this right now.",
    next: "Wait until they let go, or go on with something else. Then read it again, and make a new change.",
  });
  expect(answer).not.toHaveProperty("held");
});

test("a list counts for each of its nodes, up to the moment of the reading", async () => {
  const { agent, says, personWrites } = await working();

  agent.list(Task);
  expect((await says()).seen).toEqual([2, 2, 0]);
  await personWrites("one", 5);
  await personWrites("two", 6);
  expect((await says()).seen, "nobody has read again").toEqual([2, 2, 0]);
  agent.list(Task, ({ week }) => week === 6);
  expect((await says()).seen, "the agent got only two").toEqual([2, 4, 0]);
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

test("an agent sends nothing when one of its changes names another type", async () => {
  const { agent, nodes, sent } = await working();

  const answered = agent.edit([
    Task.update(nodes.two, { week: 8 }),
    { kind: "update", type: "note", node: "one", fields: { text: "of a note" } },
  ]);

  let finished = false;

  const done = () => {
    finished = true;
  };

  void answered.then(done, done);
  await sees(() => finished || sent() > 1, true);
  expect(sent()).toBe(1);
  expect(await answered).toMatchObject({ status: "refused", code: "invalid" });
});

test("the answer to an edit shows its nodes, and that counts too", async () => {
  const { moves, says } = await working();

  expect(await moves()).toMatchObject({ status: "saved", nodes: [{ id: "one", week: 8 }] });
  expect((await says()).seen).toEqual([3, 0, 0]);
});

test("the answer shows what a person wrote right after the edit, so that is seen too", async () => {
  const { moves, says } = await working();

  expect(await moves(true)).toMatchObject({ status: "saved", nodes: [{ id: "one", week: 33 }] });
  expect((await says()).seen).toEqual([4, 0, 0]);
});

test("what a person reads on the same canvas does not count for the agent", async () => {
  const { says, personWrites } = await working();

  await personWrites("one", 5);
  expect((await says()).seen).toEqual([0, 0, 0]);
});

test("every change but a create says up to where the agent had seen its object", () => {
  const seen = newSeen();

  seen.one("card", 7);

  const signed = seen.sign([
    create("card"),
    move("card", { x: 1 }),
    setPoint("card", 1),
    setOrder("card", "a"),
    set("card", "title", "Cups"),
    remove("card"),
  ]);

  expect(signed.map(({ kind, seenUpTo }) => [kind.case, seenUpTo])).toEqual([
    ["create", 0],
    ["move", 7],
    ["setPoint", 7],
    ["setOrder", 7],
    ["setField", 7],
    ["delete", 7],
  ]);
});
