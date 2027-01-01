import { execFile } from "node:child_process";
import { join } from "node:path";

import {
  defineCanvas,
  defineNode,
  field,
  type FieldSchema,
  type NodeId,
} from "@sanguine.build/core/define";
import { LaterReason, ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  created,
  deleted,
  entry,
  fieldSet,
  object,
  pointSet,
  set,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { defineAgent } from "../src/agent.ts";
import type { Kept } from "../src/client.ts";
import { patience } from "../src/budget.ts";
import { openOn } from "../src/inside.ts";
import {
  answer,
  entries,
  type Line,
  newDevice,
  newWires,
  refused,
  sees,
  type Store,
  welcome,
  madeAs,
} from "./harness.ts";
import { livePlan, Note, note, openPlan, place, Plan, stored, Task, task } from "./plan.ts";

const idsOf = (nodes: ReadonlyArray<{ readonly id: string }>) => nodes.map(({ id }) => id);

const idOf = <Name extends string>(
  nodes: ReadonlyArray<{ readonly id: NodeId<Name> }>,
  wanted: string,
): NodeId<Name> => {
  const found = nodes.find(({ id }) => id === wanted);

  return found?.id ?? expect.fail(`there is no ${wanted}`);
};

test("nodes come in pixels and with their defaults, each type for itself", async () => {
  const { canvas } = await livePlan(task("one"), note("hint"));

  expect(canvas.list(Task)).toEqual([
    {
      id: "one",
      type: "task",
      parent: null,
      title: "one",
      week: 1,
      x: 1,
      y: -0.5,
      width: 180,
      height: 80,
    },
  ]);
  expect(idsOf(canvas.list(Note))).toEqual(["hint"]);
  expect(canvas.get(Task, idOf(canvas.list(Task), "one"))).toBe(canvas.list(Task)[0]);
  expect([canvas.id, canvas.canvas]).toEqual(["plan-1", Plan]);
});

test("get gives nothing for a node of another type", async () => {
  const { canvas } = await livePlan(task("one"), note("hint"));

  // @ts-expect-error the id of a note
  expect(canvas.get(Task, idOf(canvas.list(Note), "hint"))).toBeUndefined();
});

test("a list with a question has only the nodes that fit", async () => {
  const { canvas } = await livePlan(task("one"), task("two", { week: 7 }));

  expect(idsOf(canvas.list(Task, ({ week }) => week > 6))).toEqual(["two"]);
});

test("counts the saved nodes that it cannot show", async () => {
  const { canvas } = await livePlan(
    ...[task("good"), task("late", { week: 54 }), note("hint")],
    ...[created("bare", {}, "task"), created("door", place, "gate")],
  );

  expect(idsOf(canvas.list(Task))).toEqual(["good"]);
  expect([canvas.leftOut(Task), canvas.leftOut(Note), canvas.leftOut()]).toEqual([2, 0, 3]);
});

test("a node that begins or stops to fit moves between the list and the count", async () => {
  const { canvas, load } = await livePlan(task("one", { week: 54 }));
  const look = () => [idsOf(canvas.list(Task)), canvas.leftOut(Task)];

  expect(look()).toEqual([[], 1]);
  await load(fieldSet("one", "week", 3, 54, "ann"));
  expect(look()).toEqual([["one"], 0]);
  await load(fieldSet("one", "week", 0, 3, "ann"));
  expect(look()).toEqual([[], 1]);
});

test("a node that did not change stays the same value, and so does its list", async () => {
  const { canvas, load } = await livePlan(task("one"), task("two"), note("hint"));
  const [tasks, notes] = [canvas.list(Task), canvas.list(Note)];

  expect(canvas.list(Task)).toBe(tasks);
  await load(fieldSet("two", "week", 5, null));
  expect(canvas.list(Note)).toBe(notes);
  expect(canvas.list(Task)).not.toBe(tasks);
  expect(canvas.list(Task)[0]).toBe(tasks[0]);
  expect(canvas.list(Task)[1]).toMatchObject({ id: "two", week: 5 });
  expect(tasks[1]).toMatchObject({ id: "two", week: 1 });
});

test("a node that was moved is another value, with its new point in pixels", async () => {
  const { canvas, load } = await livePlan(task("one"));
  const tasks = canvas.list(Task);

  await load(pointSet("one", 128, 96, { x: 64, y: -32 }, "ann"));
  expect(canvas.list(Task)).toMatchObject([{ id: "one", x: 2, y: 1.5, width: 180 }]);
  expect(tasks).toMatchObject([{ id: "one", x: 1, y: -0.5 }]);
});

test("a node stays the same value when only a field without a definition changed", async () => {
  const { canvas, load } = await livePlan(task("one"));
  const tasks = canvas.list(Task);

  await load(fieldSet("one", "color", "red", null));
  expect(canvas.list(Task)).toBe(tasks);
  expect(canvas.get(Task, idOf(tasks, "one"))).toBe(tasks[0]);
  await load(fieldSet("one", "week", 5, null));
  expect(canvas.list(Task)).toMatchObject([{ id: "one", week: 5 }]);
});

test("a node stays the same value when somebody else writes the same again", async () => {
  const { canvas, server } = await livePlan(task("one", { week: 7 }));
  const tasks = canvas.list(Task);
  let news = 0;

  canvas.subscribe(({ changed }) => {
    news += changed.size;
  });
  server.tell(entries(1, bytesOf(entry("T1/s", "bot", [fieldSet("one", "week", 7, 7, "ann")]))));
  await sees(() => news, 1);
  expect(canvas.list(Task)).toBe(tasks);
});

test("a node that is not shown changes no list", async () => {
  const { canvas, load } = await livePlan(task("one"), task("late", { week: 54 }));
  const tasks = canvas.list(Task);

  await load(fieldSet("late", "week", 55, 54, "ann"));
  expect(canvas.list(Task)).toBe(tasks);
});

const goneTask = (id: string) =>
  deleted(
    object(
      id,
      Object.fromEntries(
        Object.entries({ height: 5120, title: id, width: 11_520 }).map(([name, value]) => [
          name,
          [value, "ann"],
        ]),
      ),
      "task",
      "ann",
      { x: 64, y: -32 },
    ),
  );

test("a node that is deleted leaves its list, and is not counted", async () => {
  const { canvas, load } = await livePlan(task("one"), task("two"));

  await load(goneTask("one"));
  expect([idsOf(canvas.list(Task)), canvas.leftOut()]).toEqual([["two"], 0]);
});

const text = field.string();

const broken: FieldSchema<string> = {
  "~standard": {
    ...text["~standard"],
    validate: (value) =>
      value === "bad" ? expect.fail("the check broke") : text["~standard"].validate(value),
  },
};

const Odd = defineNode("odd", { fields: { text: broken }, size: { width: 1, height: 1 } });
const odd = (id: string) => created(id, { ...place, text: id }, "odd");

test("a check that throws leaves out its node, and shows the others", async () => {
  const wires = newWires();
  const canvas = await openOn(defineCanvas("odds", { nodes: [Odd] }), "odds", wires.tab);

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, stored(odd("bad"), odd("good"))));
  await canvas.loaded;
  expect([idsOf(canvas.list(Odd)), canvas.leftOut()]).toEqual([["good"], 1]);
});

