import { undoMeaning } from "../src/meaning.ts";
import { type Edit, type Entry, RunEnd } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, ended, entryOf, started, set } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import { openOn, startRun } from "../src/inside.ts";
import {
  closedTabsOf,
  entries,
  type Line,
  newDevice,
  newWires,
  refused,
  sees,
  type Store,
  type welcome,
  keyFor,
  madeAs,
  tellFound,
  notInLog,
  cannotTell,
} from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const editsIn = ({ said }: Line): Array<Edit> =>
  said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));

const greeting = (clientId: string, historyId: string) =>
  ({
    case: "welcome",
    value: {
      you: { id: "bot", agent: { personId: "ann" } },
      clientId,
      historyId,
      position: 1,
      unreadUpTo: 0,
    },
  }) satisfies ReturnType<typeof welcome>;

const startOf = ({ digest }: Edit): Entry =>
  entryOf("A1/x", "bot 2/ann", () => ({
    case: "runStarted",
    value: {
      clientId: "A",
      number: 1,
      oldestOpenEdit: 1,
      digest,
      name: "Tidy up",
      plannedObjects: 0,
    },
  }));

async function working({ hasClosedTabs = false } = {}) {
  const store: Store = { records: new Map(), locks: new Set() };
  const device = newDevice(undefined, store);
  const { tab, line, lines, clock } = newWires(device);
  const closedTabs = hasClosedTabs ? { closedTabs: closedTabsOf(store) } : {};
  const canvas = await openOn(Plan, "plan-1", { ...tab, ...closedTabs });
  const server = await line(0);
  const first = stored(task("one"));

  server.tell(greeting("A", "history"));
  server.tell(entries(0, first));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);
  server.tell(entries(1, ...editsIn(server).map((start) => bytesOf(startOf(start)))));

  const run = await begun;

  return {
    ...{ canvas, run, server, device },
    restore: async (atOnce?: () => void) => {
      server.cut();
      clock.pass(patience.longestPauseMs);

      const again = await line(lines.length);

      again.tell(greeting("B", "restored"));
      again.tell(entries(0, first));
      atOnce?.();
      await sees(() => canvas.saveState().why, null);

      return again;
    },
  };
}

const over = "This belongs to a run that has ended, and nothing more of it is saved.";

test.each([
  ["a page", false],
  ["a page with closed tabs", true],
])("after a restore, nothing more of a run goes out from %s", async (_, hasClosedTabs) => {
  const { canvas, run, restore } = await working({ hasClosedTabs });
  const again = await restore();

  expect(await run.canvas.edit(Task.create({ title: "late" }))).toMatchObject({
    ...{ status: "refused", id: null, message: over },
  });
  await expect(run.end("finished")).rejects.toThrow("restored");
  expect(editsIn(again)).toEqual([]);
  expect(canvas.unsaved()).toEqual([]);

  void canvas.edit(Task.create({ title: "by hand" }));
  await sees(() => editsIn(again).map((edit) => edit.run), [0]);
});

test("the end of another run with the same number after a restore is not a stop of this one", async () => {
  const { canvas, run, restore } = await working();
  const again = await restore();

  again.tell(
    entries(
      1,
      bytesOf(started("B1/s", "other 2/ann", "Another run")),
      bytesOf(ended("B2/e", "other 2/ann", 2, "finished")),
    ),
  );
  await sees(() => canvas.runs().map(({ number, state }) => [number, state.case]), [[2, "ended"]]);
  expect(run.stopped.aborted).toBe(false);
});

test("nobody can send the work of an older run again after a restore", async () => {
  const { canvas, run, server, restore } = await working();
  const sent = run.canvas.edit(Task.create({ title: "sent" }));

  await sees(() => editsIn(server).length, 2);
  server.cut();

  const waits = run.canvas.edit(Task.create({ title: "waits" }));

  await sees(() => canvas.saveState().state, "on_this_device");

  const again = await restore();

  tellFound(again, notInLog, notInLog);
  expect(await sent).toMatchObject({ status: "refused", message: over });
  expect(await waits).toMatchObject({ status: "refused", message: over });

  for (const { id } of canvas.unsaved()) {
    expect(["refused", "undecided"]).toContain((await canvas.sendAgain(id)).status);
  }

  expect(canvas.unsaved().length).toBe(2);
  expect(editsIn(again)).toEqual([]);
});

