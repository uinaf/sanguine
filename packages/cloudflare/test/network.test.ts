import { signAgentPass, signPass } from "@sanguine.build/access";
import { openOn, startRun } from "@sanguine.build/client/inside";
import { parse } from "valibot";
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

  const come = async (getPass: () => Promise<string>) => {
    const tab = newTab(() => address, Weeks.name);
    let asked = 0;

    const live = await openOn(Weeks, Weeks.name, {
      ...tab,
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

  return { port, address, sign, come, hide, server };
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
