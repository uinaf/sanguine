import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn, setTimeout as sleep } from "node:timers/promises";

import { checkSnapshot } from "@sanguine.build/checker";
import { openThread } from "@sanguine.build/checker/thread";
import { type Kept, openClient } from "@sanguine.build/client";
import { type Core, openCore } from "@sanguine.build/core";
import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { decodeEntry, RunEnd, type Sender } from "@sanguine.build/proto/v1";
import { type Host, keepWithTimer, openRooms } from "@sanguine.build/room";
import { instance, number, object, parse } from "valibot";
import { expect, onTestFinished } from "vite-plus/test";
import { WebSocket } from "ws";

import { readBuilt } from "../../../tools/built.ts";
import { reservePort } from "../../testing/src/port.ts";
import { startProcess } from "../../testing/src/process.ts";
import { newTab } from "../../testing/src/tab.ts";
import type { TestClock } from "../../room/test/harness.ts";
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

const ports = { first: 7000, last: 8999, each: 3 };

/** Nobody else gets it or the next two before the test ends. The lab and the bench take ports above 9,000. */
export async function freePort(): Promise<number> {
  const { port, free } = await reservePort(ports);

  onTestFinished(free);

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

export type { Ended } from "../../testing/src/process.ts";

export function startApp(folder: string, ...args: ReadonlyArray<string>) {
  return start("app.ts", folder, args);
}

export const said = ({ texts }: ReturnType<typeof startApp>, words: string): number =>
  `${texts.output}${texts.problems}`.split(words).length - 1;

/** The same on a host whose Node has more options, for example fewer permissions. */
export function startAppWith(options: string, folder: string, ...args: ReadonlyArray<string>) {
  return start("app.ts", folder, args, { NODE_OPTIONS: options });
}

/** Starts one of the programs beside this file as a real process. */
export function start(
  program: string,
  folder: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) {
  const running = startProcess(join(import.meta.dirname, program), {
    ...{ cwd: folder, args, env: { NODE_NO_WARNINGS: "1", ...env } },
  });

  onTestFinished(() => {
    running.kill("SIGKILL");
  });

  return running;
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

type Page = Awaited<ReturnType<typeof openClient>>;

export async function openTab(port: number, canvas = "plan", device = newDevice()) {
  const tab = newTab(() => `http://localhost:${port}`, canvas);
  const client = await openClient({ ...tab, device }, () => {});

  onTestFinished(() => client.close());

  return client;
}

/** A tab that counts its connections, and keeps every state that its edits were in. */
export async function openCountedTab(port: number) {
  const tab = newTab(() => `http://localhost:${port}`, "plan");
  const states = new Set<string>();
  let connections = 0;

  const opened: { client?: Page } = {};

  const client = await openClient(
    {
      ...tab,
      device: newDevice(),
      connect: (events) => {
        connections += 1;

        return tab.connect(events);
      },
    },
    () => {
      for (const { state } of opened.client?.picture().list ?? []) {
        states.add(state);
      }
    },
  );

  opened.client = client;
  onTestFinished(() => client.close());

  return { tab: client, connections: () => connections, states: () => states };
}

const sha256 = (content: Uint8Array) =>
  new Uint8Array(createHash("sha256").update(content).digest());

/**
 * Moves time to each waiting timer until the promise settles. Time does not wait for work on another
 * thread, so what runs under a test clock has to stay on this one.
 */
export async function drive<T>(clock: TestClock, work: T | PromiseLike<T>): Promise<T> {
  let settled = false;

  const answer = Promise.resolve<T>(work).finally(() => {
    settled = true;
  });

  answer.catch(() => {});

  while (!settled) {
    await nextTurn();

    if (!settled) {
      const waiting = clock.sleeping();

      if (waiting.length > 0) {
        clock.pass(Math.min(...waiting));
      }
    }
  }

  return answer;
}

/** Like `sees`, while moving a test clock to each waiting timer. */
export async function seesWith<T>(clock: TestClock, look: () => T, wanted: T): Promise<void> {
  const matches = (got: T): boolean => {
    try {
      expect(got).toEqual(wanted);

      return true;
    } catch {
      return false;
    }
  };

  const end = performance.now() + deadlineMs;

  while (!matches(look()) && performance.now() < end) {
    await nextTurn();

    if (!matches(look())) {
      const waiting = clock.sleeping();

      if (waiting.length > 0) {
        clock.pass(Math.min(...waiting));
      }
    }
  }

  expect(look()).toEqual(wanted);
}

const isTestClock = (clock: Host["clock"]): clock is TestClock =>
  "pass" in clock && "sleeping" in clock;

export const titles = (tab: Page): Array<string> =>
  [...tab.picture().objects.values()].flatMap(({ fields }) =>
    fields.flatMap(({ name, value: { kind } }) =>
      name === "title" && kind.case === "text" ? [kind.value] : [],
    ),
  );

const text = (value: string) => ({ kind: { case: "text", value } }) as const;

export const addTask = async (tab: Page, id: string, title = id): Promise<void> => {
  await tab.add({
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: {
          case: "create",
          value: {
            objectId: id,
            type: "task",
            fields: [{ name: "title", value: text(title) }],
            place: { parentId: "", order: Uint8Array.of(128) },
            point: { x: 0, y: 0 },
          },
        },
      },
    ],
  });
};

