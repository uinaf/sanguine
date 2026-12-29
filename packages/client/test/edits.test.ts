import type { Change } from "@sanguine.build/core/define";
import { CoreTrapped } from "@sanguine.build/core";
import { type Edit, LaterReason, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  created,
  entry,
  fieldSet,
  newCore,
  set,
  withEdit,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { patience, unsaved as limits } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import { newEdits } from "../src/edits.ts";
import { editWithReceipt, openOn } from "../src/inside.ts";
import {
  answer,
  digestIn,
  entries,
  type Line,
  liveTab,
  newDevice,
  newWires,
  refused,
  sees,
  type Store,
  welcome,
  wordsOf,
  keyFor,
  madeAs,
  tellFound,
  notInLog,
  cannotTell,
} from "./harness.ts";
import { livePlan, Note, note, openPlan, Plan, stored, Task, task } from "./plan.ts";

type Opened = Awaited<ReturnType<typeof livePlan>>;

const sentTo = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const saves = (server: Line, number: number) => {
  server.tell(answer(number, { case: "saved", value: { position: 2 } }));
};

const arrives = (server: Line, count: number) =>
  sees(() => sentTo(server).map(({ number }) => number).length, count);

function first({ canvas }: Pick<Opened, "canvas">) {
  return canvas.list(Task)[0] ?? expect.fail("there is no task");
}

const briefly = ({ canvas }: Pick<Opened, "canvas">) =>
  canvas.unsaved().map(({ status, code }) => `${status} ${code}`);

function greet(server: Line, clientId = "A", historyId = "history"): void {
  server.tell(welcome(1, clientId, historyId));
  server.tell(entries(0, stored(task("one"))));
}

test("a change shows at once, and is answered when the server saved it", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  expect(first(plan).week).toBe(4);
  expect(plan.canvas.saveState()).toEqual({
    state: "saving",
    waiting: 1,
    why: null,
    hasUnreadable: false,
    isOlder: false,
  });
  saves(plan.server, 1);
  expect(await answered).toEqual({ status: "saved", nodes: [first(plan)] });
  expect(plan.canvas.unsaved()).toEqual([]);
  expect(plan.canvas.saveState().state).toBe("saved");
});

test("an edit receipt names its own entry even when another writer follows in the same batch", async () => {
  const plan = await livePlan(task("one", { week: 1 }));
  const pending = editWithReceipt(plan.canvas, Task.update(first(plan), { week: 4 }));
  await arrives(plan.server, 1);
  const own = entry("A1/x", "ann", [fieldSet("one", "week", 4, 1, "ann")]);
  const peer = entry("Z1/z", "ben", [fieldSet("one", "week", 5, 4, "ann")]);
  plan.server.tell(
    entries(1, bytesOf(withEdit(own, { digest: digestIn(plan.server) })), bytesOf(peer)),
  );
  expect(await pending).toMatchObject({
    at: { history: "history", position: 2 },
    result: { status: "saved", nodes: [{ week: 5 }] },
  });
});

test("the answer has a node for each change, in order", async () => {
  const plan = await livePlan(task("one"), task("two"));
  const [one, two] = plan.canvas.list(Task);

  if (one === undefined || two === undefined) {
    throw new Error("there are no two tasks");
  }

  const answered = plan.canvas.edit([
    Note.create({ text: "new" }, { x: 10, y: 20 }),
    Task.remove(one),
    Task.update(two, { title: "Two" }),
  ]);

  await arrives(plan.server, 1);
  saves(plan.server, 1);
  expect(await answered).toMatchObject({
    status: "saved",
    nodes: [
      { type: "note", text: "new", x: 10, y: 20, width: 100 },
      null,
      { id: "two", title: "Two" },
    ],
  });
});

test("the same value saved twice makes two nodes", async () => {
  const plan = await livePlan(task("one"));
  const value = Note.create({ text: "again" });

  void plan.canvas.edit(value);
  void plan.canvas.edit(value);
  await arrives(plan.server, 2);
  expect(new Set(plan.canvas.list(Note).map(({ id }) => id)).size).toBe(2);
});

test("only creates can initialize a canvas and a second click cannot share a pending answer", async () => {
  const plan = await livePlan(task("one"));
  expect(await plan.canvas.initialize(Task.update(first(plan), { week: 4 }))).toMatchObject({
    status: "refused",
    code: "invalid",
  });
  const pending = plan.canvas.initialize(Note.create({ text: "one" }));
  const other = plan.canvas.initialize(Note.create({ text: "two" }));
  await arrives(plan.server, 1);
  saves(plan.server, 1);
  expect(await pending).toMatchObject({ status: "saved" });
  expect(await other).toMatchObject({ status: "refused", code: "unavailable", id: null });
  expect(sentTo(plan.server)).toHaveLength(1);
});

test("a refused change says why, and stays until the person drops it", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  plan.server.tell(refused(1, "canvasFull"));

  const said = {
    ...{
      id: keyFor("A/1"),
      status: "refused",
      code: "canvas_full",
      message: "The canvas is full.",
    },
    next: "Remove something from it. Then send this one again.",
  };

  expect(await answered).toEqual(said);

  const list = plan.canvas.unsaved();

  expect(list).toEqual([
    {
      ...said,
      ...{ canSendAgain: true, isOnDevice: true },
      work: {
        kind: "changes",
        changes: [{ kind: "update", node: "one", type: "task", fields: { week: 4 } }],
      },
    },
  ]);
  expect(first(plan).week).toBe(1);
  await plan.load(task("two"));
  expect(plan.canvas.unsaved()).toBe(list);
  await plan.canvas.drop(keyFor("A/1"));
  expect(plan.canvas.unsaved()).toEqual([]);
  expect(plan.device.kept?.unseen).toEqual([]);
});

