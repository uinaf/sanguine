import { getEventListeners, once } from "node:events";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import { openOn } from "@sanguine.build/client/inside";
import { type Core, CoreTrapped, settledIn } from "@sanguine.build/core";
import {
  decodeServerMessage,
  encodeServerMessage,
  LaterReason,
  type Sender,
} from "@sanguine.build/proto/v1";
import { openReview, type Suggestion } from "@sanguine.build/room";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { decodeCoreInput } from "../../core/gen/core.ts";
import { editOrSuggest } from "../src/agents.ts";
import { openRuns } from "../src/runs.ts";
import {
  ask,
  deadlineMs,
  freePort,
  newAgentTabs,
  newFolder,
  open,
  openTab,
  readLog,
  sees,
  start,
} from "./harness.ts";
import { Plan } from "./plan.ts";
import { newMaker, newPlanner, Task, Weeks } from "./planner.ts";

const press = (port: number, name: string, origin: string | null = `http://localhost:${port}`) =>
  ask({
    ...{ port, method: "POST", path: `/sanguine/agents/${encodeURIComponent(name)}` },
    ...(origin === null ? null : { origin }),
  });

type Tab = Awaited<ReturnType<typeof openTab>>;

const fieldsOf = (tab: Tab, name: string) =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.filter((field) => field.name === name),
  );

const weeks = (tab: Tab): Array<number> =>
  fieldsOf(tab, "week").flatMap(({ value: { kind } }) =>
    kind.case === "whole" ? [kind.value] : [],
  );

const agentTab = (port: number) => openTab(port, "weeks");

test("a local server requiring approval refuses direct agent changes", async () => {
  const agent = defineAgent(Weeks, {
    name: "Writer",
    task: "Add a task",
    run: async (canvas) => {
      const answer = await canvas.edit(Task.create({ title: "Review", week: 3 }));

      return answer.status === "refused" ? answer.code : answer.status;
    },
  });

  const { port, notes } = await open({
    canvases: [Weeks],
    agents: [agent],
    requireAgentApproval: true,
  });

  const tab = await agentTab(port);
  await press(port, "Writer");
  await sees(() => notes.length, 2);
  expect(notes.at(-1)).toContain("not_allowed");
  expect(weeks(tab)).toEqual([]);
});

test("a required review goes straight to a suggestion and Stop prevents the next one", async () => {
  const ready = Promise.withResolvers<Tab>();
  const proposals: Array<Suggestion<typeof Weeks>> = [];

  const planner = defineAgent(Weeks, {
    name: "Draft",
    task: "Propose a new task",
    run: async (canvas, stopped) => {
      const history = (await ready.promise).history();

      const review = openReview({
        canvas: Weeks,
        history,
        requireAgentApproval: true,
        moment: () => ({ now: Date.now(), position: 0 }),
        target: () => undefined,
      }).forPass({
        canvas: "weeks",
        history,
        position: 0,
        endsAt: Date.now() + 60_000,
        person: { id: "you", name: "You" },
        agent: { id: "Draft", name: "Draft" },
        can: new Set(["view", "edit"]),
      });

      const draft = async (signal: AbortSignal) => {
        const answer = await editOrSuggest(canvas, {
          stopped: signal,
          review,
          note: "Review this first",
          read: () => Task.create({ title: "Review", week: 3 }),
        });

        if (answer.status === "suggested") {
          proposals.push(answer.suggestion);
        }

        return answer.status;
      };

      await draft(stopped);

      return draft(AbortSignal.abort(new Error("Stopped")));
    },
  });

  const { port, notes } = await open({
    canvases: [Weeks],
    agents: [planner],
    requireAgentApproval: true,
  });

  const tab = await agentTab(port);
  await sees(() => tab.history() !== "", true);
  ready.resolve(tab);
  await press(port, "Draft");
  await sees(() => notes.length, 2);
  expect(notes.at(-1)).toContain("Stopped");
  expect(proposals).toHaveLength(1);
  expect(proposals[0]).toMatchObject({ status: "open", changes: [{ kind: "create" }] });
  expect(weeks(tab)).toEqual([]);
});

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

const listed = (run: number | null) =>
  JSON.stringify([
    { name: "Maker", task: "Make tasks", canvas: "weeks", isWorking: false, run: null },
    {
      ...{ name: "Pretend planner", task: "Move every task one week later", canvas: "weeks" },
      ...{ isWorking: run !== null, run },
    },
  ]);

