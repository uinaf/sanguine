import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer as createGate, connect, type Socket } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { type Change, decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { instance, is, nullable, number, object, parse, string } from "valibot";
import { createServer } from "vite";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { mostUnreadBytes } from "../src/budget.ts";
import type { Options } from "../src/server.ts";
import {
  ask,
  comeIn,
  deadlineMs,
  freePort,
  knock,
  newFolder,
  open,
  openCountedTab,
  openTab,
  readLog,
  sees,
  startApp,
  startAppWith,
  addTask,
  isSaved,
  titles,
} from "./harness.ts";
import { Odd, Plan } from "./plan.ts";

test("an edit that is saved survives a kill, and the page goes on with the next server", async () => {
  const folder = newFolder();
  const port = await freePort();
  const first = startApp(folder, String(port));

  await first.ready;

  const tab = await openTab(port);

  await sees(() => tab.picture().connection, "live");
  await addTask(tab, "one");
  await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
  first.kill("SIGKILL");
  expect(await first.ended).toEqual({ code: null, signal: "SIGKILL" });

  await addTask(tab, "two");

  const second = startApp(folder, String(port));

  await second.ready;

  const other = await openTab(port);

  await sees(() => titles(other).toSorted(), ["one", "two"]);
  expect(second.texts.problems).toBe("");
});

const Canvas = object({ address: string(), extended: nullable(number()) });

function claimIn(folder: string) {
  const database = new DatabaseSync(join(folder, ".sanguine/canvas.db"), { readOnly: true });

  try {
    return parse(Canvas, database.prepare("SELECT address, extended FROM canvas").get());
  } finally {
    database.close();
  }
}

test.each(["SIGINT", "SIGTERM"] as const)(
  "%s gives the canvas back, so the next server does not wait",
  async (signal) => {
    const folder = newFolder();
    const port = await freePort();
    const app = startApp(folder, String(port));

    await app.ready;

    const tab = await openTab(port);

    await sees(() => tab.picture().connection, "live");
    await addTask(tab, "one");
    app.kill(signal);
    expect(await app.ended).toEqual({ code: 0, signal: null });
    expect(claimIn(folder)).toEqual({ address: "", extended: null });
  },
);

test("after a kill, the next server has the canvas before the old claim runs out", async () => {
  const folder = newFolder();
  const port = await freePort();
  const first = startApp(folder, String(port));

  await first.ready;

  const tab = await openTab(port);

  await sees(() => tab.picture().connection, "live");
  first.kill("SIGKILL");
  await first.ended;

  const { extended } = claimIn(folder);
  const second = startApp(folder, String(port));

  await second.ready;

  const other = await openTab(port);

  await sees(() => other.picture().connection, "live");

  const waited = Date.now() - (extended ?? expect.fail("the kill gave the canvas back"));

  expect(waited).toBeGreaterThanOrEqual(2000);
  expect(waited).toBeLessThan(5000);
});

test("Ctrl+C ends the server at once, also with an open tab, and says so", async () => {
  const port = await freePort();
  const app = startApp(newFolder(), String(port));

  await app.ready;

  const tab = await openTab(port);

  await sees(() => tab.picture().connection, "live");
  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: 0, signal: null });
  expect(app.texts).toEqual({
    output: [
      `Canvas "plan"  http://localhost:${port}`,
      "Saved in       .sanguine/canvas.db",
      "Ctrl+C stops the server. What is saved stays.",
      "Stopped.\n",
    ].join("\n"),
    problems: "",
  });
  await sees(() => tab.picture().connection, "offline");
});

test("a second Ctrl+C ends a server whose page does not close", async () => {
  const port = await freePort();
  const app = startApp(newFolder(), String(port), "canvas.db", "with a page");

  await app.ready;
  app.kill("SIGINT");
  await expect
    .poll(async () => ask({ port }).catch(() => "closed"), { timeout: deadlineMs })
    .toBe("closed");
  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: null, signal: "SIGINT" });
});

