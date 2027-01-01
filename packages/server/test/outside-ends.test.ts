import { createHook } from "node:async_hooks";

import type { Tab } from "@sanguine.build/client";
import { openOn, reviewState, startRun } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { decodeClientMessage, type Sender } from "@sanguine.build/proto/v1";
import { safeParse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { call, outside, stopMs } from "../src/budget.ts";
import { newCopies } from "../src/copies.ts";
import { openPasses } from "../src/passes.ts";
import { openReviews } from "../src/outside/reviews.ts";
import { endsWithin } from "../src/host.ts";
import { newShortIds } from "../src/outside/short-ids.ts";
import { nameRun, nameStop } from "../src/outside/stops.ts";
import {
  answered as toAnswer,
  edit,
  finish,
  inputs,
  read,
  start,
  suggest,
} from "../src/outside/tools.ts";
import { openOutsideRuns } from "../src/outside/work.ts";
import { newClock, type TestClock } from "../../room/test/harness.ts";
import { drive, newAgentTabs, sees, seesWith } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const claude = { agent: "Claude", task: "Move every task" };
const person = "ann";

const numberOf = (run: string): number => Number.parseInt(run, 10);

const stopIn = ({ text }: { readonly text: string }): string =>
  /"after_stop": "(\w+)"/u.exec(text)?.[1] ?? expect.fail(text);

function newGate() {
  const held: Array<() => void> = [];
  let state: "open" | "holds" | "cut" = "open";
  let loseAnswer = false;

  return {
    held,
    missNextAnswer: () => {
      loseAnswer = true;
    },
    hold: () => {
      state = "holds";
    },
    letGo: (then: "open" | "cut") => {
      state = then;
      held.splice(0).forEach((send) => {
        send();
      });
    },
    around: (tab: Tab): Tab => ({
      ...tab,
      connect: (events) => {
        let isSilent = false;

        const line = tab.connect({
          ...events,
          received: (message) => {
            if (!isSilent) {
              events.received(message);
            }
          },
        });

        return {
          ...line,
          send: (message) => {
            const read = decodeClientMessage(message);
            const isEdit = read.ok && read.value.kind.case === "edit";

            if (isEdit && loseAnswer) {
              isSilent = true;
              loseAnswer = false;
            }

            if (!isEdit || state === "open") {
              line.send(message);
            } else if (state === "holds") {
              held.push(() => {
                line.send(message);
              });
            }
          },
        };
      },
    }),
  };
}

async function openHost(clock?: TestClock) {
  const { openTab, silence, reopen, restore, readLog, fill, empty, stored } = await newAgentTabs(
    undefined,
    clock === undefined ? {} : { clock },
  );

  const problems: Array<string> = [];

  const ann = await openOn(Weeks, "weeks", openTab("weeks", { id: person }));

  onTestFinished(() => ann[Symbol.asyncDispose]());
  await ann.loaded;
  await ann.edit(Task.create({ title: "Paint", week: 1 }));

  const openProcess = (quietMs = 60_000, drop?: () => Promise<void>) => {
    const gate = newGate();
    const copiesOf = newCopies();

    const runs = openOutsideRuns({
      ...{ quietMs, note: () => {} },
      ...(clock === undefined ? null : { clock }),
      report: ({ message }) => {
        problems.push(message);
      },
      openCanvas: async (canvas, sender) => {
        const live = await openOn(canvas, canvas.name, {
          ...gate.around(openTab(canvas.name, sender)),
          copies: copiesOf(canvas),
        });

        return Object.assign(live, drop && { drop });
      },
    });

    onTestFinished(() =>
      clock === undefined ? runs[Symbol.asyncDispose]() : drive(clock, runs[Symbol.asyncDispose]()),
    );

    const at = { runs, canvas: Weeks, person };

    return {
      ...{ runs, gate, at },
      start: (afterStop?: string) =>
        start(at, { ...claude, ...(afterStop === undefined ? null : { after_stop: afterStop }) }),
      begin: async () => {
        const started = await runs.start(Weeks, { ...claude, person, afterStop: undefined });

        if (started.tag !== "started") {
          return expect.fail(started.tag);
        }

        const { work } = started;

        await read(at, { run: work.name, type: "task", where: {}, place: false });

        return work;
      },
    };
  };

  return {
    ...{ ann, problems, openTab, silence, reopen, restore, readLog, openProcess, fill, empty },
    ...{ stored, clock },
  };
}

const make = (run: string, week = 3) => ({
  run,
  changes: [{ create: "task", as: "lamps", set: { title: "Lamps", week } }],
});

const isTimer = (resource: object): resource is NodeJS.Timeout => "hasRef" in resource;

test("a run that waits for its agent keeps no process alive", async () => {
  const quietMs = 54_321;
  const timers: Array<NodeJS.Timeout> = [];

  const hook = createHook({
    init: (_id, type, _trigger, resource) => {
      if (type === "Timeout" && isTimer(resource)) {
        timers.push(resource);
      }
    },
  }).enable();

  onTestFinished(() => void hook.disable());

  const { openProcess } = await openHost();

  await openProcess(quietMs).begin();

  const waiting = timers.filter(
    (timer) => "_idleTimeout" in timer && timer._idleTimeout === quietMs,
  );

  expect(waiting.length).toBeGreaterThan(0);
  expect(waiting.filter((timer) => timer.hasRef())).toEqual([]);
});

const claimsNothing = /not saved|nothing of this call was saved/iu;

test("finish still counts open suggestions after somebody else loses access", async () => {
  const { rooms, openTab } = await newAgentTabs();
  const copies = newCopies();

  const openCanvas = (canvas: AnyCanvas, sender: Sender) =>
    openOn(canvas, canvas.name, { ...openTab(canvas.name, sender), copies: copies(canvas) });

  const { visit } = openReviews(
    rooms,
    openPasses(Date.now),
    false,
    [Weeks],
    [{ name: person }],
    openCanvas,
  );

  await using runs = openOutsideRuns({
    openCanvas,
    note: () => {},
    report: (problem) => {
      throw problem;
    },
  });

  const at = { runs, canvas: Weeks, person, visit };
  const started = await runs.start(Weeks, { ...claude, person, afterStop: undefined });

  if (started.tag !== "started") {
    return expect.fail(started.tag);
  }

  const { work } = started;
  const run = work.name;
  const reply = await suggest(at, { ...make(run), why: "Add lamps" });
  expect(reply.text).toContain("waiting for review");

  const end = await rooms.endAccess("weeks", {
    personId: "ben",
    by: "operator",
    endsRuns: true,
    requestId: new Uint8Array(16),
  });

  if (end.tag !== "stored") {
    return expect.fail(end.tag);
  }

  await sees(() => reviewState(work.live).position, end.position);
  expect((await finish(at, { run })).text).toContain("Suggestions waiting for review: 1.");
});

test.each(["quiet", "closing"] as const)(
  "an edit that is stored and has no answer when its run ends (%s) is not called unsaved",
  async (why) => {
    const clock = newClock();
    const { silence, readLog, stored, openProcess } = await openHost(clock);
    const { runs, at, begin } = openProcess(why === "quiet" ? 300 : 60_000);
    const { name: run } = await begin();
    const before = stored();

    silence();

    const answered = edit({ ...at, editMs: 20 }, make(run));
    await sees(() => stored() > before, true);

    if (why === "quiet") {
      clock.pass(300);
    }

    await drive(clock, runs[Symbol.asyncDispose]());

    const { text } = await answered;

    expect(text).toMatch(/^Not known/u);
    expect(text).not.toMatch(claimsNothing);

    const later = await edit(at, make(run));

    expect(later.text).toContain("run_ended");
    expect(later.text).not.toMatch(claimsNothing);
    expect(later.text).toContain("Calls that nobody knows the end of: 1.");
    expect(later.text).toContain("cannot prove");
    expect((await drive(clock, readLog()))[2]).toBe("3: Claude 2 for ann, edit");
  },
);

test("an edit that throws after it was saved is not called unsaved, and the next one works", async () => {
  const { ann, problems, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const { name: run, canvas, nodes } = await begin();
  const update = nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const save = canvas.edit;

  Object.assign(canvas, {
    edit: async (...given: Parameters<typeof save>) => {
      await save(...given);
      throw new Error("the canvas has another type of node under an id of this edit");
    },
  });

  const { text } = await edit(at, make(run));

  expect(text).toMatch(/^Not known/u);
  expect(text).not.toMatch(claimsNothing);
  expect(problems).toEqual(["nobody knows the end of an edit"]);
  Object.assign(canvas, { edit: save });
  expect(await toAnswer(() => edit(at, make(run)))).toMatchObject({
    ...{ tag: "invalid", text: expect.stringContaining("Nobody knows if an earlier call made") },
  });
  expect(await edit(at, { run, changes: [{ update, set: { week: 4 } }] })).toMatchObject({
    tag: "done",
  });
  await sees(
    () =>
      ann
        .list(Task)
        .map(({ title, week }) => `${title} ${week}`)
        .toSorted(),
    ["Lamps 3", "Paint 4"],
  );
});

test("a refused edit that stays on the list is still answered, and the next one works", async () => {
  const { problems, openProcess } = await openHost();

  const { at, begin } = openProcess(undefined, async () => {
    throw new Error("the device is away");
  });

  const { name: run } = await begin();

  expect(await edit(at, make(run, 99))).toMatchObject({
    ...{ tag: "refused", text: expect.stringContaining("Not saved: invalid.") },
  });
  expect(problems).toEqual(["the device is away"]);
  expect(await edit(at, make(run))).toMatchObject({ tag: "done" });
});

test("E15: a delayed changed answer leaves a concurrent placement read current", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();
  const run = work.name;
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const [task = expect.fail("missing task")] = ann.list(Task);
  await ann.edit(Task.update(task, { week: 20 }));
  await sees(() => work.live.get(Task, task.id)?.week, 20);
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const drop = work.drop;
  Object.assign(work, {
    drop: async (id: string) => {
      await drop(id);
      paused.resolve();
      await resume.promise;
    },
  });
  const pending = edit(at, { run, changes: [{ update, set: { week: 3 } }] });
  await paused.promise;
  const row = await read(at, { run, type: "task", where: {}, place: true });
  await ann.edit(Task.update(task, { week: 21 }));
  await sees(() => work.live.get(Task, task.id)?.week, 21);
  resume.resolve();
  const fresh = /"(n1\.[\w-]+)"/u.exec(row.text)?.[1] ?? expect.fail(row.text);
  const refusal = await pending;
  expect(refusal.text).toContain("Read these nodes separately: n1.");
  expect(refusal.text).not.toContain('["n1"');
  expect(await edit(at, { run, changes: [{ update: fresh, set: { x: 50 } }] })).toMatchObject({
    tag: "done",
  });
  await sees(() => ann.get(Task, task.id)?.x, 50);
});

test("refused edits do not fill the list of the run", async () => {
  const { openProcess } = await openHost();
  const { at, begin } = openProcess();
  const { name: run, live } = await begin();

  for (let count = 0; count < 505; count += 1) {
    await edit(at, make(run, 99));
  }

  expect(live.unsaved()).toEqual([]);
  expect(await edit(at, make(run))).toMatchObject({ tag: "done" });
});

test.each([
  { then: "open", how: "and its end is saved" },
  { then: "cut", how: "and the server dies before its end is saved" },
] as const)(
  "a start that a Stop overtakes is no answer to that Stop after a restart, $how",
  async ({ then }) => {
    const clock = newClock();
    const { ann, reopen, openProcess } = await openHost(clock);
    const before = openProcess();
    const { name: run } = await before.begin();

    before.gate.hold();

    const raced = before.start();

    await sees(() => before.gate.held.length, 1);
    expect(await ann.stop(numberOf(run))).toEqual({ status: "saved" });

    const stop = ann
      .runs()
      .flatMap(({ number, state }) =>
        number === numberOf(run) && state.case === "ended" ? [state.position] : [],
      )[0];

    before.gate.letGo(then);

    if (then === "open") {
      const refusal = stopIn(await raced);

      expect(stopIn(await before.start())).toBe(refusal);
    }

    await sees(
      () => ann.runs().map(({ number, state }) => [number > (stop ?? 0), state.case]),
      [
        [true, then === "open" ? "ended" : "open"],
        [false, "ended"],
      ],
    );
    await drive(clock, before.runs[Symbol.asyncDispose]());
    await drive(clock, reopen());

    const after = openProcess();

    const name = stopIn(await after.start());

    expect((await after.start(run)).text).toContain("stopped_by_person");
    expect(await after.start(name)).toMatchObject({ tag: "done" });
    expect(await after.start()).toMatchObject({ tag: "done" });
  },
);

test.each(["in the same process", "after a restart"] as const)(
  "work of the same agent and person that never named the Stop does not answer it, %s",
  async (when) => {
    const { ann, openTab, openProcess } = await openHost();
    const before = openProcess();
    const { name: run } = await before.begin();

    await ann.stop(numberOf(run));

    const name = stopIn(await before.start());

    await using other = await openOn(
      Weeks,
      "weeks",
      openTab("weeks", { id: claude.agent, agent: { personId: person } }),
    );

    const { canvas, end } = await startRun(other, { name: "Asked for on the page" });

    expect(await canvas.edit(Task.create({ title: "Lamps", week: 3 }))).toMatchObject({
      status: "saved",
    });
    await end("finished");
    await sees(() => ann.runs()[0]?.state, expect.objectContaining({ reason: "finished" }));

    const now = when === "after a restart" ? openProcess() : before;

    expect(stopIn(await now.start())).toBe(name);
    expect(await now.start(name)).toMatchObject({ tag: "done" });
    expect(await now.start()).toMatchObject({ tag: "done" });
  },
);

test("a start kept by a restore comes too late for the outside agent, without an error ending it", async () => {
  const clock = newClock();
  const { ann, restore, openProcess, problems } = await openHost(clock);
  const { runs, gate } = openProcess();

  gate.missNextAnswer();

  const starting = runs.start(Weeks, { ...claude, person, afterStop: undefined });

  await sees(() => ann.runs()[0]?.number, 2);
  await drive(clock, restore(2));
  await drive(clock, starting);
  expect(await starting).toEqual({ tag: "late" });
  expect(problems).toEqual([]);
  expect(ann.runs()).toMatchObject([{ number: 2, state: { case: "open" } }]);
});

test("after a restore, neither a Stop nor a run of before counts for the new one with its number", async () => {
  const clock = newClock();
  const { ann, restore, openProcess } = await openHost(clock);
  const { at, runs, start: begins, begin } = openProcess();

  const stopFirst = async () => {
    const { name: run } = await begin();

    await ann.stop(numberOf(run));

    const name = stopIn(await begins());
    const [{ number, state } = expect.fail("there is no run")] = ann.runs();

    return { run, name, places: [number, state.case === "ended" && state.position] };
  };

  const before = await stopFirst();

  expect(await begins(before.name)).toMatchObject({ tag: "done" });
  await drive(clock, restore(1));
  await seesWith(clock, () => ann.runs().length, 0);

  const { name: open } = await begin();

  expect(numberOf(open)).toBe(numberOf(before.run));

  const stale = [
    await edit(at, make(before.run)),
    await read(at, { run: before.run, type: "task", where: {}, place: false }),
    await finish(at, { run: before.run }),
  ];

  for (const { tag, text } of stale) {
    expect({ tag, text }).toMatchObject({
      tag: "refused",
      text: expect.stringContaining("run_ended"),
    });
  }

  expect(ann.runs()).toMatchObject([{ number: numberOf(open), state: { case: "open" } }]);
  expect(ann.list(Task)).toHaveLength(1);
  expect(await edit(at, make(open))).toMatchObject({ tag: "done" });
  await drive(clock, restore(1));
  await seesWith(clock, () => ann.runs().length, 0);
  await seesWith(
    clock,
    () => runs.find(Weeks, person, open),
    expect.objectContaining({ why: "restored" }),
  );

  const after = await stopFirst();

  expect(after.places).toEqual(before.places);
  expect(after.name).not.toBe(before.name);
  expect(stopIn(await begins(before.name))).toBe(after.name);
  expect(await begins(after.name)).toMatchObject({ tag: "done" });
});

test("the name of a Stop fits no other one at its place in the same history", () => {
  const who = { canvas: "weeks", history: "one", agent: "Claude", person };
  const stop = { position: 3, at: 1000 };
  const name = nameStop(who, stop);

  const others = [
    nameStop({ ...who, canvas: "years" }, stop),
    nameStop({ ...who, history: "two" }, stop),
    nameStop({ ...who, agent: "Codex" }, stop),
    nameStop({ ...who, person: "ben" }, stop),
    nameStop(who, { ...stop, position: 4 }),
    nameStop(who, { ...stop, at: 1001 }),
  ];

  expect(nameStop({ ...who }, { ...stop })).toBe(name);
  expect(new Set([name, ...others]).size).toBe(7);
});

test("a restore alone, without another time, gives a run another name", () => {
  const run = { number: 2, startedAt: 1000 };

  expect(nameRun("one", { ...run })).toBe(nameRun("one", run));
  expect(nameRun("two", run)).not.toBe(nameRun("one", run));
});

test("a start that is late leaves no open canvas and no place taken, and says that a run can still come", async () => {
  const clock = newClock();
  const { openTab, openProcess } = await openHost(clock);
  const { at } = openProcess();
  let closed = 0;

  await using runs = openOutsideRuns({
    ...{ startMs: 50, note: () => {}, report: () => {}, clock },
    openCanvas: async (canvas, sender) => {
      const tab = openTab(canvas.name, sender);

      const live = await openOn(canvas, canvas.name, {
        ...tab,
        connect: () => ({ send: () => {}, close: () => {} }),
      });

      const close = live[Symbol.asyncDispose];

      return Object.assign(live, {
        [Symbol.asyncDispose]: async () => {
          closed += 1;
          await close();
        },
      });
    },
  });

  for (let count = 0; count <= outside.open; count += 1) {
    const { text } = await drive(clock, start({ ...at, runs }, claude));

    expect(text).toContain("unavailable");
    expect(text).toContain("A run may still appear on the canvas.");
    await sees(() => closed, count + 1);
  }
});

test("a start with a lost reply releases its canvas even after the journal stored it", async () => {
  const clock = newClock();
  const { openTab, silence, readLog } = await openHost(clock);
  let closed = false;

  await using runs = openOutsideRuns({
    ...{ startMs: 1000, note: () => {}, report: () => {}, clock },
    openCanvas: async (canvas, sender) => {
      const live = await openOn(canvas, canvas.name, openTab(canvas.name, sender));
      await live.loaded;
      silence();
      const close = live[Symbol.asyncDispose];

      return Object.assign(live, {
        [Symbol.asyncDispose]: async () => {
          await close();
          closed = true;
        },
      });
    },
  });

  const answer = await drive(clock, start({ runs, canvas: Weeks, person }, claude));

  expect(answer.text).toContain("unavailable");
  await seesWith(clock, () => closed, true);
  expect((await drive(clock, readLog()))[1]).toMatch(/^2: Claude .*starts "Move every task"$/u);
});

test("H9: releasing a hold during the wait cannot save either queued copy", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();
  const sibling = await begin();
  const submit = work.canvas.edit;
  let submissions = 0;
  Object.assign(work.canvas, {
    edit: (...changes: Parameters<typeof submit>) => {
      submissions += 1;

      return submit(...changes);
    },
  });
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail();
  const [task = expect.fail()] = ann.list(Task);
  const hold = ann.hold([task.id]);
  await sees(hold.isGranted, true);
  const waiting = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();

  const waitForHold = () => {
    waiting.resolve();

    return resume.promise;
  };

  const change = () =>
    toAnswer(() =>
      edit({ ...at, waitForHold }, { run: work.name, changes: [{ update, set: { week: 3 } }] }),
    );

  const first = change();
  await waiting.promise;
  expect(work.live.unsaved()).toEqual([]);
  const queued = change();
  hold.letGo();
  expect((await edit(at, make(sibling.name))).tag).toBe("done");
  resume.resolve();
  expect((await first).text).toContain("Not saved: held");
  expect((await queued).text).toContain("stale_observation");
  expect(submissions).toBe(1);
  expect(ann.get(Task, task.id)?.week).toBe(1);
});

