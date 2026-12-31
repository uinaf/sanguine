import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { ask, freePort, openTab, sees, titles } from "../../server/test/harness.ts";
import { comeToCanvas, startCloudflare } from "./harness.ts";

const holdMs = 4000;
const marginMs = 1000;
const storedMs = 5000;
const restarts = 20;

const marksPastOneWindow = 3;

async function openWriter() {
  const port = await freePort();
  const { said, kill, start } = await startCloudflare(port, "holding.ts");

  const write = async () => {
    const { status } = await ask({
      ...{ port, method: "POST", path: "/sanguine/agents/Writer" },
      origin: `http://localhost:${port}`,
    });

    expect(status).toBe(202);
  };

  const saved = () => [...said().matchAll(/saved <(.+)>/gu)].map(([, title = ""]) => title);

  return { port, kill, start, write, saved };
}

test("after a crash an agent waits as long as a person may count on a hold, and not without one", async () => {
  const { port, kill, start, write, saved } = await openWriter();

  await write();
  await sees(() => saved().length > 0, true);
  await kill();
  await start();

  const free = performance.now();

  await write();
  await sees(() => saved().length > 0, true);
  expect(performance.now() - free, "nobody held a card").toBeLessThan(holdMs);

  const ann = await comeToCanvas(port, "weeks");

  await sees(() => ann.cases().includes("welcome"), true);
  await sees(
    () => ann.cases().filter((kind) => kind === "mark").length >= marksPastOneWindow,
    true,
  );
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await sees(
    () => ann.heard.flatMap((kind) => (kind.case === "holdGranted" ? [kind.value.lifeMs] : [])),
    [holdMs - marginMs],
  );

  const granted = performance.now();

  await kill();
  await start();
  await write();
  await sees(() => saved().length > 0, true);
  expect(performance.now() - granted, "the moment and the margin").toBeGreaterThan(storedMs);
});

test(
  "no edit that an agent knows to be saved is lost in 20 crashes",
  { timeout: 120_000 },
  async () => {
    const { port, kill, start, write, saved } = await openWriter();
    const known: Array<string> = [];

    for (let crash = 1; crash <= restarts; crash += 1) {
      await write();
      await sees(() => saved().length > 0, true);
      await sleep((crash * 37) % 100);
      await kill();
      known.push(...saved());
      await start();
    }

    const tab = await openTab(port, "weeks");

    await sees(() => new Set(known).difference(new Set(titles(tab))).size, 0);
    expect(known.length).toBeGreaterThan(restarts);
  },
);
