import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineAgent } from "@sanguine.build/client/agent";
import { createServer } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { freePort } from "../../server/test/harness.ts";
import { openLocalServer } from "../../server/src/server.ts";
import { Plan, Task } from "./runs/plan.ts";

const effect = process.env["EFFECT"] ?? "effect";

const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (plan) => {
    for (const task of plan.list(Task)) {
      await plan.edit(Task.update(task, { week: task.week + 1 }));
    }
  },
});

test.each(["promise", "effect"])(
  "a page without React starts an agent and undoes its work, with the %s SDK",
  async (sdk) => {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-runs-"));
    const problems: Array<unknown> = [];

    const server = await openLocalServer({
      ...{ canvases: [Plan], agents: [planner], port: await freePort() },
      file: join(folder, "canvas.db"),
      report: (problem) => problems.push(problem),
      note: () => {},
      page: (upgrades) =>
        createServer({
          ...{ root: join(import.meta.dirname, "runs"), configFile: false, logLevel: "error" },
          ...{ appType: "mpa", cacheDir: join(folder, "vite") },
          resolve: { alias: { effect } },
          optimizeDeps: { noDiscovery: true },
          server: { middlewareMode: true, ws: { server: upgrades } },
        }),
    });

    onTestFinished(async () => {
      await server[Symbol.asyncDispose]();
      await rm(folder, { recursive: true, force: true });
    });

    const browser = await launchBrowser();

    onTestFinished(() => browser.close());

    const page = await browser.newPage();

    page.on("pageerror", (error) => problems.push(error.message));
    await page.addInitScript(() => {
      new MutationObserver((changes) => {
        const { dataset } = document.documentElement;
        const drawn = changes.filter(({ target }) => target.nodeName === "UL").length;

        dataset["drawn"] = String(Number(dataset["drawn"] ?? 0) + drawn);
      }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(`${server.url}/${sdk}.html`);
    await expect.poll(() => page.title()).toBe("started: 202");
    await expect.poll(() => page.textContent("#cards")).toBe("a 11, b 11");
    await expect
      .poll(() => page.textContent("#runs li"))
      .toBe("Planner for you: Move every task one week later. Undo");

    const drawn = Number(await page.getAttribute("html", "data-drawn"));

    expect(drawn, "the test sees when the list is drawn").toBeGreaterThan(0);
    expect(drawn, "the run, and that it can be undone").toBeLessThanOrEqual(2);
    await page.click("#runs button");
    await expect.poll(() => page.title()).toBe("saved");
    expect(await page.textContent("#cards")).toBe("a 10, b 10");
    await expect.poll(() => page.textContent("#runs li")).toContain("Undone, 0 stay");
    expect(await page.isDisabled("#runs button")).toBe(true);
    expect(problems).toEqual([]);
  },
);
