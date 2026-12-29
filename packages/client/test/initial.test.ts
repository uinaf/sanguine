import { createHash } from "node:crypto";

import type { Edit } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { settle } from "../../room/test/harness.ts";
import { create } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import { openOn } from "../src/inside.ts";
import {
  answer,
  entries,
  type Line,
  newDevice,
  newWires,
  notInLog,
  sees,
  type Store,
  tellFound,
  welcome,
} from "./harness.ts";
import { livePlan, openPlan, Plan, stored, Task, task } from "./plan.ts";

const sentTo = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const nodesOf = (edit: Edit): ReadonlyArray<string> =>
  edit.changes.flatMap(({ kind }) => (kind.case === "create" ? [kind.value.objectId] : []));

const initialHex = (history: string): string =>
  createHash("sha256").update(`initialize:${history}`).digest("hex").slice(0, 32);

const nodeOf = (random: Uint8Array, index: number): string => {
  const bytes = Buffer.alloc(24);

  Buffer.from(random).copy(bytes, 6);
  bytes.writeUInt16BE(index, 22);

  return bytes.toString("base64url");
};

const initialNode = (history: string, index: number): string =>
  nodeOf(Buffer.from(initialHex(history), "hex"), index);

test("initialize derives its name and node ids from the history", async () => {
  const plan = await livePlan(task("one"));

  const pending = plan.canvas.initialize([
    Task.create({ title: "First" }),
    Task.create({ title: "Second" }),
  ]);

  await sees(() => sentTo(plan.server).length, 1);

  const [edit] = sentTo(plan.server);

  expect(edit).toMatchObject({ madeIn: "history", madeAt: 0 });
  expect(Buffer.from(edit?.random ?? []).toString("hex")).toBe(initialHex("history"));
  expect(nodesOf(edit ?? expect.fail("there is no edit"))).toEqual([
    initialNode("history", 0),
    initialNode("history", 1),
  ]);

  plan.server.tell(answer(edit?.number ?? 0, { case: "saved", value: { position: 2 } }));
  expect(await pending).toMatchObject({ status: "saved" });
});

test("a setup too large for its node ids returns a refusal", async () => {
  const plan = await livePlan(task("one"));
  const first = Task.create({ title: "First" });

  const result = await plan.canvas.initialize([
    first,
    ...Array.from({ length: 65_536 }, () => first),
  ]);

  expect(result).toMatchObject({ status: "refused", code: "too_large", id: null });
  expect(sentTo(plan.server)).toEqual([]);
});

test("retrying setup recomputes a failed digest", async () => {
  const wires = newWires();
  let attempts = 0;

  const canvas = await openOn(Plan, "plan-1", {
    ...wires.tab,
    digest: async (content) => {
      if (new TextDecoder().decode(content) === "initialize:history") {
        attempts += 1;

        if (attempts === 1) {
          throw new Error("digest unavailable");
        }
      }

      return wires.tab.digest(content);
    },
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);
  server.tell(welcome(0, "A", "history"));
  await canvas.loaded;
  expect(await canvas.initialize(Task.create({ title: "First" }))).toMatchObject({
    status: "refused",
  });
  expect(canvas.unsaved()).toMatchObject([{ canSendAgain: true, isOnDevice: false }]);
  expect(sentTo(server)).toEqual([]);

  const retry = canvas.sendAgain(canvas.unsaved()[0]?.id ?? expect.fail("missing setup"));
  await sees(() => attempts, 2);
  await sees(() => sentTo(server).length, 1);
  const edit = sentTo(server)[0] ?? expect.fail("missing retry");
  expect(nodesOf(edit)).toEqual([initialNode("history", 0)]);
  server.tell(answer(edit.number, { case: "saved", value: { position: 1 } }));
  expect(await retry).toMatchObject({ status: "saved" });
  expect(canvas.unsaved()).toEqual([]);
});

test("an edit that only looks like an initial edit does not stop setup", async () => {
  const random = new Uint8Array(16).fill(7);

  const edit: Edit = {
    ...{
      clientId: "A",
      number: 1,
      digest: new Uint8Array(32),
      run: 0,
      countsIn: "",
      madeIn: "history",
      madeAt: 0,
      random,
    },
    changes: [create(nodeOf(random, 0), { title: "Not initial" }, "task")],
  };

  const kept: Kept = {
    person: "ann",
    clientId: "A",
    historyId: "history",
    nextNumber: 2,
    edits: [{ edit, state: "open" }],
    unseen: [],
  };

  const plan = await openPlan(newDevice(kept));
  const server = await plan.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, stored(task("one"))));
  await plan.canvas.loaded;

  const answered = plan.canvas.initialize(Task.create({ title: "Real" }));

  await sees(() => sentTo(server).length, 2);

  const sent = sentTo(server);
  const setup = sent.find((each) => each.madeIn === "history" && each.number !== 1);

  expect(setup).toMatchObject({ madeIn: "history", madeAt: 0 });

  for (const each of sent) {
    server.tell(answer(each.number, { case: "saved", value: { position: 2 } }));
  }

  expect(await answered).toMatchObject({ status: "saved" });
});