test("a refused change is still there when the page opens again", async () => {
  const device = newDevice();
  const before = await openPlan(device);
  const server = await before.line(0);

  greet(server);
  await before.canvas.loaded;

  const answered = before.canvas.edit(Task.update(first(before), { week: 4 }));

  await arrives(server, 1);
  server.tell(refused(1, "canvasFull"));
  await answered;
  await before.canvas[Symbol.asyncDispose]();

  const again = await openPlan(device);

  expect(briefly(again)).toEqual(["refused canvas_full"]);
  expect(await again.canvas.sendAgain(keyFor("A/1")), "before the first welcome").toMatchObject({
    ...{ status: "refused", id: keyFor("A/1"), code: "unavailable" },
  });
  expect(briefly(again)).toEqual(["refused canvas_full"]);
});

test("sending again sends the same edit and takes it off the list", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  plan.server.tell(refused(1, "unavailable"));
  await answered;

  const again = plan.canvas.sendAgain(keyFor("A/1"));
  const twice = plan.canvas.sendAgain(keyFor("A/1"));

  await expect(twice).rejects.toThrow("there is no unsaved work");
  await arrives(plan.server, 2);
  expect(plan.canvas.unsaved()).toEqual([]);
  saves(plan.server, 2);
  expect(await again).toEqual({ status: "saved", nodes: [first(plan)] });
  await settle();

  const [one, other] = sentTo(plan.server);

  expect(other).toEqual({ ...one, number: 2 });
  expect(sentTo(plan.server)).toHaveLength(2);
});

test.for([
  ["trapped", "crashed"],
  ["objectDeleted", "missing"],
  ["objectExists", "other"],
  ["objectTooLarge", "too_large"],
  ["editTooLarge", "too_large"],
  ["runEnded", "other"],
] as const)("nobody can send an edit again that ended with %s", async ([reason, code]) => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  plan.server.tell(refused(1, reason));
  expect(await answered).toMatchObject({ status: "refused", code });
  expect(plan.canvas.unsaved()[0]?.canSendAgain).toBe(false);
  expect(await plan.canvas.sendAgain(keyFor("A/1"))).toMatchObject({ status: "refused", code });
  await settle();
  expect(sentTo(plan.server)).toHaveLength(1);
});

test("says that an edit is on this device only when the device has it", async () => {
  const plan = await livePlan(task("one"));
  const written = Promise.withResolvers<void>();

  onTestFinished(() => {
    written.resolve();
  });
  plan.device.slow = written.promise;
  plan.server.cut();
  await sees(() => plan.canvas.saveState().why, "offline");
  void plan.canvas.edit(Task.update(first(plan), { week: 4 }));
  await sees(() => plan.canvas.saveState().waiting, 1);
  expect(plan.canvas.saveState().state).toBe("saving");
  written.resolve();
  await sees(() => plan.canvas.saveState().state, "on_this_device");
});

test("a wrong value is refused here, and the list shows what was asked", async () => {
  const plan = await livePlan(task("one"));
  const heard: Array<number> = [];

  plan.canvas.subscribe(() => heard.push(plan.canvas.unsaved().length));

  const said = await plan.canvas.edit(Task.update(first(plan), { week: 54 }));

  expect(said).toMatchObject({ code: "invalid", message: "week of task must be 53 or less." });
  await settle();
  expect(heard).toEqual([1]);
  expect(plan.canvas.unsaved()).toMatchObject([
    {
      ...{ canSendAgain: false, isOnDevice: false },
      work: { changes: [{ kind: "update", node: "one", type: "task", fields: { week: 54 } }] },
    },
  ]);
  expect(sentTo(plan.server)).toEqual([]);
  await plan.canvas.drop(plan.canvas.unsaved()[0]?.id ?? "none");
  expect(plan.canvas.unsaved()).toEqual([]);
});

test("the list shows a move that was refused and one that the device has in the same words", async () => {
  const plan = await livePlan(task("one"));

  await plan.canvas.edit(Task.move(first(plan), { x: 80, height: 0 }));
  void plan.canvas.edit(Task.move(first(plan), { x: 80 }));
  await arrives(plan.server, 1);
  plan.server.tell(answer(1, { case: "refused", value: { reason: RefusalReason.canvasFull } }));
  await sees(() => plan.canvas.unsaved().length, 2);
  expect(plan.canvas.unsaved().map(({ work }) => work.kind === "changes" && work.changes)).toEqual(
    expect.arrayContaining([
      [{ kind: "update", node: "one", type: "task", fields: { x: 80, y: -0.5, height: 0 } }],
      [{ kind: "update", node: "one", type: "task", fields: { x: 80, y: -0.5 } }],
    ]),
  );
});

test("a second refused change leaves the first one on the list", async () => {
  const plan = await livePlan(task("one"));

  await plan.canvas.edit(Task.update(first(plan), { week: 54 }));
  await plan.canvas.edit(Task.update(first(plan), { week: 0 }));
  expect(
    plan.canvas
      .unsaved()
      .flatMap(({ work }) =>
        work.kind === "changes" ? work.changes.map(({ fields }) => fields) : [],
      ),
  ).toEqual([{ week: 54 }, { week: 0 }]);
});

test("a change before the canvas has loaded can be sent later", async () => {
  const plan = await openPlan();
  const said = await plan.canvas.edit(Note.create({ text: "early" }));

  expect(said).toMatchObject({ status: "refused", code: "unavailable" });

  const [early] = plan.canvas.unsaved();
  const server = await plan.line(0);

  expect(early).toMatchObject({ canSendAgain: true, isOnDevice: false });
  greet(server);
  await plan.canvas.loaded;

  const again = plan.canvas.sendAgain(early?.id ?? "none");

  await arrives(server, 1);
  saves(server, 1);
  expect(await again).toMatchObject({ status: "saved", nodes: [{ text: "early" }] });
  expect(plan.canvas.unsaved()).toEqual([]);
});

