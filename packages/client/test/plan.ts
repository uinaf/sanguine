import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { onTestFinished } from "vite-plus/test";

import { bytesOf, created, entry } from "../../core/test/words.ts";
import { openOn } from "../src/inside.ts";
import { closedTabsOf, entries, newDevice, newWires, type Store, welcome } from "./harness.ts";

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) },
  defaults: { week: 1 },
  size: { width: 180, height: 80 },
});

export const Note = defineNode("note", {
  fields: { text: field.string() },
  size: { width: 100, height: 100 },
});

export const Plan = defineCanvas("plan", { nodes: [Task, Note] });

export type Fields = NonNullable<Parameters<typeof created>[1]>;

export const place = { width: 11_520, height: 5120 };

const spot = { x: 64, y: -32 };

export const task = (id: string, rest: Fields = {}) =>
  created(id, { ...place, title: id, ...rest }, "task", spot);

export const note = (id: string, rest: Fields = {}) =>
  created(id, { ...place, text: id, ...rest }, "note", spot);

let lastNumber = 0;

export const stored = (...changes: Parameters<typeof entry>[2]) =>
  bytesOf(entry(`S${(lastNumber += 1)}/s`, "ann", changes));

export async function openPlan(device = newDevice(), store?: Store) {
  const wires = newWires(device);

  const canvas = await openOn(Plan, "plan-1", {
    ...wires.tab,
    ...(store === undefined ? null : { closedTabs: closedTabsOf(store) }),
  });

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  return { ...wires, canvas };
}

export async function livePlan(...changes: Parameters<typeof entry>[2]) {
  const plan = await openPlan();
  const server = await plan.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, stored(...changes)));
  await plan.canvas.loaded;

  let position = 1;

  const load = async (...more: Parameters<typeof entry>[2]) => {
    const heard = Promise.withResolvers<void>();

    const stop = plan.canvas.subscribe(({ changed, appeared, went }) => {
      if (changed.size + appeared.size + went.size > 0) {
        heard.resolve();
      }
    });

    server.tell(entries(position, stored(...more)));
    position += 1;
    await heard.promise;
    stop();
  };

  return { ...plan, server, load };
}
