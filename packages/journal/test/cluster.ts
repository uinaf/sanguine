import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chown, cp, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import pg from "pg";

import { thisCheckout } from "../../../tools/checkout.ts";
import { type Tool, toolFolder } from "../../../tools/toolchain.ts";
import { patience } from "./budget.ts";

const run = promisify(execFile);
const user = "sanguine";
const nobody = 65_534;

const cleanUp = `
  trap '' INT TERM HUP
  read -r _
  server=$(head -n 1 "$1/data/postmaster.pid" 2>/dev/null)
  if [ -n "$server" ]; then
    kill -QUIT "$server"
    looks=$2
    while [ "$looks" -gt 0 ] && kill -0 "$server" 2>/dev/null; do
      looks=$((looks - 1))
      sleep "$3"
    done
    kill -KILL "$server" 2>/dev/null
  fi
  rm -rf "$1"
`;

export type Cluster = {
  /** Where a client finds a database of this server. */
  at: (database: string) => { host: string; user: string; database: string };
  newDatabase: () => Promise<string>;
  /** After a crash, Postgres flushes every file it has, so old databases make each start slower. */
  drop: (database: string) => Promise<void>;
  /** Waits until the server takes questions again. */
  isBack: () => Promise<void>;
  /** Stops the server as an update of its host does, which ends every connection, and starts it. */
  restart: () => Promise<void>;
  /** Starts the server again as a copy, which only answers questions. It follows nobody. */
  becomeCopy: () => Promise<void>;
  stop: () => Promise<void>;
};

const asUser = process.getuid?.() === 0 ? { uid: nobody, gid: nobody } : undefined;

/**
 * Starts a Postgres server for the tests. It has a Unix socket and no port. The path of a socket may
 * have 103 bytes, and `TMPDIR` can be longer.
 */
export async function startCluster(tool: Tool): Promise<Cluster> {
  const folder = await mkdtemp("/tmp/sanguine-pg-");

  const looks = patience.stopMs / patience.betweenMs;

  const cleaner = spawn(
    "/bin/sh",
    ["-c", cleanUp, "sh", folder, `${looks}`, `${patience.betweenMs / 1000}`],
    { stdio: ["pipe", "ignore", "ignore"] },
  );

  const stop = async (): Promise<void> => {
    const isDone = once(cleaner, "exit");

    cleaner.stdin.end();
    await isDone;
  };

  try {
    return { ...(await startIn(folder, tool)), stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function startIn(folder: string, tool: Tool): Promise<Omit<Cluster, "stop">> {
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

  const startServer = (): ChildProcess => {
    const server = spawn(
      join(programs, "postgres"),
      ["-D", data, "-k", folder, "-c", "listen_addresses="],
      { ...asUser, stdio: ["ignore", "ignore", "pipe"] },
    );

    server.stderr.on("data", (chunk: Buffer) => said.push(chunk.toString()));

    return server;
  };

  let server = startServer();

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
    const end = Date.now() + patience.startMs;

    for (;;) {
      try {
        await ask("SELECT 1");

        return;
      } catch (error) {
        if (Date.now() > end || server.exitCode !== null) {
          throw new Error(`Postgres did not start:\n${said.join("")}`, { cause: error });
        }

        await sleep(patience.betweenMs);
      }
    }
  };

  let databases = 0;

  await isBack();

  const restart = async (change = async (): Promise<void> => {}): Promise<void> => {
    const isDown = once(server, "exit");

    server.kill("SIGINT");
    await isDown;
    await change();
    server = startServer();
    await isBack();
  };

  return {
    at,
    isBack,
    restart: () => restart(),
    becomeCopy: () => restart(() => writeFile(join(data, "standby.signal"), "")),
    newDatabase: async () => {
      const name = `store_${(databases += 1)}`;

      await ask(`CREATE DATABASE ${name}`);

      return name;
    },
    drop: (database) => ask(`DROP DATABASE ${database} WITH (FORCE)`),
  };
}