export const isSaved = (tab: Page): boolean =>
  tab.picture().list.every(({ state }) => state === "saved");

/** Gives tabs of agents on a new file, without a server around it. A silent one hears nothing more. */
export async function newAgentTabs(
  plant: (core: Core) => Core = (core) => core,
  { beforeCheck, ...host }: Partial<Host> & { beforeCheck?: Promise<void> } = {},
  beforeSend?: (message: Uint8Array, send: (bytes: Uint8Array) => void) => void,
) {
  const parts = new AsyncDisposableStack();
  const file = join(newFolder(), "canvas.db");
  const database = new DatabaseSync(file);

  const clock = host.clock ?? {
    now: Date.now,
    sleep: (ms: number, stopped: AbortSignal) =>
      sleep(ms, undefined, { signal: stopped }).catch(() => {}),
  };

  const steady = host.clock === undefined ? () => performance.now() : () => clock.now();

  database.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON");

  if (host.clock !== undefined) {
    database.function("unixepoch", { varargs: true }, () => (clock.now() + 0.5) / 1000);
  }

  const { journal: real, clients } = parts.use(
    await openStorage(
      {
        storage: {
          name: "a file that the test can set back",
          open: async ({ newHistory }) => ({
            journal: openSqliteJournal(database, newHistory),
            clients: openSqliteClients(database),
            isAlone: true,
            close: async () => {
              database.close();
            },
          }),
        },
      },
      () => {},
    ),
  );

  let isSilent = false;
  let isFull = false;
  let isCut = false;
  let stored = 0;
  const cuts = new Set<() => void>();

  const journal: typeof real = {
    ...real,
    commit: async (batch) => {
      if (isFull) {
        return { tag: "failed", reason: "full" };
      }

      const answer = await real.commit(batch);

      if (answer.tag === "stored") {
        stored += 1;
      }

      return answer;
    },
  };

  const stepping = host.clock !== undefined && isTestClock(host.clock) ? host.clock : undefined;

  onTestFinished(() =>
    stepping === undefined ? parts.disposeAsync() : drive(stepping, parts.disposeAsync()),
  );

  const rooms = openRooms({
    ...host,
    ...(beforeCheck && {
      snapshots: {
        journal,
        check: async (place, name, stopped) => {
          await beforeCheck;

          return checkSnapshot({
            ...{ journal, place, name, stopped, sleep: clock.sleep },
            openCore: () => openThread(module),
          });
        },
      },
    }),
    grantsHolds: true,
    claims: keepWithTimer({
      ...{ journal, clock, steady, newId: randomUUID },
      ...{ address: "the test", mayLiveAt: () => false },
    }),
    ...{ journal, clients, clock, newId: randomUUID, nextTurn },
    newMark: () => crypto.getRandomValues(new Uint8Array(8)),
    digest: sha256,
    openCore: async () => plant(await openCore(module)),
    report: ({ error }) => {
      if (!error.message.includes("(R4)") && !error.message.includes("newest checked snapshot")) {
        throw error;
      }
    },
  });

  parts.defer(rooms.stop);

  return {
    silence: () => {
      isSilent = true;
    },
    fill: () => {
      isFull = true;
    },
    stored: () => stored,
    empty: () => {
      isFull = false;
    },
    cut: () => {
      isCut = true;

      for (const end of cuts) {
        end();
      }
    },
    rooms,
    reopen: () => rooms.reopen("weeks"),
    restore: async (backTo: number, history: string = randomUUID()) => {
      for (const table of ["entry", "edit"]) {
        database.prepare(`DELETE FROM ${table} WHERE position > ?`).run(backTo);
      }

      database.prepare("UPDATE log SET head = ? WHERE log = ''").run(backTo);
      database
        .prepare(
          `UPDATE canvas SET history = ?, extended = NULL, address = '', for_stop = 0,
            earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))`,
        )
        .run(history, backTo);
      await rooms.reopen("weeks");
    },
    readLog: async () => {
      await parts.disposeAsync();

      return readLog(file);
    },
    openTab: (canvas: string, sender: Sender) => ({
      ...openInnerTab({
        ...{ clock, openCore: () => openCore(module) },
        report: (error) => {
          throw error;
        },
        join: ({ send, close }) => {
          const seat = rooms.join(canvas, {
            ...{ sender, close },
            send: (message) => {
              if (!isSilent) {
                beforeSend?.(message, send);
                send(message);
              }
            },
          });

          const end = () => {
            seat.leave();
            close();
          };

          cuts.add(end);

          if (isCut) {
            queueMicrotask(end);
          }

          return seat;
        },
      }),
      ...(stepping && { digest: async (content: Uint8Array) => sha256(content) }),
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
