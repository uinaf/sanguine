import type { AnyCanvas } from "@sanguine.build/core/define";
import { Effect, Exit, Layer, Scope } from "effect";
import { onTestFinished } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import {
  answer,
  entries,
  type Line,
  newDevice,
  newWires,
  sees,
  type TestDevice,
  welcome,
} from "../../client/test/harness.ts";
import { stored } from "../../client/test/plan.ts";
import type { entry } from "../../core/test/words.ts";
import { CanvasClient, type LiveCanvas, openCanvas } from "../src/effect.ts";
import { Plan, Task } from "./plan.ts";

export { Plan, Task };

export type Changes = Parameters<typeof entry>[2];

/** The shipped client on wires of the test, with its server at the other end. */
export function newClient(device: TestDevice = newDevice()) {
  const wires = newWires(device);
  const opened: Array<string> = [];

  const layer = Layer.succeed(CanvasClient, {
    open: (canvas, id, report) => {
      opened.push(id);

      return openOn(canvas, id, { ...wires.tab, report });
    },
  });

  return { ...wires, opened, layer };
}

export async function openIn<C extends AnyCanvas>(
  canvas: C,
  layer: Layer.Layer<CanvasClient>,
): Promise<{ readonly canvas: LiveCanvas<C>; readonly close: () => Promise<void> }> {
  const scope = await Effect.runPromise(Scope.make());
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void));

  onTestFinished(close);

  return {
    canvas: await Effect.runPromise(
      openCanvas(canvas).pipe(Scope.provide(scope), Effect.provide(layer)),
    ),
    close,
  };
}

/** The server says hello, and what it had saved before. */
export function greet(server: Line, changes: Changes): void {
  server.tell(welcome(changes.length === 0 ? 0 : 1));

  if (changes.length > 0) {
    server.tell(entries(0, stored(...changes)));
  }
}

/** An open plan with what the server had saved before. */
export async function livePlan(...changes: Changes) {
  const client = newClient();
  const plan = await openIn(Plan, client.layer);
  const server = await client.line(0);

  greet(server, changes);
  await Effect.runPromise(plan.canvas.loaded);

  return { ...client, ...plan, server };
}

export const sent = ({ said }: Line): number =>
  said.filter(({ kind }) => kind.case === "edit").length;

export const arrives = (server: Line, count: number): Promise<void> =>
  sees(() => sent(server), count);

export const saves = (server: Line, number: number): void => {
  server.tell(answer(number, { case: "saved", value: { position: number + 1 } }));
};