test("a second server on the same file is refused, and the first one goes on", async () => {
  const folder = newFolder();
  const [port, otherPort] = [await freePort(), await freePort()];
  const first = startApp(folder, String(port));

  await first.ready;

  const second = startApp(folder, String(otherPort));

  expect(await second.ended).toEqual({ code: 1, signal: null });
  expect(second.texts).toEqual({
    output: "",
    problems:
      'Another program has .sanguine/canvas.db open. Stop it first, or choose another file with the option "file".\n',
  });

  const tab = await openTab(port);

  await sees(() => tab.picture().connection, "live");
  await addTask(tab, "one");
  await sees(() => tab.picture().list.length === 1 && isSaved(tab), true);
});

test.for([
  ["127.0.0.1", "127.0.0.1"],
  ["::1", "::1"],
])("a port that is taken on %s is refused by its address", async ([address]) => {
  const port = await freePort();
  const folder = newFolder();
  const gate = createGate();

  gate.listen(port, address);
  await once(gate, "listening");

  const file = join(folder, "canvas.db");

  await expect(open({ port, file })).rejects.toThrow(
    `Port ${port} is taken on ${address}. Stop the other program, or choose another port`,
  );
  gate.close();
  await once(gate, "close");
  await open({ port, file });
});

test("a file belongs to one server, and to the next one after that", async () => {
  const { file, server } = await open();

  const attempt = async (): Promise<string> => {
    try {
      await open({ file });

      return "opens";
    } catch (error) {
      return String(error);
    }
  };

  expect(await attempt()).toContain("Another program has");
  await server[Symbol.asyncDispose]();

  const database = new DatabaseSync(file);

  expect(database.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
  database.close();
  expect(await attempt()).toBe("opens");
});

test("answers on both addresses that localhost can mean", async () => {
  const { port, server } = await open();

  expect(server.url).toBe(`http://localhost:${port}`);

  for (const address of ["127.0.0.1", "::1"]) {
    expect(await ask({ port, address })).toEqual({
      status: 404,
      text: 'The server runs, but it has no page. Give it one with the option "page".\n',
    });
  }
});

const newPage = () => {
  const asked: Array<string> = [];

  const page: Options["page"] = async (server) => {
    server.on("upgrade", ({ url = "" }, socket) => {
      if (url === "/reload") {
        asked.push(url);
        socket.end("HTTP/1.1 418 The page\r\nContent-Length: 0\r\n\r\n");
      }
    });

    return {
      middlewares: ({ url = "" }, response) => {
        asked.push(url);

        if (url !== "/never") {
          response.end("the page");
        }
      },
      close: async () => {
        asked.push("closed");
      },
    };
  };

  return { page, asked };
};

test("a site that points its own name to this computer gets nothing", async () => {
  const { page, asked } = newPage();
  const { port } = await open({ page });

  for (const host of [`evil.example:${port}`, "localhost", `localhost:${port + 1}`]) {
    const refused = { status: 403, text: "This server answers only to localhost.\n" };

    expect(await ask({ port, host })).toEqual(refused);
    expect(await ask({ port, host, path: "/sanguine/canvas/plan" })).toEqual(refused);
    expect(await comeIn({ port, host, origin: `http://localhost:${port}` })).toBe(
      "refused with 403",
    );
  }

  const { port: other } = await open({ page });
  const whole = `http://localhost:${other}/sanguine/canvas/plan`;

  expect((await ask({ port: other, path: whole })).status).toBe(403);
  expect(
    await comeIn({
      ...{ port: other, host: "evil.example", path: "/reload" },
      origin: `http://localhost:${other}`,
    }),
  ).toBe("refused with 403");
  expect(await comeIn({ port: other, path: "/reload" })).toBe("refused with 403");
  expect(asked).toEqual([]);
});

test("the socket takes only a page of this server", async () => {
  const { port } = await open();

  for (const name of ["localhost", "127.0.0.1", "[::1]"]) {
    const host = `${name}:${port}`;

    expect(await comeIn({ port, host, origin: `http://${host}` }), name).toBe("open");
  }

  for (const origin of [
    undefined,
    "null",
    "http://evil.example",
    `https://localhost:${port}`,
    `http://localhost:${port + 1}`,
  ]) {
    expect(await comeIn({ port, ...(origin === undefined ? null : { origin }) }), origin).toBe(
      "refused with 403",
    );
  }
});

test("each canvas has its own path, and a page that knows no such path is refused", async () => {
  const { port } = await open({ canvases: [Plan, Odd] });
  const origin = `http://localhost:${port}`;

  expect(await comeIn({ port, origin, path: "/sanguine/canvas/a%20plan%2F2" })).toBe("open");
  expect(await comeIn({ port, origin, path: "/sanguine/canvas/other" })).toBe("refused with 403");
  expect(await comeIn({ port, origin, path: "/other" })).toBe("refused with 403");
  await expect(open({ canvases: [Plan, Plan] })).rejects.toThrow("the same name");
});

test("the page gets every request that is not ours, and closes with the server", async () => {
  const { page, asked } = newPage();
  const { port, server } = await open({ page });

  expect(await ask({ port, path: "/a.js?v=1" })).toEqual({ status: 200, text: "the page" });
  expect((await ask({ port, path: "/sanguine/other" })).status).toBe(404);
  expect(await comeIn({ port, path: "/reload", origin: `http://localhost:${port}` })).toBe(
    "refused with 418",
  );
  await server[Symbol.asyncDispose]();
  expect(asked).toEqual(["/a.js?v=1", "/reload", "closed"]);
});

function stateOf(file: string): string {
  const database = new DatabaseSync(file);

  try {
    database.exec("BEGIN IMMEDIATE; ROLLBACK");

    return "free";
  } catch (error) {
    return String(error);
  } finally {
    database.close();
  }
}

const never = () => new Promise<void>(() => {});

const failToClose = async (): Promise<void> => {
  throw new Error("the page is stuck");
};

test.for([
  { how: "never closes", close: never, problem: "the page did not close within 2 seconds" },
  { how: "fails to close", close: failToClose, problem: "the page did not close" },
])(
  "a page that $how neither holds up the end nor hides a taken port",
  async ({ close, problem }) => {
    const [port, file] = [await freePort(), join(newFolder(), "canvas.db")];
    const problems: Array<string> = [];
    const files: Array<string> = [];

    const options: Partial<Options> = {
      ...{ port, file },
      page: async () => ({
        middlewares: () => {},
        close: () => {
          files.push(stateOf(file));

          return close();
        },
      }),
      report: (found) => {
        problems.push(Error.isError(found) ? found.message : found.canvas);
      },
    };

    const gate = createGate();

    gate.listen(port, "127.0.0.1");
    await once(gate, "listening");
    await expect(open(options)).rejects.toMatchObject({ name: "Refusal" });
    expect(problems).toEqual([problem]);
    gate.close();
    await once(gate, "close");

    const { server } = await open(options);
    const socket = knock({ port, origin: `http://localhost:${port}` });

    await once(socket, "open");

    const heard = once(socket, "close");

    await server[Symbol.asyncDispose]();
    await heard;
    expect(files, "when the page begins to close").toEqual(["free", "free"]);
    expect(problems).toEqual([problem, problem]);
  },
);

test("a port that does not exist is one sentence", async () => {
  const app = startApp(newFolder(), "99999");

  expect(await app.ended).toEqual({ code: 1, signal: null });
  expect(app.texts).toEqual({
    output: "",
    problems: "There is no port 99999. Choose one from 1 to 65535.\n",
  });
});

const breakPage = async () => {
  throw new Error("the page is broken");
};

test("a page that fails at the start leaves neither the port nor the file open", async () => {
  const port = await freePort();
  const file = join(newFolder(), "canvas.db");

  await expect(open({ port, file, page: breakPage })).rejects.toThrow("the page is broken");
  await open({ port, file });
});

test("a socket that breaks off does not end the server", async () => {
  const { page } = newPage();
  const { port } = await open({ page });

  for (const path of ["/sanguine/canvas/plan", "/nobody"]) {
    const socket = connect(port, "127.0.0.1");

    await once(socket, "connect");
    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
    );
    await new Promise(setImmediate);
    socket.resetAndDestroy();
  }

  expect((await ask({ port })).status).toBe(200);
});

