import type { Tab } from "@sanguine.build/client";
import { openOn, startRun } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { newCopies } from "../src/copies.ts";
import { nameRun, nameStop } from "../src/outside/stops.ts";
import { answered as toAnswer, edit, finish, read, start } from "../src/outside/tools.ts";
import { openOutsideRuns } from "../src/outside/work.ts";
import { newAgentTabs, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const claude = { agent: "Claude", task: "Move every task" };
const person = "ann";

const numberOf = (run: string): number => Number.parseInt(run, 10);

const stopIn = ({ text }: { readonly text: string }): string =>
  /"after_stop": "(\w+)"/u.exec(text)?.[1] ?? expect.fail(text);

function newGate() {
  const held: Array<() => void> = [];
  let state: "open" | "holds" | "cut" = "open";

  return {
    held,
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
        const line = tab.connect(events);

        return {
          ...line,
          send: (message) => {
            const read = decodeClientMessage(message);
            const isEdit = read.ok && read.value.kind.case === "edit";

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

async function openHost() {
  const { openTab, silence, reopen, restore, readLog } = await newAgentTabs();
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

    onTestFinished(() => runs[Symbol.asyncDispose]());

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

        for (const { id } of work.canvas.list(Task)) {
          work.nodes.add(Task, id);
        }

        return work;
      },
    };
  };

  return { ann, problems, openTab, silence, reopen, restore, readLog, openProcess };
}

const make = (run: string, week = 3) => ({
  run,
  changes: [{ create: "task", as: "lamps", set: { title: "Lamps", week } }],
});

const claimsNothing = /not saved|nothing of this call was saved/iu;

test.each(["quiet", "closing"] as const)(
  "an edit that is stored and has no answer when its run ends (%s) is not called unsaved",
  async (why) => {
    const { silence, readLog, openProcess } = await openHost();
    const { runs, at, begin } = openProcess(why === "quiet" ? 300 : 60_000);
    const { name: run } = await begin();

    silence();

    const answered = edit(at, make(run));

    if (why === "closing") {
      await runs[Symbol.asyncDispose]();
    }

    const { text } = await answered;

    expect(text).toMatch(/^Not known/u);
    expect(text).not.toMatch(claimsNothing);

    const later = await edit(at, make(run));

    expect(later.text).toContain("run_ended");
    expect(later.text).not.toMatch(claimsNothing);
    expect(later.text).toContain("Calls that nobody knows the end of: 1.");
    expect((await readLog())[2]).toBe("3: Claude 2 for ann, edit");
  },
);

test("an edit that throws after it was saved is not called unsaved, and the next one works", async () => {
  const { ann, problems, openProcess } = await openHost();
  const { at, begin } = openProcess();
  const { name: run, canvas } = await begin();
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
  expect(await edit(at, { run, changes: [{ update: "n1", set: { week: 4 } }] })).toMatchObject({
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
    const { ann, reopen, openProcess } = await openHost();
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
    await before.runs[Symbol.asyncDispose]();
    await reopen();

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

test("after a restore, neither a Stop nor a run of before counts for the new one with its number", async () => {
  const { ann, restore, openProcess } = await openHost();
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
  await restore(1);
  await sees(() => ann.runs().length, 0);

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
  await restore(1);
  await sees(() => ann.runs().length, 0);
  await sees(() => runs.find(Weeks, person, open), expect.objectContaining({ why: "restored" }));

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
