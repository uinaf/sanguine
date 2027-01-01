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
import { until } from "./wait.ts";

const mcp = fileURLToPath(new URL("../mcp.ts", import.meta.url));

const Row = tuple([string(), literal("card"), object({ title: string() }), string()]);
const Port = object({ port: number() });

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

  const { port } = parse(Port, server.address());

  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });

  return port;
}

test("an MCP agent lists and works the board", { timeout: 60_000 }, async () => {
  const app = await startApp(new URL("../server.ts", import.meta.url));

  onTestFinished(() => app[Symbol.asyncDispose]());

  const person = await app.openTab(Board);

  const made = await person.edit([
    Card.create({ title: "Alpha" }, { x: -455, y: -260 }),
    Card.create({ title: "Beta" }, { x: -225, y: -260 }),
  ]);

  expect(made.status, "the person made two cards").toBe("saved");

  const alpha = person.list(Card).find(({ title }) => title === "Alpha") ?? expect.fail("Alpha");
  const originalX = alpha.x;
  const client = await openClient(app.url);

  try {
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
      arguments: { agent: "Claude", task: "Move a card" },
    });

    expect(started.isError, "start is not an error").not.toBe(true);

    const run =
      /Your run is ([\w-]+)\./u.exec(textOf(started))?.[1] ?? expect.fail(textOf(started));

    const number = Number.parseInt(run, 10);

    await until(
      () => person.runs().find(({ number: each }) => each === number)?.state.case,
      (state) => state === "open",
      "the run to open",
    );

    const read = await client.callTool({
      name: "read",
      arguments: { run, type: "card", place: true },
    });

    expect(read.isError, "read is not an error").not.toBe(true);

    const alphaRow = rowFor(textOf(read), "Alpha");

    const moved = await client.callTool({
      name: "edit",
      arguments: {
        run,
        changes: [{ update: alphaRow[3], set: { x: originalX + 100 } }],
      },
    });

    expect(moved.isError, "the edit is saved").not.toBe(true);
    await until(
      () => person.get(Card, alpha.id)?.x,
      (x) => x === originalX + 100,
      "Alpha to move",
    );

    const refused = await client.callTool({
      name: "edit",
      arguments: { run, changes: [] },
    });

    expect(refused.isError, "a wrong call is refused").toBe(true);
    expect(textOf(refused)).toContain("Not done: invalid.");

    const finished = await client.callTool({ name: "finish", arguments: { run } });

    expect(finished.isError, "finish is not an error").not.toBe(true);
    expect(textOf(finished)).toContain("Changes that this run saved: 1.");
    await until(
      () => person.runs().find(({ number: each }) => each === number)?.state.case,
      (state) => state === "ended",
      "the run to end",
    );

    expect(await person.undo(number)).toMatchObject({ status: "saved" });
    await until(
      () => person.get(Card, alpha.id)?.x,
      (x) => x === originalX,
      "Alpha to go back",
    );
  } finally {
    await client.close();
  }
});

test("the MCP adapter says how to start the board when it is not there", async () => {
  const client = await openClient(`http://127.0.0.1:${await freePort()}`);

  try {
    await expect(client.listTools()).rejects.toThrow(/start it with: pnpm board/u);

    const called = await client.callTool({
      name: "read",
      arguments: { run: "1-00000000", type: "card" },
    });

    expect(called.isError).toBe(true);
    expect(textOf(called)).toMatch(
      /^Could not reach the board at http:\/\/127\.0\.0\.1:\d+; start it with: pnpm board\.$/u,
    );
  } finally {
    await client.close();
  }
});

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

    const { port } = parse(Port, server.address());
    const client = await openClient(`http://127.0.0.1:${port}`);

    try {
      const called = await client.callTool({
        name: "edit",
        arguments: { run: "1-00000000", changes: [] },
      });

      expect(called.isError).toBe(true);
      expect(textOf(called)).toMatch(
        /^Could not reach the board at http:\/\/127\.0\.0\.1:\d+; start it with: pnpm board\. Do not send this call again, because it may already be saved\.$/u,
      );

      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 200);
      });
      expect(calls, "the adapter sent the edit once").toBe(1);

      const started = await client.callTool({
        name: "start",
        arguments: { agent: "A", task: "B" },
      });

      expect(textOf(started)).toContain("A run may be open already.");
    } finally {
      await client.close();
    }
  },
);

test("the MCP adapter answers a call that was open when its input ended", async () => {
  const port = await freePort();

  const child = spawn(process.execPath, [mcp, `http://127.0.0.1:${port}`, "board"], {
    stdio: ["pipe", "pipe", "ignore"],
  });

  child.stdin.end('{"jsonrpc":"2.0","id":7,"method":"tools/list"}\n');
  let said = "";

  child.stdout.on("data", (chunk) => {
    said += String(chunk);
  });

  await new Promise((resolve) => {
    child.once("close", resolve);
  });

  expect(said).toContain('"id":7');
});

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