test("an agent works when a person asks it, once at a time, and says how it ended", async () => {
  const agents = [newMaker(3), newPlanner(20)];
  const { server, port, file, notes, problems } = await open({ canvases: [Weeks], agents });
  const tab = await agentTab(port);

  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(null));
  expect((await press(port, "Maker")).status).toBe(202);
  await sees(() => notes, ['Maker started on "weeks".', "Maker is done. 3 edits saved."]);
  await sees(() => weeks(tab), [1, 1, 1]);

  expect((await press(port, "Pretend planner")).status).toBe(202);
  expect((await press(port, "Pretend planner")).status).toBe(409);
  await sees(() => notes.at(-1), 'Pretend planner started on "weeks".');
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(6));
  await sees(() => notes.at(-1), "Pretend planner is done and returned 3. 3 edits saved.");
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(null));
  await sees(() => weeks(tab), [2, 2, 2]);
  expect(fieldsOf(tab, "week")[0]?.writer).toEqual({
    id: "Pretend planner",
    agent: { run: 6, personId: "you" },
  });

  expect((await press(port, "Pretend planner")).status).toBe(202);

  await sees(() => weeks(tab), [3, 3, 3]);
  expect((await press(port, "Nobody")).status).toBe(404);
  await sees(() => notes.length, 6);
  await server[Symbol.asyncDispose]();
  expect(readLog(file)).toEqual([
    '1: Maker 1 for you starts "Make tasks"',
    ...["2", "3", "4"].map((position) => `${position}: Maker 1 for you, edit`),
    "5: Maker 1 for you ends 1, finished",
    '6: Pretend planner 6 for you starts "Move every task one week later"',
    ...["7", "8", "9"].map((position) => `${position}: Pretend planner 6 for you, edit`),
    "10: Pretend planner 6 for you ends 6, finished",
    '11: Pretend planner 11 for you starts "Move every task one week later"',
    ...["12", "13", "14"].map((position) => `${position}: Pretend planner 11 for you, edit`),
    "15: Pretend planner 11 for you ends 11, finished",
  ]);
  expect(problems).toEqual([]);
});

test("another site cannot start an agent", async () => {
  const { port, notes } = await open({ canvases: [Weeks], agents: [newMaker(1)] });

  for (const origin of ["http://evil.example", "null", null]) {
    expect((await press(port, "Maker", origin)).status).toBe(403);
  }

  expect(notes).toEqual([]);
});

test("an agent that fails says why, keeps what it saved, and can be asked again", async () => {
  const failing = defineAgent(Weeks, {
    ...{ name: "Failing", task: "Fail" },
    run: async (canvas) => {
      void canvas.edit(Task.create({ title: "kept", week: 1 }));
      void canvas.edit(Task.create({ title: "wrong", week: 54 }));
      throw new Error("the plan is too hard.");
    },
  });

  const { server, port, file, notes } = await open({ canvases: [Weeks], agents: [failing] });
  const tab = await agentTab(port);

  await press(port, "Failing");
  await sees(() => notes.length, 2);
  expect(notes[1]).toMatch(
    /^Failing failed: the plan is too hard\. 1 edit saved, 1 not:\n.*must be 52 or less/u,
  );
  await sees(() => weeks(tab), [1]);
  expect((await press(port, "Failing")).status).toBe(202);
  await sees(() => weeks(tab), [1, 1]);
  await server[Symbol.asyncDispose]();
  expect(readLog(file).slice(0, 3)).toEqual([
    '1: Failing 1 for you starts "Fail"',
    "2: Failing 1 for you, edit",
    "3: Failing 1 for you ends 1, failed",
  ]);
});

test("an edit that throws is in the report, also when the agent catches it", async () => {
  const careless = defineAgent(Weeks, {
    ...{ name: "Careless", task: "Write what cannot be read" },
    run: async (canvas) => {
      const made = await canvas.edit(Task.create({ title: "one", week: 1 }));
      const [task] = made.status === "saved" ? made.nodes : [];

      await canvas
        .edit({
          ...{ kind: "update", type: "task", node: task?.id ?? "none" },
          get fields(): object {
            throw new Error("these fields cannot be read");
          },
        })
        .catch(() => {});
    },
  });

  const { port, notes } = await open({ canvases: [Weeks], agents: [careless] });

  await press(port, "Careless");
  await sees(() => notes.length, 2);
  expect(notes[1]).toMatch(/^Careless is done\. 1 edit saved, 1 not:\n.*fields cannot be read/u);
});