test("H9: Stop cancels the wait for a hold", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail();
  const [task = expect.fail()] = ann.list(Task);
  const hold = ann.hold([task.id]);
  await sees(hold.isGranted, true);
  const waiting = Promise.withResolvers<void>();

  const waitForHold = (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
      waiting.resolve();
    });

  const pending = edit(
    { ...at, waitForHold },
    {
      run: work.name,
      changes: [{ update, set: { week: 3 } }],
    },
  );

  await waiting.promise;
  expect(await ann.stop(numberOf(work.name))).toEqual({ status: "saved" });
  expect((await pending).text).toContain("A person stopped your work.");
  hold.letGo();
});

test("H9: held details name only submitted nodes, in call order, at most eight", async () => {
  const { ann, openProcess } = await openHost();
  await ann.edit(
    Array.from({ length: 10 }, (_, i) => Task.create({ title: `Task ${i}`, week: 1 })),
  );
  const { at, begin } = openProcess();
  const work = await begin();
  const run = work.name;
  const ids = Array.from({ length: 11 }, (_, i) => work.nodes.find(`n${i + 1}`) ?? expect.fail());
  const details = ids.map(({ id }) => ({ node: id, by: { id: "private holder" }, leftMs: 12_345 }));

  for (const held of [undefined, [], details.slice(10), details]) {
    await read(at, { run, type: "task", where: {}, place: false });

    const changes = ids
      .slice(0, 10)
      .reverse()
      .map(({ observation }) => ({
        update: observation?.ref ?? expect.fail(),
        set: { week: 2 },
      }));

    Object.assign(work.canvas, {
      edit: async () => ({ status: "refused", code: "held", id: null, held }),
    });
    const { text } = await edit({ ...at, waitForHold: async () => {} }, { run, changes });
    expect(text).toContain("Not saved: held.");
    expect(text).not.toMatch(/private holder|12345|n11|n\d+\./u);

    if (held === details) {
      expect(text).toContain('["n10","n9","n8","n7","n6","n5","n4","n3"]');
    } else {
      expect(text).not.toMatch(/n\d+/u);
    }

    expect(ids.slice(0, 10).every(({ observation }) => observation === undefined)).toBe(true);
    expect(ids[10]?.observation).toBeDefined();
  }
});

