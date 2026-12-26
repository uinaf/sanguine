import { defineAgent as promiseAgent } from "@sanguine.build/client/agent";
import { openOn } from "@sanguine.build/client/inside";
import { Effect } from "effect";
import { expect, test } from "vite-plus/test";

import { openRuns } from "../../server/src/runs.ts";
import { newAgentTabs, sees } from "../../server/test/harness.ts";
import { Task, Weeks } from "../../server/test/planner.ts";
import { toPromiseAgent } from "../src/agent.ts";
import { defineAgent } from "../src/effect.ts";

for (const name of ["Promise", "Effect"]) {
  test(`${name}: an agent can save after 505 refusals, a person keeps theirs`, async () => {
    const { openTab } = await newAgentTabs();
    await using page = await openOn(Weeks, Weeks.name, openTab(Weeks.name, { id: "you" }));
    await page.loaded;
    const create = Task.create({ title: "gone", week: 1 });
    await page.edit(create);
    const [one] = page.list(Task);

    if (one === undefined) {
      throw new Error("the task is missing");
    }

    await page.edit(Task.remove(one));
    const change = Task.update(one, { week: 2 });
    const refused = await page.edit(change);
    const valid = Task.create({ title: "kept", week: 3 });
    const task = "Update a removed task";
    const codes: Array<string> = [];

    const agent =
      name === "Promise"
        ? promiseAgent(Weeks, {
            name,
            task,
            run: async (canvas) => {
              for (let i = 0; i < 505; i += 1) {
                const result = await canvas.edit(change);
                codes.push(result.status === "refused" ? result.code : result.status);
              }

              return (await canvas.edit(valid)).status;
            },
          })
        : await Effect.runPromise(
            toPromiseAgent(
              defineAgent(Weeks, {
                name,
                task,
                run: Effect.fn(function* (canvas) {
                  for (let i = 0; i < 505; i += 1) {
                    const result = yield* canvas.edit(change);
                    codes.push(result.status === "refused" ? result.code : result.status);
                  }

                  return (yield* canvas.edit(valid)).status;
                }),
              }),
            ),
          );

    const notes: Array<string> = [];

    await using runs = openRuns({
      agents: [agent],
      canvases: [Weeks],
      openTab,
      note: (line) => notes.push(line),
    });

    runs.start(agent, "you");
    await sees(() => runs.isWorking(agent), false);
    expect(notes[1]).toContain("is done and returned 'saved'. 1 edit saved, 505 not:");
    expect(codes).toEqual(Array.from({ length: 505 }, () => "missing"));
    expect(notes[1]).toContain("(505 times)");
    await sees(() => page.list(Task).map(({ title }) => title), ["kept"]);
    expect(refused).toMatchObject({ status: "refused", code: "missing" });
    expect(page.unsaved()).toMatchObject([refused]);
  });
}

test("a later refusal frees only its own place while the first edit waits", async () => {
  const { openTab } = await newAgentTabs();
  const notes: Array<string> = [];

  const agent = promiseAgent(Weeks, {
    name: "Planner",
    task: "Save two tasks",
    run: async (canvas) => {
      const valid = Task.create({ title: "valid", week: 1 });
      const first = canvas.edit(valid);
      const invalid = Task.create({ title: "invalid", week: 54 });
      const later = Array.from({ length: 499 }, () => canvas.edit(invalid));
      const full = await canvas.edit(valid);
      await Promise.all(later);
      const next = await canvas.edit(valid);

      return [
        full.status === "refused" ? full.code : full.status,
        next.status,
        (await first).status,
      ];
    },
  });

  await using runs = openRuns({
    agents: [agent],
    canvases: [Weeks],
    openTab,
    note: (line) => notes.push(line),
  });

  runs.start(agent, "you");
  await sees(() => runs.isWorking(agent), false);
  expect(notes[1]).toContain("[ 'too_many_unsaved', 'saved', 'saved' ]. 2 edits saved, 500 not:");
  expect(notes[1]).toContain("(499 times)");
});