test("a listener sees the news in every answer, and one that fails stops no other", async () => {
  const { canvas, load, problems } = await livePlan(task("one"));
  const seen: Array<unknown> = [];

  canvas.subscribe(() => {
    throw new Error("a broken page");
  });

  const stop = canvas.subscribe(({ appeared }) => {
    seen.push([[...appeared].toSorted(), idsOf(canvas.list(Task)), canvas.leftOut()]);
  });

  await load(task("two"), task("late", { week: 54 }));
  expect(seen).toEqual([[["late", "two"], ["one", "two"], 1]]);
  expect(problems).toEqual(["a listener of the canvas failed: a broken page"]);
  stop();
  await load(task("three"));
  expect(seen).toHaveLength(1);
});

test("a listener that another one takes away hears nothing more", async () => {
  const { canvas, load } = await livePlan(task("one"));
  const heard: Array<string> = [];

  canvas.subscribe(() => {
    heard.push("first");
    stop();
  });

  const stop = canvas.subscribe(() => {
    heard.push("second");
  });

  await load(task("two"));
  expect(heard).toEqual(["first"]);
});

test("a closed canvas calls nobody, also for news on its way", async () => {
  const { canvas, server } = await livePlan(task("one"));
  let calls = 0;

  canvas.subscribe(() => {
    calls += 1;
  });
  server.cut();
  await canvas[Symbol.asyncDispose]();
  await settle();
  expect(calls).toBe(0);
});

