import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { Effect } from "effect";
import { expect, onTestFinished, test } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { entries, newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { stored, task } from "../../client/test/plan.ts";
import { newClient, openIn, Plan as EffectPlan, Task as EffectTask } from "./live.ts";

const PromiseTask = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) },
  size: { width: 180, height: 80 },
});

const PromisePlan = defineCanvas("plan", { nodes: [PromiseTask] });

const definitions = [
  { name: "the Promise SDK", Plan: PromisePlan, Task: PromiseTask },
  { name: "the Effect SDK", Plan: EffectPlan, Task: EffectTask },
] as const;

const told = [welcome(1), entries(0, stored(task("one", { week: 4 })))] as const;
const refusal = { status: "refused", code: "invalid" };

test.each(definitions)("a definition of $name works in the Promise SDK", async ({ Plan, Task }) => {
  const wires = newWires(newDevice());
  const canvas = await openOn(Plan, "plan", wires.tab);

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const server = await wires.line(0);

  told.forEach(server.tell);
  await canvas.loaded;

  const [one = expect.fail()] = canvas.list(Task);

  expect(one).toMatchObject({ title: "one", week: 4 });
  expect(await canvas.edit(Task.update(one, { week: 54 }))).toMatchObject(refusal);
});

test.each(definitions)("a definition of $name works in the Effect SDK", async ({ Plan, Task }) => {
  const client = newClient();
  const { canvas } = await openIn(Plan, client.layer);
  const server = await client.line(0);

  told.forEach(server.tell);
  await Effect.runPromise(canvas.loaded);

  const [one = expect.fail()] = await Effect.runPromise(canvas.list(Task));

  expect(one).toMatchObject({ title: "one", week: 4 });
  expect(await Effect.runPromise(canvas.edit(Task.update(one, { week: 54 })))).toMatchObject(
    refusal,
  );
});
