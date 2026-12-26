import { expect, test } from "vite-plus/test";
import { misfit } from "../src/damage-parts.ts";
import { fixedCases } from "../src/fixed.ts";
import { openModel } from "../src/model.ts";
import { Run } from "../src/run.ts";
import { openWith, partsOfCopy, readPart } from "../src/snapshot.ts";

const run = new Run(openModel());

for (const op of fixedCases["snapshot: wrong records of a run"] ?? []) {
  if (op.tag === "open") {
    break;
  }

  for (const input of run.plan(op).inputs) {
    run.send(input);
  }
}

const parts = partsOfCopy(run.core.state().confirmed).map(({ part }) => part);

test("a missing ancestor list is known to be missing when the next run starts", () => {
  const first = readPart(parts[0] ?? new Uint8Array());
  const second = readPart(parts[1] ?? new Uint8Array());
  const head = second?.items[0];

  if (!first || !second || head?.tag !== "run" || !head.author.agent) {
    throw new Error("the second part must continue a run");
  }

  const opened = openWith(null, first);

  if (!opened || !("next" in opened)) {
    throw new Error("the first part must fit");
  }

  const items = second.items.filter(
    (item) => item.tag !== "earlier" || item.what.case !== "ancestors",
  );

  const next = { ...head, author: { ...head.author, agent: { ...head.author.agent, run: 6 } } };
  expect(openWith(opened, { ...second, more: true, items })).not.toBeNull();
  expect(openWith(opened, { ...second, more: true, items: [...items, next] })).toBeNull();
});

const wrong = [
  "home_and_an_order",
  "home_and_a_point",
  "only_written_twice",
  "home_before_its_start",
  "deleted_before_its_start",
] as const;

test.for(wrong)("a part that says more already contradicts the run: %s", (name) => {
  const damaged = misfit(parts, name);
  expect(damaged).toHaveLength(2);
  const first = readPart(damaged?.[0] ?? new Uint8Array());
  const second = readPart(damaged?.[1] ?? new Uint8Array());

  if (!first?.more || !second) {
    throw new Error("the run must span two readable parts");
  }

  const opened = openWith(null, first);

  if (name === "deleted_before_its_start") {
    if (!opened || !("next" in opened)) {
      throw new Error("the first part has no delete");
    }

    expect(openWith(opened, { ...second, more: true })).toBeNull();
  } else {
    expect(opened).toBeNull();
  }
});
