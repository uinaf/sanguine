import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { fileURLToPath } from "node:url";

import { Client, type CallToolResult } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { startApp } from "@sanguine.build/testing";
import { array, literal, number, object, parse, string, tuple, unknown } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { Board, Card } from "../board.ts";
import { readLogFrom } from "./harness.ts";
import { cardsIn, kindsIn } from "./log.ts";
import { until } from "./wait.ts";

const mcp = fileURLToPath(new URL("../mcp.ts", import.meta.url));

const Row = tuple([string(), literal("card"), object({ title: string() }), string()]);

const rowsIn = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.startsWith('["n'))
    .map((line) => parse(Row, JSON.parse(line)));

const rowFor = (text: string, title: string) =>
  rowsIn(text).find((row) => row[2].title === title) ?? expect.fail(`no row for ${title}`);

const textOf = (result: CallToolResult): string =>
  result.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

async function openClient(url: string): Promise<Client> {
  const client = new Client({ name: "board-mcp-test", version: "0.0.0" });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcp, url, "board"],
  });

  await client.connect(transport);

  return client;
}

async function freePort(): Promise<number> {
  const server = createNetServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = parse(object({ port: number() }), server.address());

  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

  return port;
}

test(
  "an MCP agent works the board, stops and is undone, and the log shows it",
  { timeout: 120_000 },
  async () => {
    const app = await startApp(new URL("../server.ts", import.meta.url));

    onTestFinished(() => app[Symbol.asyncDispose]());

    const person = await app.openTab(Board);

    const made = await person.edit([
      Card.create({ title: "Alpha" }, { x: -455, y: -260 }),
      Card.create({ title: "Beta" }, { x: -225, y: -260 }),
    ]);

    expect(made.status, "the person made two cards").toBe("saved");

    const alpha = person.list(Card).find(({ title }) => title === "Alpha") ?? expect.fail("Alpha");
    const beta = person.list(Card).find(({ title }) => title === "Beta") ?? expect.fail("Beta");

    const original = {
      alpha: { x: alpha.x, y: alpha.y },
      beta: { x: beta.x, y: beta.y },
    };

    const client = await openClient(app.url);

    try {
      expect(await client.ping(), "ping answers").toEqual({});

      const listed = await client.listTools();
      const served = await fetch(`${app.url}/sanguine/canvas/board/tools`);
      const catalog = parse(object({ tools: array(unknown()) }), await served.json());

      expect(listed.tools, "the adapter passes the server's tools through").toEqual(catalog.tools);
      expect(listed.tools.map(({ name }) => name)).toEqual([
        "start",
        "read",
        "edit",
        "suggest",
        "finish",
      ]);

      const started = await client.callTool({
        name: "start",
        arguments: { agent: "Claude", task: "Organize two cards" },
      });

      expect(started.isError, "start is not an error").not.toBe(true);

      const startedText = textOf(started);
      const run = /Your run is ([\w-]+)\./u.exec(startedText)?.[1] ?? expect.fail(startedText);
      const first = Number.parseInt(run, 10);

      await until(
        () => person.runs().find(({ number }) => number === first)?.state.case,
        (state) => state === "open",
        "run 1 to open",
      );

      const read = await client.callTool({
        name: "read",
        arguments: { run, type: "card", place: true },
      });

      expect(read.isError, "read is not an error").not.toBe(true);

      const readText = textOf(read);

      expect(readText, "the canvas-data marks stay").toMatch(/<canvas-data [0-9a-f]{12}>\n/u);
      expect(readText, "the canvas-data marks close").toMatch(/\n<\/canvas-data [0-9a-f]{12}>\n$/u);

      const alphaRow = rowFor(readText, "Alpha");
      const betaRow = rowFor(readText, "Beta");

      const moved = await client.callTool({
        name: "edit",
        arguments: {
          run,
          changes: [
            {
              update: alphaRow[3],
              set: { x: original.alpha.x + 100, y: original.alpha.y + 20 },
            },
          ],
        },
      });

      expect(moved.isError, "the first edit is saved").not.toBe(true);
      expect(textOf(moved)).toContain("Saved: 1 change.");
      await until(
        () => person.get(Card, alpha.id)?.x,
        (x) => x === original.alpha.x + 100,
        "Alpha to move",
      );

      const hold = person.hold([beta.id]);

      await until(
        () => hold.isGranted(),
        (granted) => granted,
        "the hold on Beta",
      );

      const held = await client.callTool({
        name: "edit",
        arguments: {
          run,
          changes: [{ update: betaRow[3], set: { x: original.beta.x + 100 } }],
        },
      });

      expect(held.isError, "the held edit is refused").toBe(true);
      expect(textOf(held)).toContain("Not saved: held.");
      hold.letGo();

      const finished = await client.callTool({ name: "finish", arguments: { run } });

      expect(finished.isError, "finish is not an error").not.toBe(true);
      expect(textOf(finished)).toContain("Your work has ended.");
      expect(textOf(finished)).toContain("Changes that this run saved: 1.");
      await until(
        () => person.runs().find(({ number }) => number === first)?.state.case,
        (state) => state === "ended",
        "run 1 to end",
      );

      expect(await person.undo(first)).toMatchObject({ status: "saved" });
      await until(
        () => person.get(Card, alpha.id)?.x,
        (x) => x === original.alpha.x,
        "Alpha to go back after run 1",
      );

      const startedAgain = await client.callTool({
        name: "start",
        arguments: { agent: "Codex", task: "Move a card again" },
      });

      expect(startedAgain.isError, "the second start is not an error").not.toBe(true);

      const againText = textOf(startedAgain);
      const again = /Your run is ([\w-]+)\./u.exec(againText)?.[1] ?? expect.fail(againText);
      const second = Number.parseInt(again, 10);

      await until(
        () => person.runs().find(({ number }) => number === second)?.state.case,
        (state) => state === "open",
        "run 2 to open",
      );

      const readAgain = await client.callTool({
        name: "read",
        arguments: { run: again, type: "card", place: true },
      });

      expect(readAgain.isError, "the second read is not an error").not.toBe(true);

      const againRows = textOf(readAgain);
      const alphaAgain = rowFor(againRows, "Alpha");
      const betaAgain = rowFor(againRows, "Beta");

      const movedAgain = await client.callTool({
        name: "edit",
        arguments: {
          run: again,
          changes: [{ update: alphaAgain[3], set: { x: original.alpha.x + 50 } }],
        },
      });

      expect(movedAgain.isError, "the second edit is saved").not.toBe(true);
      await until(
        () => person.get(Card, alpha.id)?.x,
        (x) => x === original.alpha.x + 50,
        "Alpha to move again",
      );

      expect(await person.stop(second)).toMatchObject({ status: "saved" });
      await until(
        () => person.runs().find(({ number }) => number === second)?.state.case,
        (state) => state === "ended",
        "run 2 to stop",
      );

      const late = await client.callTool({
        name: "edit",
        arguments: {
          run: again,
          changes: [{ update: betaAgain[3], set: { x: original.beta.x + 200 } }],
        },
      });

      expect(late.isError, "the late edit is refused").toBe(true);
      expect(textOf(late)).toContain("Not done: run_ended.");
      expect(textOf(late)).toContain("A person stopped your work.");
      expect(person.get(Card, beta.id)?.x, "the late edit changed nothing").toBe(original.beta.x);

      const finishedAgain = await client.callTool({ name: "finish", arguments: { run: again } });

      expect(finishedAgain.isError, "finish after a Stop is refused").toBe(true);
      expect(textOf(finishedAgain)).toContain("A person stopped your work.");

      expect(await person.undo(second)).toMatchObject({ status: "saved" });
      await until(
        () => person.get(Card, alpha.id)?.x,
        (x) => x === original.alpha.x,
        "Alpha to go back after run 2",
      );
    } finally {
      await client.close();
    }

    await app.kill();

    const log = readLogFrom(app.folder);
    const kinds = kindsIn(log);

    expect(
      kinds.filter((kind) => kind === "edit"),
      "edits in the log",
    ).toHaveLength(3);
    expect(
      kinds.filter((kind) => kind === "runStarted"),
      "starts in the log",
    ).toHaveLength(2);
    expect(
      kinds.filter((kind) => kind === "runEnded"),
      "ends in the log",
    ).toHaveLength(2);
    expect(
      kinds.filter((kind) => kind === "undo"),
      "undos in the log",
    ).toHaveLength(2);
    expect(kinds, "all log entries").toHaveLength(9);

    const cards = cardsIn(log);
    const alphaInLog = cards.find(({ title }) => title === "Alpha") ?? expect.fail("Alpha in log");
    const betaInLog = cards.find(({ title }) => title === "Beta") ?? expect.fail("Beta in log");

    expect(alphaInLog, "Alpha is back where the person put it").toMatchObject(original.alpha);
    expect(betaInLog, "Beta never moved").toMatchObject(original.beta);
  },
);