test("an agent does not overwrite a person whom it has not seen, until it reads again", async () => {
  const here = Promise.withResolvers<Tab>();

  const reader = defineAgent(Weeks, {
    ...{ name: "Reader", task: "Write beside a person" },
    run: async (canvas) => {
      const [before] = canvas.list(Task);
      const tab = await here.promise;

      if (before === undefined) {
        throw new Error("there is no task");
      }

      const write = async (task: typeof before) => {
        const answer = await canvas.edit(Task.update(task, { week: 9 }));

        return answer.status === "refused" ? answer.code : answer.status;
      };

      const personWrites = async (week: number) => {
        const value = { kind: { case: "whole", value: week } } as const;
        const field = { name: "week", value };

        await tab.add({
          kind: "changes",
          changes: [
            { seenUpTo: 0, kind: { case: "setField", value: { objectId: before.id, field } } },
          ],
        });
        await sees(() => tab.picture().list.at(-1)?.state, "saved");
      };

      await personWrites(5);

      const answers = [await write(before)];
      const again = canvas.get(Task, before.id);

      return [...answers, again?.week, again && (await write(again)), await write(before)].join();
    },
  });

  const { server, port, file, notes } = await open({
    ...{ canvases: [Weeks], agents: [newMaker(1), reader] },
  });

  const tab = await agentTab(port);

  await press(port, "Maker");
  await sees(() => weeks(tab), [1]);
  await press(port, "Reader");
  here.resolve(tab);
  await sees(() => notes.length, 4);
  expect(notes.at(-1)).toContain(
    "Reader is done and returned 'changed,5,saved,saved'. 2 edits saved, 1 not:",
  );
  await sees(() => weeks(tab), [9]);
  await server[Symbol.asyncDispose]();
  expect(readLog(file).slice(3)).toEqual([
    '4: Reader 4 for you starts "Write beside a person"',
    "5: you undefined for undefined, edit",
    "6: Reader 4 for you, edit",
    "7: Reader 4 for you, edit",
    "8: Reader 4 for you ends 4, finished",
  ]);
});

const moved = (tab: Tab): number => weeks(tab).filter((week) => week === 2).length;

const planned = async (pauseMs: number) => {
  const agents = [newMaker(30), newPlanner(pauseMs)];
  const opened = await open({ canvases: [Weeks], agents });
  const tab = await agentTab(opened.port);

  await press(opened.port, "Maker");
  await sees(() => opened.notes.at(-1), "Maker is done. 30 edits saved.");
  await press(opened.port, "Pretend planner");

  return { ...opened, tab };
};

const plannersRun = 33;

test.for([
  ["was stopped on the page", { kind: "end", target: plannersRun, reason: "stopped" }],
  ["was undone", { kind: "undo", target: plannersRun }],
] as const)("a person ends the run of a working agent, and it %s", async ([how, work]) => {
  const { tab, notes, port, problems } = await planned(50);

  await expect.poll(() => moved(tab), { timeout: deadlineMs, interval: 10 }).toBeGreaterThan(3);
  await tab.add(work);
  await sees(() => notes.length, 4);
  expect(notes[3]).toMatch(new RegExp(`^Pretend planner ${how}\\. \\d+ edits? saved`, "u"));

  await sees(() => tab.picture().runs[0]?.state.case, work.kind === "undo" ? "undone" : "ended");

  const seen = moved(tab);

  if (work.kind === "undo") {
    expect(seen).toBe(0);
  } else {
    expect(seen).toBeLessThan(30);
  }

  await sleep(200);
  expect(moved(tab)).toBe(seen);
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(null));
  expect((await press(port, "Pretend planner")).status).toBe(202);
  await sees(() => notes.at(-1), 'Pretend planner started on "weeks".');
  expect(problems).toEqual([]);
});

test("the undo of a run that has ended keeps what a person changed later", async () => {
  const { tab, notes } = await planned(0);

  await sees(() => notes.at(-1), "Pretend planner is done and returned 30. 30 edits saved.");
  await sees(() => moved(tab), 30);

  const [first = ""] = tab.picture().objects.keys();
  const field = { name: "week", value: { kind: { case: "whole", value: 20 } } } as const;

  await tab.add({
    kind: "changes",
    changes: [{ seenUpTo: 0, kind: { case: "setField", value: { objectId: first, field } } }],
  });
  await tab.add({ kind: "undo", target: plannersRun });
  await sees(
    () => weeks(tab).toSorted((one, other) => one - other),
    [...Array.from({ length: 29 }, () => 1), 20],
  );
  expect(tab.picture().runs[0]).toMatchObject({
    ...{ number: plannersRun, name: "Move every task one week later", agent: "Pretend planner" },
    state: { case: "undone", back: 29, kept: [{ object: first, why: "changed" }] },
  });
  expect(notes).toHaveLength(4);
});