const asTask = (node: string) =>
  ({ kind: "update", type: "task", node, fields: { week: 9 } }) as const;

test("a change that was put aside before the canvas has loaded goes nowhere when its type is wrong", async () => {
  const plan = await openPlan();

  await plan.canvas.edit(asTask("two"));

  const [early] = plan.canvas.unsaved();
  const server = await plan.line(0);

  expect(early).toMatchObject({ code: "unavailable", canSendAgain: true });
  server.tell(welcome(1));
  server.tell(entries(0, stored(note("two"))));
  await plan.canvas.loaded;

  for (const _ of ["once", "twice"]) {
    const again = plan.canvas.sendAgain(early?.id ?? "none");

    await sees(
      () => plan.canvas.unsaved()[0]?.code === "invalid" || sentTo(server).length > 0,
      true,
    );
    await settle();
    expect(sentTo(server)).toEqual([]);
    expect(plan.canvas.unsaved()).toMatchObject([{ code: "invalid", canSendAgain: false }]);
    expect(await again).toMatchObject({ code: "invalid" });
  }
});

test.each([
  ["empties the list", (changes: Array<Change<"task">>) => changes.splice(0)],
  [
    "names another node",
    (changes: Array<Change<"task">>) => {
      Object.assign(changes[0] ?? {}, { node: "three" });
    },
  ],
  [
    "names another type",
    (changes: Array<Change<"task">>) => {
      Object.assign(changes[0] ?? {}, { type: "note" });
    },
  ],
])("an app that %s after the call cannot get an early change past the check", async (_, spoil) => {
  const plan = await openPlan();
  const changes: [Change<"task">, ...Array<Change<"task">>] = [{ ...asTask("two") }];

  await plan.canvas.edit(changes);
  spoil(changes);

  const server = await plan.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, stored(note("two"))));
  await plan.canvas.loaded;

  const again = plan.canvas.sendAgain(plan.canvas.unsaved()[0]?.id ?? "none");

  await sees(() => plan.canvas.unsaved()[0]?.code === "invalid" || sentTo(server).length > 0, true);
  await settle();
  expect(sentTo(server)).toEqual([]);
  expect(await again).toMatchObject({ code: "invalid" });
});

test("an app that empties its list while it waits still hears that the change was saved", async () => {
  const plan = await livePlan(task("one"));

  const changes: [Change<"task">, ...Array<Change<"task">>] = [
    Task.update(first(plan), { week: 4 }),
  ];

  const answered = plan.canvas.edit(changes);

  changes.splice(0);
  await arrives(plan.server, 1);
  saves(plan.server, 1);
  expect(await answered).toMatchObject({ status: "saved", nodes: [{ id: "one", week: 4 }] });
});

test("an existing id does not mean this edit was saved", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Note.create({ text: "new" }));

  await arrives(plan.server, 1);
  plan.server.tell(refused(1, "objectExists"));
  expect(await answered).toMatchObject({
    status: "refused",
    message: "A node with this id already exists.",
    next: "Drop this change.",
  });
});

test("the server decides about a node that the page does not have", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(asTask("two"));

  await arrives(plan.server, 1);
  plan.server.tell(refused(1, "objectMissing"));
  expect(await answered).toMatchObject({ status: "refused", code: "missing" });
});

test("somebody else who signs in gets no list and no answer of the person before", async () => {
  const plan = await livePlan(task("one"));

  await plan.canvas.edit(Task.update(first(plan), { week: 54 }));

  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  expect(briefly(plan)).toEqual(["refused invalid"]);
  plan.server.cut();
  plan.clock.pass(patience.longestPauseMs);
  (await plan.line(1)).tell(welcome(1, "A", "history", "bob"));

  const next = await plan.line(2);

  next.tell(welcome(1, "B", "history", "bob"));
  await sees(() => plan.canvas.saveState().state, "saved");
  expect(plan.canvas.unsaved()).toEqual([]);
  expect(first(plan).week).toBe(1);
  expect(await answered).toEqual({
    ...{ status: "undecided", id: keyFor("A/1") },
    message: "Somebody else signed in before the server answered.",
    next: "The change waits on this device for the person who made it. When that person signs in here again, it goes out, or it is on the list of unsaved changes.",
  });
  expect(sentTo(next)).toEqual([]);
});

test("a change that the device could not keep says so, and nothing is sent", async () => {
  const plan = await livePlan(task("one"));

  plan.device.isFull = true;

  const said = await plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  expect(said).toMatchObject({ status: "refused", code: "other" });
  expect(plan.canvas.unsaved()).toMatchObject([{ canSendAgain: true, isOnDevice: false }]);
  expect(sentTo(plan.server)).toEqual([]);
  plan.device.isFull = false;
  void plan.canvas.sendAgain(plan.canvas.unsaved()[0]?.id ?? "none");
  await arrives(plan.server, 1);
  expect(plan.canvas.unsaved()).toEqual([]);
});

const endedEdits = (count: number, texts = 1, text = "x", clientId = "A"): Kept => ({
  ...{ person: "ann", clientId, historyId: "history", nextNumber: count + 1, edits: [] },
  unseen: Array.from({ length: count }, (_, index) => ({
    edit: {
      ...{
        clientId,
        number: index + 1,
        run: 0,
        countsIn: "",
        ...madeAs(clientId, index + 1),
        digest: new Uint8Array(32),
      },
      changes: Array.from({ length: texts }, (_each, at) => set("one", `text${at}`, text)),
    },
    how: { state: "unknown" },
    historyId: "history",
  })),
});

