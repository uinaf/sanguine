import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

import { startApp } from "../src/testing.ts";
import { Plan, Task } from "./plan.ts";

const server = new URL("server.ts", import.meta.url);

const isUp = async (url: string): Promise<boolean> =>
  fetch(url).then(
    () => true,
    () => false,
  );

test("each person has a tab of their own, also after a kill", async () => {
  await using app = await startApp(server);
  const [ada, ben] = [await app.openTab(Plan), await app.openTab(Plan, "Ben")];

  expect([ada.you()?.id, ben.you()?.id]).toEqual(["Ada", "Ben"]);

  await app.kill();

  const edits = [
    ada.edit(Task.create({ title: "by Ada" })),
    ben.edit(Task.create({ title: "by Ben" })),
  ];

  await app.start();
  expect(await Promise.all(edits)).toMatchObject([{ status: "saved" }, { status: "saved" }]);
  await expect
    .poll(() =>
      ada
        .list(Task)
        .map(({ title }) => title)
        .toSorted(),
    )
    .toEqual(["by Ada", "by Ben"]);
  await expect(app.openTab(Plan, "Cem")).rejects.toThrow(
    'This app has no person "Cem", only Ada, Ben.',
  );
});

test("the only person of an app has a name too", async () => {
  await using app = await startApp(server, { env: { ONLY: "Ada" } });
  const ada = await app.openTab(Plan, "Ada");

  expect(await ada.edit(Task.create({ title: "by Ada" }))).toMatchObject({ status: "saved" });
  await app.startAgent("Sleeper", "Ada");
});

test("an agent that does not start says why", async () => {
  await using app = await startApp(server);

  await app.startAgent("Sleeper", "Ben");
  await expect(app.startAgent("Sleeper")).rejects.toThrow("Sleeper did not start: Sleeper");
  await expect(app.startAgent("Nobody")).rejects.toThrow("Nobody did not start: There is nothing");
});

test("a server that does not start gives its own words", async () => {
  await expect(startApp(new URL("broken.ts", import.meta.url))).rejects.toThrow(
    "this server has a mistake",
  );
});

test("the app ends with its scope, also when the test throws", async () => {
  let url = "";

  const failing = async () => {
    await using app = await startApp(server);

    ({ url } = app);
    await expect(app.start()).rejects.toThrow("The app still runs. Kill it first.");
    expect(await isUp(url)).toBe(true);
    throw new Error("a test that fails");
  };

  await expect(failing()).rejects.toThrow("a test that fails");
  expect(await isUp(url)).toBe(false);
});

test.each(["throws", "SIGINT", "SIGKILL"] as const)(
  "an app that nobody closes ends with the process that started it: %s",
  async (how) => {
    const runner = spawn(process.execPath, [join(import.meta.dirname, "forgetful.ts"), how], {
      stdio: ["ignore", "pipe", "ignore"],
    });

    onTestFinished(() => {
      runner.kill("SIGKILL");
    });

    let url = "";

    runner.stdout.setEncoding("utf8").on("data", (text: string) => {
      url += text.trim();
    });
    await expect.poll(() => url).toContain("http://localhost:");
    expect(await isUp(url)).toBe(true);

    const isOver = once(runner, "exit");

    if (how !== "throws") {
      runner.kill(how);
    }

    await isOver;
    await expect.poll(() => isUp(url)).toBe(false);
  },
);
