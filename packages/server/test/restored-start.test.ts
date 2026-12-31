import type { Tab } from "@sanguine.build/client";
import { defineAgent } from "@sanguine.build/client/agent";
import { openOn } from "@sanguine.build/client/inside";
import { type Core, CoreTrapped, settledIn } from "@sanguine.build/core";
import { decodeClientMessage, type Sender } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { decodeCoreInput } from "../../core/gen/core.ts";
import { openOutsideRuns } from "../src/outside/work.ts";
import { openRuns } from "../src/runs.ts";
import { newAgentTabs, sees } from "./harness.ts";
import { Task, Weeks } from "./planner.ts";

const claude = { agent: "Claude", task: "Read", person: "ann", afterStop: undefined };

const isEdit = (message: Uint8Array): boolean => {
  const read = decodeClientMessage(message);

  return read.ok && read.value.kind.case === "edit";
};

const stopsAtSecond =
  (isPlanted: () => boolean) =>
  (core: Core): Core => ({
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (isPlanted() && input.ok && input.value.kind.case === "load") {
        const { entries } = input.value.kind.value;

        if (entries.some((entry) => settledIn(entry)?.number === 2)) {
          throw new CoreTrapped("planted");
        }
      }

      return core.step(bytes);
    },
  });

async function openRepair() {
  let isPlanted = false;
  let hasMissed = false;
  let hasEnd = false;

  const { openTab, reopen, restore } = await newAgentTabs(stopsAtSecond(() => isPlanted));
  const ann = await openOn(Weeks, "weeks", { ...openTab("weeks", { id: "ann" }), random: () => 0 });

  onTestFinished(() => ann[Symbol.asyncDispose]());
  await ann.loaded;
  expect(await ann.edit(Task.create({ title: "kept", week: 1 }))).toMatchObject({
    status: "saved",
  });

  return {
    openAgentTab: (canvas: string, sender: Sender): Tab => {
      const tab = openTab(canvas, sender);

      return {
        ...tab,
        random: () => 0,
        device: {
          ...tab.device,
          keep: async (next, closed) => {
            await tab.device.keep(next, closed);
            hasEnd ||= next.edits.some(({ edit }) => edit.request?.kind.case === "endRun");
          },
        },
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
              if (!hasMissed && isEdit(message)) {
                hasMissed = true;
                isSilent = true;
              }

              line.send(message);
            },
          };
        },
      };
    },
    repair: async () => {
      await sees(() => ann.runs()[0]?.number, 2);
      expect(await ann.edit(Task.create({ title: "lost", week: 1 }))).toMatchObject({
        status: "saved",
      });
      isPlanted = true;
      await reopen();
      await sees(() => hasEnd, true);
      isPlanted = false;
      await restore(2, "restored");
    },
    keepsStart: async () => {
      await sees(() => ann.list(Task).map(({ title }) => title), ["kept"]);
      expect(ann.runs()).toMatchObject([{ number: 2, state: { case: "open" } }]);
    },
  };
}

test("an agent whose start met a read-only canvas says that a restore ended its run", async () => {
  const { openAgentTab, repair, keepsStart } = await openRepair();
  const notes: Array<string> = [];
  let calls = 0;

  const agent = defineAgent(Weeks, {
    ...{ name: "Reader", task: "Read" },
    run: async () => {
      calls += 1;
    },
  });

  await using runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab },
    note: (line) => {
      notes.push(line);
    },
  });

  runs.start(agent, "ann");
  await repair();
  await sees(() => runs.isWorking(agent), false);
  expect(notes).toEqual(["Reader ended, because the canvas was restored. 0 edits saved."]);
  expect(calls).toBe(0);
  await keepsStart();
});

test("an outside agent whose start met a read-only canvas does not hear that nothing started after a restore", async () => {
  const { openAgentTab, repair, keepsStart } = await openRepair();
  const problems: Array<string> = [];

  await using runs = openOutsideRuns({
    note: () => {},
    report: ({ message }) => {
      problems.push(message);
    },
    openCanvas: (canvas, sender) => openOn(canvas, canvas.name, openAgentTab(canvas.name, sender)),
  });

  const starting = runs.start(Weeks, claude);

  await repair();
  expect(await starting).toEqual({ tag: "late" });
  expect(problems).toEqual([]);
  await keepsStart();
});

test("a restore while the end of a late start waits is not a problem of the server", async () => {
  const { openTab, restore, readLog } = await newAgentTabs();
  const held: Array<() => void> = [];
  const problems: Array<string> = [];
  let isClosed = false;

  await using runs = openOutsideRuns({
    ...{ startMs: 1000, note: () => {} },
    report: ({ message }) => {
      problems.push(message);
    },
    openCanvas: async (canvas, sender) => {
      const tab = openTab(canvas.name, sender);

      const live = await openOn(canvas, canvas.name, {
        ...tab,
        random: () => 0,
        connect: (events) => {
          const line = tab.connect(events);

          return {
            ...line,
            send: (message) => {
              if (isEdit(message)) {
                held.push(() => {
                  line.send(message);
                });
              } else {
                line.send(message);
              }
            },
          };
        },
      });

      const close = live[Symbol.asyncDispose];

      return Object.assign(live, {
        [Symbol.asyncDispose]: async () => {
          await close();
          isClosed = true;
        },
      });
    },
  });

  const starting = runs.start(Weeks, claude);

  await sees(() => held.length, 1);
  expect(await starting).toEqual({ tag: "late" });
  held.shift()?.();
  await sees(() => held.length, 1);
  await restore(1, "restored");
  await sees(() => isClosed, true);
  expect(problems).toEqual([]);
  expect(await readLog()).toEqual(['1: Claude 1 for ann starts "Read"']);
});
