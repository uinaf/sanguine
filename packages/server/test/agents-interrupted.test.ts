import { once } from "node:events";
import { join } from "node:path";

import { defineAgent } from "@sanguine.build/client/agent";
import { openOn } from "@sanguine.build/client/inside";
import type { Sender } from "@sanguine.build/proto/v1";
import { openReview, type Suggestion } from "@sanguine.build/room";
import { expect, test } from "vite-plus/test";

import { editOrSuggest } from "../src/agents.ts";
import { openRuns } from "../src/runs.ts";
import { newClock } from "../../room/test/harness.ts";
import { agentTab, moved, press, stopsAtSecond, type Tab, weeks } from "./agent-fixtures.ts";
import {
  deadlineMs,
  drive,
  freePort,
  newAgentTabs,
  newFolder,
  open,
  readLog,
  sees,
  seesWith,
  start,
} from "./harness.ts";
import { newMaker, Task, Weeks } from "./planner.ts";

test(
  "after three holds an agent leaves one suggestion and no edit",
  { timeout: 20_000 },
  async () => {
    const ready = Promise.withResolvers<Tab>();
    let reads = 0;
    let proposal: Suggestion<typeof Weeks> | undefined;

    const planner = defineAgent(Weeks, {
      name: "Suggest",
      task: "Move a task",
      run: async (canvas, stopped) => {
        const tab = await ready.promise;
        const history = tab.history();

        const review = openReview({
          canvas: Weeks,
          history,
          moment: () => ({ now: Date.now(), position: 0 }),
          target: (id) => {
            const task = tab.picture().objects.get(id);

            return task && { type: task.type, revision: tab.confirmed().position };
          },
        }).forPass({
          canvas: "weeks",
          history,
          position: 2,
          endsAt: Date.now() + 60_000,
          person: { id: "you", name: "You" },
          agent: { id: "Suggest", name: "Suggest" },
          can: new Set(["view", "edit"]),
        });

        const answer = await editOrSuggest(canvas, {
          stopped,
          review,
          note: "Try next week",
          read: () => {
            reads += 1;
            const [task] = canvas.list(Task);

            if (!task) {
              throw new Error("Missing task");
            }

            return Task.update(task, { week: task.week + 1 });
          },
        });

        if (answer.status === "suggested") {
          proposal = answer.suggestion;

          return answer.held.map(({ by }) => by.id);
        }

        return answer.status;
      },
    });

    const { port, notes } = await open({ canvases: [Weeks], agents: [newMaker(1), planner] });
    const tab = await agentTab(port);
    await press(port, "Maker");
    await sees(() => weeks(tab), [1]);
    const [id = ""] = tab.picture().objects.keys();
    const hold = tab.hold([id]);
    await sees(hold.isGranted, true);
    ready.resolve(tab);
    await press(port, "Suggest");
    await sees(() => reads, 1);
    const field = { name: "week", value: { kind: { case: "whole", value: 5 } } } as const;
    await tab.add({
      kind: "changes",
      changes: [{ seenUpTo: 0, kind: { case: "setField", value: { objectId: id, field } } }],
    });
    await sees(() => tab.picture().list.at(-1)?.state, "saved");
    const revision = tab.confirmed().position;
    await expect.poll(() => notes.length, { timeout: 15_000 }).toBe(4);
    hold.letGo();
    expect(notes.at(-1)).toContain("you");
    expect(notes.at(-1)).toContain("0 edits saved");
    expect(reads).toBe(3);
    expect(proposal).toMatchObject({
      status: "open",
      note: "Try next week",
      agent: "Suggest",
      changes: [{ node: id, fields: { week: 6 } }],
      targets: [{ node: id, revision }],
    });
    expect(weeks(tab)).toEqual([5]);
  },
);

const startAgents = async (folder: string) => {
  const port = await freePort();
  const app = start("agents.ts", folder, [String(port)]);

  await app.ready;

  return { ...app, port, tab: await agentTab(port) };
};

