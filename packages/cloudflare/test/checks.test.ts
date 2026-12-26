import { expect, test } from "vite-plus/test";

import { addTask, ask, freePort, isSaved, openTab, sees } from "../../server/test/harness.ts";
import { startCloudflare } from "./harness.ts";

const long = "t".repeat(60_000);
const [minute, hour, day] = [60_000, 3_600_000, 86_400_000];

type Tab = Awaited<ReturnType<typeof openTab>>;

const idsOf = (tab: Tab): Array<string> => [...tab.picture().objects.keys()].toSorted();

async function openChecking() {
  const port = await freePort();
  const host = await startCloudflare(port, "checking.ts", { memoryMb: 128 });
  const said = { before: "" };

  const set = async (query: string) => {
    expect(await ask({ port, path: `/test?${query}` })).toEqual({ status: 200, text: "done" });
  };

  const come = async (person = "you"): Promise<Tab> => {
    const tab = await openTab(port);

    await sees(() => tab.picture().connection, "live");
    expect(tab.picture().you?.id).toBe(person);

    return tab;
  };

  return {
    ...{ set, come },
    fill: async (query: string) => {
      for (let person = 1; person <= 5; person += 1) {
        const id = person === 5 ? "you" : `person-${person}`;

        await set(`${query}&person=${id}`);

        const tab = await come(id);

        for (let card = 1; card <= 4; card += 1) {
          await addTask(tab, `card-${person}-${card}`, long);
          await sees(() => isSaved(tab), true);
        }

        await tab.close();
      }
    },
    count: (words: string): number => (said.before + host.said()).split(words).length - 1,
    spoilLog: () => ask({ port, path: "/spoil-log" }),
    snapshots: async () => (await ask({ port, path: "/snapshots" })).text,
    restart: async () => {
      said.before += host.said();
      await host.kill();
      await host.start();
    },
  };
}

test("a canvas gets a checked snapshot, and opens from it after a crash", async () => {
  const { come, fill, snapshots, spoilLog, restart, count } = await openChecking();

  await fill("pass=0");
  await expect.poll(snapshots, { timeout: 20_000 }).toBe('["checked"]');

  const ann = await come();
  const ben = await come();

  await sees(() => [idsOf(ann).length, idsOf(ben).length], [20, 20]);
  await spoilLog();
  await restart();
  await sees(() => ann.picture().connection, "live");
  await addTask(ann, "later");
  await sees(() => idsOf(ben).includes("later"), true);
  expect(count("Error"), "what the operator hears").toBe(0);
});

test("a checker that takes all memory costs the canvas one start for each try, and the tries get rare", async () => {
  const { come, fill, set, snapshots, count } = await openChecking();
  const tries = () => count("a greedy check");
  const starts = () => count("the object starts");

  await fill("checker=greedy&pass=0");

  const ann = await come();

  let number = 0;

  const works = async (): Promise<void> => {
    for (let edit = 0; edit < 3; edit += 1) {
      number += 1;
      const id = `small-${number}`;

      await addTask(ann, id);
      await sees(() => isSaved(ann) && ann.picture().objects.has(id), true);
      expect(ann.picture().you?.id).toBe("you");
    }
  };

  const pass = async (ms: number, wanted: number): Promise<void> => {
    await set(`checker=greedy&pass=${ms}`);
    await works();
    await sees(tries, wanted);
    await works();
    expect(starts(), `starts after ${wanted} tries`).toBeLessThanOrEqual(1 + wanted);
  };

  await works();
  await sees(tries, 1);
  await pass(minute, 2);
  await pass(minute, 2);
  await pass(10 * minute, 3);
  await pass(hour, 3);
  await pass(day, 4);
  await pass(hour, 4);
  expect(starts(), "the checker really ends the canvas here").toBeGreaterThan(1);
  expect(count("the canvas gets no snapshot for now"), "what the operator hears").toBe(1);

  await set(`checker=honest&pass=${day}`);
  await works();
  await expect.poll(snapshots, { timeout: 20_000 }).toBe('["checked"]');
});

test("when only the checker breaks, the canvas goes on in the same object, and the operator hears why", async () => {
  const { come, fill, set, snapshots, count } = await openChecking();

  await fill("checker=broken&pass=0");
  await sees(() => count("the checker answered 500: it cannot start") > 0, true);

  const ann = await come();

  await addTask(ann, "small");
  await sees(() => isSaved(ann), true);
  expect(await snapshots()).toBe('["stored"]');
  await set(`checker=honest&pass=${minute}`);
  await addTask(ann, "smaller");
  await expect.poll(snapshots, { timeout: 20_000 }).toBe('["checked"]');
  expect(count("the canvas gets no snapshot for now"), "what the operator hears").toBe(1);
  expect(count("the object starts")).toBe(1);
});
