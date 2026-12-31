import { undoMeaning } from "../src/meaning.ts";
import { type Edit, type Entry, RunEnd } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  ended,
  entry,
  entryOf,
  fieldSet,
  started,
  set,
  withEdit,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import type { Kept } from "../src/client.ts";
import { historyOf, openOn, startRun } from "../src/inside.ts";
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

const startOf = ({ clientId, number, digest }: Edit): Entry =>
  entryOf(`${clientId}${number}/x`, "bot 2/ann", () => ({
    case: "runStarted",
    value: {
      clientId,
      number,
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
  let beforeCore: (() => Promise<void>) | undefined;

  const canvas = await openOn(Plan, "plan-1", {
    ...tab,
    ...closedTabs,
    openCore: async () => {
      if (beforeCore !== undefined) {
        await beforeCore();
      }

      return tab.openCore();
    },
  });

  const server = await line(0);
  const first = stored(task("one"));

  server.tell(greeting("A", "history"));
  server.tell(entries(0, first));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);
  const starts = editsIn(server).map((start) => bytesOf(startOf(start)));
  server.tell(entries(1, ...starts));

  const run = await begun;

  const nextLine = () => {
    clock.pass(patience.longestPauseMs);

    return line(lines.length);
  };

  async function welcomeAgain(more: ReadonlyArray<Uint8Array> = []) {
    const again = await nextLine();
    const { case: kind, value } = greeting("B", "restored");

    again.tell({ case: kind, value: { ...value, position: 1 + more.length } });
    again.tell(entries(0, first, ...more));

    return again;
  }

  return {
    ...{ canvas, run, server, device, nextLine, welcomeAgain },
    original: entries(0, first, ...starts),
    onOpening: (step: () => Promise<void>) => {
      beforeCore = step;
    },
    restore: async (atOnce?: () => void, ...more: ReadonlyArray<Uint8Array>) => {
      server.cut();

      const again = await welcomeAgain(more);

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

test("a run whose start is answered only after a restore belongs to the history before it", async () => {
  const { tab, line, clock } = newWires();
  const canvas = await openOn(Plan, "plan-1", tab);
  const server = await line(0);
  const first = stored(task("one"));

  server.tell(greeting("A", "history"));
  server.tell(entries(0, first));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);
  const { case: kind, value } = greeting("B", "restored");

  again.tell({ case: kind, value: { ...value, position: 2 } });
  again.tell(entries(0, first, ...editsIn(server).map((start) => bytesOf(startOf(start)))));

  const run = await begun;

  expect(run.history, "E11: it began before the restore").toBe("history");
  expect(run.stopped.reason).toBe("restored");
  expect(await run.canvas.edit(Task.create({ title: "late" }))).toMatchObject({
    ...{ status: "refused", id: null, message: over },
  });
  expect(editsIn(again)).toEqual([]);
});

async function startAcrossRestore(how: "fails to open" | "opens") {
  const { tab, line, lines, clock } = newWires();
  let hasMemory = true;

  const canvas = await openOn(Plan, "plan-1", {
    ...tab,
    openCore: async () => {
      if (!hasMemory) {
        throw new Error("no memory for a core");
      }

      return tab.openCore();
    },
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const nextLine = () => {
    clock.pass(patience.longestPauseMs);

    return line(lines.length);
  };

  const server = await line(0);
  const first = stored(task("one"));

  server.tell(greeting("A", "history"));
  server.tell(entries(0, first));

  const begun = startRun(canvas, { name: "Tidy up" });

  await sees(() => editsIn(server).length, 1);

  const starts = editsIn(server).map((start) => bytesOf(startOf(start)));

  server.cut();
  hasMemory = how === "opens";

  const next = await nextLine();

  next.tell(greeting("B", "restored"));
  next.tell(entries(0, first));

  if (how === "opens") {
    await sees(() => historyOf(canvas), { now: "restored", shown: "restored" });
    next.cut();
  } else {
    await sees(() => next.state, "closed");
    expect(historyOf(canvas)).toEqual({ now: "restored", shown: "history" });
    hasMemory = true;
  }

  const old = await nextLine();
  const { case: kind, value } = greeting(how === "opens" ? "C" : "A", "history");

  old.tell({ case: kind, value: { ...value, position: 2 } });
  old.tell(entries(0, first, ...starts));

  const run = await begun;

  expect(run).toMatchObject({ number: 2, history: "history" });
  expect(historyOf(canvas)).toEqual({ now: "history", shown: "history" });

  return { run, old };
}

test.each(["fails to open", "opens"] as const)(
  "a run that was starting is over when the restored canvas %s and the old server then confirms its start",
  async (how) => {
    const { run } = await startAcrossRestore(how);

    expect.soft(run.stopped.reason, "E11: the page has heard of the restore").toBe("restored");
    expect(() => run.canvas.list(Task)).toThrow("restored");
  },
);

test.each(["edit", "end"] as const)(
  "a run that was starting during a restore sends no %s to the old server",
  async (how) => {
    const { run, old } = await startAcrossRestore("fails to open");
    const inRun = () => editsIn(old).filter((edit) => edit.run === run.number);
    let isAnswered = false;

    const answered = () => {
      isAnswered = true;
    };

    const call =
      how === "edit" ? run.canvas.edit(Task.create({ title: "late" })) : run.end("finished");

    void call.then(answered, answered);
    await sees(() => isAnswered || inRun().length > 0, true);
    expect(inRun(), "sent by a run from before the restore").toEqual([]);
  },
);

test("the old run cannot read the restored canvas even if its code ignores the stop", async () => {
  const { canvas, run, restore } = await working();
  const [first = expect.fail("no task before the restore")] = run.canvas.list(Task);

  expect(run.canvas.get(Task, first.id)).toBe(first);
  expect(run.canvas.leftOut()).toBe(0);
  await restore();
  expect(canvas.list(Task)).toHaveLength(1);
  expect(() => run.canvas.get(Task, first.id)).toThrow("restored");
  expect(() => run.canvas.list(Task)).toThrow("restored");
  expect(() => run.canvas.leftOut()).toThrow("restored");
});

test("an idle run stops while the restored copy is still opening", async () => {
  const { canvas, run, onOpening, restore } = await working();
  const opening = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();

  onOpening(() => {
    opening.resolve();

    return ready.promise;
  });

  const restoring = restore();

  try {
    await opening.promise;
    await settle();
    expect(run.stopped.reason).toBe("restored");
    expect(historyOf(canvas)).toEqual({ now: "restored", shown: "history" });
  } finally {
    ready.resolve();
    await restoring;
  }
});

async function whileOpening() {
  const page = await working();
  const ready = Promise.withResolvers<void>();

  onTestFinished(() => ready.resolve());
  page.onOpening(() => ready.promise);
  page.server.cut();

  const next = await page.welcomeAgain();

  await sees(() => historyOf(page.canvas), { now: "restored", shown: "history" });

  const begun = startRun(page.canvas, { name: "Tidy up" });
  let error: unknown;

  begun.catch((cause: unknown) => {
    error = cause;
  });
  await settle();

  return { ...page, next, ready, begun, failure: () => error };
}

async function beganInNewHistory(
  line: Line,
  begun: Awaited<ReturnType<typeof whileOpening>>["begun"],
) {
  await sees(() => editsIn(line).length, 1);

  const [start = expect.fail("no start")] = editsIn(line);

  expect(start.madeIn).toBe("restored");
  line.tell(entries(1, bytesOf(startOf(start))));

  const run = await begun;

  expect(run).toMatchObject({ number: 2, history: "restored" });
  expect(run.stopped.aborted).toBe(false);
  expect(run.canvas.list(Task)).toHaveLength(1);
}

test("a new run asked for while the restored canvas opens waits, and begins there", async () => {
  const { next, ready, begun, failure } = await whileOpening();

  expect(failure()).toBeUndefined();
  expect(editsIn(next)).toEqual([]);
  ready.resolve();
  await beganInNewHistory(next, begun);
});

test("a new run cannot start in the old history if the restored canvas fails to open", async () => {
  const { run, canvas, ready, failure, device, onOpening, welcomeAgain } = await whileOpening();

  onOpening(async () => {});
  ready.reject(new Error("no memory for a core"));
  await sees(() => failure() !== undefined || (device.kept?.edits.length ?? 0) > 0, true);
  expect(device.kept?.edits).toEqual([]);
  expect(device.kept?.unseen).toEqual([]);
  expect(failure()).toMatchObject({ message: expect.stringContaining("did not open") });
  expect(run.stopped.reason).toBe("restored");
  await sees(() => canvas.saveState().why, "offline");

  const again = await welcomeAgain();

  await sees(() => canvas.saveState().why, null);
  await beganInNewHistory(again, startRun(canvas, { name: "Tidy up" }));
});

test.each(["read", "edit", "end"] as const)(
  "a run that a restore stopped cannot %s after an old server welcomes its page again",
  async (how) => {
    const { canvas, run, server, onOpening, nextLine, welcomeAgain, original } = await working();

    onOpening(() => Promise.reject(new Error("no memory for a core")));
    server.cut();

    const failed = await welcomeAgain();

    await sees(() => failed.state, "closed");
    expect(run.stopped.reason).toBe("restored");
    expect(historyOf(canvas)).toEqual({ now: "restored", shown: "history" });
    onOpening(async () => {});

    const old = await nextLine();
    const { case: kind, value } = greeting("A", "history");

    expect(old.said[0]?.kind).toMatchObject({ case: "hello", value: { position: 0 } });
    old.tell({ case: kind, value: { ...value, position: 2 } });
    old.tell(original);
    await sees(() => [historyOf(canvas).now, canvas.saveState().why], ["history", null]);
    expect(canvas.list(Task)).toHaveLength(1);
    expect(run.stopped.reason).toBe("restored");

    if (how === "read") {
      expect(() => run.canvas.list(Task)).toThrow("restored");

      return;
    }

    let answer: unknown;

    const call =
      how === "edit" ? run.canvas.edit(Task.create({ title: "late" })) : run.end("finished");

    void call.then(
      (result) => {
        answer = result ?? "ended";
      },
      (error: unknown) => {
        answer = error;
      },
    );
    await sees(() => answer !== undefined || editsIn(old).length > 0, true);
    expect(editsIn(old), "sent by a stopped run").toEqual([]);

    if (how === "edit") {
      expect(answer).toMatchObject({ status: "refused", id: null, message: over });
    } else {
      expect(answer).toMatchObject({ message: expect.stringContaining("restored") });
    }

    expect(canvas.unsaved()).toEqual([]);
  },
);

type Page = Awaited<ReturnType<typeof working>>;

const sentInRun = (line: Line) => editsIn(line).filter((edit) => edit.run === 2);

async function failsToFollow({ canvas, onOpening, welcomeAgain }: Page, line: Line) {
  onOpening(() => Promise.reject(new Error("no memory for a core")));
  line.cut();

  const failed = await welcomeAgain();

  await sees(() => failed.state, "closed");
  expect(historyOf(canvas)).toEqual({ now: "restored", shown: "history" });
  onOpening(async () => {});
}

async function reachesFirst(
  { canvas, nextLine, original }: Page,
  { more = [], unreadUpTo = 0 }: { more?: ReadonlyArray<Uint8Array>; unreadUpTo?: number } = {},
) {
  const line = await nextLine();
  const { case: kind, value } = greeting("A", "history");

  const [hello = expect.fail("no hello")] = line.said.flatMap((message) =>
    message.kind.case === "hello" ? [message.kind.value] : [],
  );

  line.tell({ case: kind, value: { ...value, position: 2 + more.length, unreadUpTo } });

  if (hello.position === 0) {
    line.tell(original);

    if (more.length > 0) {
      line.tell(entries(2, ...more));
    }
  }

  await sees(
    () => [historyOf(canvas), canvas.saveState().why],
    [{ now: "history", shown: "history" }, unreadUpTo > 0 ? "read_only" : null],
  );

  return line;
}

async function withFailedEnd() {
  const page = await working();
  const { canvas, run, server, device } = page;

  device.isFull = true;
  await expect(run.end("finished")).rejects.toThrow("could not keep");
  device.isFull = false;
  expect(sentInRun(server)).toEqual([]);
  expect(canvas.runs().map(({ number, state }) => [number, state.case])).toEqual([[2, "open"]]);
  expect(run.stopped.aborted).toBe(false);

  return page;
}

async function withPersonsStop(own: Page) {
  const stop = bytesOf(ended("S9/p", "ann", 2, "stopped"));

  await sees(() => own.canvas.runs().map(({ state }) => state.case), ["open"]);
  own.server.tell(entries(2, stop));
  await sees(() => own.canvas.runs().map(({ state }) => state.case), ["ended"]);
  expect(own.run.stopped.reason).toBe("stopped");
  expect(own.run.canvas.list(Task)).toHaveLength(1);

  return { ...own, more: [stop] };
}

async function whileReadOnly() {
  const page = await working();

  page.server.cut();

  const line = await reachesFirst(page, { unreadUpTo: 3 });

  await sees(() => page.run.stopped.reason === "read_only", true);

  return { ...page, line };
}

test("a run whose end failed still hears of a restore", async () => {
  const { run, restore } = await withFailedEnd();

  await restore();
  expect(run.stopped.reason).toBe("restored");
});

test("a run whose end failed still hears when a person stops it", async () => {
  await withPersonsStop(await withFailedEnd());
});

test.each(["read", "edit", "end"] as const)(
  "a run whose end failed cannot %s when its page is back at the old server after a restore",
  async (how) => {
    const page = await withFailedEnd();
    const { run } = page;

    await failsToFollow(page, page.server);

    const old = await reachesFirst(page);

    if (how === "read") {
      expect(() => run.canvas.list(Task)).toThrow("restored");

      return;
    }

    let isAnswered = false;

    const answered = () => {
      isAnswered = true;
    };

    const call =
      how === "edit" ? run.canvas.edit(Task.create({ title: "late" })) : run.end("finished");

    void call.then(answered, answered);
    await sees(() => isAnswered || sentInRun(old).length > 0, true);
    expect(sentInRun(old), "sent by a run from before the restore").toEqual([]);
  },
);

test("a run that a person stopped cannot read when its page is back at the old server after a restore", async () => {
  const page = await withPersonsStop(await working());

  await failsToFollow(page, page.server);
  expect(() => page.run.canvas.list(Task)).toThrow("restored");
  await reachesFirst(page, page);
  expect(() => page.run.canvas.list(Task)).toThrow("restored");
  expect(page.run.stopped.reason, "the first reason stays").toBe("stopped");
});

test("a run that stopped on a read-only canvas sends no end to the old server after a restore", async () => {
  const page = await whileReadOnly();

  await failsToFollow(page, page.line);

  const old = await reachesFirst(page, { unreadUpTo: 3 });
  let isAnswered = false;

  const answered = () => {
    isAnswered = true;
  };

  void page.run.end("failed").then(answered, answered);
  await sees(() => isAnswered || sentInRun(old).length > 0, true);
  expect(sentInRun(old), "sent by a run from before the restore").toEqual([]);
});

test("a run whose end failed goes on after a reconnect in the same history, and can end", async () => {
  const page = await withFailedEnd();
  const { run } = page;

  page.server.cut();

  const line = await reachesFirst(page);

  expect(run.stopped.aborted).toBe(false);
  expect(run.canvas.list(Task)).toHaveLength(1);

  const ending = run.end("finished");

  await sees(() => sentInRun(line).length, 1);

  const [{ clientId, number, digest } = expect.fail("no end")] = sentInRun(line);

  const end = entryOf(`${clientId}${number}/e`, "bot 2/ann", () => ({
    case: "runEnded",
    value: { clientId, number, oldestOpenEdit: 1, digest, run: 2, reason: RunEnd.finished },
  }));

  line.tell(entries(2, bytesOf(end)));
  await ending;
  expect(run.stopped.aborted, "its own end is not a stop").toBe(false);
});

test("a run whose end failed can still edit after a reconnect in the same history", async () => {
  const page = await withFailedEnd();

  page.server.cut();

  const line = await reachesFirst(page);

  void page.run.canvas.edit(Task.create({ title: "more" }));
  await sees(() => sentInRun(line).map(({ countsIn }) => countsIn), ["history"]);
  expect(page.run.stopped.aborted).toBe(false);
});

test("a run that a person stopped can still read after a reconnect in the same history", async () => {
  const page = await withPersonsStop(await working());

  page.server.cut();
  await reachesFirst(page, page);
  expect(page.run.canvas.list(Task)).toHaveLength(1);
  expect(page.run.stopped.reason).toBe("stopped");
});

test("a run that stopped on a read-only canvas still sends its end after a reconnect in the same history", async () => {
  const page = await whileReadOnly();

  page.line.cut();

  const line = await reachesFirst(page, { unreadUpTo: 3 });

  void page.run.end("failed").catch(() => {});
  await sees(() => sentInRun(line).length, 1);

  expect(sentInRun(line)[0]?.request?.kind).toMatchObject({ case: "endRun", value: { run: 2 } });
});

test.each(["reads", "edits", "ends"] as const)(
  "a run that %s as the restored copy opens stops before its listeners hear",
  async (how) => {
    const { canvas, run, onOpening, restore } = await working();
    let stopped: unknown;
    let read: string | undefined;
    let result: Promise<unknown> | undefined;

    onOpening(() => {
      if (how === "reads") {
        try {
          run.canvas.list(Task);
        } catch (error) {
          read = Error.isError(error) ? error.message : "";
        }
      } else if (how === "edits") {
        result = run.canvas.edit(Task.create({ title: "late" }));
      } else {
        result = expect(run.end("finished")).rejects.toThrow("restored");
      }

      stopped = run.stopped.reason;

      return Promise.resolve();
    });

    const next = await restore();

    if (how === "reads") {
      expect(read).toContain("restored");
    } else if (how === "edits") {
      expect(await result).toMatchObject({ status: "refused", id: null, message: over });
    } else {
      await result;
    }

    expect(stopped).toBe("restored");
    expect(canvas.unsaved()).toEqual([]);
    expect(editsIn(next)).toEqual([]);
  },
);

test("a saved edit of an old run returns no nodes from the restored canvas", async () => {
  const { canvas, run, server, restore } = await working();
  const [one = expect.fail()] = run.canvas.list(Task);
  const answer = run.canvas.edit(Task.update(one, { week: 4 }));

  await sees(() => editsIn(server).length, 2);

  const [start = expect.fail(), edit = expect.fail()] = editsIn(server);
  const changed = entry("A2/x", "bot 2/ann", [fieldSet("one", "week", 4, null)]);
  const saved = withEdit(changed, { digest: edit.digest });

  const again = await restore(
    undefined,
    bytesOf(startOf(start)),
    bytesOf(saved),
    stored(fieldSet("one", "title", "after", "one", "ann")),
  );

  expect(run.stopped.reason).toBe("restored");
  expect(canvas.list(Task)).toMatchObject([{ title: "after", week: 4 }]);
  expect(await answer).toEqual({ status: "saved", nodes: [null] });
  expect(editsIn(again)).toEqual([]);
});

test.each(["reads", "edits", "ends", "waits"] as const)(
  "a run that %s before the device has noted a restore hears of it at once",
  async (how) => {
    const { canvas, run, device, restore } = await working();
    const noted = Promise.withResolvers<void>();

    const restoring = restore(() => {
      device.slow = noted.promise;
    });

    try {
      await sees(() => historyOf(canvas), { now: "restored", shown: "history" });

      if (how === "reads") {
        expect(() => run.canvas.list(Task)).toThrow("restored");
      } else if (how === "edits") {
        expect(await run.canvas.edit(Task.create({ title: "late" }))).toMatchObject({
          ...{ status: "refused", id: null, message: over },
        });
      } else if (how === "ends") {
        await expect(run.end("finished")).rejects.toThrow("restored");
      }

      expect(run.stopped.reason).toBe("restored");
    } finally {
      noted.resolve();
      await restoring;
    }
  },
);

test("nothing from an old run goes into the new page's unsaved work, even an invalid change", async () => {
  const { canvas, run, restore } = await working();
  const [first = expect.fail()] = run.canvas.list(Task);

  await restore();
  expect(await run.canvas.edit(Task.update(first, { week: 54 }))).toMatchObject({
    ...{ status: "refused", id: null, message: over },
  });
  expect(canvas.unsaved()).toEqual([]);
});

test("the end of another run with the same number after a restore is not a stop of this one", async () => {
  const { canvas, run, restore } = await working();

  expect(run.stopped.aborted).toBe(false);

  const again = await restore();

  expect(run.stopped.reason).toBe("restored");
  again.tell(
    entries(
      1,
      bytesOf(started("B1/s", "other 2/ann", "Another run")),
      bytesOf(ended("B2/e", "other 2/ann", 2, "finished")),
    ),
  );
  await sees(() => canvas.runs().map(({ number, state }) => [number, state.case]), [[2, "ended"]]);
  expect(run.stopped.reason).toBe("restored");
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
  expect(run.stopped.reason).toBe("restored");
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
