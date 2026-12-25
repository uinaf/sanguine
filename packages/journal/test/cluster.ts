import { type ChildProcess, execFile, spawn } from "node:child_process";
import { chown, cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import pg from "pg";

import { thisCheckout } from "../../../tools/checkout.ts";
import { type Tool, toolFolder } from "../../../tools/toolchain.ts";

const run = promisify(execFile);
const user = "sanguine";
const nobody = 65_534;
const startMs = 60_000;

export type Cluster = {
  /** Where a client finds a database of this server. */
  at: (database: string) => { host: string; user: string; database: string };
  newDatabase: () => Promise<string>;
  /** After a crash, Postgres flushes every file it has, so old databases make each start slower. */
  drop: (database: string) => Promise<void>;
  /** Waits until the server takes questions again. */
  isBack: () => Promise<void>;
  stop: () => Promise<void>;
};

const asUser = process.getuid?.() === 0 ? { uid: nobody, gid: nobody } : undefined;

/**
 * Starts a Postgres server for the tests. It has a Unix socket and no port. The path of a socket may
 * have 103 bytes, and `TMPDIR` can be longer.
 */
export async function startCluster(tool: Tool): Promise<Cluster> {
  const folder = await mkdtemp("/tmp/sanguine-pg-");
  const data = join(folder, "data");
  const installed = toolFolder(thisCheckout().root, tool);
  const own = join(folder, "postgres");
  const programs = join(asUser === undefined ? installed : own, "bin");
  const at = (database: string) => ({ host: folder, user, database });

  if (asUser !== undefined) {
    await cp(installed, own, { recursive: true, verbatimSymlinks: true });
    await chown(folder, asUser.uid, asUser.gid);
  }

  await run(
    join(programs, "initdb"),
    ["-D", data, "-U", user, "-A", "trust", "-E", "UTF8", "--locale=C", "--no-sync"],
    asUser,
  );

  const said: Array<string> = [];

  const server: ChildProcess = spawn(
    join(programs, "postgres"),
    ["-D", data, "-k", folder, "-c", "listen_addresses="],
    { ...asUser, stdio: ["ignore", "ignore", "pipe"] },
  );

  server.stderr?.on("data", (chunk: Buffer) => said.push(chunk.toString()));

  const hasEnded = new Promise<void>((resolve) => {
    server.once("exit", () => {
      resolve();
    });
  });

  const kill = (): void => {
    server.kill("SIGQUIT");
  };

  process.once("exit", kill);

  const ask = async (sql: string): Promise<void> => {
    const client = new pg.Client(at("postgres"));

    client.on("error", () => {});

    try {
      await client.connect();
      await client.query(sql);
    } finally {
      await client.end().catch(() => {});
    }
  };

  const isBack = async (): Promise<void> => {
    const end = Date.now() + startMs;

    for (;;) {
      try {
        await ask("SELECT 1");

        return;
      } catch (error) {
        if (Date.now() > end || server.exitCode !== null) {
          throw new Error(`Postgres did not start:\n${said.join("")}`, { cause: error });
        }

        await sleep(20);
      }
    }
  };

  let databases = 0;

  await isBack();

  return {
    at,
    isBack,
    newDatabase: async () => {
      const name = `store_${(databases += 1)}`;

      await ask(`CREATE DATABASE ${name}`);

      return name;
    },
    drop: (database) => ask(`DROP DATABASE ${database} WITH (FORCE)`),
    stop: async () => {
      kill();
      await hasEnded;
      process.off("exit", kill);
      await rm(folder, { recursive: true, force: true });
    },
  };
}
