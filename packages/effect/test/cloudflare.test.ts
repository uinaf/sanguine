import { Effect } from "effect";
import { expect, test } from "vite-plus/test";

import { startCloudflare } from "../../cloudflare/test/harness.ts";
import { ask, comeIn, freePort, openTab, sees, titles } from "../../server/test/harness.ts";
import { type Bindings, cloudflareServer } from "../src/cloudflare.ts";
import { Plan } from "./plan.ts";
import { maker } from "./serve.ts";

const worker = "../../effect/test/worker.ts";

async function open(secrets: Readonly<Record<string, string>>) {
  const port = await freePort();
  const { said } = await startCloudflare(port, worker, { secrets });

  const press = (name: string, search = "") =>
    ask({
      ...{ port, method: "POST", path: `/sanguine/agents/${name}${search}` },
      origin: `http://localhost:${port}`,
    });

  const count = (words: string) => said().split(words).length - 1;

  return { port, press, count, tab: await openTab(port) };
}

type Tab = Awaited<ReturnType<typeof openTab>>;

const ends = (tab: Tab): Array<string> =>
  tab.picture().runs.map(({ state }) => (state.case === "ended" ? state.reason : state.case));

const person = (_: Request, __: Bindings) => Effect.succeed({ id: "ann" });

test("each run has a layer of its own with the secret of the Worker, and the end of the run closes it", async () => {
  const { press, count, tab } = await open({ MODEL_KEY: "the key" });

  expect((await press("Asker")).status).toBe(202);
  await sees(() => count("Asker is done. 1 edit saved."), 1);
  await sees(() => titles(tab), ["Asked with the key"]);
  expect((await press("Neighbour")).status).toBe(202);
  await sees(() => count("Neighbour is done and returned 'Asked with the key'."), 1);
  expect([count("the model is open"), count("the model is closed")]).toEqual([2, 2]);
});

test("a Stop on the page interrupts the agent and closes its layer", async () => {
  const { press, count, tab } = await open({ MODEL_KEY: "the key" });

  await press("Sleeper");
  await sees(() => count("the model is open"), 1);
  await sees(() => ends(tab), ["open"]);
  expect(count("the model is closed")).toBe(0);
  await tab.add({ kind: "end", target: 1, reason: "stopped" });
  await sees(() => count("the model is closed"), 1);
  await sees(() => count("Sleeper was stopped on the page."), 1);
});

test("an agent whose layer cannot be built says why, ends its run and can start again", async () => {
  const { press, count, tab } = await open({});

  for (const times of [1, 2]) {
    expect((await press("Asker")).status).toBe(202);
    await sees(() => count("Asker failed: MODEL_KEY is not set. 0 edits saved."), times);
    await sees(
      () => ends(tab),
      Array.from({ length: times }, () => "failed"),
    );
  }
});

test("nobody comes in whom the Effect of the app does not know", async () => {
  const { port, press, count } = await open({ MODEL_KEY: "the key" });
  const origin = `http://localhost:${port}`;

  expect(await comeIn({ port, origin, path: "/sanguine/canvas/plan?nobody" })).toBe(
    "refused with 403",
  );
  expect((await press("Asker", "?nobody")).status).toBe(403);
  expect(count("Asker started")).toBe(0);
});

test("a server asks in its type for the layer of its agents, and takes no person that can fail", () => {
  const canvases = [Plan] as const;

  const wrong = [
    // @ts-expect-error: nobody gives the service Step
    () => cloudflareServer({ canvases, agents: [maker], person }),
    // @ts-expect-error: a person who fails is neither let in nor refused
    () => cloudflareServer({ canvases, person: () => Effect.fail("nobody knows") }),
  ];

  expect(wrong).toHaveLength(2);
});