test("E15: a held retry and a queued edit both recheck the reference after waiting", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();
  const run = work.name;
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const [task = expect.fail("missing task")] = ann.list(Task);
  const hold = ann.hold([task.id]);

  await sees(hold.isGranted, true);

  const waiting = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();

  const waitForHold = () => {
    waiting.resolve();

    return resume.promise;
  };

  const change = () =>
    toAnswer(() => edit({ ...at, waitForHold }, { run, changes: [{ update, set: { week: 3 } }] }));

  const first = change();

  await waiting.promise;
  expect(work.live.unsaved()).toEqual([]);
  const queued = change();
  hold.letGo();
  await ann.edit(Task.update(task, { week: 20 }));
  await sees(() => work.live.get(Task, task.id)?.week, 20);
  expect((await read(at, { run, type: "task", where: {}, place: false })).text).toContain(
    '"week":20',
  );
  resume.resolve();

  for (const answer of await Promise.all([first, queued])) {
    expect(answer.text).toContain("stale_observation");
  }

  expect(ann.get(Task, task.id)?.week).toBe(20);
});

test("E15: a blocked edit cannot give a read an optimistic value before a refusal", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin, gate } = openProcess();
  const work = await begin();
  const run = work.name;
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const [task = expect.fail("missing task")] = ann.list(Task);
  const query = { run, type: "task", where: {}, place: false };
  gate.hold();
  const pending = edit(at, { run, changes: [{ update, set: { week: 3 } }] });
  await sees(() => gate.held.length, 1);
  const during = await read(at, query);
  const current = work.nodes.find("n1")?.observation?.ref;
  expect(await ann.edit(Task.update(task, { week: 20 }))).toMatchObject({ status: "saved" });
  gate.letGo("open");
  const answer = await pending;
  expect(answer.text).toContain("Not saved: changed.");
  expect(ann.get(Task, task.id)?.week).toBe(20);
  expect(during.text).toContain("Not done: busy.");
  expect(during.text).not.toContain("canvas-data");
  expect(current).toBe(update);
  expect((await read(at, query)).text).toContain('"week":20');
});

