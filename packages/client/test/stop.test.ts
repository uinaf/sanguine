import { largestName } from "@sanguine.build/core/inside";
import { type Entry, RunEnd } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  bytesOf,
  deleted,
  ended,
  entry,
  fieldSet,
  line,
  object,
  started,
  undone,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { lookMs, patience } from "../src/budget.ts";
import type { Item, Kept, Run as SavedRun } from "../src/client.ts";
import { startRun } from "../src/inside.ts";
import { newRunList } from "../src/run-list.ts";
import {
  answer,
  entries,
  type Line,
  newDevice,
  refused,
  sees,
  type Store,
  welcome,
  keyFor,
  tellFound,
  cannotTell,
} from "./harness.ts";
import { Note, openPlan, Plan, Task, task } from "./plan.ts";

const planner = "planner 2/ann";

const log: ReadonlyArray<Entry> = [
  entry("S1/s", "ann", [task("one", { week: 1 }), task("two", { week: 1, width: 640 })]),
  started("P1/p", planner, "Move by a week", 2),
  entry("P2/p", planner, [
    fieldSet("one", "week", 5, 1, "ann"),
    fieldSet("two", "width", 1280, 640, "ann"),
  ]),
  entry("B1/b", "ben", [fieldSet("two", "width", 1920, 1280, planner)]),
];

const bensUndo = undone(
  "B2/b",
  "ben",
  2,
  line("one", { week: [1, "ann"] }),
  line("two", {}, { width: "ben" }),
);

const asked = ({ said }: Line) =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value.request?.kind] : []));

const asks = (server: Line, count: number) => sees(() => asked(server).length, count);

const adds = (server: Line, after: number, ...more: ReadonlyArray<Entry>) => {
  server.tell(entries(after, ...more.map(bytesOf)));
};

function greet(server: Line, clientId = "A", historyId = "history", all = log): void {
  server.tell(welcome(all.length, clientId, historyId));
  adds(server, 0, ...all);
}

async function planWithRun(store?: Store) {
  const plan = await openPlan(newDevice(), store);
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;

  return { ...plan, server };
}

const stateOf = ({ canvas }: Pick<Awaited<ReturnType<typeof openPlan>>, "canvas">) =>
  canvas.runs()[0]?.state;

test("two clicks on Stop send one request, and both hear when it is saved", async () => {
  const plan = await planWithRun();
  const answered = Promise.all([plan.canvas.stop(2), plan.canvas.stop(2)]);

  await asks(plan.server, 1);
  await settle();
  expect(asked(plan.server)).toEqual([{ case: "endRun", value: { run: 2, reason: 2 } }]);
  expect(plan.canvas.saveState().waiting).toBe(1);
  expect(plan.canvas.runs()[0]?.waiting).toBe("stop");
  plan.server.tell(answer(1, { case: "saved", value: { position: 5 } }));
  await settle();
  expect(plan.canvas.runs()[0]?.waiting, "answered, and not in the log yet").toBe("stop");
  adds(plan.server, 4, ended("A1/a", "ann", 2, "stopped"));
  expect(await answered).toEqual([{ status: "saved" }, { status: "saved" }]);
  expect(plan.canvas.unsaved()).toEqual([]);
  expect(stateOf(plan)).toMatchObject({ case: "ended", reason: "stopped", by: { id: "ann" } });
  expect(plan.canvas.runs()[0]?.waiting).toBeNull();
  expect(await plan.canvas.stop(2)).toEqual({ status: "saved" });
  expect(asked(plan.server)).toHaveLength(1);
});

