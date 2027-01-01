import { createHash } from "node:crypto";

import type { Change, Edit } from "@sanguine.build/proto/v1";
import { RefusalReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  createAt,
  created,
  deleted,
  entry,
  move,
  object,
  set,
  started,
  withEdit,
} from "../../core/test/words.ts";
import { settle, withDigest } from "../../room/test/harness.ts";
import { lookMs, patience, unsaved } from "../src/budget.ts";
import type { Kept, Problem } from "../src/client.ts";
import { initialId } from "../src/initial.ts";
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
import { livePlan, openPlan, place, stored, Task, task } from "./plan.ts";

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

const unseenOf = (left: ReadonlyArray<Left>): Kept["unseen"] =>
  left.map(([how, ...changes], at) => ({
    ...{ edit: editOf(at + 1, changes), how, historyId: "history" },
  }));

const openWith = (...left: ReadonlyArray<Left>) => openKept(unseenOf(left));

async function openUnloaded(unseen: Kept["unseen"]) {
  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: unseen.length + 1 },
    ...{ edits: [], unseen },
  };

  const plan = await openPlan(newDevice(kept));
  const server = await plan.line(0);

  return { ...plan, server, kept };
}

async function openKept(unseen: Kept["unseen"]) {
  const plan = await openUnloaded(unseen);

  plan.server.tell(welcome(1));
  plan.server.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;

  return plan;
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

test("a refused change needs a way to add every missing node", async () => {
  const plan = await openWith(
    [full, create("two", {}, "task")],
    [missing, set("two", "week", 7), set("three", "week", 7)],
    [noParent, move("two", { in: "three" }, "")],
  );

  for (const number of [2, 3]) {
    expect(nextOf(plan, number), "nothing adds three").toBe("Drop this change.");
    expect(await again(plan, number)).toMatchObject({ code: "missing", next: "Drop this change." });
  }

  plan.server.tell(entries(1, stored(task("three"))));
  await sees(() => [2, 3].map((number) => nextOf(plan, number)), [saveOrDrop, saveOrDrop]);
  expect(mayAll(plan)).toEqual([true, false, false]);
  expect(sentOn(plan.server)).toEqual([]);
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

const idsIn = ({ canvas }: Opened) => canvas.unsaved().map(({ id }) => id);

const questionsOn = ({ said }: Line) => said.filter(({ kind }) => kind.case === "question").length;

const nextOf = ({ canvas }: Opened, number: number) =>
  canvas.unsaved().find(({ id }) => id === keyFor(`A/${number}`))?.next;

const saveOrDrop = "Save or drop the change that adds it first.";
const onlyDrop = "Drop the change that adds it first.";

test("an edit that uses a node before its own create is never offered again", async () => {
  const plan = await openWith(
    [missing, set("two", "week", 7), create("two", {}, "task"), set("one", "week", 3)],
    [noParent, createAt("child", { in: "group" }), create("group"), createAt("a", { in: "one" })],
    [noParent, createAt("own", { in: "own" }), createAt("b", { in: "one" })],
    [missing, create("five", {}, "task"), set("five", "week", 7), set("one", "week", 3)],
  );

  expect(mayAll(plan), "only the last one is in order").toEqual([false, false, false, true]);
  expect(nextOf(plan, 1)).toBe("Drop this change.");
  expect(await again(plan, 1)).toMatchObject({ code: "missing", next: "Drop this change." });
  await settle();
  expect(sentOn(plan.server)).toEqual([]);
});

test("the list has the create first already while the server looks for both edits", async () => {
  const plan = await openWith(
    [{ state: "left" }, set("two", "week", 7)],
    [{ state: "left" }, create("two", {}, "task")],
  );

  const createFirst = [keyFor("A/2"), keyFor("A/1")];

  await sees(() => questionsOn(plan.server), 2);
  expect(idsIn(plan), "during the lookup").toEqual(createFirst);
  expect(mayAll(plan)).toEqual([false, false]);
  expect(plan.canvas.unsaved().map((change) => change.isChecking)).toEqual([true, true]);
  expect(nextOf(plan, 1)).toBe("Wait for the server to check the original edit.");
  tellFound(plan.server, notInLog, notInLog);
  await sees(() => mayAll(plan), [true, false]);
  expect(idsIn(plan), "after the lookup").toEqual(createFirst);
  expect(plan.canvas.unsaved().some((change) => change.isChecking)).toBe(false);
  expect(nextOf(plan, 1)).toBe(saveOrDrop);
  expect(sentOn(plan.server)).toEqual([]);
});

test("each lookup changes only the offer for its own edit", async () => {
  const plan = await openWith(
    [{ state: "left" }, set("one", "week", 7)],
    [{ state: "left" }, create("two", {}, "task")],
  );

  await sees(() => questionsOn(plan.server), 2);

  const asked = plan.server.said.flatMap(({ kind }) =>
    kind.case === "question" ? [kind.value] : [],
  );

  for (const [at, { editNumber, random }] of asked.entries()) {
    plan.server.tell({ case: "found", value: { editNumber, random, outcome: notInLog } });
    await sees(() => plan.canvas.unsaved().filter((change) => change.canSendAgain).length, at + 1);

    const checking = plan.canvas.unsaved().filter((change) => change.isChecking);

    expect(checking.map(({ id }) => id)).toEqual(
      asked.slice(at + 1).map((question) => Buffer.from(question.random).toString("hex")),
    );
    expect(sentOn(plan.server)).toEqual([]);
  }
});

test("a change of a run from before a restore keeps its place during a lookup", async () => {
  const inRun = withDigest({
    ...editOf(1, [set("two", "week", 7)]),
    ...{ run: 1, countsIn: "old" },
  });

  const plan = await openKept([
    { edit: inRun, how: { state: "left" }, historyId: "old" },
    { edit: editOf(2, [create("two", {}, "task")]), how: { state: "left" }, historyId: "history" },
  ]);

  expect(idsIn(plan)).toEqual([keyFor("A/1"), keyFor("A/2")]);
  expect(nextOf(plan, 1)).toBe("Drop this change.");
});

test("a change says to drop its create when nobody can save that one any more", async () => {
  const large: Problem = { state: "refused", reason: RefusalReason.objectTooLarge };

  const plan = await openWith(
    [large, create("two", {}, "task")],
    [missing, set("two", "week", 7)],
    [full, create("three", {}, "task")],
    [unknown, set("two", "week", 8), set("three", "week", 8)],
  );

  expect([2, 4].map((number) => nextOf(plan, number))).toEqual([onlyDrop, saveOrDrop]);
  expect(await again(plan, 2)).toMatchObject({ status: "refused", next: onlyDrop });
  await plan.canvas.drop(keyFor("A/1"));
  expect(nextOf(plan, 2)).toBe("Drop this change.");
  expect(nextOf(plan, 4)).toBe(saveOrDrop);
  expect(sentOn(plan.server)).toEqual([]);
});

test("a change of an old setup says to drop that setup, and can go on after it", async () => {
  const hash = createHash("sha256").update("initialize:old").digest();
  const random = new Uint8Array(hash.subarray(0, 16));
  const node = initialId(random, 0);

  const setup = withDigest({
    ...editOf(1, [create(node, {}, "task")]),
    ...{ madeIn: "old", madeAt: 0, random },
  });

  const how: Problem = { state: "refused", reason: "not saved" };

  const plan = await openKept([
    { edit: setup, how, historyId: "old" },
    { edit: editOf(2, [set(node, "week", 7)]), how, historyId: "old" },
  ]);

  expect(mayAll(plan)).toEqual([false, false]);
  expect(nextOf(plan, 2)).toBe(onlyDrop);
  await plan.canvas.drop(plan.canvas.unsaved()[0]?.id ?? "none");
  expect(mayAll(plan)).toEqual([true]);
  expect(sentOn(plan.server)).toEqual([]);
});

test("a change says to wait while its create has no answer, and can be dropped meanwhile", async () => {
  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 4, unseen: [] },
    edits: [
      { edit: editOf(1, [create("two", {}, "task")]), state: "sent" },
      { edit: editOf(2, [set("two", "week", 7)]), state: "open" },
      { edit: editOf(3, [set("two", "week", 8)]), state: "open" },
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
  await sees(() => questionsOn(own), 2);
  tellFound(own, notInLog, notInLog);

  const wait = "Wait until the change that adds it has an answer, or drop this one.";

  await sees(() => [2, 3].map((number) => nextOf(plan, number)), [wait, wait]);
  expect(await again(plan, 2)).toMatchObject({ status: "undecided", next: wait });
  await plan.canvas.drop(keyFor("A/3"));
  expect(idsIn(plan)).toEqual([keyFor("A/2")]);
  old.tell(answer(1, cannotTell));
  await sees(() => nextOf(plan, 2), saveOrDrop);
  expect(sentOn(own)).toEqual([]);
});

test("a change waits while the page still opens what the closed tab had sent", async () => {
  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, unseen: [] },
    edits: [
      { edit: editOf(1, [create("two", {}, "task")]), state: "sent" },
      { edit: editOf(2, [set("two", "week", 7)]), state: "open" },
    ],
  };

  const opening = Promise.withResolvers<void>();

  const store: Store = {
    ...{ records: new Map([["old", left]]), locks: new Set() },
    before: async (name, step) => {
      if (name === "old" && step === "load" && store.records.get("old")?.edits.length === 1) {
        await opening.promise;
      }
    },
  };

  const plan = await openPlan(newDevice(undefined, store), store);

  onTestFinished(() => opening.resolve());

  const own = await plan.line(0);

  own.tell(welcome(1, "B"));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;
  await sees(() => questionsOn(own), 1);
  tellFound(own, notInLog);
  await settle();
  expect(may(plan, 2), "its create has no answer yet").toBe(false);
  expect(sentOn(own)).toEqual([]);
});

const noAnswer = "Wait until the change that adds it has an answer, or drop this one.";
const loading = "Wait for this page to load the saved change, or drop this one.";
const inAnotherTab = "Wait for the change from the closed tab, or drop this one.";

const untilChecked = "Wait for this page to check closed tabs, or drop this change.";
const untilLoaded = "Wait until the canvas has loaded, or drop this one.";

const savedTwo = object(
  "two",
  { height: [place.height, "ann"], title: ["two", "ann"], width: [place.width, "ann"] },
  "task",
  "ann",
  { x: 64, y: -32 },
);

async function saveInClosedTab(how: Problem = missing) {
  const edit = editOf(1, [create("two", { ...place, title: "two" }, "task")]);
  const added = bytesOf(withEdit(entry("A1/x", "ann", [task("two")]), { digest: edit.digest }));

  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3 },
    edits: [{ edit, state: "sent" }],
    unseen: [{ edit: editOf(2, [set("two", "week", 8)]), how, historyId: "history" }],
  };

  const store: Store = { records: new Map([["old", left]]), locks: new Set() };
  const plan = await openPlan(newDevice(undefined, store), store);
  const own = await plan.line(0);
  const first = stored(task("one"));

  own.tell(welcome(1, "B"));
  own.tell(entries(0, first));
  await plan.canvas.loaded;

  const old = await plan.line(1);

  old.tell(welcome(1));
  old.tell(entries(0, first));
  await goes(old, 1);
  await sees(() => questionsOn(own), 1);
  tellFound(own, notInLog);
  await sees(() => nextOf(plan, 2), noAnswer);
  saves(old, 1);
  await sees(() => store.records.get("old")?.edits[0]?.state, "saved");
  await settle();

  const finish = async () => {
    old.tell(entries(1, added));
    await sees(() => store.records.has("old"), false);
    await settle();
  };

  return { ...plan, store, own, first, added, finish };
}