test.for([
  ["edits", endedEdits(limits.edits)],
  ["bytes", endedEdits(limits.bytes / 2 ** 17, 4, "x".repeat(2 ** 15))],
] as const)("a page with too many unsaved %s takes no new one and drops none", async ([, kept]) => {
  const plan = await openPlan(newDevice(kept));
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;

  const count = kept.unseen.length;
  const said = await plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  expect(said).toMatchObject({ status: "refused", id: null, code: "too_many_unsaved" });
  expect(plan.canvas.saveState()).toEqual({
    ...{
      state: "saved",
      waiting: 0,
      why: "too_many_unsaved",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  expect(plan.canvas.unsaved()).toHaveLength(count);
  void plan.canvas.sendAgain(keyFor("A/1"));
  await arrives(server, 1);
  expect(plan.canvas.unsaved()).toHaveLength(count - 1);
  await plan.canvas.drop(keyFor("A/2"));
  saves(server, count + 1);
  await sees(() => plan.canvas.saveState().why, null);
  void plan.canvas.edit(Task.update(first(plan), { week: 4 }));
  await arrives(server, 2);
});

test.for([
  ["full", 4],
  ["wrong", 54],
] as const)("10,000 %s edits against a full list leave nothing behind", async ([, week]) => {
  const plan = await openPlan(newDevice(endedEdits(limits.edits)));
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;

  const list = plan.canvas.unsaved();
  const change = Task.update(first(plan), { week });

  const kept = await keptEachTime(async () => {
    for (let call = 0; call < 25; call += 1) {
      const { status } = await plan.canvas.edit(change);

      if (status !== "refused") {
        throw new Error(`the canvas took an edit: ${status}`);
      }
    }
  });

  expect(kept, "objects for each 25 calls").toBe(0);
  expect(plan.canvas.unsaved()).toBe(list);
  expect(sentTo(server)).toEqual([]);
});

test("wrong edits fill the list only up to its bound", async () => {
  const plan = await livePlan(task("one"));

  for (let call = 0; call < limits.edits + 5; call += 1) {
    await plan.canvas.edit(Task.update(first(plan), { week: 54 }));
  }

  expect(plan.canvas.unsaved()).toHaveLength(limits.edits);
  expect(plan.canvas.saveState().why).toBe("too_many_unsaved");
});

test("wrong edits count with their bytes, and not with their letters", async () => {
  const plan = await livePlan(task("one"));
  const letters = "é".repeat(limits.bytes / 2 - 1000);
  const wrong = Task.update(first(plan), { title: letters, week: 54 });

  expect(await plan.canvas.edit(wrong)).toMatchObject({ code: "invalid", id: "here/1" });
  expect(await plan.canvas.edit(wrong)).toMatchObject({ code: "invalid", id: null });
});

test("one large edit is taken when nothing else waits, and then no other", async () => {
  const plan = await livePlan(task("one"));

  const large = Array.from({ length: 12 }, () => Note.create({ text: "x".repeat(60_000) }));

  void plan.canvas.edit(large);
  await arrives(plan.server, 1);
  expect(await plan.canvas.edit(Note.create({ text: "small" }))).toMatchObject({
    ...{ status: "refused", code: "too_many_unsaved" },
  });
});

test("after a restore, each edit says what the server found in the log", async () => {
  const device = newDevice();
  const plan = await openPlan(device);
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;

  const sent = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(server, 1);
  server.cut();

  const unsent = plan.canvas.edit(Task.update(first(plan), { week: 5 }));

  await sees(() => plan.canvas.saveState(), {
    ...{
      state: "on_this_device",
      waiting: 2,
      why: "offline",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  plan.clock.pass(10_000);

  const restored = await plan.line(1);

  greet(restored, "B", "another history");
  await plan.canvas.loaded;
  await settle();
  expect(plan.canvas.unsaved(), "before the answer").toEqual([]);
  tellFound(restored, cannotTell, notInLog);
  expect(await sent).toMatchObject({ status: "undecided", id: keyFor("A/1") });
  expect(await unsent).toMatchObject({
    ...{ status: "refused", id: keyFor("A/2") },
    message: "The canvas was set back to an older version. This is not in it.",
  });
  expect(plan.canvas.unsaved()[0]?.next).toContain("it may happen twice");
});

test("a page that the server forgot sends its edits under its new id", async () => {
  const device = newDevice({
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 2, unseen: [] },
    edits: endedEdits(1).unseen.map(({ edit }) => ({ edit, state: "open" })),
  });

  const plan = await openPlan(device);

  const server = await plan.line(0);

  greet(server, "B");
  await arrives(server, 1);
  expect(sentTo(server)).toMatchObject([{ clientId: "B", number: 1 }]);
  expect(plan.canvas.unsaved()).toEqual([]);
});

test("closed tabs keep competing initial edits and share identical copies", async () => {
  const store: Store = { records: new Map(), locks: new Set() };

  for (const [index, title] of ["First", "Second", "First"].entries()) {
    const tab = await livePlan(task("one"));
    tab.server.cut();
    await sees(() => tab.canvas.saveState().why, "offline");
    void tab.canvas.initialize(Task.create({ title }));
    await sees(() => tab.device.kept?.edits.length, 1);
    store.records.set(String(index), tab.device.kept ?? expect.fail("missing offline edit"));
  }

  const plan = await openPlan(newDevice(undefined, store), store);
  const server = await plan.line(0);
  greet(server);
  await plan.canvas.loaded;
  await sees(() => store.records.size, 1);

  const titles = () =>
    plan.canvas
      .unsaved()
      .flatMap(({ work }) =>
        work.kind === "changes" ? work.changes.map(({ fields }) => fields["title"]) : [],
      );

  expect(titles()).toEqual(["First", "Second"]);
  expect(plan.device.kept?.unseen).toHaveLength(2);
  tellFound(server, notInLog);
  await sees(() => server.said.filter(({ kind }) => kind.case === "question").length, 2);
  const second = server.said.filter(({ kind }) => kind.case === "question")[1]?.kind;

  if (second?.case !== "question") {
    throw new Error("no question about the second draft");
  }

  const { editNumber, random } = second.value;
  server.tell({
    case: "found",
    value: {
      editNumber,
      random,
      outcome: { case: "refused", value: { reason: RefusalReason.otherContent } },
    },
  });
  await sees(() => plan.canvas.unsaved().map(({ canSendAgain }) => canSendAgain), [true, false]);
  await plan.canvas.drop(plan.canvas.unsaved()[0]?.id ?? expect.fail("missing first edit"));
  expect(titles()).toEqual(["Second"]);
  expect(plan.device.kept?.unseen).toHaveLength(1);
});

async function recovered() {
  const old = await livePlan(task("one"));
  old.server.cut();
  void old.canvas.edit(Task.update(first(old), { week: 7 }));
  await sees(() => old.device.kept?.edits.length, 1);
  const kept = structuredClone(old.device.kept ?? expect.fail());
  const original = kept.edits[0]?.edit ?? expect.fail();
  const store: Store = { records: new Map([["old", kept]]), locks: new Set() };
  const plan = await openPlan(newDevice(undefined, store), store);
  const server = await plan.line(0);
  greet(server, "B");
  await plan.canvas.loaded;
  await sees(() => wordsOf(server), ["hello", "question"]);

  return { ...plan, server, original, id: keyFor("A/1") };
}

async function blockedRetry() {
  const plan = await recovered();
  const { server, canvas, device } = plan;
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  const written = Promise.withResolvers<void>();
  onTestFinished(() => written.resolve());
  device.slow = written.promise;
  const before = device.asked;
  void canvas.edit(Note.create({ text: "other" }));
  await sees(() => device.asked, before + 1);

  return { ...plan, release: written.resolve };
}

test("E12: a saved entry ahead of a queued retry answers the click without another send", async () => {
  const { canvas, server, id, original, release, problems, device } = await blockedRetry();
  const saved = entry("Z1/z", "ann", [fieldSet("one", "week", 7, null)]);
  server.tell(entries(1, bytesOf(withEdit(saved, { digest: original.digest }))));
  const retry = canvas.sendAgain(id);
  release();
  await expect(retry).resolves.toMatchObject({ status: "saved", nodes: [{ id: "one", week: 7 }] });
  expect(canvas.unsaved()).toEqual([]);
  expect(device.kept?.unseen).toEqual([]);
  expect(sentTo(server)).toHaveLength(1);
  expect(sentTo(server).map(({ digest }) => digest)).not.toContainEqual(original.digest);
  expect(problems).toEqual([]);
});

test("E12: a disconnect ahead of a queued retry requires a fresh absence", async () => {
  const { canvas, server, id, original, release, problems, device, line, clock } =
    await blockedRetry();

  const retry = canvas.sendAgain(id);
  server.cut();
  release();
  await expect(retry).resolves.toMatchObject({ status: "undecided", id });
  expect(canvas.unsaved()).toMatchObject([{ id, canSendAgain: false, isOnDevice: true }]);
  expect(device.kept?.unseen[0]?.edit).toEqual(original);
  expect(sentTo(server)).toEqual([]);
  expect(problems).toEqual([]);
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1, "B"));
  await sees(() => wordsOf(next).includes("question"), true);
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "undecided", id });
  expect(sentTo(next)).toHaveLength(1);
  expect(sentTo(next).map(({ digest }) => digest)).not.toContainEqual(original.digest);
  tellFound(next, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  const again = canvas.sendAgain(id);
  await arrives(next, 2);
  expect(sentTo(next)[1]).toEqual({ ...original, clientId: "B", number: 2 });
  next.tell({
    case: "answer",
    value: { clientId: "B", editNumber: 2, outcome: { case: "saved", value: { position: 3 } } },
  });
  expect(await again).toMatchObject({ status: "saved" });
});

test.each(["immediate", "queued"])(
  "E12: a core trap previewing a closed-tab retry (%s) keeps the original until a fresh lookup",
  async (order) => {
    const { device, id, original } = await recovered();
    const queued = order === "queued";
    const copy = newDevice(structuredClone(device.kept));
    let trap = false;

    const wires = newWires(copy, async () => {
      const core = await newCore();

      return {
        ...core,
        step: (input) => {
          if (trap && (!queued || copy.kept?.edits[0]?.state === "sent")) {
            trap = false;
            throw new CoreTrapped("planted");
          }

          return core.step(input);
        },
      };
    });

    const canvas = await openOn(Plan, "plan-1", wires.tab);
    onTestFinished(() => canvas[Symbol.asyncDispose]());
    const server = await wires.line(0);
    greet(server, "B");
    await canvas.loaded;
    await sees(() => wordsOf(server), ["hello", "question"]);
    tellFound(server, notInLog);
    await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
    const written = Promise.withResolvers<void>();
    onTestFinished(() => written.resolve());

    if (queued) {
      wires.device.slow = written.promise;
      const before = wires.device.asked;
      void canvas.edit(Note.create({ text: "other" }));
      await sees(() => wires.device.asked, before + 1);
    }

    trap = true;
    const retry = canvas.sendAgain(id);
    written.resolve();
    await expect(retry).resolves.toMatchObject({ status: "undecided", id });
    expect(wires.problems).toEqual(["the tab starts again from the first entry: planted"]);
    expect(wires.device.kept?.unseen[0]?.edit).toEqual(original);
    expect(wires.device.kept?.edits).toHaveLength(queued ? 1 : 0);
    expect(canvas.unsaved()).toMatchObject([{ id, isOnDevice: true, canSendAgain: false }]);
    expect(sentTo(server)).toHaveLength(queued ? 1 : 0);
    expect(sentTo(server).map(({ digest }) => digest)).not.toContainEqual(original.digest);
    wires.clock.pass(patience.longestPauseMs);
    const next = await wires.line(1);
    greet(next, "B");
    await sees(() => wordsOf(next).includes("question"), true);
    expect(await canvas.sendAgain(id)).toMatchObject({ status: "undecided", id });
    tellFound(next, notInLog);
    await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
    expect(sentTo(next)).toHaveLength(queued ? 1 : 0);
    expect(sentTo(next).map(({ digest }) => digest)).not.toContainEqual(original.digest);
  },
);

test("E12: a disconnect while signing a retry leaves the original on the device", async () => {
  const { device, id, original } = await recovered();
  const wires = newWires(newDevice(structuredClone(device.kept)));
  const signing = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();

  const canvas = await openOn(Plan, "plan-1", {
    ...wires.tab,
    digest: async (bytes) => {
      signing.resolve();
      await ready.promise;

      return wires.tab.digest(bytes);
    },
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());
  const server = await wires.line(0);
  greet(server, "B");
  await canvas.loaded;
  await sees(() => wordsOf(server), ["hello", "question"]);
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  const retry = canvas.sendAgain(id);
  await signing.promise;
  server.cut();
  ready.resolve();
  await settle();
  expect(wires.device.kept?.unseen[0]?.edit).toEqual(original);
  expect(wires.device.kept?.edits).toEqual([]);
  expect(await retry).toMatchObject({ status: "undecided", id });
  expect(canvas.unsaved()).toMatchObject([{ id, canSendAgain: false }]);
  expect(sentTo(server)).toEqual([]);
});

test("E12: a stale closed tab cannot repeat an edit already saved under another number", async () => {
  const { canvas, device, server, id, original } = await recovered();
  expect(canvas.unsaved()).toMatchObject([{ id, code: "never_sent", canSendAgain: false }]);
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "undecided", id });
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  const backup = structuredClone(device.kept ?? expect.fail());
  const retry = canvas.sendAgain(id);
  await arrives(server, 1);
  expect(sentTo(server)).toEqual([{ ...original, clientId: "B", number: 1 }]);
  server.tell({
    case: "answer",
    value: { clientId: "B", editNumber: 1, outcome: { case: "saved", value: { position: 2 } } },
  });
  expect(await retry).toMatchObject({ status: "saved" });
  const restored = await openPlan(newDevice(backup));
  const next = await restored.line(0);
  greet(next, "B");
  await restored.canvas.loaded;
  expect(restored.canvas.unsaved()).toMatchObject([{ id, canSendAgain: false }]);
  expect(await restored.canvas.sendAgain(id)).toMatchObject({ status: "undecided" });
  tellFound(next, { case: "saved", value: { position: 2 } });
  await sees(() => restored.canvas.unsaved().length, 0);
  expect(sentTo(next)).toEqual([]);
});

test("E12: reconnect forgets an earlier absence and cannotTell never sends", async () => {
  const { canvas, server, id, clock, line } = await recovered();
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  server.cut();
  await sees(() => canvas.unsaved()[0]?.canSendAgain, false);
  clock.pass(patience.longestPauseMs);
  const next = await line(1);
  next.tell(welcome(1, "B"));
  await sees(() => wordsOf(next), ["hello", "question"]);
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "undecided" });
  tellFound(next, cannotTell);
  await sees(() => briefly({ canvas }), ["undecided unknown"]);
  expect(sentTo(next)).toEqual([]);
});