test("a restore while initialize waits asks about the old edit and frees the new history", async () => {
  const wires = newWires();
  const original = wires.tab.digest;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const paused = new TextEncoder().encode("initialize:old");

  const digest = async (content: Uint8Array) => {
    if (content.length === paused.length && content.every((byte, at) => byte === paused[at])) {
      started.resolve();
      await release.promise;
    }

    return original(content);
  };

  const canvas = await openOn(Plan, "plan-1", { ...wires.tab, digest });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(0, "A", "old"));
  await canvas.loaded;
  server.cut();
  wires.clock.pass(patience.longestPauseMs);

  const restored = await wires.line(1);

  const old = canvas.initialize(Task.create({ title: "Old" }));

  await started.promise;

  const other = canvas.initialize(Task.create({ title: "Other" }));

  expect(await other).toMatchObject({ status: "refused", code: "unavailable", id: null });

  restored.tell(welcome(0, "A", "restored"));
  await settle();
  expect(sentTo(restored)).toEqual([]);

  release.resolve();
  await sees(() => restored.said.filter(({ kind }) => kind.case === "question").length, 1);
  expect(sentTo(restored)).toEqual([]);

  const question = restored.said.find(({ kind }) => kind.case === "question")?.kind;

  expect(question?.case === "question" ? question.value : undefined).toMatchObject({
    madeIn: "old",
    madeAt: 0,
  });

  tellFound(restored, notInLog);
  expect(await old).toMatchObject({
    status: "refused",
    code: "other",
    message: "The canvas was set back to an older version. This is not in it.",
  });
  expect(canvas.unsaved()).toMatchObject([{ canSendAgain: false, isOnDevice: true }]);

  const id = canvas.unsaved()[0]?.id ?? expect.fail("missing older setup");
  expect(await canvas.sendAgain(id)).toMatchObject({ status: "refused", id });
  expect(sentTo(restored)).toEqual([]);

  const fresh = canvas.initialize(Task.create({ title: "Fresh" }));

  await sees(() => sentTo(restored).length, 1);

  const [edit] = sentTo(restored);

  expect(edit).toMatchObject({ madeIn: "restored", madeAt: 0 });
  expect(Buffer.from(edit?.random ?? []).toString("hex")).toBe(initialHex("restored"));
  expect(nodesOf(edit ?? expect.fail("there is no edit"))).toEqual([initialNode("restored", 0)]);

  restored.tell(answer(edit?.number ?? 0, { case: "saved", value: { position: 1 } }));
  expect(await fresh).toMatchObject({ status: "saved" });
});