test("a saved create still helps while the closed tab waits for its entry", async () => {
  const plan = await saveInClosedTab();
  expect(nextOf(plan, 2), "the server has saved the create").toBe(loading);
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: loading });
  expect(sentOn(plan.own)).toEqual([]);
  plan.own.tell(entries(1, plan.added));
  await sees(() => may(plan, 2), true);
  await plan.finish();
  expect(may(plan, 2)).toBe(true);
});

test("a saved create of a closed tab helps until this page reaches it", async () => {
  const plan = await saveInClosedTab();
  await plan.finish();
  expect(nextOf(plan, 2), "only the closed tab read the entry").toBe(loading);
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: loading });
  plan.own.tell(entries(1, plan.added));
  await sees(() => may(plan, 2), true);
  expect(sentOn(plan.own)).toEqual([]);

  plan.own.tell(entries(2, stored(deleted(savedTwo))));
  await settle();
  expect(plan.problems).toEqual([]);
  await sees(() => plan.canvas.list(Task).map(({ id }) => id), ["one"]);
  await sees(() => nextOf(plan, 2), "Drop this change.", "the node has gone since");
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: "Drop this change." });
  expect(sentOn(plan.own)).toEqual([]);
});

test("a change says to drop it once this page has read the create and its deletion", async () => {
  const plan = await saveInClosedTab();

  expect(nextOf(plan, 2)).toBe(loading);
  plan.own.tell(entries(1, plan.added));
  await sees(() => may(plan, 2), true);
  plan.own.tell(entries(2, stored(deleted(savedTwo))));
  await sees(() => plan.canvas.list(Task).map(({ id }) => id), ["one"]);
  await settle();
  expect(plan.store.records.has("old"), "the closed tab still waits for its entry").toBe(true);
  expect(nextOf(plan, 2)).toBe("Drop this change.");
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: "Drop this change." });
  await plan.finish();
  expect(nextOf(plan, 2)).toBe("Drop this change.");
  expect(plan.problems).toEqual([]);
  expect(sentOn(plan.own)).toEqual([]);
});

