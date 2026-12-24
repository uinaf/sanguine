import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Entry } from "@sanguine.build/proto/v1";
import { array, instance, number, object, parse, string } from "valibot";
import { vi } from "vite-plus/test";

import { readEntries } from "../../packages/core/test/words.ts";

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

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");

  await once(probe, "listening");

  const { port } = parse(object({ port: number() }), probe.address());

  probe.close();
  await once(probe, "close");

  return port;
}

export type Lab = {
  port: number;
  storage: string;
  start: () => Promise<void>;
  /** `kill -9`: the server gets no moment to finish anything. */
  kill: () => Promise<void>;
};

/** The real server in its own process, with its own empty storage. */
export async function newLab(): Promise<Lab> {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-server-"));
  const port = await freePort();
  let server: ChildProcess | undefined;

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
    await rm(storage, { recursive: true, force: true });
  });

  return {
    ...{ port, storage, kill },
    start: async () => {
      server = spawn(process.execPath, [join(import.meta.dirname, "../server.ts")], {
        stdio: ["pipe", "inherit", "inherit"],
        env: {
          ...process.env,
          SANGUINE_CHECKOUT: "test",
          SANGUINE_PORT: String(port),
          SANGUINE_STORAGE: storage,
        },
      });
      await vi.waitFor(() => fetch(`http://127.0.0.1:${port}/health`), {
        timeout: 15_000,
        interval: 50,
      });
    },
  };
}

const fileOf = ({ storage }: Lab): string => join(storage, "lab.db");

/** Reads the file itself, not through the server. */
export function storedIn(lab: Lab): Array<Entry> {
  const database = new DatabaseSync(fileOf(lab), { readOnly: true, timeout: 5000 });

  try {
    const rows = parse(
      array(object({ entry: instance(Uint8Array) })),
      database.prepare("SELECT entry FROM entry ORDER BY position").all(),
    );

    return readEntries(rows.map(({ entry }) => entry));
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

export const namesIn = (lab: Lab): Array<string> =>
  storedIn(lab).map(({ clientId, editNumber }) => `${clientId}/${editNumber}`);

/** The file is gone, as after a restore from nothing. The server must be down. */
export const loseFile = ({ storage }: Lab): Promise<void> =>
  rm(storage, { recursive: true, force: true }).then(async () => {
    await mkdir(storage);
  });

/** Nothing can be stored until the answer is called. Reading goes on. */
export function lockFile(lab: Lab): () => void {
  const database = new DatabaseSync(fileOf(lab), { timeout: 5000 });

  database.exec("BEGIN IMMEDIATE");

  return () => {
    database.exec("ROLLBACK");
    database.close();
  };
}
