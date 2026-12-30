import type { Change, Edit } from "@sanguine.build/proto/v1";
import { RefusalReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { create, createAt, created, move, set } from "../../core/test/words.ts";
import { settle, withDigest } from "../../room/test/harness.ts";
import type { Kept, Problem } from "../src/client.ts";
import {
  answer,
  cannotTell,
  entries,
  keyFor,
  type Line,
  madeAs,
  newDevice,
  notInLog,
  refused,
  sees,
  sentOn,
  type Store,
  tellFound,
  welcome,
} from "./harness.ts";
import { livePlan, openPlan, stored, Task, task } from "./plan.ts";

const unknown: Problem = { state: "unknown" };
const full: Problem = { state: "refused", reason: RefusalReason.canvasFull };
const missing: Problem = { state: "refused", reason: RefusalReason.objectMissing };
const noParent: Problem = { state: "refused", reason: RefusalReason.parentMissing };

const editOf = (number: number, changes: ReadonlyArray<Change>): Edit =>
  withDigest({
    ...{ clientId: "A", number, run: 0, countsIn: "", changes },
    ...{ digest: new Uint8Array(32), ...madeAs("A", number) },
  });

type Left = readonly [Problem, ...ReadonlyArray<Change>];

async function openWith(...left: ReadonlyArray<Left>) {
  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: left.length + 1 },
    edits: [],
    unseen: left.map(([how, ...changes], at) => ({
      ...{ edit: editOf(at + 1, changes), how, historyId: "history" },
    })),
  };

  const plan = await openPlan(newDevice(kept));
  const server = await plan.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;

  return { ...plan, server, kept };
}

type Opened = Pick<Awaited<ReturnType<typeof openWith>>, "canvas">;

const may = ({ canvas }: Opened, number: number): boolean | undefined =>
  canvas.unsaved().find(({ id }) => id === keyFor(`A/${number}`))?.canSendAgain;

const mayAll = ({ canvas }: Opened) => canvas.unsaved().map(({ canSendAgain }) => canSendAgain);

const again = ({ canvas }: Opened, number: number) => canvas.sendAgain(keyFor(`A/${number}`));

const goes = (server: Line, count: number) => sees(() => sentOn(server).length, count);

const saves = (server: Line, number: number, position = 2) => {
  server.tell(answer(number, { case: "saved", value: { position } }));
};

const idsOf = (edits: ReadonlyArray<Edit>) =>
  edits.map(({ random }) => Buffer.from(random).toString("hex"));

const isWaiting = { canSendAgain: false, next: expect.stringContaining("first") };

test("a change of an undecided create waits until the create is on its way, and then follows it", async () => {
  const plan = await openWith(
    [unknown, create("two", { week: 2 }, "task")],
    [unknown, set("two", "week", 7)],
  );

  const { canvas, server, device, kept } = plan;

  expect(canvas.unsaved()).toMatchObject([
    { code: "unknown", canSendAgain: true },
    { code: "unknown", ...isWaiting },
  ]);
  expect(await again(plan, 2)).toMatchObject({ status: "undecided", id: keyFor("A/2") });
  await settle();
  expect(sentOn(server)).toEqual([]);
  expect(device.kept?.unseen, "the device is as it was").toEqual(kept.unseen);

  void again(plan, 1);
  await goes(server, 1);
  await sees(() => may(plan, 2), true);
  await settle();
  expect(sentOn(server), "the change does not go by itself").toHaveLength(1);
  void again(plan, 2);
  await goes(server, 2);
  const [add, update] = sentOn(server);
  const created = add?.changes[0]?.kind;

  if (created?.case !== "create") {
    expect.fail("the first retry should create the task");
  }

  const id = created.value.objectId;
  expect(add?.changes).toEqual([create(id, { week: 2 }, "task")]);
  expect(update?.changes, "the change is for the retried task").toEqual([set(id, "week", 7)]);
  expect(idsOf(sentOn(server))).not.toContain(keyFor("A/1"));
  expect(idsOf(sentOn(server))).not.toContain(keyFor("A/2"));
});

test("a change that was refused because its create was missing goes out under its own id after it", async () => {
  const plan = await openWith(
    [full, create("two", { week: 2 }, "task")],
    [missing, set("two", "week", 7)],
  );

  const { canvas, server } = plan;

  expect(canvas.unsaved()).toMatchObject([
    { canSendAgain: true },
    { code: "missing", ...isWaiting },
  ]);
  void again(plan, 1);
  await goes(server, 1);
  saves(server, 3);
  await sees(() => may(plan, 2), true);

  const sending = again(plan, 2);

  await goes(server, 2);
  saves(server, 4, 3);
  expect(await sending).toMatchObject({ status: "saved" });
  expect(idsOf(sentOn(server)), "the same two edits").toEqual([keyFor("A/1"), keyFor("A/2")]);
});