test("neither a silent page nor a request without an answer holds up the end", async () => {
  const port = await freePort();
  const app = startApp(newFolder(), String(port));

  await app.ready;

  const socket = knock({ port, origin: `http://localhost:${port}` });

  await once(socket, "open");
  socket.pause();

  const before = performance.now();

  app.kill("SIGTERM");
  expect(await app.ended).toEqual({ code: 0, signal: null });
  expect(performance.now() - before).toBeLessThan(deadlineMs / 2);

  const { page, asked } = newPage();
  const { port: other, server } = await open({ page });
  const answer = ask({ port: other, path: "/never" }).catch(String);

  await sees(() => asked, ["/never"]);
  await server[Symbol.asyncDispose]();
  expect(await answer).toBe("Error: socket hang up");
});

test("neither the secret nor a pass leaves the process", async () => {
  const keys: Array<string> = [];
  const passes: Array<string> = [];
  const importKey = crypto.subtle.importKey.bind(crypto.subtle);
  const verify = crypto.subtle.verify.bind(crypto.subtle);

  vi.spyOn(crypto.subtle, "importKey").mockImplementation((format, key, ...rest) => {
    keys.push(Buffer.from(parse(instance(Uint8Array), key)).toString());

    return importKey(format, key, ...rest);
  });
  vi.spyOn(crypto.subtle, "verify").mockImplementation((...given) => {
    passes.push(Buffer.from(parse(instance(Uint8Array), given[3])).toString());

    return verify(...given);
  });
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  const { port, file, server, notes, problems } = await open();
  const socket = knock({ port, origin: `http://localhost:${port}` });
  const heard: Array<Buffer> = [];

  const hello = encodeClientMessage({
    kind: {
      case: "hello",
      value: {
        protocol: 7,
        clientId: "",
        historyId: "",
        position: 0,
        pass: "",
        page: new Uint8Array(16),
      },
    },
    oldestOpenEdit: 1,
  });

  socket.on("message", (data) => {
    heard.push(parse(instance(Buffer), data));
  });
  await once(socket, "open");
  socket.send(hello.ok ? hello.bytes : "");
  await sees(() => heard.length > 1, true);

  const answers = [await ask({ port }), await ask({ port, path: "/sanguine/agents" })];

  await server[Symbol.asyncDispose]();

  const seen = Buffer.concat([
    ...heard,
    readFileSync(file),
    Buffer.from(JSON.stringify([answers, notes, problems])),
  ]);

  expect(new Set(keys).size).toBe(1);
  expect(passes).toHaveLength(1);

  for (const secret of [...keys, ...passes]) {
    expect(secret.length).toBeGreaterThan(40);
    expect(seen.indexOf(secret)).toBe(-1);
  }
});