test("E12: a closed-tab edit cannot be sent again while its dismissal is being kept", async () => {
  const { canvas, device, server, id } = await recovered();
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  const written = Promise.withResolvers<void>();
  onTestFinished(() => written.resolve());
  device.slow = written.promise;
  const before = device.asked;
  const dropping = canvas.drop(id);
  await sees(() => device.asked, before + 1);
  expect(canvas.unsaved()).toMatchObject([{ id, canSendAgain: false }]);
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "undecided", id });
  written.resolve();
  await dropping;
  expect(canvas.unsaved()).toEqual([]);
  expect(sentTo(server)).toEqual([]);
});

test("E12: a failed dismissal leaves the checked edit available on this connection", async () => {
  const { canvas, device, server, id } = await recovered();
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  device.isFull = true;
  await expect(canvas.drop(id)).rejects.toThrow("the device did not take the change of the list");
  expect(canvas.unsaved()).toMatchObject([{ id, canSendAgain: true }]);
  expect(device.kept?.unseen).toHaveLength(1);
  expect(sentTo(server)).toEqual([]);
});

test("E12: failed retry persistence needs a fresh answer for the original edit", async () => {
  const { canvas, device, server, id, original } = await recovered();
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  device.isFull = true;
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "refused", id });
  expect(canvas.unsaved()).toMatchObject([{ id, status: "refused", canSendAgain: false }]);
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "refused", id });
  expect(device.kept?.unseen[0]?.edit).toEqual(original);
  expect(wordsOf(server)).toEqual(["hello", "question", "question"]);
  const last = server.said.at(-1)?.kind;

  if (last?.case !== "question") {
    expect.fail("Missing second lookup");
  }

  const { editNumber, random } = last.value;
  expect(last.value).toMatchObject({ random: original.random, digest: original.digest });
  server.tell({
    case: "found",
    value: { editNumber, random, outcome: { case: "saved", value: { position: 2 } } },
  });
  await sees(() => canvas.unsaved().length, 0);
  expect(sentTo(server)).toEqual([]);
  const restored = await openPlan(newDevice(structuredClone(device.kept)));
  const next = await restored.line(0);
  greet(next, "B");
  await restored.canvas.loaded;
  expect(restored.canvas.unsaved()).toMatchObject([
    { id, code: "never_sent", canSendAgain: false },
  ]);
  tellFound(next, { case: "saved", value: { position: 2 } });
  await sees(() => restored.canvas.unsaved().length, 0);
  expect(sentTo(next)).toEqual([]);
});