test("a change that can be sent again still waits for the closed tab after its node was deleted", async () => {
  const plan = await saveInClosedTab(full);

  expect(nextOf(plan, 2)).toBe(loading);
  plan.own.tell(entries(1, plan.added));
  await sees(() => may(plan, 2), true);
  plan.own.tell(entries(2, stored(deleted(savedTwo))));
  await sees(() => may(plan, 2), false);
  await settle();
  expect(plan.store.records.has("old"), "the closed tab still waits for its entry").toBe(true);
  expect(nextOf(plan, 2), "this page has loaded the saved change").toBe(inAnotherTab);
  expect(await again(plan, 2)).toMatchObject({ status: "refused", next: inAnotherTab });
  expect(sentOn(plan.own)).toEqual([]);
  await plan.finish();
  expect(may(plan, 2), "the server decides, as before").toBe(true);
  expect(sentOn(plan.own)).toEqual([]);
});

test("a change of a missing node waits until the canvas has loaded", async () => {
  const plan = await openUnloaded(
    unseenOf([
      [missing, set("two", "week", 7)],
      [missing, set("nowhere", "week", 7)],
      [noParent, move("one", { in: "nowhere" }, "")],
    ]),
  );

  const { canvas, server } = plan;
  const nexts = () => [1, 2, 3].map((number) => nextOf(plan, number));
  const waits = [untilLoaded, untilLoaded, untilLoaded];

  expect(nexts(), "before the welcome").toEqual(waits);
  expect(canvas.unsaved()[0]).toMatchObject({
    ...{ code: "missing", canSendAgain: false },
    message: "This changes something that is not on this page yet.",
  });
  expect(await again(plan, 1)).toMatchObject({ code: "missing", next: untilLoaded });

  server.tell(welcome(2));
  await sees(() => canvas.saveState().why, "loading");
  server.tell(entries(0, stored(task("one"))));
  await settle();
  expect(nexts(), "with a part of the canvas").toEqual(waits);

  server.tell(entries(1, stored(task("two"))));
  await canvas.loaded;
  await sees(() => mayAll(plan), [true, false, false]);
  expect(nexts().slice(1)).toEqual(["Drop this change.", "Drop this change."]);
  expect(sentOn(server)).toEqual([]);
});