test("a computer that sleeps past the end of a pass connects each page once more, and loses no edit", async () => {
  const now = Date.now.bind(Date);
  const slept = { ms: 0 };

  vi.spyOn(Date, "now").mockImplementation(() => now() + slept.ms);
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  const { port, file, server, problems, notes } = await open();
  const [ann, quiet] = [await openCountedTab(port), await openCountedTab(port)];

  await sees(() => [ann, quiet].map(({ tab }) => tab.picture().connection), ["live", "live"]);
  await addTask(ann.tab, "before");
  await sees(() => [titles(quiet.tab), isSaved(ann.tab)], [["before"], true]);
  expect([ann.connections(), quiet.connections()]).toEqual([1, 1]);

  slept.ms = 60 * 60 * 1000;
  await addTask(ann.tab, "after");
  await sees(() => titles(quiet.tab).toSorted(), ["after", "before"]);
  await sees(() => isSaved(ann.tab), true);

  await addTask(quiet.tab, "later");
  await sees(() => titles(ann.tab).toSorted(), ["after", "before", "later"]);
  expect([ann.connections(), quiet.connections()]).toEqual([2, 2]);
  expect([...ann.states(), ...quiet.states()]).not.toContain("refused");
  expect([problems, notes]).toEqual([[], []]);

  await server[Symbol.asyncDispose]();
  expect(readLog(file)).toHaveLength(3);
});

