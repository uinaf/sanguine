import { postgres } from "@sanguine.build/journal/postgres";
import pg from "pg";
import { array, object, parse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { startCluster } from "../../journal/test/cluster.ts";
import { tools } from "../../../tools/toolchain.ts";
import { deadlineMs, freePort, open, openTab, sees } from "./harness.ts";

test("on Postgres, the server says at the start what the journal finds wrong", async () => {
  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  const pool = new pg.Pool(cluster.at(await cluster.newDatabase()));

  onTestFinished(() => pool.end());

  const { problems } = await open({ storage: postgres(pool) });

  expect(problems).toEqual([
    expect.stringContaining("connectionTimeoutMillis"),
    expect.stringContaining("statement_timeout"),
  ]);
});

test("a Postgres that does not answer is refused, and the port stays free", async () => {
  const port = await freePort();
  const pool = new pg.Pool({ host: "/nowhere" });

  await expect(open({ port, storage: postgres(pool) })).rejects.toThrow(
    /^Postgres does not open: connect ENOENT/u,
  );
  await open({ port });
});

test("a refusal names each address that did not answer", async () => {
  const pool = new pg.Pool({ host: "localhost", port: await freePort() });

  await expect(open({ storage: postgres(pool) })).rejects.toThrow(
    /^Postgres does not open: connect ECONNREFUSED/u,
  );
});

const text = { kind: { case: "text", value: "t".repeat(65_536) } } as const;

test("a canvas with more than 1 MiB gets a snapshot, and the thread beside the server finds it right", async () => {
  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  const pool = new pg.Pool({
    ...cluster.at(await cluster.newDatabase()),
    ...{ connectionTimeoutMillis: 5000, statement_timeout: 5000 },
  });

  onTestFinished(() => pool.end());

  const { server, problems } = await open({
    ...{ port: 0, storage: postgres(pool) },
    people: [{ name: "ann" }, { name: "bob" }],
  });

  for (const { name, url } of server.people) {
    const tab = await openTab(Number(new URL(url).port));

    await sees(() => tab.picture().connection, "live");
    await tab.add({
      kind: "changes",
      changes: Array.from({ length: 15 }, (_, index) => ({
        seenUpTo: 0,
        kind: {
          case: "create",
          value: {
            ...{
              objectId: `${name}-${index}`,
              type: "task",
              place: { parentId: "", order: Uint8Array.of(128) },
              point: { x: 0, y: 0 },
            },
            fields: [{ name: "title", value: text }],
          },
        },
      })),
    });
  }

  const states = async (): Promise<Array<string>> => {
    const { rows } = await pool.query(
      "SELECT state || ' at ' || position AS said FROM sanguine.snapshot",
    );

    return parse(array(object({ said: string() })), rows).map(({ said }) => said);
  };

  await expect.poll(states, { timeout: deadlineMs }).toEqual(["checked at 2"]);
  expect(problems).toEqual([]);
});