test("an agent moves what somebody else made, but not from where it has not seen it", async () => {
  const here = Promise.withResolvers<Tab>();

  const mover = defineAgent(Weeks, {
    ...{ name: "Mover", task: "Move beside a person" },
    run: async (canvas) => {
      const [before] = canvas.list(Task);
      const tab = await here.promise;

      if (before === undefined) {
        throw new Error("there is no task");
      }

      const move = async (x: number) => {
        const answer = await canvas.edit(Task.move(before, { x }));

        return answer.status === "refused" ? answer.code : answer.status;
      };

      const answers = [await move(5)];
      const point = { x: 640, y: 0 };

      await tab.add({
        kind: "changes",
        changes: [
          {
            seenUpTo: 0,
            kind: {
              case: "setPoint",
              value: { objectId: before.id, from: { parentId: "" }, point },
            },
          },
        ],
      });
      await sees(() => tab.picture().list.at(-1)?.state, "saved");
      answers.push(await move(6));
      canvas.get(Task, before.id);
      answers.push(await move(7));

      return answers.join();
    },
  });

  const { port, notes } = await open({
    ...{ canvases: [Weeks], agents: [newMaker(1), mover] },
  });

  const tab = await agentTab(port);

  await press(port, "Maker");
  await sees(() => weeks(tab), [1]);
  await press(port, "Mover");
  here.resolve(tab);
  await sees(() => notes.length, 4);
  expect(notes.at(-1)).toContain("returned 'saved,changed,saved'");
});

test("an agent that does not listen can be asked again after a Stop", async () => {
  const held = defineAgent(Weeks, {
    ...{ name: "Held", task: "Never end" },
    run: () => new Promise<void>(() => {}),
  });

  const { port, notes } = await open({ canvases: [Weeks], agents: [held] });
  const tab = await agentTab(port);

  await press(port, "Held");
  await sees(() => notes.length, 1);
  await sees(() => tab.picture().runs.length, 1);
  await tab.add({ kind: "end", target: 1, reason: "stopped" });
  await sees(() => notes.at(-1), "Held was stopped on the page. 0 edits saved.");
  expect((await press(port, "Held")).status).toBe(202);
});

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

const newLate = (late: Array<string>) =>
  defineAgent(Weeks, {
    ...{ name: "Late", task: "Edit after the end" },
    run: async (canvas, stopped) => {
      const first = canvas.edit(Task.create({ title: "in time", week: 1 }));

      await once(stopped, "abort");
      void canvas.edit(Task.create({ title: "nobody waits for it", week: 1 }));
      await canvas.edit(Task.create({ title: "late", week: 1 })).catch((error: unknown) => {
        late.push(String(error));
      });
      await first;
    },
  });

test("when the server ends, an agent cannot edit any more", async () => {
  const late: Array<string> = [];
  const { server, port, notes } = await open({ canvases: [Weeks], agents: [newLate(late)] });

  await press(port, "Late");
  await sees(() => notes.length, 1);
  await server[Symbol.asyncDispose]();
  expect(late).toEqual(["Error: the agent was stopped"]);
  expect(notes[1]).toBe("Late was stopped. 1 edit saved.");
});

test("an edit without an answer at the end is not called saved, and not left out", async () => {
  const { openTab: openAgentTab, silence } = await newAgentTabs();
  const agent = newLate([]);
  const notes: Array<string> = [];
  const begun = Promise.withResolvers<void>();

  const runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab },
    note: (line) => {
      notes.push(line);
    },
  });

  const silent: typeof agent = {
    ...agent,
    run: (canvas, stopped) => {
      silence();
      begun.resolve();

      return agent.run(canvas, stopped);
    },
  };

  runs.start(silent, "you");
  await begun.promise;
  await runs[Symbol.asyncDispose]();
  expect(notes[1]).toMatch(
    /^Late was stopped\. 0 edits saved, 1 not:\nThe server has not answered.*\nThe canvas does not say that this run has ended\.$/u,
  );
});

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

test.each(["waits for its signal", "has returned", "waits while its server ends"])(
  "an agent that %s stops when its canvas can only be read, and its run ends as failed after the repair",
  async (how) => {
    let isPlanted = false;

    const {
      openTab: openAgentTab,
      reopen,
      readLog: readAgentLog,
    } = await newAgentTabs(stopsAtSecond(() => isPlanted));

    const notes: Array<string> = [];

    const agent = defineAgent(Weeks, {
      ...{ name: "Reader", task: "Decide from what it sees" },
      run: async (canvas, stopped) => {
        await canvas.edit(Task.create({ title: "first", week: 1 }));
        isPlanted = true;
        void reopen();
        void canvas.edit(Task.create({ title: "sent before it hears", week: 1 }));

        if (how !== "has returned") {
          await once(stopped, "abort");
        }
      },
    });

    await using runs = openRuns({
      ...{ agents: [agent], canvases: [Weeks] },
      openTab: (...given) => ({ ...openAgentTab(...given), random: () => 0 }),
      note: (line) => {
        notes.push(line);
      },
    });

    runs.start(agent, "you");
    await sees(
      () => notes.at(-1),
      'Reader stops: "weeks" can only be read now. What it has sent waits for the repair.',
    );
    expect(runs.isWorking(agent)).toBe(true);

    const over = how === "waits while its server ends" ? runs[Symbol.asyncDispose]() : undefined;

    isPlanted = false;
    await reopen();
    await over;
    await sees(() => runs.isWorking(agent), false);
    expect(notes.at(-1)).toBe(
      "Reader was stopped, because the canvas could only be read. 2 edits saved.",
    );
    expect(await readAgentLog()).toEqual([
      '1: Reader 1 for you starts "Decide from what it sees"',
      ...["2", "3"].map((position) => `${position}: Reader 1 for you, edit`),
      "4: Reader 1 for you ends 1, failed",
    ]);
  },
);