test("a timed-out edit can be refused even when another writer saved identical values", async () => {
  const clock = newClock();
  const { ann, openProcess, readLog } = await openHost(clock);
  const { at, begin, gate } = openProcess();
  const work = await begin();
  const run = work.name;
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const [task = expect.fail("missing task")] = ann.list(Task);
  const query = { run, type: "task", where: {}, place: false };
  gate.hold();

  const waiting = await edit(
    { ...at, editMs: 10 },
    { run, changes: [{ update, set: { week: 3 } }] },
  );

  await sees(() => gate.held.length, 1);
  const during = await read(at, query);
  await ann.edit(Task.update(task, { week: 3 }));
  gate.letGo("open");
  await work.saving;
  expect(waiting.text).toContain("Not known yet");
  expect(waiting.text).toContain("cannot prove");
  expect(during.text).toContain("Not done: busy.");
  expect((await read(at, query)).text).toContain('"week":3');
  expect(work.tally.saved).toBe(0);
  expect(
    (await drive(clock, readLog())).filter(
      (line) => line.includes("Claude") && line.endsWith(", edit"),
    ),
  ).toEqual([]);
});

test("an undecided outcome gives no proof from matching values or from the final count", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();
  const run = work.name;
  const update = work.nodes.find("n1")?.observation?.ref ?? expect.fail("missing read");
  const [task = expect.fail("missing task")] = ann.list(Task);
  await ann.edit(Task.update(task, { week: 3 }));
  await sees(() => work.live.get(Task, task.id)?.week, 3);
  Object.assign(work.canvas, {
    edit: async () => ({ status: "undecided", id: "unknown", message: "lost", next: "wait" }),
  });
  const answer = await edit(at, { run, changes: [{ update, set: { week: 3 } }] });
  expect(answer.text).toContain("cannot prove");
  expect(work.nodes.find("n1")?.observation).toBeUndefined();
  expect((await read(at, { run, type: "task", where: {}, place: false })).text).toContain(
    '"week":3',
  );
  expect((await finish(at, { run })).text).toContain("cannot prove");
});