test("what a closed tab never sent waits for the person", async () => {
  const old: Kept = {
    ...{ person: "ann", clientId: "O", historyId: "history", nextNumber: 2, unseen: [] },
    edits: [
      {
        edit: {
          ...{
            clientId: "O",
            number: 1,
            digest: new Uint8Array(32),
            run: 0,
            countsIn: "",
            ...madeAs("O", 1),
          },
          changes: [set("one", "week", 7)],
        },
        state: "open",
      },
    ],
  };

  const store: Store = { records: new Map([["old", old]]), locks: new Set() };
  const plan = await openPlan(newDevice(undefined, store), store);
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;
  await sees(() => briefly(plan), ["undecided never_sent"]);
  tellFound(server, notInLog);
  await sees(() => plan.canvas.unsaved()[0]?.canSendAgain, true);

  void plan.canvas.sendAgain(keyFor("O/1"));
  await arrives(server, 1);
  expect(first(plan).week).toBe(7);
});

test("a change that is sent again stays in its run", async () => {
  const { unseen, ...rest } = endedEdits(1);
  const ofRun = unseen.map((each) => ({ ...each, edit: { ...each.edit, run: 7 } }));
  const plan = await openPlan(newDevice({ ...rest, unseen: ofRun }));
  const server = await plan.line(0);

  greet(server);
  await plan.canvas.loaded;
  void plan.canvas.sendAgain(keyFor("A/1"));
  await arrives(server, 1);
  expect(sentTo(server)[0]?.run).toBe(7);
});