test.each(["the agent", "the end of its run"])(
  "a restore that repairs a read-only canvas while %s waits ends the run without a failed edit",
  async (waiting) => {
    let isPlanted = false;
    let hasEnd = false;
    let restored = false;
    const finish = Promise.withResolvers<void>();

    const {
      openTab: openAgentTab,
      restore,
      reopen,
      readLog: read,
    } = await newAgentTabs(stopsAtSecond(() => isPlanted));

    const notes: Array<string> = [];

    const agent = defineAgent(Weeks, {
      ...{ name: "Reader", task: "Read" },
      run: async (canvas, stopped) => {
        await canvas.edit(Task.create({ title: "first", week: 1 }));
        isPlanted = true;
        void reopen();
        await once(stopped, "abort");

        if (waiting === "the agent") {
          await finish.promise;
        }
      },
    });

    await using runs = openRuns({
      ...{ agents: [agent], canvases: [Weeks] },
      openTab: (...given) => {
        const tab = openAgentTab(...given);

        return {
          ...tab,
          random: () => 0,
          device: {
            ...tab.device,
            keep: async (next) => {
              await tab.device.keep(next);
              restored ||= next.historyId === "restored";
              hasEnd ||= next.edits.some(({ edit }) => edit.request?.kind.case === "endRun");
            },
          },
        };
      },
      note: (line) => notes.push(line),
    });

    runs.start(agent, "you");
    await sees(() => notes.at(-1)?.startsWith("Reader stops:"), true);
    await sees(() => hasEnd, waiting === "the end of its run");
    isPlanted = false;
    await restore(1, "restored");
    await sees(() => restored, true);
    finish.resolve();
    await sees(() => runs.isWorking(agent), false);
    expect(notes.at(-1)).toBe(
      "Reader was stopped, because the canvas could only be read. 1 edit saved.",
    );
    expect(await read()).toEqual(['1: Reader 1 for you starts "Read"']);
  },
);

test("an agent does not start on a canvas that can only be read", async () => {
  let isPlanted = false;

  const { openTab: openAgentTab, reopen } = await newAgentTabs(stopsAtSecond(() => isPlanted));

  const notes: Array<string> = [];
  const agent = newMaker(1);

  await using runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab },
    note: (line) => {
      notes.push(line);
    },
  });

  runs.start(agent, "you");
  await sees(() => notes.length, 2);
  isPlanted = true;
  await reopen();
  runs.start(agent, "you");
  await sees(() => notes.length, 3);
  expect(notes[2]).toMatch(/^Maker could not work: .*Do not decide anything from it\.$/u);
});

function atOpenRuns<T>(onStopped: (signal: AbortSignal) => void, open: () => T): T {
  const RealAbortController = globalThis.AbortController;
  let stopped: AbortController | undefined;

  vi.stubGlobal(
    "AbortController",
    class extends RealAbortController {
      constructor() {
        super();
        stopped ??= this;
      }
    },
  );

  try {
    return open();
  } finally {
    vi.unstubAllGlobals();

    if (stopped !== undefined) {
      onStopped(stopped.signal);
    }
  }
}

async function openOnFullServer(noSpaceMs: number, onStopped?: (signal: AbortSignal) => void) {
  const { openTab: openAgentTab, fill, readLog: read, ...rest } = await newAgentTabs();
  const notes: Array<string> = [];
  const heard: Array<string> = [];

  const agent = defineAgent(Weeks, {
    name: "Writer",
    task: "Write until the end",
    run: async (canvas, stopped) => {
      await canvas.edit(Task.create({ title: "first", week: 1 }));
      fill();
      void canvas.edit(Task.create({ title: "second", week: 1 }));
      await once(stopped, "abort");
      await canvas.edit(Task.create({ title: "third", week: 1 })).catch((error: unknown) => {
        heard.push(String(error));
      });
    },
  });

  const open = () =>
    openRuns({
      ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab, noSpaceMs },
      note: (line) => {
        notes.push(line);
      },
    });

  const runs = onStopped === undefined ? open() : atOpenRuns(onStopped, open);

  runs.start(agent, "you");
  await sees(() => notes.length, 1);

  return { runs, agent, notes, heard, read, ...rest };
}