test("a change of a created node does not say to drop the create before the canvas has loaded", async () => {
  const plan = await openUnloaded(
    unseenOf([
      [noParent, createAt("child", { in: "group" })],
      [missing, set("child", "week", 7)],
    ]),
  );

  expect([1, 2].map((number) => nextOf(plan, number))).toEqual([untilLoaded, saveOrDrop]);
  plan.server.tell(welcome(1));
  plan.server.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;
  await sees(
    () => [1, 2].map((number) => nextOf(plan, number)),
    ["Drop this change.", onlyDrop],
    "nothing adds the group",
  );
  expect(sentOn(plan.server)).toEqual([]);
});

test("a lost connection keeps the advice, and a restored canvas has to load first", async () => {
  const plan = await openWith([missing, set("nowhere", "week", 7)]);

  expect(nextOf(plan, 1)).toBe("Drop this change.");
  plan.server.cut();
  await sees(() => plan.canvas.saveState().why, "offline");
  expect(nextOf(plan, 1), "this page has loaded before").toBe("Drop this change.");
  plan.clock.pass(patience.longestPauseMs);

  const restored = await plan.line(1);

  restored.tell(welcome(1, "A", "restored"));
  await sees(() => nextOf(plan, 1), untilLoaded);
  restored.tell(entries(0, stored(task("one"))));
  await sees(() => nextOf(plan, 1), "Drop this change.");
  expect(sentOn(restored)).toEqual([]);
});

async function openBesideClosedTab(given: Omit<Store, "records" | "locks">) {
  const edit = withDigest({
    ...{ ...editOf(1, [create("two", {}, "task")]), ...madeAs("C", 1) },
    clientId: "C",
  });

  const old: Kept = {
    ...{ person: "ann", clientId: "C", historyId: "history", nextNumber: 2, edits: [] },
    unseen: [{ edit, how: full, historyId: "history" }],
  };

  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 5, edits: [] },
    unseen: unseenOf([
      [missing, set("two", "week", 7)],
      [missing, set("nowhere", "week", 7)],
      [noParent, createAt("child", { in: "two" })],
      [missing, set("child", "week", 7)],
    ]),
  };

  const store: Store = { records: new Map([["old", old]]), locks: new Set(), ...given };
  const plan = await openPlan(newDevice(kept, store), store);
  const own = await plan.line(0);

  own.tell(welcome(1));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;

  return { ...plan, store, own, nexts: () => [1, 2, 3, 4].map((number) => nextOf(plan, number)) };
}

for (const step of ["look", "take", "load"] as const) {
  test(`a change waits for the first look at closed tabs when its ${step} step is slow`, async () => {
    const answered = Promise.withResolvers<void>();
    let looks = 0;
    let isStalled = false;

    const plan = await openBesideClosedTab({
      before: async (name, now) => {
        looks += now === "look" ? 1 : 0;

        const isAfterWelcome = now === "look" ? looks > 1 : name === "old";

        if (now === step && isAfterWelcome) {
          isStalled = true;
          await answered.promise;
        }
      },
    });

    onTestFinished(() => answered.resolve());
    await sees(() => isStalled, true);
    await settle();
    expect(plan.nexts()).toEqual([untilChecked, untilChecked, untilChecked, saveOrDrop]);
    expect(mayAll(plan)).toEqual([false, false, false, false]);
    expect(await again(plan, 1)).toMatchObject({ code: "missing", next: untilChecked });
    answered.resolve();
    await sees(plan.nexts, [saveOrDrop, "Drop this change.", saveOrDrop, saveOrDrop]);
    expect(plan.problems).toEqual([]);
    expect(sentOn(plan.own)).toEqual([]);
  });
}