test("has loaded only when everything that was saved is there", async () => {
  const { canvas, line } = await openPlan();
  const server = await line(0);
  let says = "still loading";

  void canvas.loaded.then(() => {
    says = "loaded";
  });
  server.tell(welcome(2));
  server.tell(entries(0, stored(task("one"))));
  await settle();
  expect(says).toBe("still loading");
  server.tell(entries(1, stored(task("two"))));
  await canvas.loaded;
  expect(idsOf(canvas.list(Task))).toEqual(["one", "two"]);
});

test("an empty canvas has loaded, too", async () => {
  const { canvas, line } = await openPlan();

  (await line(0)).tell(welcome(0));
  await canvas.loaded;
  expect([canvas.list(Task), canvas.leftOut()]).toEqual([[], 0]);
});

test("closing a canvas ends the wait for a network that never comes", async () => {
  const { canvas } = await openPlan();
  const waiting = expect(canvas.loaded).rejects.toThrow("closed before it had loaded");

  await canvas[Symbol.asyncDispose]();
  await waiting;
});

const runUnwatched = (...args: Array<string>) =>
  new Promise((resolve) => {
    const script = join(import.meta.dirname, "unwatched.ts");

    execFile(process.execPath, ["--no-warnings", script, ...args], (error, output) => {
      resolve({ code: error?.code ?? 0, output });
    });
  });

test("a process that never waits for loaded goes on after the canvas is closed", async () => {
  expect(await runUnwatched()).toEqual({ code: 0, output: "still here\n" });
});

test("a process that waits only after the close still sees why", async () => {
  expect(await runUnwatched("waits")).toEqual({
    code: 0,
    output: "still here\nthe canvas was closed before it had loaded\n",
  });
});

const keptEdit = (clientId: string, state: "open" | "sent"): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: 2, unseen: [] },
  edits: [
    {
      edit: {
        ...{
          clientId,
          number: 1,
          run: 0,
          countsIn: "",
          ...madeAs(clientId, 1),
          digest: new Uint8Array(32),
        },
        changes: [set("one", "week", 2)],
      },
      state,
    },
  ],
});

const greet = (server: Line, clientId = "A") => {
  server.tell(welcome(1, clientId));
  server.tell(entries(0, stored(task("one"))));
};

