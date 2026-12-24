import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";

import type { Answer as Stored, Batch, Journal } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Proposal } from "@sanguine.build/proto/internal/core";
import {
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
  RefusalReason,
} from "@sanguine.build/proto/v1";
import { expect } from "vite-plus/test";

import "../../core/test/whole.ts";
import { newCore, readEntries } from "../../core/test/words.ts";
import { type Clock, type Host, openRooms, type Rooms } from "../src/rooms.ts";

/** Time passes only when a test says so. */
export function newClock(): Clock & { pass: (ms: number) => void; sleeping: () => Array<number> } {
  let now = 0;
  let sleepers: Array<{ until: number; wake: () => void }> = [];

  return {
    sleeping: () => sleepers.map(({ until }) => until - now),
    sleep: (ms, stopped) =>
      new Promise((resolve) => {
        const sleeper = { until: now + ms, wake: resolve };

        const wake = () => {
          sleepers = sleepers.filter((other) => other !== sleeper);
          resolve();
        };

        if (stopped.aborted) {
          resolve();
        } else {
          sleepers.push(sleeper);
          stopped.addEventListener("abort", wake, { once: true });
        }
      }),
    pass: (ms) => {
      now += ms;

      const awake = sleepers.filter(({ until }) => until <= now);

      sleepers = sleepers.filter(({ until }) => until > now);

      for (const { wake } of awake) {
        wake();
      }
    },
  };
}

type Commit = (batch: Batch, really: (batch: Batch) => Promise<Stored>) => Promise<Stored>;

export type World = {
  rooms: Rooms;
  clock: ReturnType<typeof newClock>;
  journal: Journal;
  /** Every batch that the room sent, in order. */
  batches: Array<Batch>;
  problems: Array<Error>;
  /** What the journal does with the next batches. */
  answer: (commit: Commit) => void;
  clients: Set<string>;
  /** What happens just before the journal takes the next claims. */
  beforeClaim: (step: () => Promise<void>) => void;
  close: () => void;
};

const honest: Commit = (batch, really) => really(batch);

export function newWorld(changed: Partial<Host> = {}): World {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-room-"));
  const database = new DatabaseSync(join(folder, "canvas.db"));
  const clock = newClock();
  const batches: Array<Batch> = [];
  const problems: Array<Error> = [];
  const clients = new Set<string>();
  let ids = 0;
  let commit = honest;
  let claiming: (() => Promise<void>) | undefined;

  database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");

  const journal = openSqliteJournal(database, () => "history");

  const rooms = openRooms({
    journal: {
      ...journal,
      claim: async (canvas) => {
        await claiming?.();

        return journal.claim(canvas);
      },
      commit: (batch) => {
        batches.push(batch);

        return commit(batch, journal.commit);
      },
    },
    clients: {
      knows: async (_, client) => clients.has(client),
      remember: async (_, client) => {
        clients.add(client);
      },
    },
    openCore: newCore,
    newId: () => `id-${(ids += 1)}`,
    clock,
    report: (problem) => {
      problems.push(problem);
    },
    ...changed,
  });

  return {
    ...{ rooms, clock, journal, batches, problems, clients },
    answer: (next) => {
      commit = next;
    },
    beforeClaim: (next) => {
      claiming = next;
    },
    close: () => {
      rooms.close();
      database.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

export type Tab = {
  /** What the tab heard, in the words of the specification. */
  heard: Array<string>;
  say: (kind: ClientMessageKind, oldestOpenEdit?: number) => void;
  sayBytes: (bytes: Uint8Array) => void;
  edit: (proposal: Proposal) => void;
  connection: () => "open" | "closed";
};

export function newTab({ rooms }: World, author = "ann"): Tab {
  const heard: Array<string> = [];
  let connection: "open" | "closed" = "open";

  const seat = rooms.join("canvas", {
    author,
    send: (bytes) => {
      const message = decodeServerMessage(bytes);

      if (!message.ok) {
        throw new Error("the room sent a message that the schema refuses");
      }

      const { kind } = message.value;

      switch (kind.case) {
        case "welcome":
          heard.push(
            `welcome ${kind.value.you.id} as ${kind.value.clientId} at ${kind.value.position}`,
          );
          break;
        case "entries":
          for (const [index, entry] of readEntries(kind.value.entries).entries()) {
            heard.push(
              `entry ${kind.value.after + index + 1} is ${entry.clientId}${entry.editNumber}`,
            );
          }

          break;
        case "answer": {
          const { clientId, editNumber, outcome } = kind.value;

          const reason =
            outcome.case === "refused"
              ? Object.entries(RefusalReason).find(
                  ([, known]) => known === outcome.value.reason,
                )?.[0]
              : undefined;

          heard.push(
            [`${clientId}${editNumber}`, outcome.case, reason]
              .filter((word) => word !== undefined)
              .join(" "),
          );
          break;
        }

        default:
          heard.push(kind.case);
      }
    },
    close: () => {
      connection = "closed";
    },
  });

  const say: Tab["say"] = (kind, oldestOpenEdit = 1) => {
    const message = encodeClientMessage({ oldestOpenEdit, kind });

    if (!message.ok) {
      throw new Error(`the test made a wrong message: ${message.refusal.field}`);
    }

    seat.receive(message.bytes);
  };

  return {
    heard,
    say,
    sayBytes: seat.receive,
    edit: ({ edit, oldestOpenEdit }) => {
      say({ case: "edit", value: edit }, oldestOpenEdit);
    },
    connection: () => connection,
  };
}

/** A tab whose client id the server already gave out, so that a test can name it. */
export async function joined(
  world: World,
  clientId: string,
  { author = "ann", position = 0 } = {},
): Promise<Tab> {
  const tab = newTab(world, author);

  world.clients.add(clientId);
  tab.say({
    case: "hello",
    value: { protocol: 1, clientId, historyId: position === 0 ? "" : "history", position },
  });
  const deadline = performance.now() + 2000;

  while (tab.heard.length === 0 && performance.now() < deadline) {
    await setImmediate();
  }

  expect(tab.heard.join(", ")).toContain(`as ${clientId} at`);

  return tab;
}

export async function until(heard: ReadonlyArray<string>, line: string): Promise<void> {
  const deadline = performance.now() + 2000;

  while (!heard.includes(line) && performance.now() < deadline) {
    await setImmediate();
  }

  expect(heard.join(", ")).toContain(line);
}

/** Long enough for everything that can happen without the clock. */
export const settle = async (): Promise<void> => {
  for (let round = 0; round < 20; round += 1) {
    await setImmediate();
  }
};