test("a change waits while nobody can see what a closed tab left, and can be dropped", async () => {
  const plan = await openBesideClosedTab({ isHidden: true });

  await sees(() => plan.clock.sleeping().includes(lookMs), true, "the first look has ended");
  expect(plan.nexts()).toEqual([untilChecked, untilChecked, untilChecked, saveOrDrop]);
  await plan.canvas.drop(keyFor("A/2"));
  plan.store.isHidden = false;

  for (let looks = 0; looks < 2; looks += 1) {
    await sees(() => plan.clock.sleeping().includes(lookMs), true);
    plan.clock.pass(lookMs);
    await settle();
  }

  await sees(plan.nexts, [saveOrDrop, undefined, saveOrDrop, saveOrDrop]);
  expect(sentOn(plan.own)).toEqual([]);
});

test("a page whose closed tabs are hidden says that the device is blocked, and looks again", async () => {
  const plan = await openBesideClosedTab({ isHidden: true });

  await sees(() => plan.canvas.saveState(), {
    state: "saved",
    waiting: 0,
    why: "device_blocked",
    hasUnreadable: false,
    isOlder: false,
  });
  expect(plan.store.records.has("old")).toBe(true);
  plan.store.isHidden = false;

  for (let looks = 0; looks < 2; looks += 1) {
    await sees(() => plan.clock.sleeping().includes(lookMs), true);
    plan.clock.pass(lookMs);
    await settle();
  }

  await sees(() => plan.canvas.saveState().why, null);
  await sees(() => plan.store.records.has("old"), false);
  expect(sentOn(plan.own)).toEqual([]);
});

test("a full device is the reason also while closed tabs are hidden", async () => {
  const plan = await openBesideClosedTab({ isHidden: true });

  await sees(() => plan.canvas.saveState().why, "device_blocked");
  plan.store.isFull = true;
  void plan.canvas.edit(Task.create({ title: "b" }));
  await sees(() => plan.canvas.saveState().why, "device_full");
});

test("a restore can leave the saved create of a closed tab behind", async () => {
  const plan = await saveInClosedTab();
  await plan.finish();
  expect(nextOf(plan, 2)).toBe(loading);
  plan.own.cut();
  plan.clock.pass(patience.longestPauseMs);

  const restored = await plan.line(2);

  restored.tell(welcome(1, "B", "restored"));
  restored.tell(entries(0, plan.first));
  await sees(() => questionsOn(restored), 1);
  tellFound(restored, notInLog);
  await sees(() => nextOf(plan, 2), "Drop this change.");
  expect(sentOn(restored)).toEqual([]);
});

for (const state of ["open", "unseen"] as const) {
  test(`a change waits for the ${state} create of another closed tab while it does not fit`, async () => {
    const shared = { person: "ann", historyId: "history" };

    const first: Kept = {
      ...{ ...shared, clientId: "A", nextNumber: 4, edits: [] },
      unseen: [
        { edit: editOf(2, [set("two", "week", 7)]), how: full, historyId: "history" },
        { edit: editOf(3, [set("two", "week", 8)]), how: missing, historyId: "history" },
      ],
    };

    const fromC = (number: number, change: Change) =>
      withDigest({ ...editOf(number, [change]), ...madeAs("C", number), clientId: "C" });

    const edit = fromC(1, create("two", {}, "task"));

    const second: Kept = {
      ...{ ...shared, clientId: "C", nextNumber: unsaved.edits },
      edits: state === "open" ? [{ edit, state }] : [],
      unseen: [
        ...(state === "unseen" ? [{ edit, how: full, historyId: "history" }] : []),
        ...Array.from({ length: unsaved.edits - 2 }, (_, i) => ({
          edit: fromC(i + 2, set("one", "week", 9)),
          how: full,
          historyId: "history",
        })),
      ],
    };

    const store: Store = {
      records: new Map([
        ["first", first],
        ["second", second],
      ]),
      locks: new Set(),
    };

    const plan = await openPlan(newDevice(undefined, store), store);
    const own = await plan.line(0);

    own.tell(welcome(1, "B"));
    own.tell(entries(0, stored(task("one"))));
    await plan.canvas.loaded;
    await sees(() => questionsOn(own), 2);
    tellFound(own, notInLog, notInLog);
    await sees(() => plan.canvas.saveState().why, "too_many_unsaved");
    await settle();
    expect(idsIn(plan)).toEqual([keyFor("A/2"), keyFor("A/3")]);
    expect(mayAll(plan), "the create still waits on the device").toEqual([false, false]);

    for (const number of [2, 3]) {
      expect(nextOf(plan, number)).toBe(inAnotherTab);
      expect(await again(plan, number)).toMatchObject({ status: "refused", next: inAnotherTab });
    }

    await plan.canvas.drop(keyFor("A/2"));
    await sees(() => plan.clock.sleeping().includes(lookMs), true);
    plan.clock.pass(lookMs);
    await sees(() => store.records.has("second"), false);
    await sees(() => nextOf(plan, 3), saveOrDrop);
    expect(idsIn(plan).slice(0, 2)).toEqual([keyFor("C/1"), keyFor("A/3")]);
    expect(sentOn(own)).toEqual([]);
  });
}

