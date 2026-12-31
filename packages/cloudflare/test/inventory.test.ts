import { array, boolean, number, object, parse, parseJson, pipe, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { ask, freePort, openTab, sees } from "../../server/test/harness.ts";
import { startCloudflare } from "./harness.ts";

const Memories = array(object({ id: number(), bytes: number() }));
const inventory = { worker: string(), opened: number(), live: Memories, peak: Memories };

const Owner = pipe(
  string(),
  parseJson(),
  object({ ...inventory, ready: number(), saved: number(), states: array(string()) }),
);

const Checker = pipe(string(), parseJson(), object({ ...inventory, checker: number() }));
const Agents = pipe(string(), parseJson(), array(object({ isWorking: boolean() })));

type Memory = { readonly id: number; readonly bytes: number };

test("an ordinary host keeps its own names and tables at the earliest compatibility date", async () => {
  const port = await freePort();
  const ordinary = pipe(string(), parseJson(), object({ ownIntents: boolean(), tables: number() }));

  await startCloudflare(port, "inventory.ts", { compatibilityDate: "2026-08-04" });

  const { status, text } = await ask({ port, path: "/inventory" });

  expect(status).toBe(200);
  expect(parse(ordinary, text)).toEqual({ ownIntents: false, tables: 0 });
});

function account(peak: ReadonlyArray<Memory>, roles: Readonly<Record<string, number>>) {
  const left = new Map(peak.map(({ id, bytes }) => [id, bytes]));
  const charged = new Map<string, number>();

  for (const [role, id] of Object.entries(roles)) {
    const bytes = left.get(id);

    if (bytes === undefined || bytes <= 0) {
      throw new Error(`no uncounted core for ${role}`);
    }

    left.delete(id);
    charged.set(role, bytes);
  }

  if (left.size > 0) {
    throw new Error(`missing live core ${[...left.keys()].join(", ")}`);
  }

  return charged;
}

for (const separate of [false, true]) {
  test(`count every live core with the checker in ${separate ? "another Worker" : "the canvas Worker"}`, async () => {
    const port = await freePort();
    const file = "inventory.ts";

    const host = await startCloudflare(port, file, {
      memoryMb: 128,
      ...(separate && { checkerWorker: file }),
    });

    const get = async (path: string) => {
      const { status, text } = await ask({ port, path });

      expect(status).toBe(200);

      return text;
    };

    const owner = async () => parse(Owner, await get("/inventory"));

    const working = async () =>
      parse(Agents, await get("/sanguine/agents")).filter((agent) => agent.isWorking).length;

    const start = async (index: number) => {
      const answer = await ask({
        port,
        method: "POST",
        origin: `http://localhost:${port}`,
        path: `/sanguine/agents/writer${index}`,
      });

      expect(answer.status).toBe(202);
    };

    const tab = await openTab(port, "weeks");

    await sees(() => tab.picture().connection, "live");
    const first = await owner();
    expect(first.opened).toBe(1);
    expect(first.live).toHaveLength(1);

    await Promise.all(Array.from({ length: 20 }, (_, index) => start(index)));
    await expect.poll(async () => (await owner()).ready, { timeout: 20_000 }).toBe(20);
    const together = await owner();
    expect(together.worker).toBe(first.worker);
    expect(together.opened).toBe(2);
    expect(together.live).toHaveLength(2);

    await get("/write");
    await expect.poll(owner, { timeout: 20_000 }).toMatchObject({ saved: 20, states: ["checked"] });
    const checked = await owner();
    const other = parse(Checker, await get("/checker"));
    expect(checked.worker).toBe(first.worker);
    expect(await working()).toBe(20);
    expect(other.worker !== checked.worker).toBe(separate);

    const room = 0;
    const agents = first.opened;
    const { checker } = other;
    const roles = { room, agents, ...(!separate && { checker }) };
    expect(checked.opened).toBe(separate ? 2 : 3);
    expect(checked.live.map(({ id }) => id)).toEqual(expect.arrayContaining([room, agents]));
    expect(account(checked.peak, roles).size).toBe(separate ? 2 : 3);
    expect(() => account(checked.peak, { ...roles, agents: room })).toThrow("no uncounted core");
    expect(() => account(checked.peak, { room, ...(!separate && { checker }) })).toThrow(
      "missing live core",
    );

    if (separate) {
      expect(other.opened).toBe(1);
      expect(account(other.peak, { checker }).size).toBe(1);
    }

    await get("/leave");
    await expect.poll(working, { timeout: 20_000 }).toBe(1);
    await start(1);
    await expect.poll(async () => (await owner()).saved, { timeout: 20_000 }).toBe(21);
    const joined = await owner();
    expect(joined.worker).toBe(first.worker);
    expect(joined.opened).toBe(checked.opened);
    expect(joined.live.map(({ id }) => id)).toContain(agents);
    await get("/last");
    await expect.poll(working, { timeout: 20_000 }).toBe(0);
    await start(0);
    await expect.poll(async () => (await owner()).saved, { timeout: 20_000 }).toBe(22);
    const next = await owner();
    expect(next.worker).toBe(first.worker);
    expect(next.opened).toBe(checked.opened + 1);
    await expect.poll(working, { timeout: 20_000 }).toBe(0);

    await tab.close();
    await host.kill();
    await host.start();
    const reopened = await openTab(port, "weeks");
    await sees(() => reopened.picture().objects.size, 22);
    const fresh = await owner();
    expect(fresh.worker).not.toBe(first.worker);
    expect(fresh.opened).toBe(1);
    expect(fresh.ready).toBe(0);
    expect(fresh.live).toHaveLength(1);
  });
}
