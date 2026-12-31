import type { GetPass } from "@sanguine.build/client";
import { openCanvas as openInBrowser } from "@sanguine.build/client/browser";
import type { Code as PromiseCode } from "@sanguine.build/client/canvas";
import { Effect, Exit, Scope } from "effect";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { openLocalServer } from "../../server/src/server.ts";
import { startLocalServer } from "../../server/src/start.ts";
import { type BrowserOptions, CanvasClient } from "../src/browser.ts";
import {
  type Code,
  defineNode,
  type EditResult,
  mustSave,
  type NodeId,
  type Now,
  openCanvas,
} from "../src/effect.ts";
import { LocalServer } from "../src/server.ts";
import { newClient } from "./live.ts";
import { Other, Plan, Task } from "./plan.ts";

vi.mock("@sanguine.build/client/browser", { spy: true });

vi.mock("../../server/src/server.ts", { spy: true });

const Sticker = defineNode("sticker", { fields: {}, size: { width: 1, height: 1 } });

const wrong = [
  // @ts-expect-error nobody refuses an edit for this reason
  (): Code => "lost",
  // @ts-expect-error the same in the Promise SDK
  (): PromiseCode => "lost",
  // @ts-expect-error the plan has no stickers
  (now: Now<typeof Plan>) => now.list(Sticker),
  // @ts-expect-error the id of a note
  (now: Now<typeof Plan>, id: NodeId<"note">) => now.get(Task, id),
];

test("wrong uses of a code and of what a watch reads do not compile", () => {
  expect(wrong).toHaveLength(4);
});

const isId = (id: string): id is NodeId<never> => id !== "";

test("mustSave says which nodes somebody has in the hand", async () => {
  const id = "one";
  const held = isId(id) ? [{ node: id, by: { id: "ann" }, leftMs: 3000 }] : [];

  const refused: EditResult<never> = {
    ...{ status: "refused", id: "A/1", code: "held", message: "Ann has it.", next: "Wait." },
    held,
  };

  expect(
    await Effect.runPromise(mustSave(Effect.succeed(refused)).pipe(Effect.flip)),
  ).toMatchObject({
    _tag: "EditRefused",
    id: "A/1",
    code: "held",
    held: [{ node: "one", leftMs: 3000 }],
  });
});

async function openWith(options: Parameters<typeof CanvasClient.browser>[0] = {}, id?: string) {
  const { tab } = newClient();
  const asked = vi.mocked(openInBrowser);

  asked.mockReset();
  asked.mockImplementation((canvas, { id: of = "none" } = {}) => openOn(canvas, of, tab));

  const scope = await Effect.runPromise(Scope.make());

  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  await Effect.runPromise(
    openCanvas(Plan, id === undefined ? {} : { id }).pipe(
      ...[Scope.provide(scope), Effect.provide(CanvasClient.browser(options))],
    ),
  );

  return asked.mock.calls.map(([canvas, given]) => [canvas.name, given?.id, given?.url]);
}

const url = (name: string, id: string) => `/rooms/${name}?of=${id}`;

test("the address of a canvas is made from its name and its id", async () => {
  expect(await openWith({ url }, "spring")).toEqual([["plan", "spring", "/rooms/plan?of=spring"]]);
  expect(await openWith({ url })).toEqual([["plan", "plan", "/rooms/plan?of=plan"]]);
  expect(await openWith({}, "spring")).toEqual([["plan", "spring", undefined]]);
});

const wrongGetPass = [
  // @ts-expect-error a pass is a text or null
  () => CanvasClient.browser({ getPass: async () => 1 }),
  // @ts-expect-error the name of a canvas is a text
  () => CanvasClient.browser({ getPass: async (name: number) => String(name) }),
];

test("wrong getPass options do not compile", () => {
  expect(wrongGetPass).toHaveLength(2);
});