test("an undo says what stayed in the words of the definition", async () => {
  const plan = await planWithRun();
  const answered = plan.canvas.undo(2);

  await asks(plan.server, 1);
  expect(asked(plan.server)).toEqual([{ case: "undoRun", value: { run: 2 } }]);
  adds(plan.server, 4, bensUndo);
  expect(await answered).toEqual({ status: "saved" });
  expect(stateOf(plan)).toMatchObject({
    ...{ case: "undone", back: 1 },
    kept: [
      {
        node: "two",
        gone: undefined,
        why: "changed",
        field: "width",
        value: 30,
        by: { id: "ben" },
      },
    ],
  });
  expect(plan.canvas.list(Task).map(({ week }) => week)).toEqual([1, 1]);

  const state = stateOf(plan);
  const [kept = expect.fail()] = state?.case === "undone" ? state.kept : [];

  expect(plan.canvas.get(Task, kept.node)?.title).toBe("two");
  expect(plan.canvas.get(Note, kept.node)).toBeUndefined();

  const before = plan.canvas.runs();

  adds(plan.server, 5, entry("B3/b", "ben", [fieldSet("one", "week", 9, 1, "ann")]));
  await sees(() => plan.canvas.list(Task).some(({ week }) => week === 9), true);
  expect(plan.canvas.runs()).toBe(before);

  const last = object(
    "two",
    {
      ...{ height: [5120, "ann"], title: ["two", "ann"], week: [1, "ann"] },
      width: [1920, "ben"],
    },
    "task",
    "ann",
    { x: 64, y: -32 },
  );

  adds(plan.server, 6, entry("B4/b", "ben", [deleted(last)]));
  await sees(() => plan.canvas.runs() !== before, true);
  expect(stateOf(plan)).toMatchObject({
    kept: [{ node: "two", gone: { title: "two", x: 1, width: 30 } }],
  });
});

test("after a reload, the run still says that its undo waits", async () => {
  const device = newDevice();
  const first = await openPlan(device);
  const server = await first.line(0);

  greet(server);
  await first.canvas.loaded;
  void first.canvas.stop(2);
  void first.canvas.undo(2);
  await asks(server, 2);
  await first.canvas[Symbol.asyncDispose]();

  const again = await openPlan(newDevice(device.kept));

  greet(await again.line(0));
  await again.canvas.loaded;

  const [run] = again.canvas.runs();

  expect(run).toMatchObject({ number: 2, waiting: "undo", state: { case: "open" } });
  expect(again.canvas.runs()[0]).toBe(run);
});

test("the page knows who it is once the server has said it", async () => {
  const plan = await openPlan();

  expect(plan.canvas.you()).toBeNull();

  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;

  const you = plan.canvas.you();

  expect(you).toEqual({ id: "ann" });
  server.cut();
  plan.clock.pass(10_000);
  (await plan.line(1)).tell(welcome(log.length));
  await sees(() => plan.canvas.saveState().why, null);
  expect(plan.canvas.you()).toBe(you);
});

test("a stop that was not saved is on the list, and can be sent again", async () => {
  const plan = await planWithRun();
  const answered = plan.canvas.stop(2);

  await asks(plan.server, 1);
  plan.server.tell(refused(1, "canvasFull"));
  expect(await answered).toMatchObject({
    status: "refused",
    id: keyFor("A/1"),
    code: "canvas_full",
  });

  const [listed] = plan.canvas.unsaved();

  expect(listed).toMatchObject({
    id: keyFor("A/1"),
    work: { kind: "stop", run: 2 },
    canSendAgain: true,
  });
  void plan.canvas.edit(Task.update(plan.canvas.list(Task)[0] ?? expect.fail(), { week: 4 }));
  await asks(plan.server, 2);
  expect(plan.canvas.unsaved()[0]).toBe(listed);

  const again = plan.canvas.sendAgain(keyFor("A/1"));

  await asks(plan.server, 3);
  adds(plan.server, 4, ended("A3/a", "ann", 2, "stopped"));
  expect(await again).toEqual({ status: "saved", nodes: [] });
  expect(plan.canvas.unsaved()).toEqual([]);
});

test.for([
  ["fieldsOnly", "other"],
  ["runTooOld", "other"],
  ["runMissing", "missing"],
  ["editTooLarge", "too_large"],
  ["objectTooLarge", "too_large"],
  ["tooLarge", "too_large"],
] as const)("nobody can send an undo again that was refused with %s", async ([reason, code]) => {
  const plan = await planWithRun();
  const answered = plan.canvas.undo(2);

  await asks(plan.server, 1);
  plan.server.tell(refused(1, reason));
  expect(await answered).toMatchObject({ status: "refused", code });
  expect(plan.canvas.unsaved()).toMatchObject([
    { work: { kind: "undo", run: 2 }, canSendAgain: false },
  ]);
  expect(await plan.canvas.sendAgain(keyFor("A/1"))).toMatchObject({ status: "refused", code });
  await settle();
  expect(asked(plan.server)).toHaveLength(1);
});

test("a run that the page does not know is refused, and nothing is sent", async () => {
  const plan = await openPlan();
  const server = await plan.line(0);

  expect(await plan.canvas.stop(2)).toMatchObject({ code: "unavailable", id: null });
  greet(server);
  await plan.canvas.loaded;
  expect(await plan.canvas.undo(3)).toMatchObject({ code: "missing", id: null });
  await settle();
  expect(asked(server)).toEqual([]);
  expect(plan.canvas.unsaved()).toEqual([]);
});