test("only a related change waits while the page opens what the closed tab had sent", async () => {
  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 4 },
    edits: [
      { edit: editOf(1, [create("two", {}, "task")]), state: "sent" },
      { edit: editOf(2, [set("one", "week", 7)]), state: "open" },
    ],
    unseen: [{ edit: editOf(3, [set("two", "week", 8)]), how: full, historyId: "history" }],
  };

  const opening = Promise.withResolvers<void>();

  const store: Store = {
    ...{ records: new Map([["old", left]]), locks: new Set() },
    before: async (name, step) => {
      if (name === "old" && step === "load" && store.records.get("old")?.edits.length === 1) {
        await opening.promise;
      }
    },
  };

  const plan = await openPlan(newDevice(undefined, store), store);

  onTestFinished(() => opening.resolve());

  const own = await plan.line(0);

  own.tell(welcome(1, "B"));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;
  await sees(() => questionsOn(own), 2);
  tellFound(own, notInLog, notInLog);
  await sees(() => may(plan, 2), true, "the unrelated change");
  expect([may(plan, 3), nextOf(plan, 3)], "the related change").toEqual([false, noAnswer]);
  expect(await again(plan, 3)).toMatchObject({ status: "refused", next: noAnswer });
  void again(plan, 2);
  await goes(own, 1);
  expect(sentOn(own)[0]?.changes).toEqual([set("one", "week", 7)]);

  opening.resolve();

  const old = await plan.line(1);

  old.tell(welcome(1));
  old.tell(entries(0, stored(task("one"))));
  await goes(old, 1);
  expect(nextOf(plan, 3), "after the start").toBe(noAnswer);
  own.tell(entries(1, stored(task("two"))));
  await sees(() => may(plan, 3), true);
  expect(sentOn(own)).toHaveLength(1);
});

test("a change waits until a later attempt opens what the closed tab had sent", async () => {
  const left: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, unseen: [] },
    edits: [
      { edit: editOf(1, [create("two", {}, "task")]), state: "sent" },
      { edit: editOf(2, [set("two", "week", 7)]), state: "open" },
    ],
  };

  let fails = true;

  const store: Store = {
    ...{ records: new Map([["old", left]]), locks: new Set() },
    before: async (name, step) => {
      const isAdopted = store.records.get("old")?.edits.length === 1;

      if (fails && name === "old" && step === "load" && isAdopted) {
        throw new Error("the record does not open");
      }
    },
  };

  const plan = await openPlan(newDevice(undefined, store), store);
  const own = await plan.line(0);

  own.tell(welcome(1, "B"));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;
  await sees(() => questionsOn(own), 1);
  await sees(() => plan.problems.length > 0, true);
  tellFound(own, notInLog);
  await settle();
  expect([may(plan, 2), nextOf(plan, 2)]).toEqual([false, noAnswer]);
  fails = false;
  await sees(() => plan.clock.sleeping().includes(lookMs), true);
  plan.clock.pass(lookMs);

  const old = await plan.line(1);

  old.tell(welcome(1));
  old.tell(entries(0, stored(task("one"))));
  await goes(old, 1);
  old.tell(answer(1, cannotTell));
  await sees(() => nextOf(plan, 2), saveOrDrop);
  expect(sentOn(own)).toEqual([]);
});

test("a change of one closed tab waits for the create that another one had sent", async () => {
  const shared = { person: "ann", historyId: "history", nextNumber: 3 };

  const first: Kept = {
    ...{ ...shared, clientId: "A", edits: [] },
    unseen: [{ edit: editOf(2, [set("two", "week", 7)]), how: full, historyId: "history" }],
  };

  const second: Kept = {
    ...{ ...shared, clientId: "C", unseen: [] },
    edits: [{ edit: { ...editOf(1, [create("two", {}, "task")]), clientId: "C" }, state: "sent" }],
  };

  const reading = Promise.withResolvers<void>();

  const store: Store = {
    records: new Map([
      ["first", first],
      ["second", second],
    ]),
    locks: new Set(),
    before: async (name, step) => {
      if (name === "second" && step === "load" && !store.records.has("first")) {
        await reading.promise;
      }
    },
  };

  const plan = await openPlan(newDevice(undefined, store), store);

  onTestFinished(() => reading.resolve());

  const own = await plan.line(0);

  own.tell(welcome(1, "B"));
  own.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;
  await sees(() => idsIn(plan), [keyFor("A/2")]);
  expect([may(plan, 2), nextOf(plan, 2)]).toEqual([false, noAnswer]);
  expect(await again(plan, 2)).toMatchObject({ status: "refused", next: noAnswer });
  expect(sentOn(own)).toEqual([]);
});