test("a restore that arrives while work is sent again keeps it on the page", async () => {
  const { canvas, run, server, restore } = await working();
  const late = run.canvas.edit(Task.create({ title: "late" }));

  await sees(() => editsIn(server).length, 2);
  server.tell(refused(2, "unavailable"));
  expect(await late).toMatchObject({ status: "refused", code: "unavailable" });

  const [id = ""] = canvas.unsaved().map((each) => each.id);
  let answer: ReturnType<typeof canvas.sendAgain> | undefined;

  const again = await restore(() => {
    answer = canvas.sendAgain(id);
  });

  expect(await answer).toMatchObject({ status: "refused", id, message: over });
  expect(editsIn(again)).toEqual([]);
  expect(canvas.unsaved()).toMatchObject([{ id, message: over, canSendAgain: false }]);
});

test("the end of a run that nobody answered before a restore says that the run is over", async () => {
  const { run, server, restore } = await working();

  const ending = expect(run.end("finished")).rejects.toThrow(
    "its run is over since the canvas was set back",
  );

  await sees(() => editsIn(server).length, 2);

  const again = await restore();

  tellFound(again, cannotTell);
  await ending;
  expect(editsIn(again)).toEqual([]);
});

async function comesBack(unseen: Kept["unseen"] = []) {
  const kept: Kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 9 },
    ...{ edits: [], unseen },
  };

  const device = newDevice(kept);
  const { tab, line } = newWires(device);
  const canvas = await openOn(Plan, "plan-1", tab);
  const server = await line(0);

  return { canvas, server, device };
}

test("a run that starts as a restore arrives belongs to the new history", async () => {
  const { canvas, server } = await comesBack();

  server.tell(greeting("B", "restored"));
  server.tell(entries(0, stored(task("one"))));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);

  const [start] = editsIn(server);
  const made = start && startOf(start);

  if (made?.kind.case !== "runStarted") {
    throw new Error("the page sent no start");
  }

  const { number } = start ?? { number: 0 };

  server.tell(
    entries(
      1,
      bytesOf({
        ...made,
        kind: { ...made.kind, value: { ...made.kind.value, clientId: "B", number } },
      }),
    ),
  );

  const { canvas: agent } = await begun;

  void agent.edit(Task.create({ title: "new" }));
  await sees(
    () => editsIn(server).map(({ run, countsIn }) => [run, countsIn]),
    [
      [0, ""],
      [2, "restored"],
    ],
  );
});

test("work in a run that names no history does not get one when it is sent again", async () => {
  const changes = [set("one", "week", 5)];

  const edit = {
    ...{ clientId: "Z", number: 1, digest: new Uint8Array(32), changes, run: 2, countsIn: "" },
    ...madeAs("Z", 1),
  };

  const { canvas, server, device } = await comesBack([
    { edit, how: { state: "left" }, historyId: "restored" },
  ]);

  server.tell(greeting("B", "restored"));
  server.tell(entries(0, stored(task("one"))));
  await sees(() => canvas.saveState().why, null);

  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  device.isFull = true;
  expect(await canvas.sendAgain(keyFor("Z/1")), "on a full device").toMatchObject({
    status: "refused",
  });
  device.isFull = false;
  const again = server.said.at(-1)?.kind;

  if (again?.case !== "question") {
    expect.fail("Expected a fresh lookup");
  }

  const { editNumber, random } = again.value;
  server.tell({ case: "found", value: { editNumber, random, outcome: notInLog } });
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  void canvas.sendAgain(keyFor("Z/1"));
  await sees(() => editsIn(server).map(({ run, countsIn }) => [run, countsIn]), [[2, ""]]);
});