test("a page hears that its server ends", async () => {
  const { port, server } = await open();
  const socket = knock({ port, origin: `http://localhost:${port}` });
  const heard: Array<string> = [];

  socket.binaryType = "arraybuffer";
  socket.on("message", (data) => {
    if (is(instance(ArrayBuffer), data)) {
      const message = decodeServerMessage(new Uint8Array(data));

      heard.push(message.ok ? message.value.kind.case : "damaged");
    }
  });
  await once(socket, "open");
  await server[Symbol.asyncDispose]();
  await sees(() => heard, ["reconnect"]);
});

test("the host answers the question of a quiet page, and closes on every other text", async () => {
  const { port, server } = await open();
  const socket = knock({ port, origin: `http://localhost:${port}` });
  const heard: Array<string> = [];

  socket.on("message", (data) => {
    heard.push(String(data));
  });
  socket.on("close", () => {
    heard.push("closed");
  });
  await once(socket, "open");
  socket.send("ping");
  await sees(() => heard, ["pong"]);
  socket.send("ping ");
  await sees(() => heard, ["pong", "closed"]);
  await server[Symbol.asyncDispose]();
});

const askingFrames = {
  text: Buffer.from([0x81, 0x84, 0, 0, 0, 0, ...Buffer.from("ping")]),
  protocol: Buffer.from([0x89, 0x80, 0, 0, 0, 0]),
};

function helloFrame(): Buffer {
  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: {
        protocol: 7,
        clientId: "",
        historyId: "",
        position: 0,
        pass: "",
        page: new Uint8Array(16),
      },
    },
  });

  if (!hello.ok || hello.bytes.length > 125) {
    throw new Error("the hello does not fit into a short frame");
  }

  return Buffer.from([0x82, 0x80 | hello.bytes.length, 0, 0, 0, 0, ...hello.bytes]);
}

async function floodedBy(frame: Buffer) {
  const seated = Promise.withResolvers<Socket>();

  const page: Options["page"] = async () => ({
    middlewares: (request, response) => {
      seated.resolve(request.socket);
      response.end();
    },
    close: async () => {},
  });

  const { port } = await open({ page });
  const socket = connect(port, "127.0.0.1");

  onTestFinished(() => {
    socket.destroy();
  });
  socket.on("error", () => {});
  socket.write(`GET / HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`);

  const seat = await seated.promise;

  await once(socket, "data");
  socket.write(
    [
      ...["GET /sanguine/canvas/plan HTTP/1.1", `Host: localhost:${port}`],
      ...[`Origin: http://localhost:${port}`, "Connection: Upgrade", "Upgrade: websocket"],
      ...["Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: c2FuZ3VpbmUgcXVpZXQhIQ==", "", ""],
    ].join("\r\n"),
  );
  expect(String((await once(socket, "data"))[0])).toMatch(/^HTTP\/1\.1 101 /u);
  socket.write(helloFrame());
  await once(socket, "data");
  socket.pause();
  seat.cork();

  const many = Buffer.concat(Array.from({ length: 50_000 }, () => frame));

  const flood = async (): Promise<void> => {
    const goal = seat.bytesRead + many.length;

    socket.write(many);
    await sees(() => seat.destroyed || seat.bytesRead >= goal, true);
  };

  return { socket, seat, flood };
}

test("a page that asks all the time and reads nothing costs the host no more memory", async () => {
  const { socket, seat, flood } = await floodedBy(askingFrames.text);

  await flood();
  await flood();
  expect(seat.writableLength).toBeLessThan(2 * mostUnreadBytes);
  expect(seat.destroyed).toBe(false);

  let last = "";

  socket.on("data", (bytes) => {
    last = bytes.toString("latin1").slice(-4);
  });
  socket.resume();
  seat.uncork();
  await sees(() => seat.writableLength, 0);
  last = "";
  socket.write(askingFrames.text);
  await sees(() => last, "pong");
});