test("a change says to drop a create whose parent nothing adds, until the parent is there", async () => {
  const plan = await openWith(
    [noParent, createAt("child", { in: "group" })],
    [missing, set("child", "week", 7)],
  );

  expect([1, 2].map((number) => nextOf(plan, number))).toEqual(["Drop this change.", onlyDrop]);
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: onlyDrop });
  plan.server.tell(entries(1, stored(task("group"))));
  await sees(() => mayAll(plan), [true, false]);
  expect(nextOf(plan, 2)).toBe(saveOrDrop);
  expect(sentOn(plan.server)).toEqual([]);
});

test("a chain says to save its first create only when that can still be saved", async () => {
  const plan = await openWith(
    [noParent, createAt("child", { in: "group" })],
    [noParent, createAt("grandchild", { in: "child" })],
    [missing, set("grandchild", "week", 7)],
    [full, create("root", {}, "task")],
    [noParent, createAt("leaf", { in: "root" })],
    [missing, set("leaf", "week", 7)],
    [noParent, createAt("a", { in: "b" })],
    [noParent, createAt("b", { in: "a" })],
    [missing, set("a", "week", 7)],
  );

  expect([2, 3].map((number) => nextOf(plan, number))).toEqual([onlyDrop, onlyDrop]);
  expect([5, 6].map((number) => nextOf(plan, number))).toEqual([saveOrDrop, saveOrDrop]);
  expect([7, 8, 9].map((number) => nextOf(plan, number))).toEqual([onlyDrop, onlyDrop, onlyDrop]);
  expect(sentOn(plan.server)).toEqual([]);
});

const onlyThis = "Drop this change.";
const run = bytesOf(started("P1/p", "planner 2/ann"));

const requestsOn = (line: Line) => sentOn(line).map(({ request }) => request?.kind.case);

async function openBeside(store: Store | undefined, ...left: ReadonlyArray<Left>) {
  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: left.length + 1 },
    ...{ edits: [], unseen: unseenOf(left) },
  };

  const plan = await openPlan(newDevice(kept, store), store);
  const server = await plan.line(0);

  server.tell(welcome(2));
  server.tell(entries(0, stored(task("one")), run));
  await plan.canvas.loaded;

  if (store) {
    await sees(() => plan.clock.sleeping().includes(lookMs), true, "the first look has ended");
  }

  return { ...plan, server };
}

async function findOwnCreate(withTabs = true) {
  const plan = await openBeside(
    withTabs ? { records: new Map(), locks: new Set() } : undefined,
    [full, create("two", { ...place, title: "two" }, "task")],
    [missing, set("two", "week", 7)],
  );

  const { digest } = plan.device.kept?.unseen[0]?.edit ?? expect.fail("no create");

  expect(nextOf(plan, 2)).toBe(saveOrDrop);
  plan.server.cut();
  await sees(() => plan.canvas.saveState().why, "offline");
  plan.clock.pass(patience.longestPauseMs);

  const back = await plan.line(1);

  back.tell(welcome(4));
  await sees(() => questionsOn(back), 2);
  tellFound(
    back,
    { case: "saved", value: { position: 3 } },
    { case: "notInLog", value: { upTo: 4 } },
  );
  await sees(() => idsIn(plan), [keyFor("A/2")], "the create is saved");
  await settle();
  expect(plan.canvas.saveState().why, "entry 3 is not here yet").toBe("loading");
  expect(nextOf(plan, 2), "the server has saved the create").toBe(loading);
  expect(await again(plan, 2)).toMatchObject({ code: "missing", next: loading });
  expect(sentOn(back)).toEqual([]);

  const added = bytesOf(withEdit(entry("C1/x", "ann", [task("two")]), { digest }));

  return { ...plan, back, added };
}

test("a create that this page finds saved helps until its entry comes, and an undo goes on", async () => {
  const plan = await findOwnCreate();
  const { back, canvas } = plan;

  void canvas.undo(2);
  await sees(() => requestsOn(back), ["undoRun"], "the undo does not wait for the entry");
  expect(nextOf(plan, 2)).toBe(loading);
  back.tell(entries(2, plan.added, stored(task("three"))));
  await sees(() => may(plan, 2), true);
  void again(plan, 2);
  await goes(back, 2);
  expect(requestsOn(back)).toEqual(["undoRun", undefined]);
  expect(idsOf(sentOn(back))[1], "the same edit").toBe(keyFor("A/2"));
  expect(plan.problems).toEqual([]);
});