test.each(["stop", "undo"] as const)(
  "a %s between a restored welcome and its entries leaves nothing to retry",
  async (action) => {
    const plan = await planWithRun();
    const click = plan.canvas[action];

    plan.server.cut();
    plan.clock.pass(patience.longestPauseMs);
    const restored = await plan.line(1);

    restored.tell(welcome(log.length, "Q", "restored"));
    await sees(() => plan.device.kept?.historyId, "restored");
    expect(plan.canvas.runs()[0]?.number).toBe(2);
    const result = await click(2);

    adds(restored, 0, ...log);
    await sees(() => plan.canvas.saveState().why, null);
    expect(asked(restored)).toEqual([]);
    expect(plan.canvas.unsaved()).toEqual([]);
    expect(result).toMatchObject({
      status: "refused",
      id: null,
      next: "Look at the runs that the canvas has now.",
    });
  },
);

test("after a restore, nobody can send an old stop again, because its number can be another run", async () => {
  const plan = await planWithRun();
  const answered = plan.canvas.stop(2);

  await asks(plan.server, 1);
  plan.server.cut();
  plan.clock.pass(10_000);

  const restored = await plan.line(1);

  greet(restored, "Q", "another history");
  await sees(() => restored.said.length, 2);
  tellFound(restored, cannotTell);
  expect(await answered).toMatchObject({ status: "undecided", id: keyFor("A/1") });
  expect(plan.canvas.unsaved()).toMatchObject([{ id: keyFor("A/1"), canSendAgain: false }]);
  expect(await plan.canvas.sendAgain(keyFor("A/1"))).toMatchObject({ status: "undecided" });
  await settle();
  expect(asked(await plan.line(1))).toEqual([]);
});

test("a refused stop on the list says after a restore that nobody can send it again", async () => {
  const plan = await planWithRun();
  const answered = plan.canvas.stop(2);

  await asks(plan.server, 1);
  plan.server.tell(refused(1, "canvasFull"));
  await answered;
  expect(plan.canvas.unsaved()).toMatchObject([{ canSendAgain: true }]);
  plan.server.cut();
  plan.clock.pass(10_000);
  greet(await plan.line(1), "B", "another history");
  await sees(() => plan.canvas.unsaved()[0]?.canSendAgain, false);
  expect(plan.canvas.unsaved()[0]?.next).toContain("Look at the runs that the canvas has now.");
});

const closedTab: Kept = {
  ...{ clientId: "C", historyId: "history", person: "ann", nextNumber: 2, unseen: [] },
  edits: [
    {
      state: "sent",
      edit: {
        ...{
          clientId: "C",
          number: 1,
          digest: new Uint8Array(32).fill(1),
          run: 0,
          countsIn: "",
          ...largestName,
        },
        changes: [],
      },
    },
  ],
};

test("a page hears that it cannot undo now, when it finds the work of a closed tab", async () => {
  const store: Store = { records: new Map(), locks: new Set() };
  const plan = await planWithRun(store);
  const canUndo = () => plan.canvas.runs()[0]?.canUndo;

  await sees(canUndo, true);

  const heard: Array<boolean | undefined> = [];

  plan.canvas.subscribe(() => {
    heard.push(canUndo());
  });
  store.records.set("closed", closedTab);
  plan.clock.pass(lookMs);
  await sees(() => heard.at(-1), false);
});

test("an undo right after somebody else signed in says that the page still looks", async () => {
  const plan = await planWithRun({ records: new Map(), locks: new Set() });

  await sees(() => plan.canvas.runs()[0]?.canUndo, true);
  plan.server.cut();
  plan.clock.pass(patience.longestPauseMs);
  (await plan.line(1)).tell(welcome(3, "N", "history", "bob"));
  (await plan.line(2)).tell(welcome(3, "M", "history", "bob"));
  await sees(() => plan.canvas.you()?.id, "bob");
  expect(await plan.canvas.undo(2)).toMatchObject({
    message: "This page still looks for changes that a closed tab left.",
  });
});

test("an undo waits for what a closed tab sent, and a stop does not", async () => {
  const store: Store = { records: new Map(), locks: new Set() };

  store.records.set("closed", closedTab);

  const plan = await planWithRun(store);

  expect(plan.canvas.runs()).toMatchObject([
    {
      ...{ canStop: true, canUndo: false },
      whyNoUndo: { message: "A closed tab left changes that are saved first." },
    },
  ]);
  expect(await plan.canvas.undo(2)).toMatchObject({ code: "unavailable", id: null });
  expect(asked(plan.server)).toEqual([]);
  void plan.canvas.stop(2);
  await asks(plan.server, 1);
});

