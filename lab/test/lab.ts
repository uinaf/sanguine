import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { text } from "node:stream/consumers";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import type { SavedEdit } from "@sanguine.build/proto/v1";
import { array, instance, nullable, number, object, parse, string } from "valibot";

import { readEdits } from "../../packages/core/test/words.ts";
import { reservePort } from "../bench/port.ts";

type Step = () => Promise<void> | void;

const undo: Array<Step> = [];

export const later = (step: Step): void => {
  undo.push(step);
};

export async function cleanUp(): Promise<void> {
  for (const step of undo.splice(0).toReversed()) {
    await step();
  }
}

export type Lab = {
  port: number;
  storage: string;
  start: () => Promise<void>;
  /** `kill -9`: the server gets no moment to finish anything. */
  kill: () => Promise<void>;
  /** The server stands still for this time, and then goes on. */
  pauses: (ms: number) => Promise<void>;
  /** Asks the server to end, and says what it did within the limit. */
  ends: (limitMs: number) => Promise<"ended" | "still runs">;
  /** What the server wrote to a piped stderr. It waits until the server has ended by itself. */
  errors: () => Promise<string>;
};

/** The real server in its own process, with its own empty storage. */
export async function newLab(
  startLimitMs = 15_000,
  stderr: "inherit" | "pipe" = "inherit",
  env: Record<string, string> = {},
): Promise<Lab> {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-server-"));
  const { port, free } = await reservePort();
  const checkout = basename(storage);
  let server: ChildProcess | undefined;
  let errors = Promise.resolve("");

  const kill = async (): Promise<void> => {
    const child = server;

    server = undefined;

    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  };

  later(async () => {
    await kill();
    free();
    await rm(storage, { recursive: true, force: true });
  });

  return {
    ...{ port, storage, kill },
    errors: () => errors,
    pauses: async (ms) => {
      server?.kill("SIGSTOP");
      await sleep(ms);
      server?.kill("SIGCONT");
    },
    ends: async (limitMs) => {
      const child = server;

      if (child === undefined) {
        throw new Error("no server runs");
      }

      const ended = once(child, "exit").then(() => "ended" as const);

      child.kill("SIGTERM");

      return Promise.race([ended, sleep(limitMs, "still runs" as const, { ref: false })]);
    },
    start: async () => {
      const child = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], {
        stdio: ["pipe", "inherit", stderr],
        env: {
          ...process.env,
          SANGUINE_POSTGRES: undefined,
          ...env,
          SANGUINE_CHECKOUT: checkout,
          SANGUINE_PORT: String(port),
          SANGUINE_STORAGE: storage,
        },
      });

      const late = AbortSignal.timeout(startLimitMs);

      const asked = () =>
        fetch(`http://127.0.0.1:${port}/health`, { signal: late }).then((answer) => answer.text());

      server = child;

      if (child.stderr !== null) {
        errors = text(child.stderr);
      }

      while ((await asked().catch(() => undefined)) !== checkout) {
        if (child.exitCode !== null || late.aborted) {
          throw new Error(`the lab did not start on port ${port}`);
        }

        await sleep(50);
      }
    },
  };
}

type Stored = Pick<Lab, "storage">;

const fileOf = ({ storage }: Stored): string => join(storage, "lab.db");

/** Reads the file itself, not through the server. */
export function bytesIn(lab: Stored): Array<Uint8Array> {
  const database = new DatabaseSync(fileOf(lab), { readOnly: true, timeout: 5000 });

  try {
    const rows = parse(
      array(object({ entry: instance(Uint8Array) })),
      database.prepare("SELECT entry FROM entry ORDER BY position").all(),
    );

    return rows.map(({ entry }) => entry);
  } finally {
    database.close();
  }
}

export const storedIn = (lab: Stored): Array<SavedEdit> => readEdits(bytesIn(lab));

const Claimed = object({ address: string(), extended: nullable(number()) });

/** Who has the canvas, and when that was last extended. Nothing after it was given back. */
export function claimIn(lab: Lab) {
  const database = new DatabaseSync(fileOf(lab), { readOnly: true, timeout: 5000 });

  try {
    return parse(Claimed, database.prepare("SELECT address, extended FROM canvas").get());
  } finally {
    database.close();
  }
}

/** The client ids that the server gave out. */
export function clientsIn(lab: Lab): Array<string> {
  const database = new DatabaseSync(fileOf(lab), { readOnly: true, timeout: 5000 });

  try {
    const rows = parse(
      array(object({ id: string() })),
      database.prepare("SELECT id FROM client").all(),
    );

    return rows.map(({ id }) => id);
  } finally {
    database.close();
  }
}

export const namesIn = (lab: Stored): Array<string> =>
  storedIn(lab).map(({ clientId, number }) => `${clientId}/${number}`);

/** The file is gone, as after a restore from nothing. The server must be down. */
export const loseFile = ({ storage }: Lab): Promise<void> =>
  rm(storage, { recursive: true, force: true }).then(async () => {
    await mkdir(storage);
  });

/** Waits until the file has the card, so that a lock after it holds up only what comes next. */
export async function hasCard(lab: Stored): Promise<void> {
  const late = AbortSignal.timeout(15_000);

  while (storedIn(lab).length === 0) {
    if (late.aborted) {
      throw new Error("the card did not get into the file");
    }

    await sleep(20);
  }
}

/** Nothing can be stored until the answer is called. Reading goes on. */
export function lockFile(lab: Lab): () => void {
  const database = new DatabaseSync(fileOf(lab), { timeout: 5000 });

  database.exec("BEGIN IMMEDIATE");

  return () => {
    database.exec("ROLLBACK");
    database.close();
  };
}

/** The journal says that each new edit is too large, until the answer is called. */
export function refuseEdits(lab: Lab): () => void {
  const database = new DatabaseSync(fileOf(lab), { timeout: 5000 });

  database.exec(
    "CREATE TRIGGER refuse BEFORE INSERT ON entry BEGIN SELECT zeroblob(2147483647); END",
  );

  return () => {
    database.exec("DROP TRIGGER refuse");
    database.close();
  };
}