test("a create that this page finds saved no longer helps after its deletion", async () => {
  const plan = await findOwnCreate();

  plan.back.tell(entries(2, plan.added, stored(deleted(savedTwo))));
  await sees(() => plan.canvas.saveState().why, null);
  await sees(() => nextOf(plan, 2), onlyThis);
  expect(plan.canvas.list(Task).map(({ id }) => id)).toEqual(["one"]);
  expect(sentOn(plan.back)).toEqual([]);
  expect(plan.problems).toEqual([]);
});

test("a client without closed tabs also waits for its saved create", async () => {
  const plan = await findOwnCreate(false);

  plan.back.tell(entries(2, plan.added, stored(task("three"))));
  await sees(() => may(plan, 2), true);
  expect(sentOn(plan.back)).toEqual([]);
});

test("a create that this page finds saved helps while offline, and not after a restore", async () => {
  const plan = await findOwnCreate();

  plan.back.cut();
  await sees(() => plan.canvas.saveState().why, "offline");
  expect(nextOf(plan, 2), "its entry can still come").toBe(loading);
  plan.clock.pass(patience.longestPauseMs);

  const restored = await plan.line(2);

  restored.tell(welcome(1, "A", "restored"));
  await sees(() => nextOf(plan, 2), untilLoaded);
  restored.tell(entries(0, stored(task("one"))));
  await sees(() => nextOf(plan, 2), onlyThis);
  expect(sentOn(restored)).toEqual([]);
});

test("a create from before a restore no longer helps while the device is full", async () => {
  const plan = await findOwnCreate();
  const { back, canvas, clock, device } = plan;
  const one = canvas.list(Task)[0] ?? expect.fail("no task");

  void canvas.edit(Task.update(one, { week: 4 }));
  await goes(back, 1);
  await sees(() => device.kept?.edits.map(({ state }) => state), ["sent"]);
  device.isFull = true;
  back.cut();
  await sees(() => canvas.saveState().why, "offline");
  clock.pass(patience.longestPauseMs);

  const restored = await plan.line(2);

  restored.tell(welcome(1, "A", "restored"));
  restored.tell(entries(0, stored(task("one"))));
  await sees(() => canvas.saveState().why, "device_full", "the restored canvas has loaded");
  await sees(() => nextOf(plan, 2), onlyThis, "the restored canvas never had the create");
  expect(sentOn(restored)).toEqual([]);
});

const waitsForUnreadable = {
  ...{ code: "missing", canSendAgain: false },
  message: "This changes something that is not on this page yet.",
  next: "Wait for a version that can read the closed tab, or drop this change.",
};

async function openBesideUnreadable() {
  const store: Store = {
    ...{ records: new Map(), locks: new Set() },
    unreadableOf: new Set(["ann"]),
  };

  const plan = await openBeside(
    store,
    [missing, set("two", "week", 7)],
    [missing, set("nowhere", "week", 7)],
  );

  expect(plan.canvas.saveState().hasUnreadable).toBe(true);
  expect(plan.canvas.unsaved(), "the closed tab can have both creates").toMatchObject([
    waitsForUnreadable,
    waitsForUnreadable,
  ]);
  expect(await again(plan, 1)).toMatchObject({ code: "missing", next: waitsForUnreadable.next });
  expect(sentOn(plan.server)).toEqual([]);

  return { ...plan, store };
}

test("a change waits for a closed tab that only another version can read, and an undo does not", async () => {
  const plan = await openBesideUnreadable();
  const { canvas, server } = plan;

  void canvas.undo(2);
  await sees(() => requestsOn(server), ["undoRun"], "the undo does not wait");
  await canvas.drop(keyFor("A/2"));
  expect(idsIn(plan)).toEqual([keyFor("A/1")]);

  server.tell(entries(2, stored(task("two"))));
  await sees(() => may(plan, 1), true, "the other version saved the create");
  void again(plan, 1);
  await goes(server, 2);
  expect(idsOf(sentOn(server))[1], "the same edit").toBe(keyFor("A/1"));
  expect(plan.problems).toEqual([]);
});

test("a change no longer waits once the unreadable closed tab is gone and added nothing", async () => {
  const plan = await openBesideUnreadable();

  plan.store.unreadableOf = new Set();
  plan.clock.pass(lookMs);
  await sees(() => plan.canvas.saveState().hasUnreadable, false);
  await sees(() => [1, 2].map((number) => nextOf(plan, number)), [onlyThis, onlyThis]);
  expect(sentOn(plan.server)).toEqual([]);
});
