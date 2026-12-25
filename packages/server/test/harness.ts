import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { type Kept, openClient, type Tab } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import { decodeEntry, RunEnd, type Sender } from "@sanguine.build/proto/v1";
import { openRooms } from "@sanguine.build/room";
import { is, instance, number, object, parse } from "valibot";
import { expect, onTestFinished } from "vite-plus/test";
import { WebSocket } from "ws";

import { readBuilt } from "../../../tools/built.ts";
import { openLocalServer, type Options } from "../src/server.ts";
import { openStorage } from "../src/storage.ts";
import { openInnerTab } from "../src/tab.ts";
import { Plan } from "./plan.ts";

const Row = object({ position: number(), entry: instance(Uint8Array) });

const module = await WebAssembly.compile(await readBuilt("core"));

export function newFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-server-"));

  onTestFinished(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  return folder;
}

export async function freePort(): Promise<number> {
  const gate = createServer();
  const { promise, resolve } = Promise.withResolvers<void>();

  gate.listen(0, "127.0.0.1", resolve);
  await promise;

  const { port } = parse(object({ port: number() }), gate.address());
  const closed = Promise.withResolvers<void>();

  gate.close(() => {
    closed.resolve();
  });
  await closed.promise;

  return port;
}

export const deadlineMs = 10_000;

/** A server in this process, on a free port and a new file. */
export async function open(options: Partial<Options> & { readonly file?: string } = {}) {
  const port = options.port ?? (await freePort());
  const file = options.file ?? join(newFolder(), "canvas.db");
  const problems: Array<string> = [];
  const notes: Array<string> = [];

  const server = await openLocalServer({
    ...{ canvases: [Plan], port, file },
    report: (problem) => {
      problems.push(Error.isError(problem) ? problem.message : problem.error.message);
    },
    note: (line) => {
      notes.push(line);
    },
    ...options,
  });

  onTestFinished(() => server[Symbol.asyncDispose]());

  return { server, port, file, problems, notes };
}

export async function sees<T>(look: () => T, wanted: T): Promise<void> {
  await expect.poll(look, { timeout: deadlineMs, interval: 20 }).toEqual(wanted);
}

export type Ended = { code: number | null; signal: string | null };

export function startApp(folder: string, ...args: ReadonlyArray<string>) {
  return start("app.ts", folder, args);
}

/** Starts one of the programs beside this file as a real process. */
export function start(program: string, folder: string, args: ReadonlyArray<string>) {
  const child = spawn(
    process.execPath,
    ["--no-warnings", join(import.meta.dirname, program), ...args],
    { cwd: folder, stdio: ["ignore", "pipe", "pipe"] },
  );

  const texts = { output: "", problems: "" };
  const ended = Promise.withResolvers<Ended>();
  const ready = Promise.withResolvers<void>();

  child.stdout.setEncoding("utf8").on("data", (text: string) => {
    texts.output += text;

    if (texts.output.includes("Ctrl+C")) {
      ready.resolve();
    }
  });
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    texts.problems += text;
  });
  child.once("close", (code, signal) => {
    ended.resolve({ code, signal });
    ready.reject(new Error(`the server ended: ${texts.problems}`));
  });
  ready.promise.catch(() => {});
  onTestFinished(() => {
    child.kill("SIGKILL");
  });

  return {
    ...{ texts, ended: ended.promise, ready: ready.promise },
    kill: (signal: NodeJS.Signals) => {
      child.kill(signal);
    },
  };
}

export type Asking = {
  readonly method?: string;
  readonly port: number;
  readonly path?: string;
  readonly address?: string;
  readonly host?: string;
  readonly origin?: string;
};

/** Asks with exactly these headers, as no browser would let a page do. */
export async function ask({
  port,
  path = "/",
  address = "127.0.0.1",
  method = "GET",
  host,
  origin,
}: Asking) {
  const answered = Promise.withResolvers<{ status: number | undefined; text: string }>();

  const asked = request(
    {
      ...{ host: address, port, path, method, agent: false },
      headers: {
        host: host ?? `localhost:${port}`,
        ...(origin === undefined ? null : { origin }),
      },
    },
    (response) => {
      let text = "";

      response.setEncoding("utf8").on("data", (part: string) => {
        text += part;
      });
      response.once("end", () => {
        answered.resolve({ status: response.statusCode, text });
      });
    },
  );

  asked.once("error", answered.reject);
  asked.end();

  return answered.promise;
}

export function knock({ port, path = "/sanguine/canvas/plan", host, origin }: Asking): WebSocket {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
    headers: {
      host: host ?? `localhost:${port}`,
      ...(origin === undefined ? null : { origin }),
    },
  });

  onTestFinished(() => {
    socket.terminate();
  });

  return socket;
}