async function opened(
  options: Parameters<typeof CanvasClient.browser>[0],
  opens: ReadonlyArray<readonly [typeof Plan | typeof Other, string]>,
) {
  const clients = new Map<string, ReturnType<typeof newClient>>();
  const asked = vi.mocked(openInBrowser);

  asked.mockReset();

  for (const [canvas] of opens) {
    clients.set(canvas.name, newClient());
  }

  asked.mockImplementation((canvas, { id = "none" } = {}) =>
    openOn(canvas, id, clients.get(canvas.name)?.tab ?? expect.fail("no client")),
  );

  const scope = await Effect.runPromise(Scope.make());

  onTestFinished(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  await Effect.runPromise(
    Effect.all(
      opens.map(([canvas, id]) => openCanvas(canvas, { id })),
      { concurrency: "unbounded" },
    ).pipe(Scope.provide(scope), Effect.provide(CanvasClient.browser(options))),
  );

  return asked.mock.calls.map(([canvas, given]) => ({
    name: canvas.name,
    getPass: given?.getPass,
  }));
}

test("getPass gets the name and id of each canvas, for each connection and renewal", async () => {
  const calls: Array<[string, string]> = [];

  const getPass = async (name: string, id: string) => {
    calls.push([name, id]);

    return `${name}/${id}/${calls.length}`;
  };

  const captured = await opened({ getPass }, [
    [Plan, "spring"],
    [Other, "autumn"],
  ]);

  const plan = captured.find(({ name }) => name === "plan")?.getPass ?? expect.fail("no plan");
  const other = captured.find(({ name }) => name === "other")?.getPass ?? expect.fail("no other");

  await expect(Promise.all([plan(), other(), plan(), other()])).resolves.toEqual([
    "plan/spring/1",
    "other/autumn/2",
    "plan/spring/3",
    "other/autumn/4",
  ]);
  expect(calls).toEqual([
    ["plan", "spring"],
    ["other", "autumn"],
    ["plan", "spring"],
    ["other", "autumn"],
  ]);
});

test("getPass gives null and rethrows what the backend gave", async () => {
  let answer: "null" | "reject" = "null";
  const failure = new Error("the backend is away");
  const calls: Array<[string, string]> = [];

  const [plan = expect.fail("no plan")] = await opened(
    {
      getPass: (name, id) => {
        calls.push([name, id]);

        return answer === "null" ? Promise.resolve(null) : Promise.reject(failure);
      },
    },
    [[Plan, "spring"]],
  );

  const getPass = plan.getPass ?? expect.fail("no getPass");

  await expect(getPass()).resolves.toBeNull();

  answer = "reject";
  await expect(getPass()).rejects.toBe(failure);
  expect(calls).toEqual([
    ["plan", "spring"],
    ["plan", "spring"],
  ]);
});

test("a zero-argument getPass works", async () => {
  const existing: GetPass = vi.fn(async () => "pass");
  const options: BrowserOptions = { getPass: existing };
  const [plan = expect.fail("no plan")] = await opened(options, [[Plan, "spring"]]);
  const getPass = plan.getPass ?? expect.fail("no getPass");

  await expect(getPass()).resolves.toBe("pass");
  expect(existing).toHaveBeenCalledTimes(1);
  expect(existing).toHaveBeenCalledWith("plan", "spring");
});

test("without getPass, openCanvas gets none", async () => {
  const asked = vi.mocked(openInBrowser);

  await openWith({}, "spring");
  const given = asked.mock.calls[0]?.[1];

  expect(given?.getPass).toBeUndefined();
  expect(Object.hasOwn(given ?? {}, "getPass")).toBe(false);
});

const started = {
  "the Promise SDK": () => startLocalServer({ canvases: [Plan] }),
  "the Effect SDK": () =>
    Effect.runPromise(Effect.provide(LocalServer, LocalServer.layer({ canvases: [Plan] }))),
};

test.each(Object.entries(started))("a server of %s without a port has 4000", async (_, start) => {
  const asked = vi.mocked(openLocalServer);

  asked.mockReset();
  asked.mockResolvedValue({
    ...{ url: "http://localhost:4000", people: [] },
    review: async () => {
      throw new Error("No canvas in the startup test");
    },
    [Symbol.asyncDispose]: async () => {},
  });
  expect((await start()).review).toBeTypeOf("function");
  expect(asked.mock.calls.map(([{ port }]) => port)).toEqual([4000]);
});