test("an edit behind one without an answer says that it did nothing", async () => {
  const { openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();

  const blocked = Promise.withResolvers<void>();
  Object.assign(work, { saving: blocked.promise });
  const result = await edit({ ...at, editMs: 50 }, make(work.name));
  blocked.resolve();
  expect(result.text).toMatch(/^Not done: busy\. .* This call did nothing\./u);
});

test("a run that has met too many nodes makes no more, and remembers no more names", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const work = await begin();

  Object.assign(work, { nodes: newShortIds(1) });

  const two = [
    { create: "task", as: "one", set: { title: "One", week: 1 } },
    { create: "task", as: "two", set: { title: "Two", week: 1 } },
  ];

  expect((await toAnswer(() => edit(at, { run: work.name, changes: two }))).text).toContain(
    "too_many_nodes",
  );
  expect(work.made.size).toBe(0);
  expect(ann.list(Task)).toHaveLength(1);
  expect(await edit(at, { run: work.name, changes: two.slice(0, 1) })).toMatchObject({
    tag: "done",
  });
  expect(
    (await toAnswer(() => edit(at, { run: work.name, changes: two.slice(1) }))).text,
  ).toContain("too_many_nodes");
});

test("S13: undo after a person stopped the run keeps the original Stop after replay", async () => {
  const { ann, openProcess } = await openHost();
  const { at, start: begins, begin } = openProcess();
  const { name: run } = await begin();
  const [{ id } = expect.fail("there is no task")] = ann.list(Task);

  const row = await read(at, { run, type: "task", where: {}, place: false });
  const update = /"(n1\.[\w-]+)"/u.exec(row.text)?.[1] ?? expect.fail(row.text);
  await edit(at, { run, changes: [{ update, set: { week: 4 } }] });
  await sees(() => ann.get(Task, id)?.week, 4);
  await ann.stop(numberOf(run));

  const first = stopIn(await begins());

  expect(await ann.undo(numberOf(run))).toMatchObject({ status: "saved" });

  expect(stopIn(await begins())).toBe(first);
  const restarted = openProcess();
  expect(stopIn(await restarted.start())).toBe(first);
  expect(await restarted.start(first)).toMatchObject({ tag: "done" });
});