/** What a socket gets that asks to come in. */
export async function comeIn(asking: Asking): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();

  knock(asking)
    .once("open", () => {
      resolve("open");
    })
    .once("unexpected-response", (_, { statusCode }) => {
      resolve(`refused with ${statusCode}`);
    })
    .once("error", ({ message }) => {
      resolve(message);
    });

  return promise;
}

/** What a browser keeps for one port. `left` has the records of the people before. */
export function newDevice() {
  const left: Array<Kept> = [];
  let kept: Kept | undefined;

  return {
    left,
    load: async () => kept,
    keep: async (next: Kept) => {
      kept = next;
    },
    startAnew: async () => {
      left.push(...(kept === undefined ? [] : [kept]));
      kept = undefined;
    },
  };
}

function newTab(port: number, canvas: string, device: ReturnType<typeof newDevice>): Tab {
  return {
    openCore: () => openCore(module),
    device,
    clock: {
      sleep: (ms, stopped) => sleep(ms, undefined, { signal: stopped }).catch(() => {}),
    },
    connect: ({ opened, received, closed }) => {
      const socket = knock({
        ...{ port, origin: `http://localhost:${port}` },
        path: `/sanguine/canvas/${canvas}`,
      });

      socket.binaryType = "arraybuffer";
      socket.on("open", opened);
      socket.on("message", (data) => {
        if (is(instance(ArrayBuffer), data)) {
          received(new Uint8Array(data));
        }
      });
      socket.on("error", () => {});
      socket.on("close", closed);

      return {
        send: (message) => {
          socket.send(message);
        },
        close: () => {
          socket.close();
        },
      };
    },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
    random: Math.random,
    report: (problem) => {
      throw problem;
    },
  };
}

type Page = Awaited<ReturnType<typeof openClient>>;

export async function openTab(port: number, canvas = "plan", device = newDevice()) {
  const client = await openClient(newTab(port, canvas, device), () => {});

  onTestFinished(() => client.close());

  return client;
}

export const titles = (tab: Page): Array<string> =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.flatMap(({ name, value: { kind } }) =>
      name === "title" && kind.case === "text" ? [kind.value] : [],
    ),
  );

const text = (value: string) => ({ kind: { case: "text", value } }) as const;

export const addTask = async (tab: Page, id: string): Promise<void> => {
  await tab.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "create",
          value: { objectId: id, type: "task", fields: [{ name: "title", value: text(id) }] },
        },
      },
    ],
  });
};

export const isSaved = (tab: Page): boolean =>
  tab.picture().list.every(({ state }) => state === "saved");

/** Gives tabs of agents on a new file, without a server around it. A silent one hears nothing more. */
export async function newAgentTabs() {
  const parts = new AsyncDisposableStack();

  const { journal, clients } = parts.use(
    await openStorage({ file: join(newFolder(), "canvas.db") }, () => {}),
  );

  let isSilent = false;

  onTestFinished(() => parts.disposeAsync());

  const clock = {
    now: Date.now,
    sleep: (ms: number, stopped: AbortSignal) =>
      sleep(ms, undefined, { signal: stopped }).catch(() => {}),
  };

  const rooms = openRooms({
    ...{ journal, clients, clock, newId: randomUUID, nextTurn },
    openCore: () => openCore(module),
    report: ({ error }) => {
      throw error;
    },
  });

  parts.defer(rooms.close);

  return {
    silence: () => {
      isSilent = true;
    },
    openTab: (canvas: string, sender: Sender) =>
      openInnerTab({
        ...{ clock, openCore: () => openCore(module) },
        report: (error) => {
          throw error;
        },
        join: ({ send, close }) =>
          rooms.join(canvas, {
            ...{ sender, close },
            send: (message) => {
              if (!isSilent) {
                send(message);
              }
            },
          }),
      }),
  };
}

const nameOfEnd = (reason: number): string | undefined =>
  Object.entries(RunEnd).find(([, known]) => known === reason)?.[0];

/** What the log of a canvas has, one line for each entry. The server must have ended. */
export function readLog(file: string): Array<string> {
  using database = new DatabaseSync(file, { readOnly: true });

  return database
    .prepare("SELECT position, entry FROM entry ORDER BY position")
    .all()
    .map((row) => {
      const { position, entry: bytes } = parse(Row, row);
      const entry = decodeEntry(bytes);

      if (!entry.ok) {
        throw new Error(`nobody can read entry ${position}`);
      }

      const { kind, writers } = entry.value;
      const by = `${writers[0]?.id} ${writers[0]?.agent?.run} for ${writers[0]?.agent?.personId}`;

      switch (kind.case) {
        case "runStarted":
          return `${position}: ${by} starts "${kind.value.name}"`;
        case "runEnded":
          return `${position}: ${by} ends ${kind.value.run}, ${nameOfEnd(kind.value.reason)}`;
        default:
          return `${position}: ${by}, ${kind.case}`;
      }
    });
}