test(
  "the MCP adapter says how to start the board when it is not there",
  { timeout: 30_000 },
  async () => {
    const client = await openClient(`http://127.0.0.1:${await freePort()}`);

    try {
      await expect(client.listTools()).rejects.toThrow(/pnpm board/u);

      const called = await client.callTool({
        name: "read",
        arguments: { run: "1-00000000", type: "card" },
      });

      expect(called.isError).toBe(true);
      expect(textOf(called)).toContain("pnpm board");
    } finally {
      await client.close();
    }
  },
);

test(
  "the MCP adapter does not repeat an edit when the answer is lost",
  { timeout: 30_000 },
  async () => {
    let calls = 0;

    const server = createServer((request, response) => {
      calls += 1;
      request.resume();
      request.on("end", () => {
        response.destroy();
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });

    onTestFinished(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
        }),
    );

    const { port } = parse(object({ port: number() }), server.address());
    const client = await openClient(`http://127.0.0.1:${port}`);

    try {
      const called = await client.callTool({
        name: "edit",
        arguments: { run: "1-00000000", changes: [] },
      });

      expect(called.isError).toBe(true);
      expect(textOf(called)).toContain("pnpm board");
      expect(textOf(called)).toContain("Do not send this call again");

      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 200);
      });
      expect(calls, "the adapter sent the edit once").toBe(1);
    } finally {
      await client.close();
    }
  },
);

test("the MCP adapter refuses an address that is not loopback", { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, [mcp, "http://example.com:4000", "board"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";

  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  const code = await new Promise<number | null>((resolve) => {
    child.once("close", resolve);
  });

  expect(code).toBe(2);
  expect(stderr).toContain("local board address");
});