test("the run of an agent ends when the server has no space for too long, and says why", async () => {
  const { runs, agent, notes, heard, read } = await openOnFullServer(200);

  await sees(() => notes.length, 2);
  expect(notes[1]).toBe(
    [
      "Writer stopped, because the server has no space left. 1 edit saved, 1 not:",
      "The server has not answered. Look at the canvas: it may be saved or not.",
      "The canvas says that this run has ended once there is space.",
    ].join("\n"),
  );
  expect(heard).toEqual([
    "Error: The server has no space left. Nothing is saved until there is. Do not send it again.",
  ]);
  expect([runs.isWorking(agent), runs.runOf(agent)], "its end waits too").toEqual([true, 1]);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toHaveLength(2);
});

test("the run of an agent ends when its canvas waits for a snapshot for too long, and says why", async () => {
  let switched = false;

  const { openTab: openAgentTab, readLog: read } = await newAgentTabs(
    undefined,
    {
      longestLog: { entries: 2 },
    },
    (message, send) => {
      const decoded = decodeServerMessage(message);

      if (decoded.ok && decoded.value.kind.case === "later" && !switched) {
        const earlier = encodeServerMessage({
          kind: {
            case: "later",
            value: {
              ...decoded.value.kind.value,
              reason: LaterReason.storageFull,
            },
          },
        });

        if (earlier.ok) {
          send(earlier.bytes);
          switched = true;
        }
      }
    },
  );

  const notes: Array<string> = [];
  const heard: Array<string> = [];

  const agent = defineAgent(Weeks, {
    ...{ name: "Writer", task: "Write until the end" },
    run: async (canvas, stopped) => {
      await canvas.edit(Task.create({ title: "first", week: 1 }));
      void canvas.edit(Task.create({ title: "second", week: 1 }));
      await once(stopped, "abort");
      await canvas.edit(Task.create({ title: "third", week: 1 })).catch((error: unknown) => {
        heard.push(String(error));
      });
    },
  });

  const runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab, noSpaceMs: 200 },
    note: (line) => {
      notes.push(line);
    },
  });

  runs.start(agent, "you");
  await sees(() => notes.length, 2);
  expect(switched).toBe(true);
  expect(notes[1]).toBe(
    [
      "Writer stopped, because the server must first save a copy of this canvas. 1 edit saved, 1 not:",
      "The server has not answered. Look at the canvas: it may be saved or not.",
      "The canvas says that this run has ended once the server has saved a copy of it.",
    ].join("\n"),
  );
  expect(heard).toEqual([
    "Error: The server must first save a copy of this canvas. Nothing is saved until it has one. Do not send it again.",
  ]);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toHaveLength(2);
});

test("once there is space, the last edit of such a run is saved and then its end, and nothing after it", async () => {
  const { runs, notes, empty, read } = await openOnFullServer(200);

  await sees(() => notes.length, 2);
  empty();
  await sleep(2000);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toEqual([
    '1: Writer 1 for you starts "Write until the end"',
    "2: Writer 1 for you, edit",
    "3: Writer 1 for you, edit",
    "4: Writer 1 for you ends 1, stopped",
  ]);
  expect(notes).toHaveLength(2);
});

test("once the end of a run is saved, the server keeps no listener for it", async () => {
  let stopped: AbortSignal | undefined;

  const { runs, agent, notes, empty, read } = await openOnFullServer(200, (signal) => {
    stopped = signal;
  });

  if (stopped === undefined) {
    throw new Error("the runs did not make their signal");
  }

  await sees(() => notes.length, 2);

  empty();
  await sees(() => runs.isWorking(agent), false);
  expect(getEventListeners(stopped, "abort")).toHaveLength(0);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toEqual([
    '1: Writer 1 for you starts "Write until the end"',
    "2: Writer 1 for you, edit",
    "3: Writer 1 for you, edit",
    "4: Writer 1 for you ends 1, stopped",
  ]);
  expect(notes).toHaveLength(2);
});

test("a run whose start waited for space too long ends as soon as it starts", async () => {
  const { openTab: openAgentTab, fill, empty, readLog: read } = await newAgentTabs();
  const notes: Array<string> = [];
  let calls = 0;

  const agent = defineAgent(Weeks, {
    name: "Writer",
    task: "Write until the end",
    run: async () => {
      calls += 1;
    },
  });

  const runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab, noSpaceMs: 200 },
    note: (line) => {
      notes.push(line);
    },
  });

  fill();
  runs.start(agent, "you");
  await sees(() => notes.length, 1);
  expect(notes[0]).toBe(
    "Writer stopped, because the server has no space left. 0 edits saved.\nThe canvas says that this run has ended once there is space.",
  );
  expect(runs.start(agent, "you"), "a second click leaves no second start behind").toBe(false);
  empty();
  await sees(() => runs.isWorking(agent), false);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toEqual([
    '1: Writer 1 for you starts "Write until the end"',
    "2: Writer 1 for you ends 1, stopped",
  ]);
  expect([calls, notes.length]).toEqual([0, 1]);
});