test("a closed tab that does not fit keeps its work until there is room", async () => {
  const [own, old] = [endedEdits(300), endedEdits(300, 1, "x", "O")];
  const store: Store = { records: new Map([["old", old]]), locks: new Set() };
  const plan = await openPlan(newDevice(own, store), store);

  greet(await plan.line(0));
  await plan.canvas.loaded;
  expect(plan.canvas.unsaved()).toHaveLength(300);
  expect(store.records.get("old")).toEqual(old);
  await sees(plan.canvas.saveState, {
    state: "on_this_device",
    waiting: 1,
    why: "too_many_unsaved",
    hasUnreadable: false,
    isOlder: false,
  });
  await Promise.all(
    own.unseen.slice(0, 100).map((_, at) => plan.canvas.drop(keyFor(`A/${at + 1}`))),
  );
  await sees(() => {
    plan.clock.pass(1000);

    return plan.canvas.unsaved().length;
  }, 500);
  expect(store.records.has("old")).toBe(false);
});

const sentBy = (clientId: string, count: number): Kept => {
  const { unseen, ...rest } = endedEdits(count, 1, "x", clientId);

  return { ...rest, unseen: [], edits: unseen.map(({ edit }) => ({ edit, state: "sent" })) };
};

test("what one closed tab sent waits until the edits of another one have room", async () => {
  const [one, two] = [sentBy("O", 300), sentBy("P", 300)];

  const store: Store = {
    records: new Map([
      ["one", one],
      ["two", two],
    ]),
    locks: new Set(),
  };

  const plan = await openPlan(newDevice(undefined, store), store);
  const refuse = { case: "refused", value: { reason: RefusalReason.canvasFull } } as const;

  greet(await plan.line(0));
  await plan.canvas.loaded;
  await sees(() => plan.canvas.saveState().waiting, 301);
  expect(plan.canvas.saveState()).toMatchObject({ waiting: 301, why: "too_many_unsaved" });
  expect(store.records.get("two")).toEqual(two);

  const helper = await plan.line(1);

  greet(helper, "O");
  await arrives(helper, 64);

  for (const { edit } of one.edits) {
    helper.tell({
      case: "answer",
      value: { clientId: "O", editNumber: edit.number, outcome: refuse },
    });
  }

  await sees(() => plan.canvas.unsaved().length, 300);
  await Promise.all(
    one.edits.slice(0, 100).map(({ edit }) => plan.canvas.drop(keyFor(`O/${edit.number}`))),
  );
  await sees(() => {
    plan.clock.pass(1000);

    return plan.canvas.saveState().waiting;
  }, 300);
  expect(plan.canvas.unsaved()).toHaveLength(200);
});

test("an answer waits until this device has it, too", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  plan.device.isFull = true;
  plan.server.tell(refused(1, "canvasFull"));
  await sees(() => plan.canvas.saveState().why, "device_full");
  expect(plan.canvas.saveState().waiting).toBe(1);
  plan.device.isFull = false;
  plan.clock.pass(patience.fullMs);
  expect(await answered).toMatchObject({ status: "refused", code: "canvas_full" });
  await sees(() => plan.canvas.saveState().why, null);
  expect(plan.lines, "how often it connects").toHaveLength(1);
});

