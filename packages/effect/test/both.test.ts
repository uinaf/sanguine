import { largestName } from "@sanguine.build/core/inside";
import { describe, expect, onTestFinished, test } from "vite-plus/test";

import {
  answer,
  closedTabsOf,
  entries,
  type Line,
  newDevice,
  newWires,
  refused,
  type Store,
  welcome,
  keyFor,
} from "../../client/test/harness.ts";
import { note, stored, task } from "../../client/test/plan.ts";
import {
  bytesOf,
  ended,
  entry,
  fieldSet,
  line as put,
  started,
  undone,
} from "../../core/test/words.ts";
import { arrives, type Changes, greet, saves, sent } from "./live.ts";
import { sdks } from "./sdks.ts";

const planner = "planner 2/ann";

const withRun = [
  entry("S1/s", "ann", [task("one", { week: 1 }), task("two", { week: 1 })]),
  started("P1/p", planner, "Move by a week", 2),
  entry("P2/p", planner, [
    fieldSet("one", "week", 5, 1, "ann"),
    fieldSet("two", "week", 5, 1, "ann"),
  ]),
  entry("B1/b", "ben", [fieldSet("two", "week", 9, 5, planner)]),
];

const undo = undone(
  "A1/a",
  "ann",
  2,
  put("one", { week: [1, "ann"] }),
  put("two", {}, { week: "ben" }),
);

const askedOf = ({ said }: Line) =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value.request?.kind.case] : []));

const greetWithRun = (server: Line): void => {
  server.tell(welcome(withRun.length));
  server.tell(entries(0, ...withRun.map(bytesOf)));
};