test.each([
  ["while its agent waits for space", 60_000, "because the canvas could only be read", "failed"],
  ["after its agent gave up", 500, "because the server has no space left", "stopped"],
])(
  "a full canvas that can only be read %s says so, and the run ends once",
  async (_, noSpaceMs, why, end) => {
    const full = Promise.withResolvers<void>();
    let isPlanted = false;
    const tabs = await newAgentTabs(stopsAtSecond(() => isPlanted));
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
    await sees(() => page.saveState().why, "storage_full");

    if (end === "stopped") {
      await sees(() => notes.length, 2);
    }

    isPlanted = true;
    await tabs.reopen();
    await sees(() => page.saveState().why, "read_only");
    await sees(() => notes.length, 2);
    isPlanted = false;
    await tabs.reopen();
    await sees(() => page.saveState().why, "storage_full");
    tabs.empty();
    await sees(() => [page.saveState().why, runs.isWorking(agent)], [null, false]);
    expect(notes.filter((line) => line.includes(why))).toHaveLength(1);
    expect(notes).toHaveLength(end === "stopped" ? 2 : 3);

    const log = await tabs.readLog();

    expect(log).toHaveLength(5);
    expect(log.filter((line) => line.includes(" ends 1"))).toEqual([
      expect.stringContaining(`Writer 1 for you ends 1, ${end}`),
    ]);
  },
);

test("the end of a run that waits for space is saved once, also when the room opens again meanwhile", async () => {
  const { runs, agent, notes, empty, reopen, read } = await openOnFullServer(200);

  await sees(() => notes.length, 2);
  await reopen();
  await sleep(500);
  expect([runs.isWorking(agent), runs.start(agent, "you")]).toEqual([true, false]);
  empty();
  await sees(() => runs.isWorking(agent), false);
  await runs[Symbol.asyncDispose]();
  expect(await read()).toEqual([
    '1: Writer 1 for you starts "Write until the end"',
    ...["2", "3"].map((position) => `${position}: Writer 1 for you, edit`),
    "4: Writer 1 for you ends 1, stopped",
  ]);
});

test("the wait of an agent goes on when a full server also closes the canvas", async () => {
  const { notes, cut } = await openOnFullServer(1500);

  await sleep(500);
  cut();
  await sees(() => notes.length, 2);
  expect(notes[1]).toContain("Writer stopped, because the server has no space left.");
});

test("an agent goes on when the server has space again in time", async () => {
  const { runs, agent, notes, heard, empty } = await openOnFullServer(1500);

  await sleep(500);
  empty();
  await sleep(2000);
  expect([runs.isWorking(agent), notes.length, heard]).toEqual([true, 1, []]);
  await runs[Symbol.asyncDispose]();
  expect(notes[1]).toBe("Writer was stopped. 2 edits saved.");
});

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

test.each([
  ["takes its start away", 1],
  ["keeps its start", 2],
])("after a restore that %s, an agent hears that its run is over", async (_, backTo) => {
  const { openTab: openAgentTab, restore } = await newAgentTabs();
  const ann = await openOn(Weeks, "weeks", openAgentTab("weeks", { id: "ann" }));

  onTestFinished(() => ann[Symbol.asyncDispose]());
  await ann.loaded;

  const titles = () => ann.list(Task).map(({ title }) => title);
  const add = async (title: string) => (await ann.edit(Task.create({ title, week: 1 }))).status;
  const sent = new Set<string>();
  const notes: Array<string> = [];
  const listening = Promise.withResolvers<AbortSignal>();

  const agent = defineAgent(Weeks, {
    ...{ name: "Reporter", task: "Send every title to a service" },
    run: async (canvas, stopped) => {
      listening.resolve(stopped);

      while (!stopped.aborted) {
        for (const { title } of canvas.list(Task)) {
          sent.add(title);
        }

        await sleep(10, undefined, { signal: stopped }).catch(() => {});
      }
    },
  });

  const runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks], openTab: openAgentTab },
    note: (line) => notes.push(line),
  });

  onTestFinished(() => runs[Symbol.asyncDispose]());
  expect(await add("before")).toBe("saved");
  runs.start(agent, "ann");
  await sees(() => sent.has("before"), true);
  expect(runs.runOf(agent)).toBe(2);
  expect(await add("lost")).toBe("saved");

  await restore(backTo);
  await sees(titles, ["before"]);
  expect(await add("after")).toBe("saved");

  const signal = await listening.promise;

  await sees(() => signal.aborted || sent.has("after") || !runs.isWorking(agent), true);
  expect([...sent], "what went to the service").not.toContain("after");
  expect(signal.reason).toBe("restored");
  await sees(() => runs.isWorking(agent), false);
  expect(notes.at(-1)).toBe("Reporter ended, because the canvas was restored. 0 edits saved.");
});