test("a run can be undone, says why it has to wait, or has nothing to undo", () => {
  const read = newRunList(Plan);
  const closing = { position: 5, by: { id: "ann" }, at: 0 };

  const run: SavedRun = {
    ...{ number: 2, agent: "planner", person: "ann", name: "Move by a week", startedAt: 0 },
    ...{ plannedObjects: 2, changedObjects: 2, state: { case: "open" } },
  };

  const later = { key: "A/1", state: "waiting", step: "sent" } as const;
  const stop: Item = { ...later, work: { kind: "end", target: 2, reason: "stopped" } };
  const undo: Item = { ...later, work: { kind: "undo", target: 2 } };
  const stopped: SavedRun = { ...run, state: { case: "ended", reason: "stopped", ...closing } };

  const undoneRun: SavedRun = {
    ...run,
    state: { case: "undone", ...closing, back: 2, elsewhere: [], kept: [] },
  };

  const rows: ReadonlyArray<{ of: SavedRun; list: Array<Item>; hasWork: boolean }> = [
    { of: run, list: [], hasWork: true },
    { of: stopped, list: [], hasWork: true },
    { of: { ...run, changedObjects: 0 }, list: [], hasWork: false },
    { of: undoneRun, list: [], hasWork: false },
    { of: { ...run }, list: [undo], hasWork: false },
    { of: { ...run }, list: [stop], hasWork: false },
  ];

  const reasons = new Set<string>();

  for (const mayUndo of ["yes", "saving first", "no connection", "no device"] as const) {
    for (const { of, list, hasWork } of rows) {
      const [now = expect.fail()] = read({ runs: [of], list, objects: new Map(), mayUndo });
      const { canUndo, whyNoUndo } = now;

      expect([canUndo, whyNoUndo !== null, !hasWork].filter(Boolean)).toHaveLength(1);
      expect(canUndo).toBe(hasWork && mayUndo === "yes");
      reasons.add(whyNoUndo?.message ?? "none");
    }
  }

  expect(
    read({ runs: [run], list: [], objects: new Map(), mayUndo: "not looked" }),
    "nobody knows yet, so it says nothing",
  ).toMatchObject([{ canUndo: false, whyNoUndo: null }]);
  expect([...reasons]).toEqual([
    "none",
    "A closed tab left changes that are saved first.",
    "A closed tab left changes that are saved first, and there is no connection.",
    "Another tab holds up this browser, so this page cannot see what a closed tab left.",
  ]);
});

function sentIn({ said }: Line, number: number, entry: Entry): Entry {
  const sent = said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []))[number - 1];
  const { kind } = entry;

  if (sent === undefined || (kind.case !== "runStarted" && kind.case !== "runEnded")) {
    throw new Error(`the client did not send ${number}`);
  }

  return kind.case === "runStarted"
    ? { ...entry, kind: { ...kind, value: { ...kind.value, digest: sent.digest } } }
    : { ...entry, kind: { ...kind, value: { ...kind.value, digest: sent.digest } } };
}

const welcomePlanner = (server: Line, position: number, unreadUpTo = 0): void => {
  server.tell({
    case: "welcome",
    value: {
      ...{ you: { id: "planner", agent: { personId: "ann" } }, clientId: "P" },
      ...{ historyId: "history", position, unreadUpTo },
    },
  });
};

const planRun = async () => {
  const plan = await openPlan();
  const server = await plan.line(0);

  welcomePlanner(server, 1);
  adds(server, 0, ...log.slice(0, 1));
  await plan.canvas.loaded;

  const starting = startRun(plan.canvas, { name: "Move by a week", plannedObjects: 2 });

  await asks(server, 1);
  expect(asked(server)).toEqual([
    { case: "startRun", value: { name: "Move by a week", plannedObjects: 2 } },
  ]);
  adds(server, 1, sentIn(server, 1, started("P1/p", planner, "Move by a week", 2)));

  return { ...plan, server, run: await starting };
};

