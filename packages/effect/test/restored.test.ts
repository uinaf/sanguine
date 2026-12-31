import { Effect } from "effect";
import { expect, test } from "vite-plus/test";

import { readRuns } from "../../react/test/run-actions.ts";
import { startApp } from "../../testing/src/testing.ts";
import { Plan, Task } from "../../testing/test/plan.ts";
import { restoreCanvas } from "../../testing/test/restore.ts";
import { toLiveCanvas } from "../src/canvas.ts";

const server = new URL("../../testing/test/server.ts", import.meta.url);

test.each(["stop", "undo"] as const)(
  "a React callback and a deferred Effect cannot %s a replacement run after a restore (E11)",
  async (action) => {
    await using app = await startApp(server);
    const tab = await app.openTab(Plan);
    const plan = toLiveCanvas(tab, Effect.never);
    const title = () => tab.list(Task)[0]?.title;

    expect(await tab.edit(Task.create({ title: "Plan" }))).toMatchObject({ status: "saved" });
    await app.startAgent("Writer");
    await expect.poll(title).toBe("Plan!");
    const [first = expect.fail()] = readRuns(tab);
    expect(await first.stop()).toMatchObject({ status: "saved" });
    await expect.poll(() => tab.runs()[0]?.state.case).toBe("ended");

    await app.startAgent("Writer");
    await expect.poll(title).toBe("Plan!!");
    const [lost = expect.fail()] = readRuns(tab);
    const click = lost[action];
    const deferred = plan[action](lost.number);

    await restoreCanvas(app, "replacement", lost.number - 1);
    await expect.poll(title).toBe("Plan!");
    await app.startAgent("Writer");
    await expect.poll(title).toBe("Plan!!");
    const [replacement = expect.fail(), survivor = expect.fail()] = readRuns(tab);
    expect(replacement.number).toBe(lost.number);
    expect(survivor.number).toBe(first.number);

    const refused = { status: "refused", id: null };
    expect.soft(await click()).toMatchObject(refused);
    expect.soft(await Effect.runPromise(deferred)).toMatchObject(refused);
    expect.soft(tab.runs()[0]?.state.case).toBe("open");
    expect.soft(title()).toBe("Plan!!");
    expect(tab.unsaved()).toEqual([]);

    await app.kill();
    await app.start();
    const reopened = await app.openTab(Plan);
    expect(reopened.runs()[0]?.state.case).toBe("open");
    expect(reopened.list(Task)[0]?.title).toBe("Plan!!");

    expect(await replacement.stop()).toMatchObject({ status: "saved" });
    await expect.poll(() => reopened.runs()[0]?.state.case).toBe("ended");
    expect(await Effect.runPromise(plan.undo(replacement.number))).toMatchObject({
      status: "saved",
    });
    await expect.poll(title).toBe("Plan!");
    expect(await survivor.undo()).toMatchObject({ status: "saved" });
    await expect.poll(title).toBe("Plan");
  },
);