test("when a person stopped the run before a restore, its number goes away but the stop still counts", async () => {
  const { openTab: openAgentTab, restore } = await newAgentTabs();
  await using ann = await openOn(Weeks, "weeks", openAgentTab("weeks", { id: "ann" }));

  await ann.loaded;

  const notes: Array<string> = [];
  const finish = Promise.withResolvers<void>();
  const listening = Promise.withResolvers<AbortSignal>();
  let restored = false;

  const agent = defineAgent(Weeks, {
    ...{ name: "Reader", task: "Read" },
    run: async (_, stopped) => {
      listening.resolve(stopped);
      await finish.promise;
    },
  });

  await using runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks] },
    openTab: (...given) => {
      const tab = openAgentTab(...given);

      return {
        ...tab,
        random: () => 0,
        device: {
          ...tab.device,
          keep: async (next) => {
            await tab.device.keep(next);
            restored ||= next.historyId === "restored";
          },
        },
      };
    },
    note: (line) => notes.push(line),
  });

  runs.start(agent, "ann");

  const signal = await listening.promise;

  await sees(() => ann.runs()[0]?.number, 1);
  expect(runs.runOf(agent)).toBe(1);
  expect(await ann.stop(1)).toEqual({ status: "saved" });
  await sees(() => signal.aborted, true);
  expect(signal.reason).toBe("stopped");
  await restore(1, "restored");
  await sees(() => restored, true);
  expect(runs.isWorking(agent), "the agent has not returned").toBe(true);
  expect(runs.runOf(agent), "the number belongs to another history").toBeNull();
  finish.resolve();
  await sees(() => runs.isWorking(agent), false);
  expect(notes.at(-1)).toBe("Reader was stopped on the page. 0 edits saved.");
});

test("a restore during the end of a run is not a failed edit by its agent", async () => {
  const { openTab: openAgentTab, restore } = await newAgentTabs();
  const ann = await openOn(Weeks, "weeks", openAgentTab("weeks", { id: "ann" }));

  onTestFinished(() => ann[Symbol.asyncDispose]());
  await ann.loaded;
  expect(await ann.edit(Task.create({ title: "before", week: 1 }))).toMatchObject({
    status: "saved",
  });

  const notes: Array<string> = [];
  let missesEnd = false;

  const agent = defineAgent(Weeks, {
    ...{ name: "Reader", task: "Count the tasks" },
    run: async (canvas) => {
      const count = canvas.list(Task).length;

      missesEnd = true;

      return count;
    },
  });

  const runs = openRuns({
    ...{ agents: [agent], canvases: [Weeks] },
    openTab: (name, sender) => {
      const tab = openAgentTab(name, sender);

      return {
        ...tab,
        connect: (events) =>
          tab.connect({
            ...events,
            received: (message) => {
              if (!missesEnd) {
                events.received(message);
              }
            },
          }),
      };
    },
    note: (line) => notes.push(line),
  });

  onTestFinished(() => runs[Symbol.asyncDispose]());
  runs.start(agent, "ann");
  await sees(() => ann.runs()[0]?.state.case, "ended");
  expect(runs.isWorking(agent)).toBe(true);
  missesEnd = false;
  await restore(1);
  await sees(() => runs.isWorking(agent), false);
  expect(notes.at(-1)).toBe("Reader ended, because the canvas was restored. 0 edits saved.");
});

test("agents that a page could not tell apart, or that have no canvas, are refused", async () => {
  const maker = newMaker(1);
  const nameless = { ...maker, name: "x".repeat(65) };

  await expect(open({ canvases: [Weeks], agents: [maker, maker] })).rejects.toThrow("same name");
  await expect(open({ canvases: [Plan], agents: [maker] })).rejects.toThrow('works on "weeks"');
  await expect(open({ canvases: [Weeks], agents: [nameless] })).rejects.toThrow("1 to 64 bytes");

  for (const [name, words] of [
    [".", "no page could ask for it"],
    ["..", "no page could ask for it"],
    ["\ud800", "surrogate pair"],
    ["a\0b", "U+0000"],
  ] as const) {
    const agents = [{ ...maker, name }];

    await expect(open({ canvases: [Weeks], agents })).rejects.toThrow(words);
  }

  for (const task of ["", "x".repeat(129), "\ud800"]) {
    const agents = [{ ...maker, task }];

    await expect(open({ canvases: [Weeks], agents })).rejects.toThrow("1 to 128 bytes");
  }
});
