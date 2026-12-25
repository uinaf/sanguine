import { defineAgent } from "@sanguine.build/client/agent";
import { expect, test } from "vite-plus/test";

import { ask, deadlineMs, freePort, newFolder, open, openTab, sees, start } from "./harness.ts";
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

const listed = (isWorking: boolean) =>
  JSON.stringify([
    { name: "Maker", task: "Make tasks", canvas: "weeks", isWorking: false },
    { name: "Pretend planner", task: "Move every task one week later", canvas: "weeks", isWorking },
  ]);

test("an agent works when a person asks it, once at a time, and says how it ended", async () => {
  const agents = [newMaker(3), newPlanner(20)];
  const { port, notes, problems } = await open({ canvases: [Weeks], agents });
  const tab = await agentTab(port);

  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(false));
  expect((await press(port, "Maker")).status).toBe(202);
  await sees(() => notes, ['Maker started on "weeks".', "Maker is done. 3 edits saved."]);
  await sees(() => weeks(tab), [1, 1, 1]);

  expect((await press(port, "Pretend planner")).status).toBe(202);
  expect((await press(port, "Pretend planner")).status).toBe(409);
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(true));
  await sees(() => notes.at(-1), "Pretend planner is done and returned 3. 3 edits saved.");
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe(listed(false));
  await sees(() => weeks(tab), [2, 2, 2]);
  expect(fieldsOf(tab, "week")[0]?.writer).toEqual({
    id: "Pretend planner",
    agent: { run: expect.any(Number), personId: "you" },
  });

  expect((await press(port, "Pretend planner")).status).toBe(202);
  await sees(() => weeks(tab), [3, 3, 3]);
  expect((await press(port, "Nobody")).status).toBe(404);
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
      throw new Error("the plan is too hard");
    },
  });

  const { port, notes } = await open({ canvases: [Weeks], agents: [failing] });
  const tab = await agentTab(port);

  await press(port, "Failing");
  await sees(() => notes.length, 2);
  expect(notes[1]).toMatch(
    /^Failing failed: the plan is too hard\. 1 edit saved, 1 not:\n.*must be 52 or less/u,
  );
  await sees(() => weeks(tab), [1]);
  expect((await press(port, "Failing")).status).toBe(202);
  await sees(() => weeks(tab), [1, 1]);
});

const startAgents = async (folder: string) => {
  const port = await freePort();
  const app = start("agents.ts", folder, [String(port)]);

  await app.ready;

  return { ...app, port, tab: await agentTab(port) };
};

const moved = (tab: Tab): number => weeks(tab).filter((week) => week === 2).length;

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

    const second = await startAgents(folder);

    await sees(() => weeks(second.tab).length, 30);

    const now = moved(second.tab);

    expect(now).toBeGreaterThanOrEqual(seen);
    expect(now).toBeLessThan(30);
    expect(second.texts.output).not.toContain("started");

    if (signal === "SIGINT") {
      expect(first.texts.output).toContain(`Pretend planner was stopped. ${now} edits saved.`);
    }
  },
);

test("an agent that does not listen is cut off after Ctrl+C", async () => {
  const app = await startAgents(newFolder());

  await press(app.port, "Stubborn");

  const before = performance.now();

  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: 0, signal: null });
  expect(performance.now() - before).toBeLessThan(deadlineMs / 2);
  expect(app.texts.output).toContain("Stubborn was stopped. 0 edits saved.");
});

test("agents that a page could not tell apart, or that have no canvas, are refused", async () => {
  const maker = newMaker(1);
  const nameless = { ...maker, name: "x".repeat(65) };

  await expect(open({ canvases: [Weeks], agents: [maker, maker] })).rejects.toThrow("same name");
  await expect(open({ canvases: [Plan], agents: [maker] })).rejects.toThrow('works on "weeks"');
  await expect(open({ canvases: [Weeks], agents: [nameless] })).rejects.toThrow("1 to 64 bytes");
});
