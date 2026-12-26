import { openCanvas as openInBrowser } from "@sanguine.build/client/browser";
import type { Code as PromiseCode } from "@sanguine.build/client/canvas";
import { Effect, Exit, Layer, Scope } from "effect";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { openLocalServer } from "../../server/src/server.ts";
import { startLocalServer } from "../../server/src/start.ts";
import { CanvasClient } from "../src/browser.ts";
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
import { Plan, Task } from "./plan.ts";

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

async function openWith(options: Parameters<typeof CanvasClient.browser>[0], id?: string) {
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

const started = {
  "the Promise SDK": () => startLocalServer({ canvases: [Plan] }),
  "the Effect SDK": () =>
    Effect.runPromise(Effect.scoped(Layer.build(LocalServer.layer({ canvases: [Plan] })))),
};

test.each(Object.entries(started))("a server of %s without a port has 4000", async (_, start) => {
  const asked = vi.mocked(openLocalServer);

  asked.mockReset();
  asked.mockResolvedValue({
    ...{ url: "http://localhost:4000", people: [] },
    [Symbol.asyncDispose]: async () => {},
  });
  await start();
  expect(asked.mock.calls.map(([{ port }]) => port)).toEqual([4000]);
});