test("a change by hand is sent again after a restore, also when it names run 0 and a history", async () => {
  const changes = [set("one", "week", 5)];

  const edit = {
    ...{ clientId: "Z", number: 1, digest: new Uint8Array(32), changes, run: 0, countsIn: "old" },
    ...madeAs("Z", 1),
  };

  const { canvas, server } = await comesBack([
    { edit, how: { state: "left" }, historyId: "restored" },
  ]);

  server.tell(greeting("B", "restored"));
  server.tell(entries(0, stored(task("one"))));
  await sees(() => canvas.saveState().why, null);
  tellFound(server, notInLog);
  await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
  void canvas.sendAgain(keyFor("Z/1"));
  await sees(() => editsIn(server).map(({ run }) => run), [0]);
});

const byHand = {
  stop: { kind: { case: "endRun", value: { run: 2, reason: RunEnd.stopped } } },
  undo: { kind: { case: "undoRun", value: { run: 2 } } },
} as const;

function shows(server: Line, clientId: string, historyId: string): void {
  const { case: kind, value } = greeting(clientId, historyId);

  server.tell({ case: kind, value: { ...value, you: { id: "ann" }, position: 2 } });
  server.tell(entries(0, stored(task("one")), bytesOf(started("S1/s", "bot 2/ann", "A run"))));
}

async function comesBackWith(what: keyof typeof byHand, keptIn: string) {
  const edit: Edit = {
    ...{ clientId: "Z", number: 1, digest: new Uint8Array(32), changes: [] },
    ...{ run: 0, countsIn: "", ...madeAs("Z", 1), request: byHand[what] },
  };

  const { tab, line, lines, clock } = newWires(
    newDevice({
      ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 9 },
      edits: [],
      unseen: [{ edit, how: { state: "left" }, historyId: keptIn, undoMeans: undoMeaning }],
    }),
  );

  const canvas = await openOn(Plan, "plan-1", tab);

  const server = await line(0);

  shows(server, "A", "history");
  await sees(() => canvas.runs().length, 1);

  return {
    ...{ canvas, server },
    restore: async () => {
      server.cut();
      clock.pass(patience.longestPauseMs);

      const again = await line(lines.length);

      shows(again, "B", "restored");
      await sees(() => canvas.saveState().why, null);

      return again;
    },
  };
}

test.each([
  ["stop", "history"],
  ["undo", "history"],
  ["stop", ""],
  ["undo", ""],
] as const)(
  "a %s kept in the history '%s' is not sent again after a restore, when another run has its number",
  async (what, keptIn) => {
    const { canvas, restore } = await comesBackWith(what, keptIn);
    const again = await restore();

    let next: string | undefined;

    void canvas.sendAgain(keyFor("Z/1")).then((answer) => {
      next = answer.status === "undecided" ? answer.next : answer.status;
    });
    await sees(
      () => [editsIn(again).length, next],
      [0, "Look at the runs that the canvas has now."],
    );
  },
);

test.each(["stop", "undo"] as const)(
  "a %s that names no history does not get one when it is sent again",
  async (what) => {
    const { canvas, server } = await comesBackWith(what, "history");

    tellFound(server, notInLog);
    await sees(() => canvas.unsaved()[0]?.canSendAgain, true);
    void canvas.sendAgain(keyFor("Z/1"));
    await sees(() => editsIn(server).map(({ countsIn }) => countsIn), [""]);
  },
);

test("an agent's edit gets an answer when the device is full, and goes out again in its run", async () => {
  const { canvas, run, server, device } = await working();

  device.isFull = true;

  const answer = await run.canvas.edit(Task.create({ title: "late" }));

  expect(answer).toMatchObject({ status: "refused" });
  device.isFull = false;
  void canvas.sendAgain(answer.status === "refused" ? (answer.id ?? "") : "");
  await sees(
    () => editsIn(server).map((edit) => [edit.run, edit.countsIn]),
    [
      [0, ""],
      [2, "history"],
    ],
  );
});