test.each(["finished", "failed", "open"] as const)(
  "S13: replay knows whether undo stopped a run (%s)",
  async (state) => {
    const { ann, openTab, openProcess } = await openHost();

    await using other = await openOn(
      Weeks,
      "weeks",
      openTab("weeks", { id: claude.agent, agent: { personId: person } }),
    );

    const { canvas, number, end } = await startRun(other, { name: "Move task" });
    const [task = expect.fail("missing task")] = canvas.list(Task);
    expect(await canvas.edit(Task.update(task, { week: 4 }))).toMatchObject({ status: "saved" });

    if (state !== "open") {
      await end(state);
    }

    await sees(() => ann.runs()[0]?.canUndo, true);
    expect(await ann.undo(number)).toMatchObject({ status: "saved" });
    const now = openProcess();
    const answer = await now.start();

    if (state === "open") {
      expect(answer.text).toContain("stopped_by_person");
      expect(await now.start(stopIn(answer))).toMatchObject({ tag: "done" });
    } else {
      expect(answer.tag).toBe("done");
    }
  },
);

test("S8: finish closes admission while the previous edit waits for an answer", async () => {
  const clock = newClock();
  const { ann, openProcess, readLog } = await openHost(clock);
  const { at, begin, gate } = openProcess();
  const { name: run } = await begin();
  gate.hold();
  const pending = edit(at, make(run));
  await sees(() => gate.held.length, 1);
  const ending = Promise.resolve(finish(at, { run }));

  try {
    expect(
      await drive(clock, endsWithin(stopMs + 500, ending, clock)),
      "finish has its own deadline",
    ).toBe(true);
    expect((await ending).text).toContain("not confirmed");
    expect((await ending).text).toContain("Calls that nobody knows the end of: 1.");
    expect((await edit(at, make(run, 4))).text).toContain("run_ended");
    expect(ann.runs()[0]?.state.case).toBe("open");
  } finally {
    gate.letGo("open");
  }

  expect((await pending).tag).toBe("done");
  await seesWith(
    clock,
    () => ann.runs()[0]?.state,
    expect.objectContaining({ reason: "finished" }),
  );
  const log = await drive(clock, readLog());
  expect(log.filter((line) => line.includes("ends 2"))).toHaveLength(1);
  expect(log.filter((line) => line.includes("Claude") && line.endsWith(", edit"))).toHaveLength(1);
});