test("when the create is refused again behind it, the change can still be sent later", async () => {
  const plan = await openWith([full, create("two", {}, "task")], [full, set("two", "week", 7)]);
  const { server } = plan;

  void again(plan, 1);
  await goes(server, 1);
  await sees(() => may(plan, 2), true);
  const change = again(plan, 2);
  await goes(server, 2);
  server.tell(refused(3, "canvasFull"));
  server.tell(refused(4, "objectMissing"));
  expect(await change, "the answer points to the create too").toMatchObject({
    status: "refused",
    code: "missing",
    next: "Save or drop the change that adds it first.",
  });
  await sees(() => mayAll(plan), [true, false]);
  void again(plan, 1);
  await goes(server, 3);
  saves(server, 5);
  await sees(() => may(plan, 2), true);
  void again(plan, 2);
  await goes(server, 4);
  expect(idsOf(sentOn(server))).toEqual(["A/1", "A/2", "A/1", "A/2"].map(keyFor));
});

test("the list offers the create first even after a failed retry put it last", async () => {
  const plan = await openWith([full, create("two", {}, "task")], [missing, set("two", "week", 7)]);
  const { canvas, device, server } = plan;
  const sending = again(plan, 1);
  await goes(server, 1);
  server.tell(refused(3, "canvasFull"));
  await sending;

  expect(device.kept?.unseen.map(({ edit }) => edit.number)).toEqual([2, 3]);
  expect(
    canvas.unsaved().map(({ id }) => id),
    "the create is reachable",
  ).toEqual([keyFor("A/1"), keyFor("A/2")]);
  expect(mayAll(plan)).toEqual([true, false]);
  expect(canvas.unsaved()).toBe(canvas.unsaved());
});

test("the list puts a parent before its child and the child before the edit of it", async () => {
  const plan = await openWith(
    [missing, set("child", "week", 7)],
    [full, create("apart", {}, "task")],
    [noParent, createAt("child", { in: "group" })],
    [full, create("group", {}, "task")],
  );

  expect(
    plan.canvas.unsaved().map(({ id }) => id),
    "the chain starts at its parent",
  ).toEqual([4, 3, 1, 2].map((n) => keyFor(`A/${n}`)));
  expect(mayAll(plan)).toEqual([true, false, false, true]);
  await settle();
  expect(sentOn(plan.server)).toEqual([]);
});

test("a cycle of missing parents leaves both edits on the list to drop", async () => {
  const plan = await openWith(
    [noParent, createAt("a", { in: "b" })],
    [noParent, createAt("b", { in: "a" })],
  );

  expect(mayAll(plan)).toEqual([false, false]);
  expect(new Set(plan.canvas.unsaved().map(({ id }) => id))).toEqual(
    new Set([keyFor("A/1"), keyFor("A/2")]),
  );
  await plan.canvas.drop(keyFor("A/1"));
  expect(mayAll(plan)).toEqual([false]);
  expect(sentOn(plan.server)).toEqual([]);
});

test("two clicks at once send only the create", async () => {
  const plan = await openWith(
    [unknown, create("two", {}, "task")],
    [unknown, set("two", "week", 7)],
  );

  void again(plan, 1);
  const second = again(plan, 2);
  let answered = false;
  void second.then(() => {
    answered = true;
  });
  await sees(() => sentOn(plan.server).length > 0, true);
  await sees(() => answered || sentOn(plan.server).length > 1, true);
  await settle();
  expect(sentOn(plan.server).map(({ changes }) => changes[0]?.kind.case)).toEqual(["create"]);
  expect(await second).toMatchObject({ status: "undecided" });
  expect(may(plan, 2)).toBe(true);
});

test("a change waits while the device writes its create, and stays when the device does not take it", async () => {
  const plan = await openWith(
    [unknown, create("two", {}, "task")],
    [unknown, set("two", "week", 7)],
  );

  const { canvas, server, device } = plan;
  const written = Promise.withResolvers<void>();

  onTestFinished(() => written.resolve());
  device.slow = written.promise;

  const before = device.asked;
  const sending = again(plan, 1);

  await sees(() => device.asked, before + 1, "the create reached the device");
  expect(may(plan, 2)).toBe(false);
  expect(await again(plan, 2)).toMatchObject({ status: "undecided" });
  device.slow = undefined;
  written.reject(new Error("the device is full"));
  expect(await sending).toMatchObject({ status: "refused" });
  expect(may(plan, 2)).toBe(false);
  expect(canvas.unsaved()).toHaveLength(2);
  expect(sentOn(server)).toEqual([]);
});

test("a change of nodes of two creates waits for both", async () => {
  const plan = await openWith(
    [unknown, create("two", {}, "task"), create("three", {}, "task")],
    [full, create("four", {}, "task")],
    [missing, set("three", "week", 7), set("four", "week", 7)],
  );

  void again(plan, 1);
  await goes(plan.server, 1);
  await settle();
  expect(may(plan, 3)).toBe(false);
  void again(plan, 2);
  await goes(plan.server, 2);
  await sees(() => may(plan, 3), true);
});