describe.each(sdks)("$name", ({ Task, open, runAgent }) => {
  async function openPlan(...changes: Changes) {
    const device = newDevice();
    const wires = newWires(device);
    const page = await open(wires);

    onTestFinished(page.close);

    const server = await wires.line(0);

    greet(server, changes);
    await page.loaded();

    return { page, server, device };
  }

  const first = async ({ page }: Pick<Awaited<ReturnType<typeof openPlan>>, "page">) =>
    (await page.list())[0] ?? expect.fail("there is no task");

  test("reads what was saved, in pixels, and counts what does not fit", async () => {
    const { page } = await openPlan(task("one"), task("late", { week: 54 }));

    expect(await page.list()).toEqual([
      {
        ...{ id: "one", type: "task", parent: null, title: "one", week: 1 },
        ...{ x: 1, y: -0.5, width: 180, height: 80 },
      },
    ]);
    expect(await page.leftOut()).toBe(1);
  });

  test("lists only the nodes that a page asks for", async () => {
    const { page } = await openPlan(task("one", { week: 1 }), task("two", { week: 2 }));

    expect(await page.list(({ week }) => week === 2)).toMatchObject([{ id: "two" }]);
    expect(await page.list(() => false)).toEqual([]);
    expect(await page.list()).toHaveLength(2);
  });

  test("counts what does not fit for one type, and for all", async () => {
    const { page } = await openPlan(
      ...[task("one"), task("late", { week: 54 })],
      ...[note("odd", { text: 1 }), note("other", { text: 2 })],
    );

    const counted = [await page.leftOut("task"), await page.leftOut("note"), await page.leftOut()];

    expect(counted).toEqual([1, 2, 3]);
  });

  test("shows an edit at once, and answers when the server has it", async () => {
    const plan = await openPlan(task("one"));
    const { page, server } = plan;
    const answer = page.edit(Task.update(await first(plan), { week: 4 }));

    await arrives(server, 1);
    expect(await page.list()).toMatchObject([{ id: "one", week: 4 }]);
    expect(await page.saveState()).toMatchObject({ state: "saving", waiting: 1 });
    saves(server, 1);
    expect(await answer).toMatchObject({ status: "saved", nodes: [{ id: "one", week: 4 }] });
    expect(await page.saveState()).toMatchObject({ state: "saved", waiting: 0, why: null });
  });

  test("sends several changes as one edit", async () => {
    const plan = await openPlan(task("one"));
    const { page, server } = plan;
    const one = await first(plan);
    const answer = page.edit([Task.create({ title: "two" }, { x: 5, y: 6 }), Task.remove(one)]);

    await arrives(server, 1);
    saves(server, 1);
    expect(await answer).toMatchObject({ status: "saved", nodes: [{ title: "two", x: 5 }, null] });
    expect(sent(server)).toBe(1);
    expect(await page.get(one.id)).toBeNull();
    expect(await page.list()).toMatchObject([{ title: "two", week: 1 }]);
  });

  test("refuses a value that does not fit, and sends nothing", async () => {
    const plan = await openPlan(task("one"));
    const { page, server } = plan;

    expect(await page.edit(Task.update(await first(plan), { week: 54 }))).toMatchObject({
      ...{ status: "refused", code: "invalid" },
      message: expect.stringContaining("week of task"),
    });
    expect(await page.list()).toMatchObject([{ week: 1 }]);
    expect(await page.unsaved()).toHaveLength(1);
    expect(sent(server)).toBe(0);
  });

  test("keeps what the server refused until a person drops it or sends it again", async () => {
    const { page, server } = await openPlan();

    for (const number of [1, 2]) {
      const answer = page.edit(Task.create({ title: `${number}` }));

      await arrives(server, number);
      server.tell(refused(number, "canvasFull"));
      expect(await answer).toMatchObject({
        ...{ status: "refused", code: "canvas_full" },
        ...{ message: expect.stringMatching(/./u), next: expect.stringMatching(/./u) },
      });
    }

    const [again, gone] = await page.unsaved();

    expect(await page.list()).toEqual([]);

    const answer = page.sendAgain(again?.id ?? expect.fail("the list is empty"));

    await arrives(server, 3);
    saves(server, 3);
    expect(await answer).toMatchObject({ status: "saved", nodes: [{ title: "1" }] });
    await page.drop(gone?.id ?? expect.fail("the list has only one"));
    expect(await page.unsaved()).toEqual([]);
    expect(await page.list()).toMatchObject([{ title: "1" }]);
  });

  test("shows what somebody else saves", async () => {
    const { page, server } = await openPlan(task("one", { week: 7 }));

    server.tell(entries(1, stored(fieldSet("one", "week", 8, 7, "ann"), task("two"))));
    await expect.poll(async () => (await page.list()).length).toBe(2);
    expect(await page.list()).toMatchObject([{ week: 8 }, { title: "two" }]);
  });

  test("says without a connection where the work is, and sends it later", async () => {
    const wires = newWires();
    const page = await open(wires);

    onTestFinished(page.close);

    const line = await wires.line(0);

    greet(line, []);
    await page.loaded();
    line.cut();
    await expect.poll(async () => (await page.saveState()).why).toBe("offline");

    const answer = page.edit(Task.create({ title: "later" }));

    await expect
      .poll(page.saveState)
      .toMatchObject({ state: "on_this_device", waiting: 1, why: "offline" });
    wires.clock.pass(60_000);

    const next = await wires.line(1);

    greet(next, []);
    await arrives(next, 1);
    saves(next, 1);
    expect(await answer).toMatchObject({ status: "saved" });
  });

  test("leaves an edit undecided when its canvas closes, and keeps it on the device", async () => {
    const { page, server, device } = await openPlan();
    const answer = page.edit(Task.create({ title: "Ship" }));

    await arrives(server, 1);
    await page.close();
    expect(await answer).toMatchObject({ status: "undecided", id: keyFor("A/1") });
    expect(device.kept?.edits).toHaveLength(1);
    await expect(page.edit(Task.create({ title: "too late" }))).rejects.toThrow(/./u);
  });

  async function openRun(store: Store = { records: new Map(), locks: new Set() }) {
    const wires = newWires();
    const tab = { ...wires.tab, closedTabs: closedTabsOf(store) };
    const page = await open({ ...wires, tab });

    onTestFinished(page.close);

    const server = await wires.line(0);

    greetWithRun(server);
    await page.loaded();
    await expect.poll(async () => (await page.runs())[0]?.canUndo).toBe(true);

    return { ...wires, page, server };
  }

  test("has each run of an agent, and says who made it and who you are", async () => {
    const { page } = await openRun();

    expect(await page.you()).toMatchObject({ id: "ann" });
    expect(await page.runs()).toMatchObject([
      {
        ...{ number: 2, name: "Move by a week", agent: "planner", person: "ann" },
        ...{ changedObjects: 2, state: { case: "open" }, waiting: null },
        ...{ canStop: true, canUndo: true },
      },
    ]);
  });

  test("stops a run, and what it saved stays", async () => {
    const { page, server } = await openRun();
    const stopping = page.stop(2);

    await arrives(server, 1);
    expect(askedOf(server)).toEqual(["endRun"]);
    expect(await page.runs()).toMatchObject([
      { waiting: "stop", canStop: false, canUndo: false, state: { case: "open" } },
    ]);
    server.tell(answer(1, { case: "saved", value: { position: 5 } }));
    server.tell(entries(4, bytesOf(ended("A1/a", "ann", 2, "stopped"))));
    expect(await stopping).toEqual({ status: "saved" });
    expect(await page.runs()).toMatchObject([
      { state: { case: "ended", reason: "stopped" }, canStop: false, canUndo: true },
    ]);
    expect((await page.list()).map(({ week }) => week)).toEqual([5, 9]);
  });

  test("two clicks undo a run once, and what somebody changed later stays", async () => {
    const { page, server } = await openRun();
    const undoing = Promise.all([page.undo(2), page.undo(2)]);

    await arrives(server, 1);
    server.tell(entries(4, bytesOf(undo)));
    expect(await undoing).toEqual([{ status: "saved" }, { status: "saved" }]);
    expect(await page.undo(2)).toEqual({ status: "saved" });
    expect(askedOf(server)).toEqual(["undoRun"]);
    expect((await page.list()).map(({ week }) => week)).toEqual([1, 9]);
    expect(await page.runs()).toMatchObject([
      {
        ...{ canStop: false, canUndo: false, waiting: null },
        state: {
          ...{ case: "undone", by: { id: "ann" } },
          kept: [{ node: "two", why: "changed", field: "week", value: 9, by: { id: "ben" } }],
        },
      },
    ]);
  });

  test("an undo without a connection waits, and goes out later", async () => {
    const { page, server, line, clock } = await openRun();

    server.cut();
    await expect.poll(async () => (await page.saveState()).why).toBe("offline");

    const undoing = page.undo(2);

    await expect.poll(async () => (await page.runs())[0]?.waiting).toBe("undo");
    clock.pass(60_000);

    const next = await line(1);

    next.tell(welcome(withRun.length));
    await arrives(next, 1);
    expect(askedOf(next)).toEqual(["undoRun"]);
    next.tell(entries(4, bytesOf(undo)));
    expect(await undoing).toEqual({ status: "saved" });
  });

  test("refuses an undo with a reason when it became impossible after the page showed it", async () => {
    const store: Store = { records: new Map(), locks: new Set() };
    const { page, server } = await openRun(store);

    store.records.set("closed", {
      ...{ clientId: "C", historyId: "history", person: "ann", nextNumber: 2, unseen: [] },
      edits: [
        {
          state: "sent",
          edit: {
            ...{
              clientId: "C",
              number: 1,
              digest: new Uint8Array(32),
              run: 0,
              countsIn: "",
              ...largestName,
            },
            changes: [],
          },
        },
      ],
    });
    expect(await page.runs()).toMatchObject([{ canUndo: true }]);
    expect(await page.undo(2)).toMatchObject({
      status: "refused",
      ...{ message: expect.stringMatching(/./u), next: expect.stringMatching(/./u) },
    });
    expect(await page.runs()).toMatchObject([{ canUndo: false }]);
    expect(askedOf(server)).toEqual([]);
  });

  async function startAgent(...changes: Changes) {
    const wires = newWires();
    const { loaded, run, close } = await runAgent(wires);

    onTestFinished(close);

    const server = await wires.line(0);
    const stopped = new AbortController();

    greet(server, changes);
    await loaded;

    return { server, stopped, close, answer: run(stopped.signal) };
  }

  test("an agent edits, and gives back what it returns", async () => {
    const { server, answer } = await startAgent(task("one"), task("two"));

    for (const number of [1, 2]) {
      await arrives(server, number);
      saves(server, number);
    }

    expect(await answer).toBe(2);
  });

  test("an agent that is stopped does nothing more", async () => {
    const { server, stopped, answer, close } = await startAgent(task("one"), task("two"));
    const ended = expect(answer).rejects.toThrow(/./u);

    await arrives(server, 1);
    stopped.abort();
    saves(server, 1);
    await ended;
    await close();
    expect(sent(server)).toBe(1);
  });

  test("an agent that fails says its own reason", async () => {
    const { answer } = await startAgent();

    await expect(answer).rejects.toThrow("The plan is empty.");
  });
});

test("both SDKs are here", () => {
  expect(sdks.map(({ name }) => name)).toEqual(["the Promise SDK", "the Effect SDK"]);
});
