import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { array, number, object, parse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { type App, startApp } from "../src/testing.ts";
import { Plan, Task } from "./plan.ts";

const server = new URL("server.ts", import.meta.url);

const initialHex = (history: string): string =>
  createHash("sha256").update(`initialize:${history}`).digest("hex").slice(0, 32);

const initialNode = (history: string, index: number): string => {
  const bytes = Buffer.alloc(24);

  Buffer.from(initialHex(history), "hex").copy(bytes, 6);
  bytes.writeUInt16BE(index, 22);

  return bytes.toString("base64url");
};

const Earlier = array(object({ history: string(), backTo: number() }));

async function restoreCanvas(app: App, history: string, backTo: number): Promise<void> {
  await app.kill();

  const database = new DatabaseSync(join(app.folder, ".sanguine", "canvas.db"));

  try {
    database.exec("PRAGMA busy_timeout = 5000");

    const canvas = parse(
      object({ history: string(), earlier: string() }),
      database.prepare("SELECT history, earlier FROM canvas WHERE id = ?").get("plan"),
    );

    const earlier = parse(Earlier, JSON.parse(canvas.earlier));

    earlier.push({ history: canvas.history, backTo });

    database.exec("BEGIN IMMEDIATE");

    try {
      database
        .prepare("UPDATE canvas SET history = ?, earlier = ? WHERE id = ?")
        .run(history, JSON.stringify(earlier), "plan");
      database
        .prepare("DELETE FROM entry WHERE canvas = ? AND log = '' AND position > ?")
        .run("plan", backTo);
      database
        .prepare("DELETE FROM edit WHERE canvas = ? AND log = '' AND position > ?")
        .run("plan", backTo);
      database
        .prepare("UPDATE log SET head = ?, batch = ? WHERE canvas = ? AND log = ''")
        .run(backTo, `restore:${history}`, "plan");
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }

  await app.start();
}

test("a restore to before setup starts the new history with new node ids", async () => {
  await using app = await startApp(server);
  const ada = await app.openTab(Plan);
  const initial = Task.create({ title: "First" });
  const first = await ada.initialize(initial);

  expect(first).toMatchObject({ status: "saved" });
  const oldId = first.status === "saved" ? first.nodes[0]?.id : undefined;

  await ada[Symbol.asyncDispose]();
  await restoreCanvas(app, "restored-before-setup", 0);

  const ben = await app.openTab(Plan, "Ben");

  expect(ben.list(Task)).toEqual([]);
  const again = await ben.initialize(initial);

  expect(again).toMatchObject({ status: "saved" });
  const newId = again.status === "saved" ? again.nodes[0]?.id : undefined;

  expect(newId).toBe(initialNode("restored-before-setup", 0));
  expect(newId).not.toBe(oldId);
  await expect.poll(() => ben.list(Task).map(({ id }) => id)).toEqual([newId]);
});

test("a restored deletion stays deleted and a new setup gets new node ids", async () => {
  await using app = await startApp(server);
  const ada = await app.openTab(Plan);
  const initial = Task.create({ title: "First" });
  const first = await ada.initialize(initial);

  expect(first).toMatchObject({ status: "saved" });
  const oldId = first.status === "saved" ? first.nodes[0]?.id : undefined;

  const created = ada.list(Task)[0] ?? expect.fail("there is no task");

  expect(await ada.edit(Task.remove(created))).toMatchObject({ status: "saved" });
  await expect.poll(() => ada.list(Task).length).toBe(0);
  await ada[Symbol.asyncDispose]();
  await restoreCanvas(app, "restored-after-delete", 2);

  const ben = await app.openTab(Plan, "Ben");

  expect(ben.list(Task)).toEqual([]);
  const again = await ben.initialize(initial);

  expect(again).toMatchObject({ status: "saved" });
  const newId = again.status === "saved" ? again.nodes[0]?.id : undefined;

  expect(newId).toBe(initialNode("restored-after-delete", 0));
  expect(newId).not.toBe(oldId);
  await expect.poll(() => ben.list(Task).map(({ id }) => id)).toEqual([newId]);
});

test("a restore before a deletion keeps live nodes and a setup does not overwrite them", async () => {
  await using app = await startApp(server);
  const ada = await app.openTab(Plan);
  const initial = Task.create({ title: "First" });
  const first = await ada.initialize(initial);

  expect(first).toMatchObject({ status: "saved" });
  const oldId = first.status === "saved" ? first.nodes[0]?.id : undefined;

  expect(
    await ada.edit(Task.remove(ada.list(Task)[0] ?? expect.fail("there is no task"))),
  ).toMatchObject({
    status: "saved",
  });
  await expect.poll(() => ada.list(Task).length).toBe(0);
  await ada[Symbol.asyncDispose]();
  await restoreCanvas(app, "restored-before-delete", 1);

  const ben = await app.openTab(Plan, "Ben");

  expect(ben.list(Task).map(({ id, title }) => ({ id, title }))).toEqual([
    { id: oldId, title: "First" },
  ]);
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });
  expect(ben.list(Task)).toHaveLength(1);

  const again = await ben.initialize(Task.create({ title: "Another" }));

  expect(again).toMatchObject({ status: "saved" });
  const newId = again.status === "saved" ? again.nodes[0]?.id : undefined;

  expect(newId).toBe(initialNode("restored-before-delete", 0));
  expect(newId).not.toBe(oldId);
  await expect
    .poll(() =>
      ben
        .list(Task)
        .map(({ id, title }) => [id, title])
        .toSorted((one, other) => String(one[0]).localeCompare(String(other[0]))),
    )
    .toEqual(
      [
        [oldId, "First"],
        [newId, "Another"],
      ].toSorted((one, other) => String(one[0]).localeCompare(String(other[0]))),
    );
});

test("setup is shared across people and a different setup cannot take its place", async () => {
  await using app = await startApp(server);
  const ada = await app.openTab(Plan);
  const ben = await app.openTab(Plan, "Ben");
  const initial = Task.create({ title: "First" });

  expect(await ada.initialize(initial)).toMatchObject({ status: "saved" });
  await expect.poll(() => ben.list(Task).length).toBe(1);
  expect(await ben.initialize(initial)).toMatchObject({ status: "saved" });
  expect(ben.list(Task)).toHaveLength(1);
  expect(await ben.initialize(Task.create({ title: "Different" }))).toMatchObject({
    status: "refused",
  });
  expect(ben.unsaved()).toMatchObject([{ canSendAgain: false }]);
  expect(await ada.edit(initial)).toMatchObject({ status: "saved" });
  await expect.poll(() => ben.list(Task).map(({ title }) => title)).toEqual(["First", "First"]);
});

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

const systemPorts = async (): Promise<string> =>
  process.platform === "darwin"
    ? promisify(execFile)("sysctl", [
        ...["-n", "net.inet.ip.portrange.first", "net.inet.ip.portrange.last"],
      ]).then(({ stdout }) => stdout)
    : readFile("/proc/sys/net/ipv4/ip_local_port_range", "utf8");

test("an app starts again also when the system gave all its ports to other programs", async () => {
  await using app = await startApp(server);
  const port = Number(new URL(app.url).port);
  const [first = 0, last = 0] = (await systemPorts()).trim().split(/\s+/u).map(Number);

  expect(last).toBeGreaterThan(first);
  await app.kill();

  if (port >= first && port <= last) {
    const other = createServer().listen(port, "127.0.0.1");

    onTestFinished(() => void other.close());
    await once(other, "listening");
  }

  await app.start();
  expect(await isUp(app.url)).toBe(true);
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
