import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { signAgentPass, signPass } from "@sanguine.build/access";
import { openOn, startRun } from "@sanguine.build/client/inside";
import { instance, is, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { otherSecret, secret } from "../../access/test/by-hand.ts";
import { openPasses } from "../../client/src/passes.ts";
import { ask, freePort, sees } from "../../server/test/harness.ts";
import { hosted } from "../../server/test/host-canvases.ts";
import { Task, Weeks } from "../../server/test/planner.ts";
import { removal } from "../../server/test/removal-suite.ts";
import { newTab } from "../../testing/src/tab.ts";
import { Ended, Place } from "../src/backend.ts";
import { cloudflareServer } from "../src/server.ts";
import { startCloudflare } from "./harness.ts";

async function openNetwork() {
  const port = await freePort();
  const address = `http://localhost:${port}`;

  const server = await startCloudflare(port, "network-worker.ts", {
    secrets: { SECRET: secret },
  });

  const sign = async (name: string, key = secret) =>
    signPass({
      ...{ secrets: [key], canvas: Weeks.name, can: ["view", "edit"] },
      person: { id: name, name },
      ...parse(Place, await (await fetch(`${address}/backend`)).json()),
    });

  const come = async (getPass: () => Promise<string>, isOffline = () => false) => {
    const tab = newTab(() => address, Weeks.name);
    let asked = 0;

    const live = await openOn(Weeks, Weeks.name, {
      ...tab,
      connect: (events) => {
        if (!isOffline()) {
          return tab.connect(events);
        }

        queueMicrotask(events.closed);

        return { send: () => {}, ask: () => {}, close: () => {} };
      },
      passes: openPasses({
        ...{ ...tab, report: () => {} },
        getPass: () => {
          asked += 1;

          return getPass();
        },
      }),
    });

    onTestFinished(() => live[Symbol.asyncDispose]());

    return { live, asked: () => asked };
  };

  const hide = async (ids: ReadonlyArray<string>) => {
    const answer = await fetch(`${address}/hide`, { method: "POST", body: JSON.stringify(ids) });

    expect(answer.ok).toBe(true);
  };

  const erase = async (ids: ReadonlyArray<string>) =>
    (await fetch(`${address}/erase`, { method: "POST", body: JSON.stringify(ids) })).text();

  return { port, address, sign, come, hide, erase, server };
}

test("a server that checks passes does not start with agents", () => {
  expect(() => cloudflareServer({ ...hosted, secrets: () => [secret] })).toThrow("S13");
});

test("on a network, a person with a pass edits, and neither an agent, a wrong pass nor a run comes in", async () => {
  const { port, address, sign, come } = await openNetwork();
  const { live: ben, asked: connected } = await come(() => sign("ben"));

  await ben.loaded;

  expect((await ben.edit(Task.create({ title: "mine", week: 1 }))).status).toBe("saved");

  const from = await sign("ben");

  const agent = await come(() =>
    signAgentPass({ secrets: [secret], from, agent: { id: "Pip", name: "Pip" } }),
  );

  const forged = await come(() => sign("ann", otherSecret));

  await sees(() => [agent, forged].every(({ asked }) => asked() > 1), true);
  expect([agent, forged].map(({ live }) => live.list(Task))).toEqual([[], []]);

  let start = "no answer";

  void startRun(ben, { name: "Tidy" }).then(
    () => {
      start = "started";
    },
    () => {
      start = "refused";
    },
  );
  await sees(() => start, "refused");
  expect((await ben.edit(Task.create({ title: "after it", week: 2 }))).status).toBe("saved");
  expect(connected(), "connections that asked for a pass").toBe(1);
  expect(parse(Place, await (await fetch(`${address}/backend`)).json()).position).toBe(2);
  expect((await ask({ port, path: "/sanguine/agents" })).text).toBe("[]");

  const body = JSON.stringify({ ...removal, requestId: [...removal.requestId] });
  const answer = await fetch(`${address}/backend`, { method: "POST", body });

  expect(parse(Ended, await answer.json())).toMatchObject({ tag: "stored", position: 3 });
});

test("a hidden object goes to nobody with its content, also after a restart, until it is shown again", async () => {
  const { sign, come, hide, server } = await openNetwork();
  const { live: ben } = await come(() => sign("ben"));

  await ben.loaded;

  const made = await ben.edit(Task.create({ title: "a secret", week: 1 }));

  expect((await ben.edit(Task.create({ title: "other", week: 2 }))).status).toBe("saved");

  const id = made.status === "saved" ? made.nodes[0].id : expect.fail(made.status);

  const titles = async () => {
    const { live } = await come(() => sign("ann"));

    await live.loaded;

    return live
      .list(Task)
      .map(({ title }) => title)
      .toSorted();
  };

  expect(await titles()).toEqual(["a secret", "other"]);
  await hide([id]);
  expect(await titles()).toEqual(["other"]);
  await server.kill();
  await server.start();
  expect(await titles(), "after a restart").toEqual(["other"]);
  await hide([]);
  expect(await titles()).toEqual(["a secret", "other"]);
});

test("what is erased is in no table of the server any more, and no page can write it back", async () => {
  const { sign, come, erase, server } = await openNetwork();
  const secretTitle = "a secret that has to go";
  const { live: ben } = await come(() => sign("ben"));

  await ben.loaded;

  const made = await ben.edit(Task.create({ title: secretTitle, week: 1 }));
  const node = made.status === "saved" ? made.nodes[0] : expect.fail(made.status);

  expect((await ben.edit(Task.create({ title: "other", week: 2 }))).status).toBe("saved");

  let isOffline = false;

  const { live: ann } = await come(
    () => sign("ann"),
    () => isOffline,
  );

  await ann.loaded;
  expect(await erase([node.id])).toContain("still on the canvas");

  const stored = async () => {
    const folder = join(server.folder, "disk");
    const names = await readdir(folder, { recursive: true });

    return names
      .filter((name) => name.endsWith(".sqlite"))
      .flatMap((name) => {
        using database = new DatabaseSync(join(folder, name));

        const tables = database
          .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
          .all();

        return tables.flatMap((table) =>
          database
            .prepare(`SELECT * FROM "${String(table["name"])}"`)
            .all()
            .flatMap((row) => Object.values(row))
            .map((value) => (is(instance(Uint8Array), value) ? Buffer.from(value) : String(value))),
        );
      });
  };

  const isStored = async () => (await stored()).some((value) => value.includes(secretTitle));

  isOffline = true;
  await server.kill();
  await server.start();

  const late = ann.edit(Task.update(node, { title: `${secretTitle} again` }));

  await sees(() => ann.saveState().waiting, 1);
  expect((await ben.edit(Task.remove(node))).status).toBe("saved");
  const cut = erase([node.id]).catch(() => "the server was killed");

  await server.kill();
  await cut;
  expect(await isStored(), "the check can find it").toBe(true);
  await server.start();
  expect(await erase([node.id])).toBe("");
  expect(await erase([node.id]), "a second time").toBe("");

  isOffline = false;
  expect(await late).toMatchObject({ status: "refused" });
  expect((await ben.edit(Task.create({ title: "later", week: 3 }))).status).toBe("saved");

  const { live: cleo } = await come(() => sign("cleo"));

  await cleo.loaded;
  expect(
    cleo
      .list(Task)
      .map(({ title }) => title)
      .toSorted(),
  ).toEqual(["later", "other"]);
  await server.kill();
  expect(await isStored()).toBe(false);
}, 60_000);