test("S8: a late end stays pending until the room stores it once", async () => {
  const clock = newClock();
  const { ann, openProcess, readLog } = await openHost(clock);
  const { at, begin, gate } = openProcess();
  const { name: run } = await begin();
  gate.hold();
  const ending = finish(at, { run });
  await sees(() => gate.held.length, 1);
  const answer = await drive(clock, ending);
  const repeated = await drive(clock, finish(at, { run }));
  expect(ann.runs()[0]?.state.case).toBe("open");
  gate.letGo("open");
  expect(answer.tag).toBe("refused");
  expect(answer.text).toContain("not confirmed");
  expect(repeated.text).toContain("not confirmed");
  await seesWith(
    clock,
    () => ann.runs()[0]?.state,
    expect.objectContaining({ reason: "finished" }),
  );
  expect((await drive(clock, readLog())).filter((line) => line.includes("ends 2"))).toHaveLength(1);
});

test("S8: closing cancels a pending end without claiming it was stored", async () => {
  const clock = newClock();
  const { ann, openProcess } = await openHost(clock);
  const { at, begin, gate, runs } = openProcess();
  const { name: run } = await begin();
  gate.hold();
  const ending = finish(at, { run });
  await sees(() => gate.held.length, 1);
  await drive(clock, runs[Symbol.asyncDispose]());
  gate.letGo("cut");
  expect((await drive(clock, ending)).text).toContain("not confirmed");
  expect(ann.runs()[0]?.state.case).toBe("open");
});