test.for([
  ["stopped", ended("B1/b", "ben", 2, "stopped")],
  ["undone", undone("B1/b", "ben", 2)],
] as const)("an agent hears that its run was %s, and cannot edit any more", async ([how, end]) => {
  const { server, run, canvas } = await planRun();

  expect(run.number).toBe(2);
  expect(run.stopped.aborted).toBe(false);
  adds(server, 2, end);
  await sees(() => run.stopped.aborted, true);
  expect(run.stopped.reason).toBe(how);

  const [first = expect.fail()] = canvas.list(Task);

  await expect(run.canvas.edit(Task.update(first, { week: 9 }))).rejects.toThrow(how);
  expect(asked(server)).toHaveLength(1);
});

test("an agent that ends its own run was not stopped", async () => {
  const { server, run } = await planRun();
  const over = run.end("finished");

  await asks(server, 2);
  adds(server, 2, sentIn(server, 2, ended("P2/p", planner, 2, "finished")));
  await over;
  expect(run.stopped.aborted).toBe(false);
});

test("a run does not start on a canvas that can only be read, and nothing of it is sent", async () => {
  const plan = await openPlan();
  const server = await plan.line(0);
  const starting = startRun(plan.canvas, { name: "Move by a week" });

  welcomePlanner(server, 1, 3);
  adds(server, 0, ...log.slice(0, 1));
  await expect(starting).rejects.toThrow("Do not decide anything from it");
  await settle();
  expect(asked(server)).toEqual([]);
});

const cutAndWait = async (
  { canvas, line, clock }: Awaited<ReturnType<typeof openPlan>>,
  next: number,
): Promise<Line> => {
  (await line(next - 1)).cut();
  await sees(() => canvas.saveState().why, "offline");
  clock.pass(patience.longestPauseMs);

  return line(next);
};

test("a run that cannot start does not speak of missing changes when the page has all of them", async () => {
  const plan = await openPlan();
  const server = await plan.line(0);

  welcomePlanner(server, 1, 1);
  adds(server, 0, ...log.slice(0, 1));
  await expect(startRun(plan.canvas, { name: "Move by a week" })).rejects.toThrow(
    "This canvas can only be read right now, so no run can start.",
  );
});

test("a start on its way when the canvas can only be read ends as failed, also when the log has it already", async () => {
  const plan = await openPlan();
  const server = await plan.line(0);

  welcomePlanner(server, 1);
  adds(server, 0, ...log.slice(0, 1));
  await plan.canvas.loaded;

  const starting = startRun(plan.canvas, { name: "Move by a week", plannedObjects: 2 });
  const failed = expect(starting).rejects.toThrow("can only be read");

  await asks(server, 1);

  const again = await cutAndWait(plan, 1);

  welcomePlanner(again, 1, 3);
  await asks(again, 1);
  again.tell({
    case: "answer",
    value: { clientId: "P", editNumber: 1, outcome: { case: "saved", value: { position: 2 } } },
  });
  await settle();
  expect(asked(again), "it waits for the entry").toHaveLength(1);

  const repaired = await cutAndWait(plan, 2);

  welcomePlanner(repaired, 2);
  adds(repaired, 1, sentIn(again, 1, started("P1/p", planner, "Move by a week", 2)));
  await asks(repaired, 1);
  expect(asked(repaired)).toEqual([{ case: "endRun", value: { run: 2, reason: RunEnd.failed } }]);
  adds(repaired, 2, sentIn(repaired, 1, ended("P2/p", planner, 2, "failed")));
  await failed;
});

test("an agent in its run hears that the canvas can only be read, and what it sent before stays", async () => {
  const plan = await planRun();
  const { server, run, canvas } = plan;
  const [first = expect.fail()] = run.canvas.list(Task);

  run.canvas.edit(Task.update(first, { week: 9 })).catch(() => {});

  await asks(server, 2);

  const again = await cutAndWait(plan, 1);

  welcomePlanner(again, 2, 3);
  await sees(() => run.stopped.aborted, true);
  expect(run.stopped.reason).toBe("read_only");
  await expect(run.canvas.edit(Task.update(first, { week: 10 }))).rejects.toThrow(
    "can only be read",
  );
  expect(canvas.saveState()).toMatchObject({ waiting: 1, why: "read_only", isOlder: true });

  const repaired = await cutAndWait(plan, 2);

  welcomePlanner(repaired, 2);
  await asks(repaired, 1);
  repaired.tell({
    case: "answer",
    value: { clientId: "P", editNumber: 2, outcome: { case: "saved", value: { position: 3 } } },
  });
  await sees(() => canvas.saveState().state, "saved");
  await settle();
  expect(asked(repaired)).toHaveLength(1);
});