test("a page that sends pings of the protocol and reads nothing loses its connection", async () => {
  const { seat, flood } = await floodedBy(askingFrames.protocol);

  await flood();

  await sees(() => seat.destroyed, true);
});

test("the dev server of Vite reloads its page on our port", async () => {
  const folder = newFolder();

  writeFileSync(join(folder, "index.html"), "<!doctype html><title>starter</title>\n");

  const { port } = await open({
    page: (server) =>
      createServer({
        ...{ root: folder, configFile: false, appType: "mpa", logLevel: "silent" },
        server: { middlewareMode: true, ws: { server } },
      }),
  });

  expect((await ask({ port })).text).toContain("<title>starter</title>");
  expect((await ask({ port, path: "/missing.wasm" })).status).toBe(404);

  const { text } = await ask({ port, path: "/@vite/client" });
  const token = /wsToken = "(?<token>[^"]+)"/u.exec(text)?.groups?.["token"];

  const socket = new WebSocket(`ws://localhost:${port}/?token=${token}`, "vite-hmr", {
    origin: `http://localhost:${port}`,
  });

  onTestFinished(() => {
    socket.terminate();
  });

  const [first] = await once(socket, "message");

  expect(String(first)).toBe('{"type":"connected"}');
});

test.for(["DELETE", "WAL"])(
  "an older file in the mode %s is refused, and not one byte of it changes",
  async (mode) => {
    const file = join(newFolder(), "canvas.db");
    const old = new DatabaseSync(file);

    old.exec(`
    PRAGMA journal_mode = ${mode};
    CREATE TABLE canvas (id TEXT PRIMARY KEY, head INTEGER);
  `);
    old.close();

    const before = readFileSync(file);

    await expect(open({ file })).rejects.toThrow(
      `${file} does not open: this file is from an older version: its tables have the version none, and this server needs 6. Nothing was changed in it. Move it away to start with a new one, or go on with the older version.`,
    );
    expect(readFileSync(file).equals(before)).toBe(true);

    const again = new DatabaseSync(file);

    again.exec("DROP TABLE canvas");
    again.close();
    await open({ file });
  },
);

test("a file that is no canvas is refused by its name", async () => {
  const file = join(newFolder(), "canvas.db");

  writeFileSync(file, "These are the notes of somebody, and no database at all.\n".repeat(100));
  await expect(open({ file })).rejects.toThrow(`${file} does not open: file is not a database.`);
  await expect(open({ file: join(file, "canvas.db") })).rejects.toThrow("does not open");
});

const large = (id: string): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      ...{
        objectId: id,
        type: "task",
        place: { parentId: "", order: Uint8Array.of(128) },
        point: { x: 0, y: 0 },
      },
      fields: [{ name: "title", value: { kind: { case: "text", value: "t".repeat(65_536) } } }],
    },
  },
});

test("where no thread can start, a large canvas goes on, and one alert says so", async () => {
  const port = await freePort();
  const permissions = "--permission --allow-fs-read=* --allow-fs-write=* --allow-net";

  const app = startAppWith(
    permissions,
    newFolder(),
    String(port),
    "canvas.db",
    "with three people",
  );

  await app.ready;

  const [ann, bob, cem] = [await openTab(port), await openTab(port + 1), await openTab(port + 2)];

  for (const [name, tab] of Object.entries({ ann, bob })) {
    await sees(() => tab.picture().connection, "live");
    await tab.add({
      kind: "changes",
      changes: Array.from({ length: 12 }, (_, index) => large(`${name}-${index}`)),
    });
    await sees(() => isSaved(tab), true);
  }

  await sees(() => app.texts.problems.includes("gets no snapshot for now"), true);
  await addTask(cem, "one more");
  await sees(() => titles(bob).includes("one more"), true);
  await sees(() => isSaved(cem), true);
  expect(app.texts.problems.match(/gets no snapshot for now/gu)).toHaveLength(1);
  expect(app.texts.problems).toContain("--allow-worker");
});