test.for(["SIGINT", "SIGKILL"] as const)(
  "after %s in the middle of a run, everything saved is there, and no agent begins again",
  async (signal) => {
    const folder = newFolder();
    const first = await startAgents(folder);

    await press(first.port, "Maker");
    await sees(() => weeks(first.tab).length, 30);
    await press(first.port, "Pretend planner");
    await expect
      .poll(() => moved(first.tab), { timeout: deadlineMs, interval: 10 })
      .toBeGreaterThan(3);

    const seen = moved(first.tab);

    first.kill(signal);
    expect(await first.ended).toEqual(
      signal === "SIGINT" ? { code: 0, signal: null } : { code: null, signal },
    );

    const log = readLog(join(folder, ".sanguine", "canvas.db"));

    expect(log.slice(31, 33)).toEqual([
      "32: Maker 1 for you ends 1, finished",
      '33: Pretend planner 33 for you starts "Move every task one week later"',
    ]);
    expect(
      log.slice(33).filter((line) => !line.endsWith(": Pretend planner 33 for you, edit")),
    ).toEqual(
      signal === "SIGINT" ? [`${log.length}: Pretend planner 33 for you ends 33, stopped`] : [],
    );

    const second = await startAgents(folder);

    await sees(() => weeks(second.tab).length, 30);

    const now = moved(second.tab);

    expect(now).toBeGreaterThanOrEqual(seen);
    expect(now).toBeLessThan(30);
    expect(second.texts.output).not.toContain("started");

    if (signal === "SIGINT") {
      expect(first.texts.output).toContain(`Pretend planner was stopped. ${now} edits saved.\n`);
    }

    second.kill("SIGINT");
    await second.ended;
    expect(readLog(join(folder, ".sanguine", "canvas.db"))).toEqual(log);

    const third = await startAgents(folder);

    await sees(
      () => third.tab.picture().runs.map(({ state }) => state.case),
      [signal === "SIGINT" ? "ended" : "open", "ended"],
    );
    await third.tab.add({ kind: "undo", target: 33 });
    await sees(() => moved(third.tab), 0);
  },
);

test.each([
  ["while its agent waits for space", 60_000, "because the canvas could only be read", "failed"],
  ["after its agent gave up", 500, "because the server has no space left", "stopped"],
])(
  "a full canvas that can only be read %s says so, and the run ends once",
  async (_, noSpaceMs, why, end) => {
    const full = Promise.withResolvers<void>();
    let isPlanted = false;
    const clock = newClock();

    const tabs = await newAgentTabs(
      stopsAtSecond(() => isPlanted),
      { clock },
    );

    const notes: Array<string> = [];

    const agent = defineAgent(Weeks, {
      ...{ name: "Writer", task: "Write until the end" },
      run: async (canvas, stopped) => {
        await canvas.edit(Task.create({ title: "first", week: 1 }));
        tabs.fill();
        full.resolve();
        void canvas.edit(Task.create({ title: "second", week: 1 }));
        await once(stopped, "abort");
      },
    });

    const openTab = (canvas: string, sender: Sender) => ({
      ...tabs.openTab(canvas, sender),
      random: () => 0,
    });

    await using page = await openOn(Weeks, "weeks", openTab("weeks", { id: "ann" }));

    await page.loaded;

    await using runs = openRuns({
      ...{ agents: [agent], canvases: [Weeks], openTab, noSpaceMs },
      note: (line) => {
        notes.push(line);
      },
    });

    runs.start(agent, "you");
    await sees(() => notes.length, 1);
    await full.promise;
    void page.edit(Task.create({ title: "of the person", week: 1 }));
    await seesWith(clock, () => page.saveState().why, "storage_full");

    if (end === "stopped") {
      await seesWith(clock, () => notes.length, 2);
    }

    isPlanted = true;
    await drive(clock, tabs.reopen());
    await seesWith(clock, () => page.saveState().why, "read_only");
    await seesWith(clock, () => notes.length, 2);
    isPlanted = false;
    await drive(clock, tabs.reopen());
    await seesWith(clock, () => page.saveState().why, "storage_full");
    tabs.empty();
    await seesWith(clock, () => [page.saveState().why, runs.isWorking(agent)], [null, false]);
    expect(notes.filter((line) => line.includes(why))).toHaveLength(1);
    expect(notes).toHaveLength(end === "stopped" ? 2 : 3);

    const log = await tabs.readLog();

    expect(log).toHaveLength(5);
    expect(log.filter((line) => line.includes(" ends 1"))).toEqual([
      expect.stringContaining(`Writer 1 for you ends 1, ${end}`),
    ]);
  },
);

test("an agent that does not listen is cut off after Ctrl+C", async () => {
  const folder = newFolder();
  const app = await startAgents(folder);

  await press(app.port, "Stubborn");
  await sees(() => app.texts.output.includes("Stubborn started"), true);

  const before = performance.now();

  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: 0, signal: null });
  expect(performance.now() - before).toBeLessThan(deadlineMs / 2);
  expect(app.texts.output).toContain("Stubborn was stopped. 0 edits saved.\n");
  expect(readLog(join(folder, ".sanguine", "canvas.db"))).toEqual([
    '1: Stubborn 1 for you starts "Go on for ever"',
    "2: Stubborn 1 for you ends 1, stopped",
  ]);
});
