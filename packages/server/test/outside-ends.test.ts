import type { Tab } from "@sanguine.build/client";
import { openOn } from "@sanguine.build/client/inside";
import { decodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { newCopies } from "../src/copies.ts";
import { answered as toAnswer, edit, start } from "../src/outside/tools.ts";
import { openOutsideRuns } from "../src/outside/work.ts";
import { newAgentTabs, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const claude = { agent: "Claude", task: "Move every task" };
const person = "ann";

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
  const { openTab, silence, reopen, readLog } = await newAgentTabs();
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
      start: (afterStop?: number) =>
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

  return { ann, problems, silence, reopen, readLog, openProcess };
}

const make = (run: number, week = 3) => ({
  run,
  changes: [{ create: "task", as: "lamps", set: { title: "Lamps", week } }],
});

const claimsNothing = /not saved|nothing of this call was saved/iu;

test.each(["quiet", "closing"] as const)(
  "an edit that is stored and has no answer when its run ends (%s) is not called unsaved",
  async (why) => {
    const { silence, readLog, openProcess } = await openHost();
    const { runs, at, begin } = openProcess(why === "quiet" ? 300 : 60_000);
    const { number: run } = await begin();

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
  const { number: run, canvas } = await begin();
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

  const { number: run } = await begin();

  expect(await edit(at, make(run, 99))).toMatchObject({
    ...{ tag: "refused", text: expect.stringContaining("Not saved: invalid.") },
  });
  expect(problems).toEqual(["the device is away"]);
  expect(await edit(at, make(run))).toMatchObject({ tag: "done" });
});

test("refused edits do not fill the list of the run", async () => {
  const { openProcess } = await openHost();
  const { at, begin } = openProcess();
  const { number: run, live } = await begin();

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
    const { number: run } = await before.begin();

    before.gate.hold();

    const raced = before.start();

    await sees(() => before.gate.held.length, 1);
    expect(await ann.stop(run)).toEqual({ status: "saved" });

    const stop = ann
      .runs()
      .flatMap(({ number, state }) =>
        number === run && state.case === "ended" ? [state.position] : [],
      )[0];

    before.gate.letGo(then);

    if (then === "open") {
      expect((await raced).text).toContain(`"after_stop": ${stop}.`);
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

    expect((await after.start()).text).toContain(`"after_stop": ${stop}.`);
    expect((await after.start(run)).text).toContain("stopped_by_person");
    expect(await after.start(stop)).toMatchObject({ tag: "done" });
    expect(await after.start()).toMatchObject({ tag: "done" });
  },
);
