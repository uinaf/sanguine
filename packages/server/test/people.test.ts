import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { createServer as createGate } from "node:net";
import { join } from "node:path";

import { createServer, type ViteDevServer } from "vite";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";

import { describe } from "../src/words.ts";
import {
  addTask,
  ask,
  comeIn,
  freePort,
  isSaved,
  newDevice,
  newFolder,
  open,
  openTab,
  readLog,
  sees,
  titles,
} from "./harness.ts";
import { Plan } from "./plan.ts";
import { newMaker, Weeks } from "./planner.ts";

const people = [{ name: "Ada" }, { name: "Ben" }] as const;

async function openForTwo(options: Parameters<typeof open>[0] = {}) {
  const opened = await open({ canvases: [Weeks], people, port: 0, ...options });
  const [ada = 0, ben = 0] = opened.server.people.map(({ url }) => Number(new URL(url).port));

  return { ...opened, ada, ben };
}

const pageOf = (port: number) => `http://localhost:${port}`;

test("each person has a port, and an agent works for the one whose page asked", async () => {
  const { server, notes, ada, ben } = await openForTwo({ agents: [newMaker(1)] });
  const tabs = [await openTab(ada, "weeks"), await openTab(ben, "weeks")];

  expect(server.people.map(({ name }) => name)).toEqual(["Ada", "Ben"]);
  expect(server.url).toBe(pageOf(ada));
  await sees(() => tabs.map((tab) => tab.picture().you), [{ id: "Ada" }, { id: "Ben" }]);

  for (const port of [ben, ada]) {
    const before = notes.length;

    await ask({ port, method: "POST", path: "/sanguine/agents/Maker", origin: pageOf(port) });
    await sees(() => notes.length, before + 2);
  }

  const askedBy = (tab: (typeof tabs)[number]) =>
    [...tab.picture().objects.values()]
      .flatMap(({ fields }) => fields.slice(0, 1))
      .map(({ writer }) => [writer?.id, writer?.agent?.personId].join(" for "))
      .toSorted();

  for (const tab of tabs) {
    await sees(() => askedBy(tab), ["Maker for Ada", "Maker for Ben"]);
  }
});

test("a page of one person cannot come in as another", async () => {
  const { notes, ada, ben } = await openForTwo({ agents: [newMaker(1)] });
  const path = "/sanguine/canvas/weeks";

  for (const [port, other] of [
    [ada, ben],
    [ben, ada],
  ] as const) {
    expect(await comeIn({ port, path, origin: pageOf(port) })).toBe("open");
    expect(await comeIn({ port, path, origin: pageOf(other) })).toBe("refused with 403");
    expect(
      await ask({ port, method: "POST", path: "/sanguine/agents/Maker", origin: pageOf(other) }),
    ).toMatchObject({ status: 403 });
  }

  expect(notes).toEqual([]);
});

async function isFree(port: number): Promise<boolean> {
  const gate = createGate();
  const { promise, resolve } = Promise.withResolvers<boolean>();

  gate.once("error", () => {
    resolve(false);
  });
  gate.listen(port, "127.0.0.1", () => {
    gate.close(() => {
      resolve(true);
    });
  });

  return promise;
}

async function freePair(): Promise<number> {
  for (;;) {
    const port = await freePort();

    if (port < 65_535 && (await isFree(port + 1))) {
      return port;
    }
  }
}

test("a port that gets another name sends nothing of the person before", async () => {
  const { server, file, ada } = await openForTwo({ canvases: [Plan] });
  const device = newDevice();
  const tab = await openTab(ada, "plan", device);

  await sees(() => tab.picture().connection, "live");
  await addTask(tab, "saved by Ada");
  await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
  await server[Symbol.asyncDispose]();
  await addTask(tab, "never sent");

  const next = await open({ people: [people[1]], port: ada, file });

  await sees(() => [tab.picture().you, tab.picture().connection], [{ id: "Ben" }, "live"]);
  await addTask(tab, "saved by Ben");
  await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
  expect(titles(tab).toSorted()).toEqual(["saved by Ada", "saved by Ben"]);
  expect(device.left.map(({ person, edits }) => `${person}: ${edits.length}`)).toEqual(["Ada: 1"]);
  await next.server[Symbol.asyncDispose]();
  expect(readLog(file)).toEqual([
    "1: Ada undefined for undefined, edit",
    "2: Ben undefined for undefined, edit",
  ]);
});

test("when the port of the second person is taken, the first one gets none either", async () => {
  const port = await freePair();
  const file = join(newFolder(), "canvas.db");
  const gate = createGate();

  gate.listen(port + 1, "127.0.0.1");
  await once(gate, "listening");
  await expect(open({ people, port, file })).rejects.toThrow(`Port ${port + 1} is taken`);
  gate.close();
  await once(gate, "close");

  const { server } = await open({ people, port, file });

  expect(server.people.map(({ url }) => url)).toEqual([pageOf(port), pageOf(port + 1)]);
});

test("people that nobody could tell apart are refused", async () => {
  await expect(open({ people: [people[0], people[0]] })).rejects.toThrow("same name");
  await expect(open({ people: [{ name: "" }] })).rejects.toThrow("1 to 64 bytes");
  await expect(open({ people: [{ name: "é".repeat(33) }] })).rejects.toThrow("1 to 64 bytes");
  await expect(open({ people: [{ name: "Ada \uD83D" }] })).rejects.toThrow("surrogate pair");
  await expect(open({ people: [{ name: "A\0da" }] })).rejects.toThrow("U+0000");

  const file = join(newFolder(), "canvas.db");

  await expect(open({ people: JSON.parse("[]"), file })).rejects.toThrow("at least one person");
  expect(existsSync(file), "nothing began").toBe(false);
});

test("one dev server of Vite reloads the pages of all people", async () => {
  const folder = newFolder();
  const started: Array<ViteDevServer> = [];

  writeFileSync(join(folder, "index.html"), "<!doctype html><title>starter</title>\n");

  const { ada, ben } = await openForTwo({
    page: async (server) => {
      const vite = await createServer({
        ...{ root: folder, configFile: false, appType: "mpa", logLevel: "silent" },
        server: { middlewareMode: true, ws: { server } },
      });

      started.push(vite);

      return vite;
    },
  });

  const heard = await Promise.all(
    [ada, ben].map(async (port) => {
      const { text } = await ask({ port, path: "/@vite/client" });
      const token = /wsToken = "(?<token>[^"]+)"/u.exec(text)?.groups?.["token"];

      const socket = new WebSocket(`ws://localhost:${port}/?token=${token}`, "vite-hmr", {
        origin: pageOf(port),
      });

      const said: Array<string> = [];

      socket.on("message", (message) => {
        said.push(String(message));
      });
      await once(socket, "message");

      return said;
    }),
  );

  started[0]?.ws.send({ type: "full-reload" });

  for (const said of heard) {
    await sees(() => said, ['{"type":"connected"}', '{"type":"full-reload"}']);
  }
});

test("the command prints where each person works", () => {
  expect(
    describe({
      canvases: ["plan"],
      people: [
        { name: "Ada", url: "http://localhost:4000" },
        { name: "Ben", url: "http://localhost:4001" },
      ],
      ...{ file: "canvas.db", agents: [] },
    }),
  ).toBe(
    [
      'Canvas "plan" as Ada  http://localhost:4000',
      'Canvas "plan" as Ben  http://localhost:4001',
      "Saved in              canvas.db",
      "Ctrl+C stops the server. What is saved stays.",
    ].join("\n"),
  );
});