test("setup and an edit that wait for the digest stay with the person who clicked them", async () => {
  const store: Store = { records: new Map(), locks: new Set() };
  const device = newDevice(undefined, store);
  const wires = newWires(device);
  const original = wires.tab.digest;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const paused = new TextEncoder().encode("initialize:history");

  const digest = async (content: Uint8Array) => {
    if (content.length === paused.length && content.every((byte, at) => byte === paused[at])) {
      started.resolve();
      await release.promise;
    }

    return original(content);
  };

  const canvas = await openOn(Plan, "plan-1", { ...wires.tab, digest });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(0, "A", "history"));
  await canvas.loaded;
  server.cut();
  wires.clock.pass(patience.longestPauseMs);

  const next = await wires.line(1);

  const setup = canvas.initialize(Task.create({ title: "First" }));

  await started.promise;

  const later = canvas.edit(Task.create({ title: "Later" }));

  await settle();
  next.tell(welcome(0, "A", "history", "ben"));
  release.resolve();
  await sees(
    () =>
      (store.records.get("own")?.edits.length ?? 0) +
      (store.records.get("own again")?.edits.length ?? 0),
    2,
  );
  await settle();

  const kept = store.records.get("own");

  expect(kept?.person).toBe("ann");
  expect(kept?.edits.map(({ edit }) => [edit.clientId, edit.madeIn])).toEqual([
    ["A", "history"],
    ["A", "history"],
  ]);
  expect(store.records.get("own again")?.edits ?? []).toEqual([]);
  expect(sentTo(next)).toEqual([]);

  await Promise.allSettled([setup, later]);
});

test("offline setup and edit wait visibly and dispose keeps both", async () => {
  const device = newDevice();
  const wires = newWires(device);
  const original = wires.tab.digest;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const paused = new TextEncoder().encode("initialize:history");

  const digest = async (content: Uint8Array) => {
    if (content.length === paused.length && content.every((byte, at) => byte === paused[at])) {
      started.resolve();
      await release.promise;
    }

    return original(content);
  };

  const canvas = await openOn(Plan, "plan-1", { ...wires.tab, digest });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(0, "A", "history"));
  await canvas.loaded;
  server.cut();
  await sees(() => canvas.saveState().why, "offline");

  const setup = canvas.initialize(Task.create({ title: "First" }));

  await started.promise;

  const later = canvas.edit(Task.create({ title: "Later" }));

  await settle();
  expect(canvas.saveState()).toMatchObject({ state: "saving", waiting: 2, why: "offline" });

  const closing = canvas[Symbol.asyncDispose]();
  let isClosed = false;

  void closing.then(() => {
    isClosed = true;
  });

  await settle();
  expect(isClosed).toBe(false);
  release.resolve();
  await closing;
  expect(isClosed).toBe(true);

  expect(device.kept).toMatchObject({ person: "ann", historyId: "history" });
  expect(device.kept?.edits).toHaveLength(2);
  await Promise.allSettled([setup, later]);
});

test("a restore while an edit waits for the digest asks about the old history", async () => {
  const wires = newWires();
  const original = wires.tab.digest;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const paused = new TextEncoder().encode("initialize:old");

  const digest = async (content: Uint8Array) => {
    if (content.length === paused.length && content.every((byte, at) => byte === paused[at])) {
      started.resolve();
      await release.promise;
    }

    return original(content);
  };

  const canvas = await openOn(Plan, "plan-1", { ...wires.tab, digest });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(0, "A", "old"));
  await canvas.loaded;
  server.cut();
  wires.clock.pass(patience.longestPauseMs);

  const restored = await wires.line(1);

  const setup = canvas.initialize(Task.create({ title: "First" }));

  await started.promise;

  restored.tell(welcome(0, "A", "restored"));
  await settle();

  const later = canvas.edit(Task.create({ title: "Later" }));

  await settle();
  release.resolve();
  await sees(
    () =>
      restored.said.filter(({ kind }) => kind.case === "question" || kind.case === "edit").length,
    2,
  );

  expect(sentTo(restored)).toEqual([]);

  const questions = restored.said.flatMap(({ kind }) =>
    kind.case === "question" ? [kind.value] : [],
  );

  expect(questions.map(({ madeIn, madeAt }) => [madeIn, madeAt])).toEqual([
    ["old", 0],
    ["old", 0],
  ]);

  tellFound(restored, notInLog, notInLog);
  expect(await setup).toMatchObject({
    status: "refused",
    code: "other",
    message: "The canvas was set back to an older version. This is not in it.",
  });
  expect(await later).toMatchObject({
    status: "refused",
    code: "other",
    message: "The canvas was set back to an older version. This is not in it.",
  });
});