test("says where the work is until the server has it", async () => {
  const { canvas, line } = await openPlan(newDevice(keptEdit("A", "open")));
  const waiting = canvas.saveState();

  expect(waiting).toEqual({
    state: "on_this_device",
    waiting: 1,
    why: "offline",
    hasUnreadable: false,
    isOlder: false,
  });
  expect(canvas.saveState()).toBe(waiting);

  const server = await line(0);

  greet(server);
  await sees(canvas.saveState, {
    state: "saving",
    waiting: 1,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await sees(canvas.saveState, {
    state: "saved",
    waiting: 0,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
  server.cut();
  await sees(canvas.saveState, {
    state: "saved",
    waiting: 0,
    why: "offline",
    hasUnreadable: false,
    isOlder: false,
  });
});

test("says that it loads while old entries are on their way, and saves meanwhile", async () => {
  const { canvas, line } = await openPlan(newDevice(keptEdit("A", "open")));
  const server = await line(0);

  expect(canvas.saveState().why).toBe("offline");
  server.tell(welcome(2, "A"));
  await sees(canvas.saveState, {
    ...{ state: "saving", waiting: 1, why: "loading", hasUnreadable: false, isOlder: false },
  });
  server.tell(entries(0, stored(task("a"))));
  await settle();
  expect(canvas.saveState().why).toBe("loading");
  server.tell(entries(1, stored(task("b"))));
  await sees(() => canvas.saveState().why, null);
});

test("says that only a reload helps a page that is too old", async () => {
  const { canvas, line } = await openPlan(newDevice(keptEdit("A", "open")));
  const server = await line(0);

  server.tell({ case: "reconnect", value: { reason: ReconnectReason.pageTooOld } });
  await sees(canvas.saveState, {
    state: "on_this_device",
    waiting: 1,
    why: "page_too_old",
    hasUnreadable: false,
    isOlder: false,
  });
});

test("says that too many people are there, until it has a place", async () => {
  const { canvas, line, clock } = await openPlan(newDevice(keptEdit("A", "open")));
  const server = await line(0);

  server.tell({ case: "reconnect", value: { reason: ReconnectReason.full } });
  await sees(canvas.saveState, {
    ...{
      state: "on_this_device",
      waiting: 1,
      why: "too_many_people",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  clock.pass(patience.longestPauseMs);
  greet(await line(1));
  await sees(() => canvas.saveState().why, null);
});

test.each([
  ["too_fast", LaterReason.tooFast],
  ["too_fast", LaterReason.unspecified],
  ["server_quiet", LaterReason.quiet],
  ["read_only", LaterReason.readOnly],
  ["storage_full", LaterReason.storageFull],
  ["needs_snapshot", LaterReason.needsSnapshot],
  ["server_quiet", 99],
] as const)("says %s when the server saves an edit later for reason %i", async (why, reason) => {
  const { canvas, line } = await openPlan(newDevice(keptEdit("A", "open")));
  const server = await line(0);

  greet(server);
  await canvas.loaded;
  await sees(() => server.said.some(({ kind }) => kind.case === "edit"), true);
  expect(canvas.saveState().why).toBeNull();
  server.tell({ case: "later", value: { editNumber: 1, reason } });
  await sees(canvas.saveState, {
    state: "saving",
    waiting: 1,
    why,
    hasUnreadable: false,
    isOlder: false,
  });
});

test("says to somebody who only looks that the canvas can only be read and that newer changes are missing", async () => {
  const { canvas, line, clock } = await openPlan();
  const server = await line(0);

  server.tell(welcome(1, "A", "history", "ann", 3));
  server.tell(entries(0, stored(task("a"))));
  await canvas.loaded;
  expect(canvas.saveState()).toEqual({
    ...{ state: "saved", waiting: 0, why: "read_only", hasUnreadable: false, isOlder: true },
  });
  server.cut();
  await sees(() => canvas.saveState().why, "offline");
  expect(canvas.saveState().isOlder, "without a connection").toBe(true);
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(3));
  await sees(() => canvas.saveState().why, "loading");
  again.tell(entries(1, stored(task("b")), stored(task("c"))));
  await sees(canvas.saveState, {
    ...{ state: "saved", waiting: 0, why: null, hasUnreadable: false, isOlder: false },
  });
});

test("a page that has everything that was saved keeps it when the canvas can only be read", async () => {
  const { canvas, line, server, clock } = await livePlan(task("a"));

  server.cut();
  await sees(() => canvas.saveState().why, "offline");
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1, "A", "history", "ann", 1));
  await sees(canvas.saveState, {
    ...{ state: "saved", waiting: 0, why: "read_only", hasUnreadable: false, isOlder: false },
  });
  expect(idsOf(canvas.list(Task))).toEqual(["a"]);
});

test("says that it pauses after an edit that stopped the server", async () => {
  const { canvas, line } = await openPlan(newDevice(keptEdit("A", "open")));
  const server = await line(0);

  greet(server);
  await canvas.loaded;
  server.tell(refused(1, "trapped"));
  await sees(canvas.saveState, {
    state: "saved",
    waiting: 0,
    why: "paused",
    hasUnreadable: false,
    isOlder: false,
  });
});

test("counts what a closed tab has sent and nobody answered", async () => {
  const store: Store = { records: new Map([["old", keptEdit("B", "sent")]]), locks: new Set() };
  const { canvas, line } = await openPlan(newDevice(undefined, store), store);

  greet(await line(0));
  await canvas.loaded;
  expect(canvas.saveState()).toEqual({
    state: "saving",
    waiting: 1,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
});

test("says that something waits as soon as it sees what a closed tab left", async () => {
  const store: Store = { records: new Map(), locks: new Set() };
  const { canvas, line, lines, clock } = await openPlan(newDevice(undefined, store), store);

  greet(await line(0));
  await canvas.loaded;
  expect(canvas.saveState()).toEqual({
    state: "saved",
    waiting: 0,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
  store.records.set("old", keptEdit("B", "sent"));
  clock.pass(1000);
  await sees(canvas.saveState, {
    state: "saving",
    waiting: 1,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
  expect(lines, "nobody took it over yet").toHaveLength(1);
  clock.pass(1000);
  greet(await line(1), "B");
  await settle();
  expect(canvas.saveState()).toEqual({
    state: "saving",
    waiting: 1,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
});

test("says why the server saves an edit of a closed tab later", async () => {
  const store: Store = { records: new Map([["old", keptEdit("A", "sent")]]), locks: new Set() };
  const { canvas, line } = await openPlan(newDevice(undefined, store), store);

  greet(await line(0), "N");
  await canvas.loaded;

  const other = await line(1);

  greet(other, "A");
  await sees(() => other.said.some(({ kind }) => kind.case === "edit"), true);
  expect(canvas.saveState().why).toBeNull();
  other.tell({ case: "later", value: { editNumber: 1, reason: LaterReason.readOnly } });
  await sees(() => canvas.saveState().why, "read_only");
});

test("says that it pauses when an edit of a closed tab stopped the server", async () => {
  const [first] = keptEdit("A", "sent").edits;

  if (first === undefined) {
    throw new Error("there is no edit");
  }

  const second = { ...first, edit: { ...first.edit, number: 2 } };
  const old = { ...keptEdit("A", "sent"), nextNumber: 3, edits: [first, second] };
  const store: Store = { records: new Map([["old", old]]), locks: new Set() };
  const { canvas, line } = await openPlan(newDevice(undefined, store), store);

  greet(await line(0), "N");
  await canvas.loaded;

  const other = await line(1);

  greet(other, "A");
  await settle();
  other.tell(refused(1, "trapped"));
  await sees(() => canvas.saveState().why, "paused");
});

test("an agent keeps its canvas and its own methods", async () => {
  class Counter {
    readonly name = "Counter";
    readonly task = "Count the tasks";
    readonly #start = 10;

    async run(canvas: { list: (type: typeof Task) => ReadonlyArray<unknown> }) {
      return this.#start + canvas.list(Task).length;
    }
  }

  const { canvas } = await livePlan(task("one"));
  const agent = defineAgent(Plan, new Counter());

  expect([agent.canvas, agent.name, agent.task]).toEqual([Plan, "Counter", "Count the tasks"]);
  expect(await agent.run(canvas, new AbortController().signal)).toBe(11);
});

test("the compiler refuses a type that the canvas does not have", async () => {
  const Gate = defineNode("gate", { fields: {}, size: { width: 1, height: 1 } });
  const { canvas } = await livePlan(task("one"));

  // @ts-expect-error Plan has no gates
  expect(canvas.list(Gate)).toEqual([]);
});