test("a page with more edits than may be on their way says that its device is full only while it is", async () => {
  const plan = await livePlan(task("one"));

  plan.server.cut();

  for (let count = 0; count < 70; count += 1) {
    plan.canvas.edit(Task.update(first(plan), { week: (count % 50) + 1 })).catch(() => {});
  }

  await sees(() => plan.canvas.saveState(), {
    ...{
      state: "on_this_device",
      waiting: 70,
      why: "offline",
      hasUnreadable: false,
      isOlder: false,
    },
  });
  plan.device.isFull = true;
  plan.clock.pass(patience.longestPauseMs);

  const again = await plan.line(1);

  again.tell(welcome(1));
  await sees(() => plan.canvas.saveState().why, "device_full");
  expect(wordsOf(again)).toEqual(["hello"]);
  plan.device.isFull = false;
  plan.clock.pass(patience.fullMs);
  await arrives(again, 64);
  await sees(() => plan.canvas.saveState().why, null);
  expect(plan.canvas.saveState().waiting).toBe(70);
});

test("a page that waits for nothing says why it takes no edit on a full device", async () => {
  const plan = await livePlan(task("one"));

  plan.device.isFull = true;
  expect(await plan.canvas.edit(Task.update(first(plan), { week: 4 }))).toMatchObject({
    status: "refused",
  });
  expect(plan.canvas.saveState()).toMatchObject({ state: "saved", why: "device_full" });

  const { asked } = plan.device;

  plan.clock.pass(patience.fullMs);
  await sees(() => plan.device.asked > asked, true);
  await settle();
  expect(plan.canvas.saveState().why, "after one more try").toBe("device_full");
  plan.device.isFull = false;
  plan.clock.pass(patience.fullMs);
  await sees(() => plan.canvas.saveState().why, null);
});

test.each([
  ["full", "isFull"],
  ["blocked", "isBlocked"],
] as const)(
  "a full server and a %s device: the page never says that the device keeps what it does not have",
  async (how, failing) => {
    const plan = await livePlan(task("one"));
    const kept = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

    await arrives(plan.server, 1);
    plan.server.tell({ case: "later", value: { editNumber: 1, reason: LaterReason.storageFull } });
    await sees(() => plan.canvas.saveState().why, "storage_full");
    expect(plan.device.kept?.edits, "on the device").toHaveLength(1);

    plan.device[failing] = true;
    expect(await plan.canvas.edit(Task.update(first(plan), { week: 5 }))).toMatchObject({
      status: "refused",
    });
    expect(plan.canvas.saveState()).toMatchObject({ waiting: 1, why: `device_${how}` });

    plan.device[failing] = false;
    plan.clock.pass(patience.fullMs);
    await sees(() => plan.canvas.saveState().why, "storage_full");
    saves(plan.server, 1);
    expect(await kept).toMatchObject({ status: "saved" });
  },
);

test("an edit goes out only once the device has noted it, and before every later one", async () => {
  const plan = await livePlan(task("one"));

  plan.server.cut();
  plan.canvas.edit(Task.update(first(plan), { week: 4 })).catch(() => {});
  await sees(() => plan.canvas.saveState().state, "on_this_device");
  plan.device.isFull = true;
  plan.clock.pass(patience.longestPauseMs);

  const again = await plan.line(1);

  again.tell(welcome(1));
  await sees(() => plan.canvas.saveState().why, "device_full");
  expect(plan.canvas.saveState()).toMatchObject({ state: "on_this_device", waiting: 1 });
  expect(await plan.canvas.edit(Task.update(first(plan), { week: 5 }))).toMatchObject({
    status: "refused",
  });

  const told = new Set<string | null>();
  const { length: reported } = plan.problems;

  plan.canvas.subscribe(() => told.add(plan.canvas.saveState().why));

  for (const tries = plan.device.asked; plan.device.asked < tries + 4;) {
    plan.clock.pass(patience.fullMs);
    await settle();
  }

  expect(
    [...told].filter((why) => why !== "device_full"),
    "said between two tries",
  ).toEqual([]);
  expect(plan.problems.slice(reported), "reported again").toEqual([]);
  expect(wordsOf(again), "while the device is full").toEqual(["hello"]);

  plan.device.isFull = false;
  plan.canvas.edit(Task.update(first(plan), { week: 6 })).catch(() => {});
  await arrives(again, 2);
  expect(wordsOf(again)).toEqual(["hello", "edit 1", "edit 3"]);
  plan.clock.pass(patience.fullMs);
  await sees(() => plan.canvas.saveState().why, null);
  expect(wordsOf(again), "nothing goes out twice").toEqual(["hello", "edit 1", "edit 3", "ping"]);
});

test("closing the canvas ends every wait, and later edits fail", async () => {
  const plan = await livePlan(task("one"));
  const answered = plan.canvas.edit(Task.update(first(plan), { week: 4 }));

  await arrives(plan.server, 1);
  await plan.canvas[Symbol.asyncDispose]();
  expect(await answered).toMatchObject({ status: "undecided", id: keyFor("A/1") });
  expect(plan.device.kept?.edits).toHaveLength(1);
  await expect(plan.canvas.edit(Note.create({ text: "late" }))).rejects.toThrow("is closed");
});

test("the client forgets a saved edit once its entry is there", async () => {
  const tab = await liveTab();

  const edits = newEdits({
    ...{ canvas: Plan, client: tab.client, find: () => undefined, announce: () => {} },
    report: ({ message }) => expect.fail(message),
  });

  tab.watchers.push(edits.look);

  const answered = edits.edit(Note.create({ text: "new" }));

  await arrives(tab.server, 1);
  saves(tab.server, 1);
  expect(await answered).toEqual({ status: "saved", nodes: [null] });

  const [note] = sentTo(tab.server).flatMap(({ changes }) =>
    changes.flatMap(({ kind }) => (kind.case === "create" ? [kind.value.objectId] : [])),
  );

  const entered = entry("A1/x", "ann", [created(note ?? "none", {}, "note")]);

  tab.server.tell(entries(1, bytesOf(withEdit(entered, { digest: digestIn(tab.server) }))));
  await sees(() => tab.client.picture().list, []);
});
