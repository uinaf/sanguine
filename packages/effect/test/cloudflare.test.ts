import { openOn } from "@sanguine.build/client/inside";
import { Effect, Layer } from "effect";
import { expect, onTestFinished, test } from "vite-plus/test";

import { startCloudflare } from "../../cloudflare/test/harness.ts";
import { ask, comeIn, freePort, openTab, sees, titles } from "../../server/test/harness.ts";
import { newTab } from "../../testing/src/tab.ts";
import { type Bindings, cloudflareServer, type ServerOptions } from "../src/cloudflare.ts";
import { Other, Plan, Task } from "./plan.ts";
import { maker, Step } from "./serve.ts";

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

test("an agent gets the secret of the Worker from its layer, and the end of its run closes it", async () => {
  const { press, count, tab } = await open({ MODEL_KEY: "the key" });

  expect((await press("Asker")).status).toBe(202);
  await sees(() => count("Asker is done. 1 edit saved."), 1);
  await sees(() => titles(tab), ["Asked with the key"]);
  expect([count("the model is open"), count("the model is closed")]).toEqual([1, 1]);
});

test("two runs at the same moment have a layer each, and a Stop or an undo closes only its own", async () => {
  const { port, press, count, tab } = await open({ MODEL_KEY: "the key" });

  const other = await openOn(
    Other,
    "other",
    newTab(() => `http://localhost:${port}`, "other"),
  );

  onTestFinished(() => other[Symbol.asyncDispose]());
  await other.loaded;

  const onOther = () => other.list(Task).map(({ title }) => title);

  await press("Sleeper");
  await press("Neighbour");
  await sees(() => [ends(tab), other.runs().map(({ state }) => state.case)], [["open"], ["open"]]);
  await sees(() => count("the model is open"), 2);
  expect(count("the model is closed")).toBe(0);

  await tab.add({ kind: "end", target: 1, reason: "stopped" });
  await sees(() => count("Sleeper was stopped on the page."), 1);
  expect(count("the model is closed")).toBe(1);

  await other.edit(Task.create({ title: "one" }));
  await sees(onOther, ["Asked with the key"]);

  expect((await other.undo(1)).status).toBe("saved");
  await sees(() => count("Neighbour was undone."), 1);
  await sees(onOther, ["one"]);
  expect(count("the model is closed")).toBe(2);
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

test("nobody comes in whom the Effect of the app does not know, or when it dies", async () => {
  const { port, press, count } = await open({ MODEL_KEY: "the key" });
  const origin = `http://localhost:${port}`;

  for (const [search, status] of [
    ["?nobody", 403],
    ["?broken", 500],
  ] as const) {
    expect(await comeIn({ port, origin, path: `/sanguine/canvas/plan${search}` })).toBe(
      `refused with ${status}`,
    );
    expect((await press("Asker", search)).status).toBe(status);
  }

  expect(count("Asker started")).toBe(0);
});

test("a server asks in its type for the layer of its agents, and takes no person that can fail", () => {
  const canvases = [Plan] as const;

  const alone: ServerOptions = { canvases, person };

  expect(cloudflareServer(alone)).toHaveProperty("Canvas");

  const agents = [maker] as const;

  // @ts-expect-error: options that name an agent ask for its layer too
  const unready: ServerOptions<Bindings, typeof agents> = { canvases, agents, person };

  const ready: ServerOptions<Bindings, typeof agents> = {
    canvases,
    agents,
    person,
    layer: Layer.succeed(Step, Step.of(undefined)),
  };

  expect([unready, ready].map((options) => "layer" in options)).toEqual([false, true]);

  const wrong = [
    // @ts-expect-error: nobody gives the service Step
    () => cloudflareServer({ canvases, agents: [maker], person }),
    // @ts-expect-error: a person who fails is neither let in nor refused
    () => cloudflareServer({ canvases, person: () => Effect.fail("nobody knows") }),
  ];

  expect(wrong).toHaveLength(2);
});