test("S8: after a full disk delays finish, the same end goes through when space returns", async () => {
  const clock = newClock();
  const { ann, openProcess, fill, empty, readLog } = await openHost(clock);
  const { at, begin } = openProcess();
  const { name: run } = await begin();
  fill();
  const answer = await drive(clock, finish(at, { run }));
  empty();
  expect(answer.text).toContain("not confirmed");
  await seesWith(
    clock,
    () => ann.runs()[0]?.state,
    expect.objectContaining({ reason: "finished" }),
  );
  expect((await drive(clock, readLog())).filter((line) => line.includes("ends 2"))).toHaveLength(1);
});

test("S8: a person stopping a pending finish does not confirm it", async () => {
  const { ann, openProcess } = await openHost();
  const { at, begin, gate } = openProcess();
  const { name: run } = await begin();
  gate.hold();
  const ending = finish(at, { run });
  await sees(() => gate.held.length, 1);
  expect(await ann.stop(numberOf(run))).toMatchObject({ status: "saved" });
  gate.letGo("open");
  expect((await ending).text).toContain("not confirmed");
  expect(ann.runs()[0]?.state).toMatchObject({ case: "ended", reason: "stopped" });
  expect((await openProcess().start()).text).toContain("stopped_by_person");
});

test("S8: an end stored without a reply stays unconfirmed", async () => {
  const clock = newClock();
  const { silence, readLog, openProcess } = await openHost(clock);
  const { at, begin, runs } = openProcess();
  const { name: run } = await begin();
  silence();
  const answer = await drive(clock, finish(at, { run }));
  expect(answer.tag).toBe("refused");
  expect(answer.text).toContain("not confirmed");
  await drive(clock, runs[Symbol.asyncDispose]());
  expect((await drive(clock, readLog())).filter((line) => line.includes("ends 2"))).toEqual([
    "3: Claude 2 for ann ends 2, finished",
  ]);
});

test("no text of a call comes back at full length", () => {
  const long = "x".repeat(call.wordChars + 1);

  for (const [schema, input] of [
    [inputs.read, { run: "1", type: long }],
    [inputs.read, { run: "1", type: "task", after: long }],
    [inputs.read, { run: "1", type: "task", nodes: [long] }],
    [inputs.read, { run: "1", type: "task", where: { [long]: 1 } }],
    [inputs.edit, { run: "1", changes: [{ update: long, set: {} }] }],
    [inputs.edit, { run: "1", changes: [{ update: "n1", set: { [long]: 1 } }] }],
    [inputs.edit, { run: "1", changes: [{ remove: long }] }],
    [inputs.edit, { run: "1", changes: [{ create: long, as: "a", set: {} }] }],
  ] as const) {
    expect(safeParse(schema, input).success, JSON.stringify(input).slice(0, 60)).toBe(false);
  }
});