test("a later edit waits behind an initialize whose digest waits and stays its own edit", async () => {
  const wires = newWires();
  const original = wires.tab.digest;
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let pause = false;

  const digest = async (content: Uint8Array) => {
    if (pause) {
      pause = false;
      started.resolve();
      await release.promise;
    }

    return original(content);
  };

  const canvas = await openOn(Plan, "plan-1", { ...wires.tab, digest });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  server.tell(welcome(0, "A", "history"));
  await canvas.loaded;
  server.cut();
  await sees(() => canvas.saveState().why, "offline");

  pause = true;
  void canvas.initialize(Task.create({ title: "First" }));
  await started.promise;
  void canvas.edit(Task.create({ title: "Later" }));
  await settle();
  release.resolve();
  await sees(() => wires.device.kept?.edits.length, 2);

  const [first, second] = wires.device.kept?.edits.map(({ edit }) => edit) ?? [];

  expect(first).toMatchObject({ madeIn: "history", madeAt: 0 });
  expect(Buffer.from(first?.random ?? []).toString("hex")).toBe(initialHex("history"));
  expect(nodesOf(first ?? expect.fail("there is no first edit"))).toEqual([
    initialNode("history", 0),
  ]);
  expect(second).toMatchObject({ madeIn: "history", madeAt: 0 });
  expect(Buffer.from(second?.random ?? []).toString("hex")).not.toBe(initialHex("history"));
  expect(nodesOf(second ?? expect.fail("there is no second edit"))[0]).not.toBe(
    initialNode("history", 0),
  );
});

test.each(["history", "restored"])(
  "E12: failed persistence of recovered setup in %s keeps the original until a new lookup",
  async (history) => {
    const old = await livePlan(task("one"));
    old.server.cut();
    await sees(() => old.canvas.saveState().why, "offline");
    void old.canvas.initialize(Task.create({ title: "First" }));
    await sees(() => old.device.kept?.edits.length, 1);
    const original = structuredClone(old.device.kept?.edits[0]?.edit ?? expect.fail());

    const device = newDevice({
      person: "ann",
      clientId: "B",
      historyId: history,
      nextNumber: 1,
      edits: [],
      unseen: [{ edit: original, historyId: history, how: { state: "left" } }],
    });

    const plan = await openPlan(device);
    const server = await plan.line(0);
    server.tell(welcome(0, "B", history));
    await plan.canvas.loaded;
    await sees(() => server.said.filter(({ kind }) => kind.case === "question").length, 1);
    tellFound(server, notInLog);
    await sees(() => plan.canvas.unsaved()[0]?.canSendAgain, true);
    const id = plan.canvas.unsaved()[0]?.id ?? expect.fail();
    device.isFull = true;
    await expect(plan.canvas.sendAgain(id)).resolves.toMatchObject({ status: "refused", id });
    expect(device.kept?.unseen).toEqual([
      { edit: original, historyId: history, how: { state: "left" } },
    ]);
    expect(plan.canvas.unsaved()).toMatchObject([{ id, isOnDevice: true, canSendAgain: false }]);
    expect(sentTo(server)).toEqual([]);

    const questions = server.said.flatMap(({ kind }) =>
      kind.case === "question" ? [kind.value] : [],
    );

    expect(questions).toHaveLength(2);
    expect(questions[1]).toEqual(questions[0]);
    device.isFull = false;
    const { editNumber, random } = questions[1] ?? expect.fail();
    server.tell({ case: "found", value: { editNumber, random, outcome: notInLog } });
    await sees(() => plan.canvas.unsaved()[0]?.canSendAgain, true);
    expect(sentTo(server)).toEqual([]);
  },
);