test("an edit waits for nothing that it creates itself, that is there, or that nobody creates", async () => {
  const plan = await openWith(
    [unknown, create("two", {}, "task")],
    [unknown, create("three", {}, "task"), set("three", "week", 7)],
    [unknown, set("one", "week", 7)],
    [unknown, set("nowhere", "week", 7)],
  );

  expect(mayAll(plan)).toEqual([true, true, true, true]);
});

test("a change of a missing node stays refused when no edit creates it, or the node was deleted", async () => {
  const deleted: Problem = { state: "refused", reason: RefusalReason.objectDeleted };

  const plan = await openWith(
    [missing, set("nowhere", "week", 7)],
    [deleted, set("gone", "week", 7)],
    [deleted, set("one", "week", 7)],
  );

  expect(mayAll(plan)).toEqual([false, false, false]);
  expect(await again(plan, 1)).toMatchObject({ code: "missing", next: "Drop this change." });
  await settle();
  expect(sentOn(plan.server)).toEqual([]);
});

test("a node waits for its parent, also when it moves there", async () => {
  const plan = await openWith(
    [unknown, create("group", {}, "task")],
    [unknown, createAt("child", { in: "group" })],
    [noParent, move("one", { in: "group" }, "")],
    [unknown, move("one", { in: "" }, "group")],
    [unknown, set("child", "week", 7)],
  );

  expect(mayAll(plan)).toEqual([true, false, false, true, false]);
  void again(plan, 1);
  await goes(plan.server, 1);
  await sees(() => [2, 3, 4, 5].map((number) => may(plan, number)), [true, true, true, false]);
  void again(plan, 2);
  await goes(plan.server, 2);
  await sees(() => may(plan, 5), true);
});

test("a change waits for the initial edit of its own page", async () => {
  const plan = await livePlan(task("one"));
  const { canvas, server } = plan;

  void canvas.initialize([Task.create({ title: "a" }), Task.create({ title: "b" })]);
  await goes(server, 1);

  const node = canvas.list(Task).find(({ title }) => title === "b") ?? expect.fail("no task");

  void canvas.edit(Task.update(node, { week: 7 }));
  await goes(server, 2);
  server.tell(refused(1, "canvasFull"));
  server.tell(refused(2, "objectMissing"));
  await sees(() => mayAll(plan), [true, false]);

  const [first, second] = canvas.unsaved();

  void canvas.sendAgain(first?.id ?? "none");
  await goes(server, 3);
  await sees(() => mayAll(plan), [true]);
  void canvas.sendAgain(second?.id ?? "none");
  await goes(server, 4);

  const [one, two, three, four] = sentOn(server);

  expect([three, four]).toEqual([
    { ...one, number: 3 },
    { ...two, number: 4 },
  ]);
});

test("the node that another page saved, or a dropped create, ends the wait", async () => {
  const plan = await openWith(
    [unknown, create("two", {}, "task")],
    [missing, set("two", "week", 7)],
    [unknown, create("three", {}, "task")],
    [unknown, set("three", "week", 7)],
    [missing, set("three", "week", 8)],
  );

  expect(mayAll(plan)).toEqual([true, false, true, false, false]);
  plan.server.tell(entries(1, stored(created("two", { title: "two", week: 1 }, "task"))));
  await sees(() => may(plan, 2), true);
  await plan.canvas.drop(keyFor("A/3"));
  expect(may(plan, 4), "the server decides, as before").toBe(true);
  expect(may(plan, 5)).toBe(false);
  await settle();
  expect(sentOn(plan.server)).toEqual([]);
});

test("a change waits while the create that a closed tab had sent has no answer", async () => {
  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, unseen: [] },
    edits: [
      { edit: editOf(1, [create("two", {}, "task")]), state: "sent" },
      { edit: editOf(2, [set("two", "week", 7)]), state: "open" },
    ],
  };

  const store: Store = { records: new Map([["old", left]]), locks: new Set() };
  const plan = await openPlan(newDevice(undefined, store), store);
  const own = await plan.line(0);

  own.tell(welcome(1, "B"));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;

  const old = await plan.line(1);

  old.tell(welcome(1));
  old.tell(entries(0, stored(task("one"))));
  await goes(old, 1);
  await sees(() => own.said.filter(({ kind }) => kind.case === "question").length, 1);
  tellFound(own, notInLog);
  await settle();
  expect(may(plan, 2)).toBe(false);
  old.tell(answer(1, cannotTell));
  await sees(() => plan.canvas.unsaved().length, 2);
  await settle();
  expect([may(plan, 1), may(plan, 2)]).toEqual([true, false]);
  expect(sentOn(own)).toEqual([]);
  void again(plan, 1);
  await goes(own, 1);
  await sees(() => may(plan, 2), true);
});
