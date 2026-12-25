import pg from "pg";
import { expect, onTestFinished, test } from "vite-plus/test";

import { startCluster } from "../../journal/test/cluster.ts";
import { tools } from "../../../tools/toolchain.ts";
import { freePort, open } from "./harness.ts";

test("on Postgres, the server says at the start what the journal finds wrong", async () => {
  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  const pool = new pg.Pool(cluster.at(await cluster.newDatabase()));

  onTestFinished(() => pool.end());

  const { problems } = await open({ postgres: pool });

  expect(problems).toEqual([
    expect.stringContaining("connectionTimeoutMillis"),
    expect.stringContaining("statement_timeout"),
  ]);
});

test("a Postgres that does not answer is refused, and the port stays free", async () => {
  const port = await freePort();
  const pool = new pg.Pool({ host: "/nowhere" });

  await expect(open({ port, postgres: pool })).rejects.toThrow(
    /^Postgres does not open: connect ENOENT/u,
  );
  await open({ port });
});

test("a refusal names each address that did not answer", async () => {
  const pool = new pg.Pool({ host: "localhost", port: await freePort() });

  await expect(open({ postgres: pool })).rejects.toThrow(
    /^Postgres does not open: connect ECONNREFUSED/u,
  );
});
